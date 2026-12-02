#!/usr/bin/env node
// ============================================================
// Remove the unused `student-reports` bucket — via the Storage API
// ============================================================
// Part 2 of migration 55 (the table student_reports is dropped in SQL; a
// bucket can only be removed through the Storage API, see
// drop-avatars-bucket.mjs for why).
//
// Uploading rapport PDFs was retired on 2026-07-05; the app now generates
// rapports itself and nothing reads or writes this bucket.
//
// Safety: refuses unless the bucket is empty, and then prints only the NUMBER
// of entries, never their names (paths start with a school id and a pupil id).
//
// Usage:  node scripts/drop-student-reports-bucket.mjs          # dry run
//         node scripts/drop-student-reports-bucket.mjs --delete # removes it

import { readFileSync } from 'node:fs'

const BUCKET = 'student-reports'
const DO_IT = process.argv.includes('--delete')

const env = { ...process.env }
try {
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m && !env[m[1]]) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
} catch { /* rely on the real environment */ }

const URL = env.NEXT_PUBLIC_SUPABASE_URL
const KEY = env.SUPABASE_SERVICE_ROLE_KEY
if (!URL || !KEY) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.')
  process.exit(1)
}
const auth = { apikey: KEY, Authorization: `Bearer ${KEY}` }

const buckets = await (await fetch(`${URL}/storage/v1/bucket`, { headers: auth })).json()
const bucket = buckets.find(b => b.id === BUCKET)
if (!bucket) {
  console.log(`Bucket "${BUCKET}" does not exist — nothing to do.`)
  process.exit(0)
}
console.log(`Bucket "${BUCKET}" exists — ${bucket.public ? 'PUBLIC' : 'private'}.`)

const objects = await (await fetch(`${URL}/storage/v1/object/list/${BUCKET}`, {
  method: 'POST',
  headers: { ...auth, 'Content-Type': 'application/json' },
  body: JSON.stringify({ prefix: '', limit: 1000 }),
})).json()

if (!Array.isArray(objects)) {
  console.error('Could not list the bucket:', JSON.stringify(objects))
  process.exit(1)
}

if (objects.length > 0) {
  console.error(`\nREFUSING TO DELETE — ${objects.length} entr${objects.length === 1 ? 'y' : 'ies'} at the top level (names not shown).`)
  console.error('This bucket was believed to be unused. Find out what wrote to it before removing it.')
  process.exit(1)
}

console.log('Bucket is empty (0 objects).')

if (!DO_IT) {
  console.log('\nDry run. Re-run with --delete to remove the bucket.')
  process.exit(0)
}

const res = await fetch(`${URL}/storage/v1/bucket/${BUCKET}`, { method: 'DELETE', headers: auth })
if (!res.ok) {
  console.error(`Delete failed: ${res.status} ${await res.text()}`)
  process.exit(1)
}
console.log(`Deleted bucket "${BUCKET}".`)

const after = await (await fetch(`${URL}/storage/v1/bucket`, { headers: auth })).json()
console.log('Remaining buckets:',
  after.map(b => `${b.id}${b.public ? ' (PUBLIC)' : ''}`).join(', '))
