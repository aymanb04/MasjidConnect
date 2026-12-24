'use client'

import { ask } from '@/lib/ask'
import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase/singleton'
import { useProfile } from '@/lib/hooks/useProfile'
import { withContacts } from '@/lib/profile-contacts'
import { PageLoader, LoadError } from '@/components/ui/PageShell'
import { SignedFileLink } from '@/components/SignedFileLink'
import { format } from 'date-fns'
import { nl } from 'date-fns/locale'
import {
  ArrowLeft, Loader2, Mail, Pencil, Save, X, Plus, Trash2,
  FileText, Upload, GraduationCap, MessageSquare, Users, Eye, EyeOff,
} from 'lucide-react'

const STAFF_ROLES = ['admin', 'super_admin', 'teacher', 'leerlingenbegeleiding']
// "Zorg/beperking" was removed in migration 29: it was the only reason the
// platform processed Art. 9 health data, and it was never used once. A teacher
// can still misuse "Overig" — that is a controller-side policy matter — but the
// product no longer invites and structures health data.
const DOC_TYPES: Record<string, string> = {
  contract: 'Contract', other: 'Overig',
}
const MAX_DOC_SIZE = 10 * 1024 * 1024 // 10 MB

interface DetailsForm {
  date_of_birth: string
  gender: string
  parent_email: string
  parent_phone: string
  emergency_contact_name: string
  emergency_contact_phone: string
  family_id: string
}

const EMPTY_FORM: DetailsForm = {
  date_of_birth: '', gender: '', parent_email: '',
  parent_phone: '', emergency_contact_name: '', emergency_contact_phone: '',
  family_id: '',
}

