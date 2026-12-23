'use client'

import { markLabel, type RapportMode } from '@/lib/rapport-marks'

// Printable rapport (report card). Bilingual Arabic-RTL + Dutch, matching the
// De Kroon template. Rendering approach: HTML + browser print (Ctrl+P / the print
// button) — the browser shapes Arabic natively. Layout verified against the
// mosque's real rapport PDF (2026-07-05).
//
// Direction: the document is RTL, so every value a user typed carries dir="auto"
// (direction from its own first letter). Without it, Dutch text in the RTL
// context loses its edge characters: "Fatima A." printed as ".Fatima A" and
// "2140 Borgerhout" as "Borgerhout 2140". Arabic values stay RTL. The comment
// cell gets the same effect from unicode-bidi:plaintext.

export interface RapportDocLine {
  subjectNl: string
  result: number | null
  comment: string
  mark?: string | null         // mark mode only (lib/rapport-marks)
  s1?: SemesterResult          // kind 'eind' only
  s2?: SemesterResult
}
interface SemesterResult { result: number | null; mark: string | null }

// Rapport dagelijks werk (migration 58): per subject its lesdoelen, each with a
// mark and an optional extra comment, then the subject's general comment.
export interface RapportDocGoalSubject {
  subjectNl: string
  comment: string
  goals: { text: string; mark: string | null; comment: string }[]
}

export interface RapportDocProps {
  /** Printed at the top, so a concept on paper is never taken for the real one. */
  draft?: boolean
  schoolName: string
  schoolLines: string[]        // address / city / email lines under the name
  logoUrl?: string | null
  logoBg?: string | null       // 'dark': a light logo on a dark plate (mig 54)
  studentName: string
  level?: string
  schoolYearName: string
  semester: 1 | 2
  mode?: RapportMode           // what the result cell shows; default 'score'
  lines: RapportDocLine[]
  kind?: 'cijfer' | 'doelen' | 'eind'   // default 'cijfer'
  goalSubjects?: RapportDocGoalSubject[]   // kind 'doelen' only
}

// Known subjects → Arabic label, printed above the Dutch name. Anything else
// prints the Dutch name only. Keys are in the form subjectKey() produces, so
// "Qur'an", "Qur’an", "QURAN " and "Koran" all find the same label.
const ARABIC_SUBJECT: Record<string, string> = {
  arabisch: 'اللغة العربية', arabic: 'اللغة العربية', arabe: 'اللغة العربية',
  islam: 'التربية الإسلامية', islamitischeopvoeding: 'التربية الإسلامية', islamonderwijs: 'التربية الإسلامية',
  koran: 'القرآن الكريم', quran: 'القرآن الكريم', qoran: 'القرآن الكريم', qoraan: 'القرآن الكريم', kuran: 'القرآن الكريم',
  tajwid: 'التجويد', tajweed: 'التجويد', tadjwid: 'التجويد',
  fiqh: 'الفقه', fikh: 'الفقه', fiqah: 'الفقه',
  sira: 'السيرة النبوية', sirah: 'السيرة النبوية', seerah: 'السيرة النبوية', siera: 'السيرة النبوية',
  aqida: 'العقيدة', aqidah: 'العقيدة', aqeedah: 'العقيدة', akida: 'العقيدة', aqiedah: 'العقيدة',
  hadith: 'الحديث', hadieth: 'الحديث', hadiet: 'الحديث',
  akhlaq: 'الأخلاق', akhlaaq: 'الأخلاق', achlaq: 'الأخلاق', akhlak: 'الأخلاق',
  tahfiz: 'الحفظ', tahfidh: 'الحفظ', hifz: 'الحفظ', hifdh: 'الحفظ', hifd: 'الحفظ',
}
/** Lower-case, no accents, no apostrophes/hyphens/spaces: "Qur’an " → "quran". */
export function subjectKey(nl: string): string {
  return nl.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '')
}
export function arabicFor(nl: string): string | null {
  return ARABIC_SUBJECT[subjectKey(nl)] ?? null
}

function fmtResult(n: number | null): string {
  if (n === null || n === undefined || Number.isNaN(n)) return ''
  return `${Math.round(n * 10) / 10}%`
}

