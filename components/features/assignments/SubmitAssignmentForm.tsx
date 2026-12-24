'use client'

import { useState, useRef } from 'react'
import { supabase } from '@/lib/supabase/singleton'
import { Upload, X, CheckCircle2, Loader2, FileText, RotateCcw, Star, Clock } from 'lucide-react'
import { formatFileSize, getFileIcon, getSubmissionStatusBadge, isHandedIn, isHandedInViaApp, cn } from '@/lib/utils'
import { SignedFileLink } from '@/components/SignedFileLink'

interface Props {
  assignmentId: string
  assignment: any
  existingSubmission: any
  userId: string
  // Reloads the submission after a hand-in. router.refresh() never did: this
  // page loads client-side, so the badge (and "te laat") only showed after a reload.
  onSubmitted?: () => void
}

const ALLOWED_TYPES = ['application/pdf', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/jpeg', 'image/png', 'image/webp']
const MAX_SIZE = 20 * 1024 * 1024

export default function SubmitAssignmentForm({ assignmentId, assignment, existingSubmission, userId, onSubmitted }: Props) {
  const [text, setText]         = useState(existingSubmission?.text_content ?? '')
  const [files, setFiles]       = useState<File[]>([])
  const [loading, setLoading]   = useState(false)
  const [error, setError]       = useState('')
  const [success, setSuccess]   = useState<Date | null>(null)
  const [dragging, setDragging] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  // Files already in the bucket: a second try does not send them again.
  const uploaded = useRef(new Map<File, { path: string; ok: boolean }>())

  // A hand-in that broke off halfway counts as not handed in.
  const sub             = isHandedIn(existingSubmission) ? existingSubmission : null
  const sb              = sub ? getSubmissionStatusBadge(sub.status) : null
  const feedback        = sub?.submission_feedback?.[0]
  const isGraded        = sub?.status === 'graded'
  const isPastDeadline  = assignment.due_date ? new Date(assignment.due_date) < new Date() : false
  // Paper or oral homework: no upload form, and no deadline warnings either.
  const viaApp          = isHandedInViaApp(assignment)
  // After the deadline a pupil may still hand in, marked "te laat" by the
  // database (migration 43). Work that was in on time stays locked, so it
  // cannot turn late by being resubmitted.
  const isLate          = sub?.is_late === true
  const canSubmit       = viaApp && !isGraded && (!isPastDeadline || !sub || isLate)
  const scoreDisplay    = feedback?.score != null
    ? assignment.max_score
      ? `${feedback.score}/${assignment.max_score}`
      : `${feedback.score}`
    : null

  function handleFileAdd(incoming: FileList | null) {
    if (!incoming) return
    // Collect rejections instead of calling setError inside the filter: the
    // unconditional setError('') that used to follow this loop was batched by
    // React and always won, so a student who picked a 30 MB file or a .zip saw
    // NO error at all — the file just never appeared in the list.
    const rejected: string[] = []
    const valid = Array.from(incoming).filter(f => {
      if (!ALLOWED_TYPES.includes(f.type)) {
        rejected.push(`${f.name} (bestandstype niet toegestaan)`)
        return false
      }
      if (f.size > MAX_SIZE) {
        rejected.push(`${f.name} (te groot, max 20 MB)`)
        return false
      }
      return true
    })
    setFiles(prev => [...prev, ...valid])
    setError(rejected.length ? `Niet toegevoegd: ${rejected.join(', ')}` : '')
  }

  async function removeFile(file: File) {
    const up = uploaded.current.get(file)
    if (up) {
      // Its row first: that one can exist when only the answer of the last try got
      // lost, and the teacher would then see a file that does not open.
      const { error: rowErr } = await supabase.from('submission_files').delete().eq('file_url', up.path)
      if (rowErr) { console.error(rowErr); setError(`${file.name} kon niet worden weggehaald. Probeer het opnieuw.`); return }
      uploaded.current.delete(file)
      const { error: objErr } = await supabase.storage.from('submission-files').remove([up.path])
      if (objErr) console.error(objErr)
    }
    setFiles(prev => prev.filter(f => f !== file))
  }

  async function handleSubmit() {
    if (!text.trim() && files.length === 0 && !sub?.submission_files?.length) {
      setError('Voeg tekst of een bestand toe voor je indient.')
      return
    }
    setLoading(true)
    setError('')
    let unsure = false   // the last step was sent, so it can be in after all
    try {
      // The files first. The other way round, a lost connection left a hand-in
      // without files: "Ingediend" for the pupil, nothing for the teacher.
      for (const file of files) {
        let up = uploaded.current.get(file)
        if (up?.ok) continue
        if (!up) {
          const safeName = file.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9.\-_]/g, '_')
          up = { path: `${userId}/${assignmentId}/${Date.now()}_${uploaded.current.size}_${safeName}`, ok: false }
          uploaded.current.set(file, up)
        }
        const { error: upErr } = await supabase.storage.from('submission-files').upload(up.path, file)
        // Already there = the first try did arrive, only its answer was lost.
        if (upErr && !/already exists|duplicate/i.test(upErr.message)) throw upErr
        up.ok = true
      }

      // What the server has NOW: an earlier try, or another device, can have got further
      // than this page knows. Finished work must never go back to 'draft'.
      const paths = files.map(f => uploaded.current.get(f)!.path)
      const { data: now, error: nowErr } = await supabase.from('submissions')
        .select('id, status, is_late, text_content, submission_files(file_url)')
        .eq('assignment_id', assignmentId).eq('student_id', userId).maybeSingle()
      if (nowErr) throw nowErr
      if (now && ['graded', 'returned'].includes(now.status)) {
        setError('Je leerkracht heeft deze taak al beoordeeld. Er is niets gewijzigd.')
        onSubmitted?.()
        return
      }
      const linked = new Set(((now?.submission_files ?? []) as { file_url: string }[]).map(f => f.file_url))
      const wasIn = isHandedIn(now)
      // Everything of this try is in already: only the last answer got lost.
      const complete = wasIn && paths.every(p => linked.has(p)) && (now?.text_content ?? '') === text

      // In on time and the deadline has passed since: writing again would turn it late.
      if (!complete && wasIn && !now?.is_late && assignment.due_date && new Date(assignment.due_date) < new Date()) {
        setError('Je taak is al op tijd ingediend. Na de deadline kan je ze niet meer wijzigen.')
        onSubmitted?.()
        return
      }

      if (!complete) {
        unsure = !files.length   // text only: this one write is the whole hand-in
        const { data: submission, error: subErr } = await supabase
          .from('submissions')
          .upsert({
            ...(now?.id ? { id: now.id } : {}),
            assignment_id: assignmentId,
            student_id: userId,
            text_content: text || null,
            // Only 'submitted' once the files are linked too, a few lines down.
            status: files.length && !wasIn ? 'draft' : 'submitted',
            submitted_at: new Date().toISOString(),
          }, { onConflict: 'assignment_id,student_id' })
          .select('id')
          .single()
        if (subErr) throw subErr

        const rows = files.filter((_, i) => !linked.has(paths[i])).map(f => ({
          submission_id: submission.id,
          file_name: f.name, file_url: uploaded.current.get(f)!.path,
          file_size: f.size, file_type: f.type,
        }))
        if (rows.length) {
          const { error: rowErr } = await supabase.from('submission_files').insert(rows)
          if (rowErr) throw rowErr
        }
        if (files.length && !wasIn) {
          unsure = true
          const { data: done, error: doneErr } = await supabase.from('submissions')
            .update({ status: 'submitted' }).eq('id', submission.id).select('id')
          if (doneErr || !done?.length) throw doneErr ?? new Error('submission not updated')
        }
      }
      uploaded.current.clear()
      setSuccess(new Date())
      setFiles([])
      onSubmitted?.()
    } catch (e: any) {
      // Never surface e.message: it is the raw English Postgres/Storage string.
      console.error(e)
      setError(sub
        ? 'Je wijziging is niet helemaal bewaard. Klik opnieuw op Opnieuw indienen.'
        : unsure
          ? 'We weten niet zeker of het gelukt is. Klik nog eens op Taak indienen; dubbel indienen kan niet.'
          : 'Indienen mislukt: je taak is nog niet ingediend. Probeer het opnieuw.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="card p-6">
      <div className="flex items-center justify-between mb-5">
        <h2 className="font-semibold text-gray-900">{viaApp ? 'Mijn indiening' : 'Inleveren'}</h2>
        <div className="flex items-center gap-2">
          {viaApp && isLate && <span className="badge bg-red-100 text-red-700">Te laat ingediend</span>}
          {viaApp && sb && <span className={`badge ${sb.color}`}>{sb.label}</span>}
        </div>
      </div>

      {!viaApp && !isGraded && (
        <div className="flex items-center gap-3 p-3.5 rounded-xl bg-gray-50 border border-border">
          <FileText size={15} className="text-gray-400 flex-shrink-0"/>
          <p className="text-sm text-gray-600">
            Dit huiswerk lever je niet in via de app. Je maakt het op papier of laat het in de klas zien.
          </p>
        </div>
      )}

      {/* Score + feedback — shown prominently when graded */}
      {isGraded && (
        <div className="mb-5 rounded-xl border border-primary-200 bg-primary-50 overflow-hidden">
          <div className="flex items-center gap-4 p-4 border-b border-primary-100">
            <div className="w-10 h-10 rounded-full bg-primary-600 flex items-center justify-center flex-shrink-0">
              <Star size={18} className="text-white"/>
            </div>
            <div className="flex-1">
              <div className="text-xs font-medium text-primary-600 mb-0.5">
                Beoordeeld door leerkracht
              </div>
              {scoreDisplay && (
                <div className="text-2xl font-bold text-primary-800 leading-none">
                  {scoreDisplay}
                  {assignment.max_score && <span className="text-sm font-normal text-primary-500 ml-1">punten</span>}
                </div>
              )}
              {!scoreDisplay && <div className="text-sm text-primary-700">Beoordeeld</div>}
            </div>
          </div>
          {feedback?.comment ? (
            <div className="p-4">
              <p className="text-xs font-medium text-primary-600 mb-1">Commentaar</p>
              <p className="text-sm text-primary-800 leading-relaxed">{feedback.comment}</p>
            </div>
          ) : null}
        </div>
      )}

      {/* Submitted but not yet graded */}
      {viaApp && sub && !isGraded && (
        <div className="mb-5 flex items-center gap-3 p-3.5 rounded-xl bg-amber-50 border border-amber-200">
          <Clock size={15} className="text-amber-500 flex-shrink-0"/>
          <p className="text-sm text-amber-700">Ingediend — wacht op beoordeling van de leerkracht.</p>
        </div>
      )}

      {/* Existing files */}
      {sub?.submission_files?.length > 0 && (
        <div className="mb-5">
          <p className="text-xs text-gray-500 font-medium mb-2">Ingediende bestanden</p>
          <div className="space-y-2">
            {sub.submission_files.map((f: any) => (
              <SignedFileLink key={f.id} bucket="submission-files" path={f.file_url}
                className="flex items-center gap-3 p-3 bg-gray-50 rounded-xl border border-border hover:border-primary-200 transition-colors group">
                <span className="text-lg">{getFileIcon(f.file_type)}</span>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium text-gray-800 truncate">{f.file_name}</div>
                  {f.file_size && <div className="text-xs text-gray-400">{formatFileSize(f.file_size)}</div>}
                </div>
                <span className="text-xs text-primary-600 group-hover:underline">Bekijken</span>
              </SignedFileLink>
            ))}
          </div>
        </div>
      )}

      {/* Existing text */}
      {sub?.text_content && (
        <div className="mb-5 p-4 bg-gray-50 rounded-xl border border-border">
          <p className="text-xs text-gray-500 font-medium mb-1">Ingediende tekst</p>
          <p className="text-sm text-gray-700 whitespace-pre-wrap">{sub.text_content}</p>
        </div>
      )}

      {/* Submission form: not graded, and before the deadline or (late) not yet in on time */}
      {canSubmit && (
        <>
          {isPastDeadline && !sub && (
            <div className="mb-4 flex items-center gap-3 p-3.5 rounded-xl bg-red-50 border border-red-200">
              <Clock size={15} className="text-red-400 flex-shrink-0"/>
              <p className="text-sm text-red-600">
                De deadline is verstreken. Je kan nog indienen, maar je taak krijgt de vermelding &ldquo;te laat&rdquo;.
              </p>
            </div>
          )}
          {assignment.allow_text_submission && (
            <div className="mb-4">
              <label className="label">Antwoord typen</label>
              <textarea value={text} onChange={e => setText(e.target.value)} rows={4}
                placeholder="Typ hier je antwoord…" className="input resize-none"/>
            </div>
          )}

          {assignment.allow_file_submission && (
            <div className="mb-4">
              <label className="label">Bestand uploaden</label>
              <div
                onDragOver={e => { e.preventDefault(); setDragging(true) }}
                onDragLeave={() => setDragging(false)}
                onDrop={e => { e.preventDefault(); setDragging(false); handleFileAdd(e.dataTransfer.files) }}
                onClick={() => fileRef.current?.click()}
                className={cn(
                  'border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-all',
                  dragging ? 'border-primary-400 bg-primary-50' : 'border-border hover:border-primary-300 hover:bg-gray-50'
                )}
              >
                <Upload size={22} className="mx-auto text-gray-400 mb-2"/>
                <p className="text-sm text-gray-600 font-medium">Sleep een bestand hierheen of klik om te bladeren</p>
                <p className="text-xs text-gray-400 mt-1">PDF, Word, afbeeldingen — max 20 MB</p>
                <input ref={fileRef} type="file" multiple
                  accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.webp"
                  className="hidden" onChange={e => handleFileAdd(e.target.files)}/>
              </div>
              {files.length > 0 && (
                <div className="mt-3 space-y-2">
                  {files.map((f, i) => (
                    <div key={i} className="flex items-center gap-3 p-3 bg-blue-50 rounded-xl border border-blue-200">
                      <span className="text-lg">{getFileIcon(f.type)}</span>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium text-gray-800 truncate">{f.name}</div>
                        <div className="text-xs text-gray-500">{formatFileSize(f.size)}</div>
                      </div>
                      <button onClick={() => removeFile(f)} disabled={loading} aria-label={`${f.name} weghalen`}
                        className="text-gray-400 hover:text-red-500 transition-colors"><X size={15}/></button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600">{error}</div>
          )}
          {success && (
            <div role="status" className="submit-pop mb-4 flex items-center gap-3.5 rounded-xl border border-green-200 bg-green-50 p-4">
              <svg className="submit-check h-11 w-11 flex-shrink-0 text-green-600" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
                <circle cx="14" cy="14" r="12" />
                <path d="M8.5 14.5l3.6 3.6 7.4-7.6" />
              </svg>
              <div>
                <p className="font-semibold text-green-800">Ingediend</p>
                <p className="text-sm text-green-700">
                  Je leerkracht ziet je taak nu. Ingediend om {success.toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit' })}.
                </p>
              </div>
            </div>
          )}

          <button onClick={handleSubmit} disabled={loading} className="btn-primary w-full justify-center h-11">
            {loading
              ? <><Loader2 size={16} className="animate-spin"/> Bezig met indienen…</>
              : sub
                ? <><RotateCcw size={16}/> Opnieuw indienen</>
                : <><CheckCircle2 size={16}/> Taak indienen</>
            }
          </button>
          {sub && (
            <p className="text-xs text-center text-gray-400 mt-2">
              {isLate
                ? 'Je kan opnieuw indienen tot de leerkracht je taak beoordeelt.'
                : 'Je kan je indiening opnieuw uploaden tot de deadline.'}
            </p>
          )}
        </>
      )}

      {/* Handed in on time, deadline now passed: locked until graded */}
      {viaApp && isPastDeadline && sub && !isLate && !isGraded && (
        <p className="text-xs text-center text-gray-400 mt-3">De deadline is verstreken — je indiening wacht op beoordeling.</p>
      )}
    </div>
  )
}