export default function DossierDetailPage() {
  const { profile, loading: profileLoading } = useProfile()
  const params = useParams<{ studentId: string }>()
  const router = useRouter()
  const studentId = params.studentId

  const [student,   setStudent]   = useState<any>(null)
  const [form,      setForm]      = useState<DetailsForm>(EMPTY_FORM)
  // The last values loaded from the database. `form` is the working copy; this
  // is what Annuleren restores to. Without it, cancelling an edit left the
  // abandoned values in `form` — and since the read-only <dl> below renders
  // form.*, the dossier went on DISPLAYING the discarded edits as if they were
  // the student's saved record until the page was reloaded.
  const [savedForm, setSavedForm] = useState<DetailsForm>(EMPTY_FORM)
  const [families,  setFamilies]  = useState<any[]>([])
  const [classes,   setClasses]   = useState<any[]>([])
  const [scores,    setScores]    = useState<any[]>([])
  const [notes,     setNotes]     = useState<any[]>([])
  const [documents, setDocuments] = useState<any[]>([])
  const [loading,   setLoading]   = useState(true)
  const [loadErr,   setLoadErr]   = useState<unknown>(null)
  const [editing,   setEditing]   = useState(false)
  const [saving,    setSaving]    = useState(false)
  const [error,     setError]     = useState('')
  const [newNote,   setNewNote]   = useState('')
  // Standaard UIT. Een nota is intern tot iemand bewust beslist dat het gezin
  // ze mag lezen -- nooit omgekeerd (migratie 39).
  const [newNoteVisible, setNewNoteVisible] = useState(false)
  const [addingNote, setAddingNote] = useState(false)
  const [newFamily,  setNewFamily]  = useState('')
  const [uploading,  setUploading]  = useState(false)
  const [docType,    setDocType]    = useState('other')

  const role = profile?.role ?? ''
  const canEditDetails = ['admin', 'super_admin', 'teacher'].includes(role)
  const canWrite       = STAFF_ROLES.includes(role) // notes + documents
  const isAdmin        = ['admin', 'super_admin'].includes(role)

  useEffect(() => {
    if (!profile) return
    if (!STAFF_ROLES.includes(profile.role)) { router.replace('/dashboard'); return }
    load()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only on the listed deps; the loader is not memoised
  }, [profile])

  async function load() {
    setLoading(true)
    setLoadErr(null)
    // Separate queries throughout — nested joins silently fail under RLS here.
    const { data: stud, error: studErr } = await supabase
      .from('profiles')
      .select('id, first_name, last_name, tenant_id, role, is_active')
      .eq('id', studentId)
      .maybeSingle()
    if (studErr) { console.error(studErr); setLoadErr(studErr); setLoading(false); return }
    if (!stud || stud.role !== 'student') { setStudent(null); setLoading(false); return }
    // E-mail + phone through get_profile_contacts (migration 51).
    const { data: [withC], error: contactErr } = await withContacts(supabase, [stud])
    if (contactErr) { console.error(contactErr); setLoadErr(contactErr); setLoading(false); return }
    setStudent(withC)

    const [{ data: det, error: detErr }, { data: fams, error: famsErr }, { data: links, error: linksErr },
           { data: examScores, error: scoresErr }, { data: noteRows, error: notesErr },
           { data: docRows, error: docsErr }] = await Promise.all([
      supabase.from('student_details').select('*').eq('student_id', studentId).maybeSingle(),
      supabase.from('families').select('id, label').eq('tenant_id', stud.tenant_id).order('label'),
      supabase.from('class_students').select('class_id').eq('student_id', studentId),
      supabase.from('exam_scores').select('class_id, semester, score, max_score').eq('student_id', studentId),
      supabase.from('student_notes').select('*').eq('student_id', studentId).order('created_at', { ascending: false }),
      supabase.from('student_documents').select('*').eq('student_id', studentId).order('created_at', { ascending: false }),
    ])
    // All of them: a failed student_details read opened an EMPTY form, and
    // saving it wiped the parent's e-mail and phone number.
    const firstErr = detErr || famsErr || linksErr || scoresErr || notesErr || docsErr
    if (firstErr) { console.error(firstErr); setLoadErr(firstErr); setLoading(false); return }

    if (det) {
      const loaded: DetailsForm = {
        date_of_birth: det.date_of_birth ?? '',
        gender: det.gender ?? '',
        parent_email: det.parent_email ?? '',
        parent_phone: det.parent_phone ?? '',
        emergency_contact_name: det.emergency_contact_name ?? '',
        emergency_contact_phone: det.emergency_contact_phone ?? '',
        family_id: det.family_id ?? '',
      }
      setForm(loaded)
      setSavedForm(loaded)
    } else {
      setForm(EMPTY_FORM)
      setSavedForm(EMPTY_FORM)
    }
    setFamilies(fams ?? [])

    const classIds = (links ?? []).map((l: any) => l.class_id)
    const { data: classRows, error: classErr } = classIds.length
      ? await supabase.from('classes').select('id, name, color').in('id', classIds).order('name')
      : { data: [], error: null }
    if (classErr) { console.error(classErr); setLoadErr(classErr); setLoading(false); return }
    setClasses(classRows ?? [])
    setScores(examScores ?? [])

    // Author names for notes (separate query — same RLS gotcha)
    const authorIds = Array.from(new Set((noteRows ?? []).map((n: any) => n.author_id)))
    const { data: authors, error: authorsErr } = authorIds.length
      ? await supabase.from('profiles').select('id, first_name, last_name').in('id', authorIds)
      : { data: [], error: null }
    if (authorsErr) console.error(authorsErr)   // names only: notes still show, as '—'
    const authorMap = Object.fromEntries((authors ?? []).map((a: any) => [a.id, `${a.first_name} ${a.last_name}`]))
    setNotes((noteRows ?? []).map((n: any) => ({ ...n, author_name: authorMap[n.author_id] ?? '—' })))

    setDocuments(docRows ?? [])
    setLoading(false)
  }

  async function saveDetails() {
    setSaving(true)
    setError('')
    // Only what was changed here: writing every field put back what a colleague had
    // changed since this page was opened (an e-mail address became empty again).
    const changed = (Object.keys(form) as (keyof DetailsForm)[]).filter(k => form[k] !== savedForm[k])
    if (!changed.length) { setEditing(false); setSaving(false); return }
    const { data: row, error: err } = await supabase.from('student_details').upsert({
      student_id: studentId,
      tenant_id: student.tenant_id,
      ...Object.fromEntries(changed.map(k => [k, form[k].trim() || null])),
    }).select('*').maybeSingle()
    if (err || !row) {
      console.error(err)
      setError('Opslaan mislukt.')
    } else {
      // Only now do the edits become the stored truth Annuleren falls back to.
      const now = Object.fromEntries((Object.keys(form) as (keyof DetailsForm)[]).map(k => [k, row[k] ?? ''])) as unknown as DetailsForm
      setForm(now); setSavedForm(now)
      setEditing(false)
    }
    setSaving(false)
  }

  async function createFamily() {
    if (!newFamily.trim()) return
    const { data, error: err } = await supabase
      .from('families')
      .insert({ tenant_id: student.tenant_id, label: newFamily.trim() })
      .select('id, label')
      .single()
    if (!err && data) {
      setFamilies(prev => [...prev, data].sort((a, b) => a.label.localeCompare(b.label)))
      setForm(p => ({ ...p, family_id: data.id }))
      setNewFamily('')
    } else { console.error(err); setError('Gezin aanmaken mislukt. Probeer het opnieuw.') }
  }

  async function addNote() {
    if (!newNote.trim()) return
    setAddingNote(true)
    const { error: err } = await supabase.from('student_notes').insert({
      tenant_id: student.tenant_id,
      student_id: studentId,
      author_id: profile!.id,
      body: newNote.trim(),
      visible_to_student: newNoteVisible,
    })
    if (!err) {
      setNewNote('')
      setNewNoteVisible(false)
      const { data: noteRows, error: notesErr } = await supabase
        .from('student_notes').select('*').eq('student_id', studentId)
        .order('created_at', { ascending: false })
      if (notesErr) { console.error(notesErr); setError('Nota opgeslagen, maar de lijst kon niet vernieuwd worden. Herlaad de pagina.') }
      else setNotes((noteRows ?? []).map((n: any) => ({
        ...n,
        author_name: n.author_id === profile!.id
          ? `${profile!.first_name} ${profile!.last_name}`
          : (notes.find(x => x.author_id === n.author_id)?.author_name ?? '—'),
      })))
    } else { console.error(err); setError('Nota toevoegen mislukt. Je tekst staat er nog; probeer het opnieuw.') }
    setAddingNote(false)
  }

  // Deleting a counseling note about a child had no confirmation at all (while
  // deleteDocument right below it did), and dropped the row from the UI without
  // checking the result — so an RLS refusal looked exactly like a success until
  // the next reload brought the note back.
  async function deleteNote(id: string) {
    if (!await ask('Deze notitie verwijderen? Dit kan niet ongedaan worden gemaakt.')) return
    const { error: err } = await supabase.from('student_notes').delete().eq('id', id)
    if (err) {
      console.error(err)
      setError('Notitie verwijderen mislukt.')
      return
    }
    setNotes(prev => prev.filter(n => n.id !== id))
  }

  // Zichtbaar zetten is de ene richting, intern terugzetten de andere. Beide
  // moeten kunnen: een leerkracht die per ongeluk het vinkje aanzette moet dat
  // kunnen terugdraaien. Net als bij deleteNote wordt het resultaat gecheckt --
  // een RLS-weigering geeft geen fout maar 0 rijen, en dat mag er in de UI niet
  // uitzien als een geslaagde wijziging.
  async function toggleNoteVisibility(note: any) {
    const next = !note.visible_to_student
    if (next && !await ask(
      'Deze nota zichtbaar maken voor de leerling? Wie op de login van de ' +
      'leerling zit -- bij jongere kinderen de ouder -- kan ze dan lezen.'
    )) return
    const { data, error: err } = await supabase
      .from('student_notes')
      .update({ visible_to_student: next })
      .eq('id', note.id)
      .select('id')
    if (err || !data?.length) {
      console.error(err)
      setError('Zichtbaarheid aanpassen mislukt.')
      return
    }
    setNotes(prev => prev.map(n => n.id === note.id ? { ...n, visible_to_student: next } : n))
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (file.size > MAX_DOC_SIZE) { setError('Bestand te groot (max 10 MB).'); return }
    setUploading(true)
    setError('')
    const safeName = file.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9.\-_]/g, '_')
    const path = `${student.tenant_id}/${studentId}/${Date.now()}_${safeName}`
    const { error: upErr } = await supabase.storage.from('student-documents').upload(path, file)
    if (upErr) { setError('Upload mislukt.'); setUploading(false); return }
    const { error: insErr } = await supabase.from('student_documents').insert({
      tenant_id: student.tenant_id,
      student_id: studentId,
      doc_type: docType,
      file_name: file.name,
      file_url: path,
      uploaded_by: profile!.id,
    })
    if (insErr) {
      const { error: rmErr } = await supabase.storage.from('student-documents').remove([path])
      if (rmErr) console.error('[dossier] cleanup of unsaved upload failed, orphaned object:', path, rmErr.message)
      setError('Opslaan van document mislukt.')
    } else {
      const { data: docRows, error: docsErr } = await supabase
        .from('student_documents').select('*').eq('student_id', studentId)
        .order('created_at', { ascending: false })
      if (docsErr) { console.error(docsErr); setError('Document opgeslagen, maar de lijst kon niet vernieuwd worden. Herlaad de pagina.') }
      else setDocuments(docRows ?? [])
    }
    setUploading(false)
  }

  async function deleteDocument(doc: any) {
    if (!await ask(`Document "${doc.file_name}" verwijderen?`)) return
    // Row first: if the DB delete is refused the file must stay, otherwise the
    // record would point at an object that no longer exists.
    const { error: rowErr } = await supabase.from('student_documents').delete().eq('id', doc.id)
    if (rowErr) {
      console.error(rowErr)
      setError('Document verwijderen mislukt.')
      return
    }
    const { error: fileErr } = await supabase.storage
      .from('student-documents').remove([doc.file_url])
    if (fileErr) {
      // The row is gone, so the dossier is correct; only the object leaked.
      console.error('[dossier] storage remove failed, orphaned object:', doc.file_url, fileErr.message)
    }
    setDocuments(prev => prev.filter(d => d.id !== doc.id))
  }

  if (profileLoading || loading) return <PageLoader />
  if (!profile || !STAFF_ROLES.includes(profile.role)) return null
  if (loadErr) return (
    <div className="animate-slide-up max-w-3xl">
      <button onClick={() => router.push('/dossiers')} className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-4">
        <ArrowLeft size={15} /> Terug
      </button>
      <LoadError error={loadErr} onRetry={load} retrying={loading} />
    </div>
  )

  if (!student) {
    return (
      <div className="animate-slide-up max-w-3xl">
        <button onClick={() => router.push('/dossiers')} className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-4">
          <ArrowLeft size={15} /> Terug
        </button>
        <div className="card p-8 text-center text-gray-400 text-sm">Leerling niet gevonden of geen toegang.</div>
      </div>
    )
  }

  const familyLabel = families.find(f => f.id === form.family_id)?.label
  const classMap = Object.fromEntries(classes.map((c: any) => [c.id, c]))

  return (
    <div className="animate-slide-up max-w-3xl">
      <button onClick={() => router.push('/dossiers')} className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-4 transition-colors">
        <ArrowLeft size={15} /> Dossiers
      </button>

      {/* Header */}
      <div className="flex items-center gap-3 mb-6">
        <div className="w-12 h-12 rounded-full bg-primary-100 text-primary-700 flex items-center justify-center font-semibold flex-shrink-0">
          {student.first_name?.[0]}{student.last_name?.[0]}
        </div>
        <div className="flex-1 min-w-0">
          <h1 className="font-semibold text-lg text-gray-900">{student.first_name} {student.last_name}</h1>
          <div className="flex items-center gap-3 text-xs text-gray-400">
            {student.email && (
              <a href={`mailto:${student.email}`} className="flex items-center gap-1 hover:text-primary-600 transition-colors">
                <Mail size={11} /> {student.email}
              </a>
            )}
            {!student.is_active && <span className="text-red-400">Gearchiveerd</span>}
          </div>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600 mb-4">{error}</div>
      )}

      <div className="space-y-5">

        {/* ── Contact info ── */}
        <div className="card p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold text-gray-900 flex items-center gap-2">
              <Users size={16} className="text-primary-600" /> Contactgegevens
            </h2>
            {canEditDetails && !editing && (
              <button onClick={() => setEditing(true)} className="text-xs flex items-center gap-1 text-primary-600 hover:text-primary-700 font-medium">
                <Pencil size={12} /> Bewerken
              </button>
            )}
          </div>

          {editing ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="label">Geboortedatum</label>
                  <input type="date" value={form.date_of_birth}
                    onChange={e => setForm(p => ({ ...p, date_of_birth: e.target.value }))} className="input" />
                </div>
                <div>
                  <label className="label">Geslacht</label>
                  <select value={form.gender} onChange={e => setForm(p => ({ ...p, gender: e.target.value }))} className="input">
                    <option value="">—</option>
                    <option value="m">Jongen</option>
                    <option value="f">Meisje</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="label">E-mail ouder</label>
                  <input type="email" value={form.parent_email}
                    onChange={e => setForm(p => ({ ...p, parent_email: e.target.value }))} className="input" />
                </div>
                <div>
                  <label className="label">Telefoon ouder</label>
                  <input type="tel" value={form.parent_phone}
                    onChange={e => setForm(p => ({ ...p, parent_phone: e.target.value }))} className="input" />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="label">Noodcontact — naam</label>
                  <input type="text" value={form.emergency_contact_name}
                    onChange={e => setForm(p => ({ ...p, emergency_contact_name: e.target.value }))} className="input" />
                </div>
                <div>
                  <label className="label">Noodcontact — telefoon</label>
                  <input type="tel" value={form.emergency_contact_phone}
                    onChange={e => setForm(p => ({ ...p, emergency_contact_phone: e.target.value }))} className="input" />
                </div>
              </div>

              {/* Family — admin assigns */}
              {isAdmin && (
                <div>
                  <label className="label">Familie (voor Chart-bijdrage)</label>
                  <div className="flex gap-2">
                    <select value={form.family_id}
                      onChange={e => setForm(p => ({ ...p, family_id: e.target.value }))} className="input flex-1">
                      <option value="">Geen familie</option>
                      {families.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
                    </select>
                  </div>
                  <div className="flex gap-2 mt-2">
                    <input type="text" value={newFamily} onChange={e => setNewFamily(e.target.value)}
                      placeholder="Nieuwe familie (bv. achternaam)…" className="input flex-1 text-sm" />
                    <button onClick={createFamily} disabled={!newFamily.trim()}
                      className="btn-secondary text-xs px-3 flex items-center gap-1">
                      <Plus size={12} /> Aanmaken
                    </button>
                  </div>
                </div>
              )}

              <div className="flex gap-2 pt-1">
                <button onClick={saveDetails} disabled={saving} className="btn-primary text-sm flex items-center gap-1.5">
                  {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Opslaan
                </button>
                <button
                  onClick={() => { setForm(savedForm); setError(''); setEditing(false) }}
                  className="btn-secondary text-sm flex items-center gap-1.5"
                >
                  <X size={13} /> Annuleren
                </button>
              </div>
            </div>
          ) : (
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5 text-sm">
              {[
                ['Geboortedatum', form.date_of_birth ? format(new Date(form.date_of_birth), 'd MMMM yyyy', { locale: nl }) : null],
                ['Geslacht', form.gender === 'm' ? 'Jongen' : form.gender === 'f' ? 'Meisje' : null],
                ['E-mail ouder', form.parent_email || null],
                ['Telefoon ouder', form.parent_phone || null],
                ['Noodcontact', form.emergency_contact_name
                  ? `${form.emergency_contact_name}${form.emergency_contact_phone ? ` (${form.emergency_contact_phone})` : ''}`
                  : null],
                ['Familie', familyLabel ?? null],
              ].map(([label, value]) => (
                <div key={label as string}>
                  <dt className="text-xs text-gray-400">{label}</dt>
                  <dd className="text-gray-800">
                    {label === 'E-mail ouder' && value
                      ? <a href={`mailto:${value}`} className="hover:text-primary-600 transition-colors">{value}</a>
                      : (value ?? <span className="text-gray-300">—</span>)}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>

        {/* ── Classes + exam scores ── */}
        <div className="card p-5">
          <h2 className="font-semibold text-gray-900 flex items-center gap-2 mb-4">
            <GraduationCap size={16} className="text-primary-600" /> Klassen & examenresultaten
          </h2>
          {classes.length === 0 ? (
            <p className="text-sm text-gray-400">Niet ingeschreven in een klas.</p>
          ) : (
            <div className="space-y-2">
              {classes.map((c: any) => {
                const s1 = scores.find((s: any) => s.class_id === c.id && s.semester === 1)
                const s2 = scores.find((s: any) => s.class_id === c.id && s.semester === 2)
                const fmt = (s: any) => s ? `${s.score}/${s.max_score}` : '—'
                return (
                  <div key={c.id} className="flex items-center gap-3 p-3 rounded-xl border border-border">
                    <div className="w-8 h-8 rounded-lg flex items-center justify-center text-white text-sm font-bold flex-shrink-0"
                      style={{ backgroundColor: c.color }}>
                      {c.name[0]}
                    </div>
                    <span className="flex-1 text-sm font-medium text-gray-800">{c.name}</span>
                    <span className="text-xs text-gray-500">S1: <span className="font-medium text-gray-700">{fmt(s1)}</span></span>
                    <span className="text-xs text-gray-500">S2: <span className="font-medium text-gray-700">{fmt(s2)}</span></span>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* ── Notes ── */}
        <div className="card p-5">
          <h2 className="font-semibold text-gray-900 flex items-center gap-2 mb-4">
            <MessageSquare size={16} className="text-primary-600" /> Notities
            <span className="text-xs font-normal text-gray-400">(intern, tenzij je ze deelt)</span>
          </h2>
          {canWrite && (
            <div className="mb-4">
              <div className="flex gap-2">
                <textarea
                  value={newNote}
                  onChange={e => setNewNote(e.target.value)}
                  placeholder="Notitie over gedrag, afspraken, opvolging…"
                  rows={2}
                  className="input flex-1 resize-none text-sm"
                />
                <button onClick={addNote} disabled={addingNote || !newNote.trim()}
                  className="btn-primary text-xs px-3 self-end flex items-center gap-1">
                  {addingNote ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />} Toevoegen
                </button>
              </div>
              <label className="flex items-start gap-2 mt-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={newNoteVisible}
                  onChange={e => setNewNoteVisible(e.target.checked)}
                  className="mt-0.5 accent-primary-600"
                />
                <span className="text-xs text-gray-500 leading-relaxed">
                  Delen met de leerling en de ouders
                  <span className="block text-gray-400">
                    De nota verschijnt op het startscherm van de leerling. Er zijn nog geen
                    aparte ouderlogins — wie met de login van de leerling meekijkt, leest ze mee.
                  </span>
                </span>
              </label>
            </div>
          )}
          {notes.length === 0 ? (
            <p className="text-sm text-gray-400">Nog geen notities.</p>
          ) : (
            <div className="space-y-3">
              {notes.map((n: any) => (
                <div key={n.id} className="rounded-xl border border-border p-3.5 group">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-xs font-medium text-gray-600">{n.author_name}</span>
                    <span className="text-xs text-gray-300">
                      {format(new Date(n.created_at), 'd MMM yyyy HH:mm', { locale: nl })}
                    </span>
                    {n.visible_to_student ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-primary-700 bg-primary-50 border border-primary-100 rounded-full px-2 py-0.5">
                        <Eye size={11} /> Gedeeld met het gezin
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] text-gray-400">
                        <EyeOff size={11} /> Intern
                      </span>
                    )}
                    {(n.author_id === profile.id || isAdmin) && (
                      <div className="ml-auto flex items-center gap-2 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 transition-all">
                        {/* A word, not only an eye: on a phone there is no tooltip, and a
                            faint 13px icon was all a teacher saw (Hulp run, 2026-11-01). */}
                        <button onClick={() => toggleNoteVisibility(n)}
                          className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-primary-600 transition-colors"
                          title={n.visible_to_student ? 'Terug op intern zetten' : 'Delen met de leerling en de ouders'}>
                          {n.visible_to_student ? <EyeOff size={13} /> : <Eye size={13} />}
                          {n.visible_to_student ? 'Intern zetten' : 'Delen'}
                        </button>
                        <button onClick={() => deleteNote(n.id)}
                          className="text-gray-300 hover:text-red-500 transition-colors"
                          title="Verwijderen">
                          <Trash2 size={13} />
                        </button>
                      </div>
                    )}
                  </div>
                  <p className="text-sm text-gray-800 whitespace-pre-wrap">{n.body}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ── Documents ── */}
        <div className="card p-5">
          <div className="flex items-center justify-between mb-4 gap-2 flex-wrap">
            <h2 className="font-semibold text-gray-900 flex items-center gap-2">
              <FileText size={16} className="text-primary-600" /> Documenten
            </h2>
            {canWrite && (
              <div className="flex items-center gap-2">
                <select value={docType} onChange={e => setDocType(e.target.value)} className="input text-xs py-1.5 w-auto">
                  {Object.entries(DOC_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <label className={`btn-secondary text-xs px-3 py-1.5 flex items-center gap-1 cursor-pointer ${uploading ? 'opacity-50 pointer-events-none' : ''}`}>
                  {uploading ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />} Upload
                  <input type="file" className="hidden" onChange={handleUpload} disabled={uploading} />
                </label>
              </div>
            )}
          </div>
          {documents.length === 0 ? (
            <p className="text-sm text-gray-400">Nog geen documenten.</p>
          ) : (
            <div className="space-y-2">
              {documents.map((d: any) => (
                <div key={d.id} className="flex items-center gap-3 p-3 rounded-xl border border-border group">
                  <SignedFileLink bucket="student-documents" path={d.file_url}
                    className="flex items-center gap-3 flex-1 min-w-0 hover:text-primary-700 transition-colors">
                    <FileText size={16} className="text-gray-400 flex-shrink-0" />
                    <span className="text-sm font-medium text-gray-800 truncate">{d.file_name}</span>
                  </SignedFileLink>
                  <span className="badge bg-gray-100 text-gray-500 flex-shrink-0">{DOC_TYPES[d.doc_type] ?? d.doc_type}</span>
                  <span className="text-xs text-gray-300 flex-shrink-0">
                    {format(new Date(d.created_at), 'd MMM yyyy', { locale: nl })}
                  </span>
                  {(d.uploaded_by === profile.id || isAdmin) && (
                    <button onClick={() => deleteDocument(d)}
                      className="[@media(hover:hover)]:opacity-0 group-hover:opacity-100 text-gray-400 hover:text-red-500 transition-all flex-shrink-0"
                      title="Verwijderen">
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