function ResultCell({ mode, result, mark, className = '' }: { mode: RapportMode; result: number | null; mark?: string | null; className?: string }) {
  if (mode !== 'mark') return <td className={`rp-result ${className}`}>{fmtResult(result) || (className ? '–' : '')}</td>
  // The gradebook score is never printed in mark mode.
  const m = markLabel(mark)
  return <td className={`rp-result rp-mark ${className}`}>{m ? <><div className="rp-ar">{m.ar}</div><div>{m.nl}</div></> : className ? '–' : null}</td>
}

export default function RapportDocument({
  draft, schoolName, schoolLines, logoUrl, logoBg, studentName, level, schoolYearName, semester, mode = 'score', lines,
  kind = 'cijfer', goalSubjects = [],
}: RapportDocProps) {
  return (
    <>
      {/* Printing happens on /afdrukken/rapporten, outside the dashboard layout.
          Printing from inside it clipped the card to the scrolling <main>: the
          third subject and the signatures never reached the paper. */}
      <style>{`
        .rapport-doc {
          --ink:#1f2937; --muted:#6b7280; --line:#d1d5db;
          --subject-bg:#faedcf; --subject-ink:#3f7a3a;
          --result-bg:#e7f0e0; --comment-bg:#eef4ea; --brand:#e8a13a;
          background:#fff; color:var(--ink);
          font-family:"Segoe UI","Noto Naskh Arabic","Amiri",Tahoma,sans-serif;
          direction:rtl; width:210mm; max-width:100%; margin:0 auto; padding:14mm;
          box-sizing:border-box;
        }
        .rapport-doc *{ box-sizing:border-box; }
        .rapport-doc .rp-head{ display:flex; justify-content:space-between; align-items:flex-start; gap:16px; }
        .rapport-doc .rp-brand{ display:flex; align-items:center; gap:8px; }
        .rapport-doc .rp-logo-txt{ font-weight:800; font-size:24px; letter-spacing:.5px; color:var(--brand); font-family:"Segoe UI",sans-serif; }
        .rapport-doc .rp-logo-img{ display:block; width:auto; height:auto; max-height:56px; max-width:70mm; }
        .rapport-doc .rp-logo-dark{ background:#1f2937; padding:6px 10px; border-radius:6px; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
        .rapport-doc .rp-school{ text-align:left; font-size:13px; line-height:1.7; }
        .rapport-doc .rp-school .rp-name{ font-size:15px; font-weight:700; }
        .rapport-doc .rp-draft{ border:2px solid #b45309; color:#b45309; font-weight:700; text-align:center; font-size:13px; padding:4px; margin-bottom:10px; }
        .rapport-doc hr.rp-rule{ border:0; border-top:2px solid var(--ink); margin:10px 0 0; }
        .rapport-doc .rp-meta{ display:grid; grid-template-columns:repeat(4,1fr); gap:8px; margin:14px 0 20px; text-align:center; font-size:13px; }
        .rapport-doc .rp-lab{ color:var(--muted); font-size:12px; }
        .rapport-doc .rp-val{ font-weight:700; margin-top:4px; min-height:20px; border-bottom:1px solid var(--line); padding-bottom:4px; }
        .rapport-doc table{ width:100%; border-collapse:separate; border-spacing:0 8px; }
        .rapport-doc thead th{ background:#f3f4f6; padding:9px 12px; font-size:13px; font-weight:700; }
        .rapport-doc thead th .rp-nl{ display:block; color:var(--muted); font-weight:600; font-size:12px; }
        .rapport-doc td{ padding:12px; vertical-align:middle; }
        .rapport-doc .rp-subject{ background:var(--subject-bg); width:26%; text-align:center; border-radius:6px; }
        .rapport-doc .rp-subject .rp-ar{ color:var(--subject-ink); font-weight:800; font-size:16px; }
        .rapport-doc .rp-subject .rp-nl2{ color:var(--subject-ink); font-weight:700; font-size:13px; }
        .rapport-doc .rp-result{ background:var(--result-bg); width:16%; text-align:center; font-size:20px; font-weight:800; border-radius:6px; }
        .rapport-doc .rp-result.rp-mark{ font-size:14px; line-height:1.3; }
        .rapport-doc .rp-result.rp-mark .rp-ar{ font-size:16px; }
        .rapport-doc .rp-year .rp-subject{ width:22%; }
        .rapport-doc .rp-year .rp-result{ width:14%; }
        .rapport-doc .rp-year .rp-sem{ font-size:16px; font-weight:600; background:#f3f6f0; }
        .rapport-doc .rp-year .rp-sem.rp-mark{ font-size:12.5px; }
        .rapport-doc .rp-year-note{ margin:4px 2px 0; font-size:11.5px; color:var(--muted); }
        .rapport-doc .rp-comment{ background:var(--comment-bg); text-align:start; unicode-bidi:plaintext; border-radius:6px; font-size:13px; color:#374151; min-height:44px; }
        .rapport-doc .rp-goal-subject{ margin:4px 0 16px; }
        .rapport-doc .rp-goal-subject .rp-subject{ display:inline-block; width:auto; min-width:26%; padding:8px 18px; }
        .rapport-doc .rp-goals th{ font-size:12px; }
        .rapport-doc .rp-goals td{ padding:7px 10px; font-size:12.5px; }
        .rapport-doc .rp-goal-text{ background:#f7f8f5; border-radius:6px; text-align:start; unicode-bidi:plaintext; width:44%; }
        .rapport-doc .rp-goal-mark{ background:var(--result-bg); border-radius:6px; text-align:center; width:15%; font-weight:700; line-height:1.25; }
        .rapport-doc .rp-goal-mark .rp-ar{ font-size:14px; }
        .rapport-doc .rp-goal-general{ margin-top:2px; }
        .rapport-doc .rp-goal-general .rp-lab{ margin:0 2px 4px; }
        .rapport-doc .rp-goal-general .rp-comment{ padding:10px 12px; }
        .rapport-doc .rp-signs{ display:grid; grid-template-columns:repeat(3,1fr); gap:20px; margin-top:56px; text-align:center; font-size:13px; color:var(--muted); }
        .rapport-doc .rp-signs .rp-slot{ border-top:1px solid var(--ink); padding-top:8px; }
        .rapport-doc .rp-signs small, .rapport-doc .rp-school small{ color:var(--muted); }

        /* Paper. Colours without the browser's "background graphics" setting (a phone has
           none), and the 14mm edge on EVERY sheet: a long rapport's second page started
           3mm from the paper edge, where many printers cannot print. */
        @media print {
          .rapport-doc, .rapport-doc *{ -webkit-print-color-adjust:exact; print-color-adjust:exact; }
          .rapport-doc{ -webkit-box-decoration-break:clone; box-decoration-break:clone; }
          .rapport-doc tr, .rapport-doc .rp-goal-general, .rapport-doc .rp-signs{ break-inside:avoid; }
          .rapport-doc .rp-goal-subject > .rp-subject{ break-after:avoid; }
        }

        /* Phone screens. The A4 sheet (14mm padding, four meta columns) is wider
           than a phone; because the document is RTL, the extra width spilled off
           the LEFT edge, where no horizontal scroll can reach: the school address
           and the start of every comment were cut off. Screen only, so paper
           (also printed from a phone) keeps the A4 layout. */
        @media screen and (max-width: 640px) {
          .rapport-doc{ padding:14px 12px; }
          .rapport-doc .rp-head{ flex-wrap:wrap; gap:6px 16px; }
          .rapport-doc .rp-school{ font-size:12px; line-height:1.5; }
          .rapport-doc .rp-meta{ grid-template-columns:1fr 1fr; gap:10px 12px; margin:12px 0 14px; }
          .rapport-doc .rp-meta > div:last-child{ grid-column:span 2; }
          /* Typed text may break inside a word (a long link); marks and headers never. */
          .rapport-doc .rp-comment, .rapport-doc .rp-goal-text, .rapport-doc .rp-school{ overflow-wrap:anywhere; }
          .rapport-doc .rp-result.rp-mark, .rapport-doc .rp-goal-mark{ padding:8px 4px; }
          .rapport-doc thead th{ padding:8px 6px; font-size:12px; }
          .rapport-doc thead th .rp-nl{ font-size:11px; }
          .rapport-doc td{ padding:8px; }
          .rapport-doc .rp-subject{ width:30%; }
          .rapport-doc .rp-subject .rp-ar{ font-size:15px; }
          .rapport-doc .rp-subject .rp-nl2{ font-size:12px; }
          .rapport-doc .rp-result{ width:20%; font-size:16px; }
          .rapport-doc .rp-result.rp-mark{ font-size:12px; }
          .rapport-doc .rp-result.rp-mark .rp-ar{ font-size:14px; }
          .rapport-doc .rp-goals td{ padding:6px; font-size:12px; }
          .rapport-doc .rp-goal-text{ width:40%; }
          .rapport-doc .rp-goal-mark{ width:22%; }
          .rapport-doc .rp-goal-mark .rp-ar{ font-size:13px; }
          /* Five columns do not fit: the comment goes under its subject. */
          .rapport-doc .rp-year, .rapport-doc .rp-year thead, .rapport-doc .rp-year tbody{ display:block; }
          .rapport-doc .rp-year tr{ display:grid; grid-template-columns:1.35fr 1fr 1fr 1.1fr; gap:4px; margin-bottom:12px; }
          .rapport-doc .rp-year .rp-subject, .rapport-doc .rp-year .rp-result{ width:auto; display:flex; flex-direction:column; align-items:center; justify-content:center; padding:8px 3px; }
          .rapport-doc .rp-year th{ padding:8px 2px; font-size:12px; }
          .rapport-doc .rp-year th .rp-nl{ font-size:9.5px; }
          .rapport-doc .rp-year .rp-comment{ grid-column:1 / -1; min-height:0; }
          .rapport-doc .rp-year .rp-comment:empty, .rapport-doc .rp-year .rp-year-comment{ display:none; }
          .rapport-doc .rp-year .rp-sem{ font-size:14px; }
          .rapport-doc .rp-year .rp-sem.rp-mark, .rapport-doc .rp-year .rp-result.rp-mark{ font-size:11px; }
          .rapport-doc .rp-signs{ gap:10px; margin-top:36px; font-size:12px; }
        }
      `}</style>

      <div className="rapport-doc">
        {draft && <div className="rp-draft">CONCEPT: nog niet gepubliceerd</div>}
        <div className="rp-head">
          <div className="rp-brand">
            {logoUrl
              // eslint-disable-next-line @next/next/no-img-element -- tenant logos live on arbitrary hosts; next/image would need every host whitelisted
              ? <span className={logoBg === 'dark' ? 'rp-logo-dark' : undefined}><img src={logoUrl} alt="" className="rp-logo-img" /></span>
              : <span className="rp-logo-txt" dir="auto">{schoolName}</span>}
          </div>
          <div className="rp-school">
            <div className="rp-name" dir="auto">{schoolName}</div>
            {schoolLines.filter(Boolean).map((l, i) => <div key={i} dir="auto">{l}</div>)}
          </div>
        </div>
        <hr className="rp-rule" />

        <div className="rp-meta">
          <div>
            <div className="rp-lab">العام الدراسيّ / Schooljaar</div>
            <div className="rp-val"><span dir="ltr">{schoolYearName}</span><br /><small>{kind === 'doelen'
              ? <>تقرير العمل اليومي {semester} / Rapport dagelijks werk {semester}</>
              : kind === 'eind' ? <>التقرير النهائي / Eindrapport</>
              : <>تقرير الفصل {semester} / Rapport semester {semester}</>}</small></div>
          </div>
          <div>
            <div className="rp-lab">المستوى / Niveau</div>
            <div className="rp-val" dir="auto">{level || ' '}</div>
          </div>
          <div>
            <div className="rp-lab">اسم الطالب(ة) / Naam leerling</div>
            <div className="rp-val" dir="auto" style={{ gridColumn: 'span 2' }}>{studentName}</div>
          </div>
        </div>

        {kind === 'doelen' ? goalSubjects.map((sub, i) => {
          const ar = arabicFor(sub.subjectNl)
          return (
            <div key={i} className="rp-goal-subject">
              <div className="rp-subject">
                {ar && <div className="rp-ar">{ar}</div>}
                <div className="rp-nl2" dir="auto">{sub.subjectNl}</div>
              </div>
              <table className="rp-goals">
                <thead>
                  <tr>
                    <th>الأهداف التعليمية<span className="rp-nl">Lesdoel</span></th>
                    <th>التقييم<span className="rp-nl">Beoordeling</span></th>
                    <th>ملاحظات إضافية<span className="rp-nl">Extra commentaar leerkracht</span></th>
                  </tr>
                </thead>
                <tbody>
                  {sub.goals.map((g, j) => {
                    const m = markLabel(g.mark)
                    return (
                      <tr key={j}>
                        <td className="rp-goal-text">{g.text}</td>
                        <td className="rp-goal-mark">{m ? <><div className="rp-ar">{m.ar}</div><div>{m.nl}</div></> : null}</td>
                        <td className="rp-comment">{g.comment}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              <div className="rp-goal-general">
                <div className="rp-lab">ملاحظات المعلّم(ة) / Commentaar vakleerkracht</div>
                <div className="rp-comment">{sub.comment}</div>
              </div>
            </div>
          )
        }) : kind === 'eind' ? (
        <>
        <table className="rp-year">
          <thead>
            <tr>
              <th>الموضوع<span className="rp-nl">Vak</span></th>
              <th>الفصل 1<span className="rp-nl">Semester 1</span></th>
              <th>الفصل 2<span className="rp-nl">Semester 2</span></th>
              <th>النتيجة النهائية<span className="rp-nl">Eindresultaat</span></th>
              <th className="rp-year-comment">ملاحظات المعلّم(ة)<span className="rp-nl">Commentaar vakleerkracht</span></th>
            </tr>
          </thead>
          <tbody>
            {lines.map((ln, i) => {
              const ar = arabicFor(ln.subjectNl)
              return (
                <tr key={i}>
                  <td className="rp-subject">
                    {ar && <div className="rp-ar">{ar}</div>}
                    <div className="rp-nl2" dir="auto">{ln.subjectNl}</div>
                  </td>
                  <ResultCell mode={mode} result={ln.s1?.result ?? null} mark={ln.s1?.mark} className="rp-sem" />
                  <ResultCell mode={mode} result={ln.s2?.result ?? null} mark={ln.s2?.mark} className="rp-sem" />
                  <ResultCell mode={mode} result={ln.result} mark={ln.mark} />
                  <td className="rp-comment">{ln.comment}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {mode === 'score' && (
          <p className="rp-year-note" dir="ltr">
            Eindresultaat = gemiddelde van semester 1 en semester 2.
            {lines.some(ln => ln.result !== null && ((ln.s1?.result ?? null) === null) !== ((ln.s2?.result ?? null) === null)) &&
              ' Een vak met een resultaat in maar één semester krijgt dat resultaat.'}
          </p>
        )}
        </>
        ) : (
        <table>
          <thead>
            <tr>
              <th>الموضوع<span className="rp-nl">Vak</span></th>
              <th>النتائج<span className="rp-nl">Resultaat</span></th>
              <th>ملاحظات المعلّم(ة)<span className="rp-nl">Commentaar vakleerkracht</span></th>
            </tr>
          </thead>
          <tbody>
            {lines.map((ln, i) => {
              const ar = arabicFor(ln.subjectNl)
              return (
                <tr key={i}>
                  <td className="rp-subject">
                    {ar && <div className="rp-ar">{ar}</div>}
                    <div className="rp-nl2" dir="auto">{ln.subjectNl}</div>
                  </td>
                  <ResultCell mode={mode} result={ln.result} mark={ln.mark} />
                  <td className="rp-comment">{ln.comment}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        )}

        <div className="rp-signs">
          <div className="rp-slot">إمضاء منسّق التّعليم<br /><small>Handtekening coördinator</small></div>
          <div className="rp-slot">إمضاء المعلم(ون)<br /><small>Handtekening leerkracht</small></div>
          <div className="rp-slot">إمضاء وليّ الأمر<br /><small>Handtekening ouder</small></div>
        </div>
      </div>
    </>
  )
}
