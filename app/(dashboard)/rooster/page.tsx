import { redirect } from 'next/navigation'

// The weekly lesson times moved on 2026-12-02: read-only at the top of the
// Agenda, editable on each class page (components/features/classes/LessonTimes).
// Old bookmarks and Hulp links land on the Agenda.
export default function RoosterPage() {
  redirect('/agenda')
}
