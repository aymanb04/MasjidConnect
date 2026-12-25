#!/usr/bin/env bash
# Tenant-wall test bench: build the schema in an EMPTY local Postgres, seed two
# fake schools, then prove the wall (migration 46) holds and breaks nothing.
#
#   Local (podman/docker):
#     podman run -d --name mc-rls-bench -e POSTGRES_PASSWORD=bench postgres:17
#     PSQL="podman exec -i mc-rls-bench psql -U postgres" bash scripts/rls-bench/run.sh
#   CI: see .github/workflows/ci.yml (job rls-bench).
#
# NEVER point PSQL at the real Supabase project: this creates and drops
# tables' policies freely. It refuses to run if any tenant already exists.
set -uo pipefail
cd "$(dirname "$0")/../.."
PSQL=${PSQL:-psql}
q()  { { echo "SET client_min_messages = warning;"; cat; } | $PSQL -q -tA -v ON_ERROR_STOP=1 "$@"; }

case "${PSQL} ${PGHOST:-}" in *supabase*|*pooler*) echo "REFUSING: that looks like a Supabase host. The bench only runs on a throwaway local Postgres."; exit 2;; esac
existing=$(echo "SELECT to_regclass('public.tenants') IS NOT NULL AND EXISTS (SELECT 1 FROM public.tenants)" | q 2>/dev/null || echo f)
if [ "$existing" = "t" ]; then echo "REFUSING: this database already has tenants. The bench only runs on an empty database."; exit 2; fi

echo "── build schema"; bash scripts/rls-bench/load.sh || exit 1
echo "── seed";   q < scripts/rls-bench/10_seed.sql >/dev/null || exit 1
q < scripts/rls-bench/20_tests.sql >/dev/null || exit 1

echo "── with the wall (and the 47 audit triggers)";    echo "SELECT bench.census('wall');   SELECT bench.attack('wall');"   | q >/dev/null || exit 1
# 48 (and anything later) first: the "nowall" census below must run on the
# original permissive policies, so it also proves 48 changed no outcome.
# Compared: tables that existed before 48 (later migrations add tables, e.g. 57's
# oudercontact_skips). Left out: the booking policies 57 rewrites on purpose
# (rls-bench 50_oudercontact.sql tests those instead).
snap="SELECT md5(string_agg(tablename||policyname||permissive||cmd||roles::text||coalesce(qual,'')||coalesce(with_check,''), '|' ORDER BY tablename, policyname)) FROM pg_policies WHERE schemaname='public' AND tablename IN (SELECT tablename FROM bench_meta.pre48_policies) AND NOT (tablename = 'oudercontact_bookings' AND policyname IN ('teacher_read_slot_bookings','student_manage_own_booking','teacher_manage_slot_bookings'))"
# 66 adds read policies to two of those tables: newest first, so it goes before
# 48. The loop below applies it again.
q < supabase/66_rollback.sql >/dev/null || { echo "FAIL  66_rollback.sql"; exit 1; }
q < supabase/48_rollback.sql >/dev/null || { echo "FAIL  48_rollback.sql"; exit 1; }
# The pre-48 policies of the tables that still exist (55 and 56 drop tables).
pre48=$(echo "SELECT md5(string_agg(sig, '|' ORDER BY tablename, policyname)) FROM bench_meta.pre48_policies WHERE to_regclass('public.' || quote_ident(tablename)) IS NOT NULL AND NOT (tablename = 'oudercontact_bookings' AND policyname IN ('teacher_read_slot_bookings','student_manage_own_booking','teacher_manage_slot_bookings'))" | q)
[ -n "$pre48" ] && [ "$(echo "$snap" | q)" = "$pre48" ] || { echo "FAIL  48_rollback.sql does not restore the policies load.sh recorded before 48"; exit 1; }
echo "── 48_rollback restores the exact pre-48 policies: ok"
if q < supabase/46_rollback.sql >/dev/null 2>&1; then echo "FAIL  46_rollback.sql ran while 47 is installed (its guard should refuse)"; exit 1; fi
echo "── 46_rollback refuses while 47 is installed: ok"
q < supabase/47_rollback.sql >/dev/null || { echo "FAIL  47_rollback.sql"; exit 1; }
q < supabase/46_rollback.sql >/dev/null || { echo "FAIL  46_rollback.sql"; exit 1; }
left=$(echo "SELECT count(*) FROM pg_policies WHERE policyname = 'tenant_wall'" | q)
echo "── rollback left $left walls (expect 0)"
echo "── without the wall (46 and 47 rolled back)"; echo "SELECT bench.census('nowall'); SELECT bench.attack('nowall');" | q >/dev/null || exit 1
( echo "SET check_function_bodies = off;"; cat supabase/46_tenant_wall.sql ) | q >/dev/null || { echo "FAIL  re-applying 46"; exit 1; }
( echo "SET check_function_bodies = off;"; cat supabase/47_grade_audit_log.sql ) | q >/dev/null || { echo "FAIL  re-applying 47"; exit 1; }
# Re-applying 46+47 must land exactly on the pre-48 policies; then 48 again.
[ "$(echo "$snap" | q)" = "$pre48" ] || { echo "FAIL  re-applying 46+47 does not reproduce the pre-48 policies"; exit 1; }
for f in $(ls supabase/[0-9]*_*.sql | grep -v -E 'rollback|dryrun' | sort -t/ -k2 -n); do
  n=$(basename "$f" | cut -d_ -f1); [ "$n" -ge 48 ] 2>/dev/null || continue
  ( echo "SET check_function_bodies = off;"; cat "$f" ) | q >/dev/null || { echo "FAIL  re-applying $f"; exit 1; }
done
echo "── audit log"
audit=$(q < scripts/rls-bench/40_audit.sql) || { echo "FAIL  40_audit.sql"; exit 1; }
echo "$audit"
walls=$(echo "SELECT count(*) FROM pg_policies WHERE policyname = 'tenant_wall' AND permissive = 'RESTRICTIVE'" | q)
tables=$(echo "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'" | q)
echo "── signup trigger (49)"
# 49_rollback.sql is spliced in at the marker so the file can prove it would
# catch the old (migration 26) behaviour.
signup=$( { sed '/@@ROLLBACK_49@@/,$d' scripts/rls-bench/45_signup.sql
            cat supabase/49_rollback.sql
            sed -n '/@@ROLLBACK_49@@/,$p' scripts/rls-bench/45_signup.sql; } | q ) || { echo "FAIL  45_signup.sql"; exit 1; }
echo "$signup"
echo "── inactive users + erasure guard (50)"
guards=$( { sed '/@@ROLLBACK_50@@/,$d' scripts/rls-bench/46_guards.sql
            cat supabase/50_rollback.sql
            sed -n '/@@ROLLBACK_50@@/,$p' scripts/rls-bench/46_guards.sql; } | q ) || { echo "FAIL  46_guards.sql"; exit 1; }
echo "$guards"
# 50 must change nothing for ACTIVE people: full census with and without it.
echo "SELECT bench.census('with50')" | q >/dev/null || exit 1
q < supabase/50_rollback.sql >/dev/null || { echo "FAIL  50_rollback.sql"; exit 1; }
echo "SELECT bench.census('without50')" | q >/dev/null || exit 1
( echo "SET check_function_bodies = off;"; cat supabase/50_inactive_and_erased_guards.sql ) | q >/dev/null || { echo "FAIL  re-applying 50"; exit 1; }
changed50=$(echo "SELECT count(*) FROM bench.results a JOIN bench.results b ON a.label='with50' AND b.label='without50' AND (a.who,a.tbl,a.metric)=(b.who,b.tbl,b.metric) WHERE a.value IS DISTINCT FROM b.value" | q)
echo "── 50 changes $changed50 own-school outcomes for active people (expect 0)"
echo "── contact lookup (51)"
contacts=$( { sed '/@@ROLLBACK_51@@/,$d' scripts/rls-bench/47_contact_lookup.sql
              cat supabase/51_rollback.sql
              sed -n '/@@ROLLBACK_51@@/,$p' scripts/rls-bench/47_contact_lookup.sql; } | q ) || { echo "FAIL  47_contact_lookup.sql"; exit 1; }
echo "$contacts"
# The app's column list (lib/profile-contacts.ts) must be every profiles column except email + phone.
appcols=$(sed -n "/^export const PROFILE_COLUMNS/,/'$/p" lib/profile-contacts.ts | grep -o "'[^']*'" | tr -d "'")
colcheck=$(echo "SELECT CASE WHEN (SELECT string_agg(c, ',' ORDER BY c) FROM unnest(string_to_array(replace('$appcols', ' ', ''), ',')) c)
                     = (SELECT string_agg(column_name, ',' ORDER BY column_name) FROM information_schema.columns
                         WHERE table_schema='public' AND table_name='profiles' AND column_name NOT IN ('email','phone'))
                THEN 'PASS  app PROFILE_COLUMNS = every profiles column except email + phone'
                ELSE 'FAIL  app PROFILE_COLUMNS and the profiles table differ' END" | q)
echo "$colcheck"
echo "── contact columns (52)"
columns=$( { sed '/@@ROLLBACK_52@@/,$d' scripts/rls-bench/48_contact_columns.sql
             cat supabase/52_rollback.sql
             sed -n '/@@ROLLBACK_52@@/,$p' scripts/rls-bench/48_contact_columns.sql; } | q ) || { echo "FAIL  48_contact_columns.sql"; exit 1; }
echo "$columns"
# 52 must change nothing else: full own-school census with and without it.
echo "SELECT bench.census('with52')" | q >/dev/null || exit 1
q < supabase/52_rollback.sql >/dev/null || { echo "FAIL  52_rollback.sql"; exit 1; }
echo "SELECT bench.census('without52')" | q >/dev/null || exit 1
( echo "SET check_function_bodies = off;"; cat supabase/52_profile_contact_columns.sql ) | q >/dev/null || { echo "FAIL  re-applying 52"; exit 1; }
changed52=$(echo "SELECT count(*) FROM bench.results a JOIN bench.results b ON a.label='with52' AND b.label='without52' AND (a.who,a.tbl,a.metric)=(b.who,b.tbl,b.metric) WHERE a.value IS DISTINCT FROM b.value" | q)
echo "── 52 changes $changed52 own-school outcomes (expect 0)"
echo "── rapport marks (53)"
marks=$(q < scripts/rls-bench/49_rapport_marks.sql) || { echo "FAIL  49_rapport_marks.sql"; exit 1; }
echo "$marks"
# 53 must change nothing else, and its rollback must load: census with and without it.
echo "SELECT bench.census('with53')" | q >/dev/null || exit 1
q < supabase/53_rollback.sql >/dev/null || { echo "FAIL  53_rollback.sql"; exit 1; }
echo "SELECT bench.census('without53')" | q >/dev/null || exit 1
( echo "SET check_function_bodies = off;"; cat supabase/53_rapport_marks.sql ) | q >/dev/null || { echo "FAIL  re-applying 53"; exit 1; }
changed53=$(echo "SELECT count(*) FROM bench.results a JOIN bench.results b ON a.label='with53' AND b.label='without53' AND (a.who,a.tbl,a.metric)=(b.who,b.tbl,b.metric) WHERE a.value IS DISTINCT FROM b.value" | q)
echo "── 53 changes $changed53 own-school outcomes (expect 0)"
# 54 (logo background) is a column only: census with and without it, rollback must load.
echo "SELECT bench.census('with54')" | q >/dev/null || exit 1
q < supabase/54_rollback.sql >/dev/null || { echo "FAIL  54_rollback.sql"; exit 1; }
echo "SELECT bench.census('without54')" | q >/dev/null || exit 1
( echo "SET check_function_bodies = off;"; cat supabase/54_tenant_logo_bg.sql ) | q >/dev/null || { echo "FAIL  re-applying 54"; exit 1; }
changed54=$(echo "SELECT count(*) FROM bench.results a JOIN bench.results b ON a.label='with54' AND b.label='without54' AND (a.who,a.tbl,a.metric)=(b.who,b.tbl,b.metric) WHERE a.value IS DISTINCT FROM b.value" | q)
echo "── 54 changes $changed54 own-school outcomes (expect 0)"
# 55 drops student_reports, but only when it is empty. Prove the guard bites:
# recreate the table (55_rollback), put one row in, and 55 must refuse.
guard55=$( { cat supabase/55_rollback.sql
             echo "INSERT INTO student_reports (tenant_id, student_id, class_id, school_year_id, uploaded_by, semester, file_name, file_url)
                   SELECT c.tenant_id, cs.student_id, c.id, c.school_year_id, cs.student_id, 1, 'r.pdf', 'x/r.pdf'
                     FROM classes c JOIN class_students cs ON cs.class_id = c.id LIMIT 1;"; } | q 2>&1 >/dev/null; \
           ( echo "SET check_function_bodies = off;"; cat supabase/55_drop_student_reports.sql ) | q 2>&1 >/dev/null )
if echo "$guard55" | grep -q "student_reports is not empty"; then echo "PASS  55 refuses to drop student_reports while it holds a row"; ok55=1
else echo "FAIL  55 dropped (or failed differently) with a row present: $guard55"; ok55=0; fi
q <<'SQL' >/dev/null || { echo "FAIL  cleaning up after the 55 guard probe"; exit 1; }
DELETE FROM student_reports;
SQL
( echo "SET check_function_bodies = off;"; cat supabase/55_drop_student_reports.sql ) | q >/dev/null || { echo "FAIL  55 on an empty table"; exit 1; }
gone55=$(echo "SELECT to_regclass('public.student_reports') IS NULL" | q)
[ "$gone55" = "t" ] && echo "PASS  55 drops the empty table" || { echo "FAIL  student_reports still there"; ok55=0; }
echo "── attendance of a colleague (66)"
coll=$(q < scripts/rls-bench/59_attendance_colleague.sql) || { echo "FAIL  59_attendance_colleague.sql"; exit 1; }
echo "$coll"
q < supabase/66_rollback.sql >/dev/null || { echo "FAIL  66_rollback.sql"; exit 1; }
gone66=$(echo "SELECT to_regprocedure('public.my_class_attendance_session_ids()') IS NULL AND NOT EXISTS (SELECT 1 FROM pg_policy WHERE polname LIKE 'teacher_read_class_attendance%')" | q)
( echo "SET check_function_bodies = off;"; cat supabase/66_attendance_read_colleague.sql ) | q >/dev/null || { echo "FAIL  re-applying 66"; exit 1; }
[ "$gone66" = "t" ] && echo "PASS  66_rollback removes both policies and the lookup" || echo "FAIL  66_rollback leaves something behind"
echo "── oudercontact (57)"
ouder=$(q < scripts/rls-bench/50_oudercontact.sql) || { echo "FAIL  50_oudercontact.sql"; exit 1; }
echo "$ouder"
# 56 keeps lidgeld and removes chart + lonen. Roll back, put a chart payment
# and pay rows in, re-apply: lidgeld rows must survive, the rest must be gone.
before56=$(echo "SELECT count(*) FROM fee_payments WHERE fee_type = 'membership'" | q)
q < supabase/56_rollback.sql >/dev/null || { echo "FAIL  56_rollback.sql"; exit 1; }
q <<'SQL' >/dev/null || { echo "FAIL  seeding chart/pay rows for the 56 probe"; exit 1; }
INSERT INTO fee_payments (tenant_id, school_year_id, fee_type, amount, family_id)
  SELECT f.tenant_id, y.id, 'chart', 30, f.id FROM families f JOIN school_years y ON y.tenant_id = f.tenant_id LIMIT 1;
INSERT INTO staff_pay (staff_id, tenant_id, hourly_rate)
  SELECT id, tenant_id, 15 FROM profiles WHERE role = 'teacher' LIMIT 1;
SQL
( echo "SET check_function_bodies = off;"; cat supabase/56_payments_lidgeld_only.sql ) | q >/dev/null || { echo "FAIL  re-applying 56"; exit 1; }
after56=$(echo "SELECT count(*) FROM fee_payments WHERE fee_type = 'membership'" | q)
chart56=$(echo "SELECT (SELECT count(*) FROM fee_payments WHERE family_id IS NOT NULL) || '/' || (to_regclass('public.staff_pay') IS NULL)::text || '/' || (to_regclass('public.payroll_entries') IS NULL)::text" | q)
if [ "$before56" = "$after56" ] && [ "$before56" -gt 0 ] && [ "$chart56" = "0/true/true" ]; then
  echo "PASS  56 keeps all $after56 lidgeld payments, removes chart payments and both pay tables"; ok56=1
else echo "FAIL  56: lidgeld $before56 -> $after56, chart/staff_pay gone/payroll gone = $chart56"; ok56=0; fi
echo "── lesdoelen (58)"
doelen=$(q < scripts/rls-bench/51_lesdoelen.sql) || { echo "FAIL  51_lesdoelen.sql"; exit 1; }
echo "$doelen"
# 58_rollback must load and keep every score rapport; then 58 goes back on.
cards58=$(echo "SELECT count(*) FROM rapport_cards WHERE kind = 'cijfer'" | q)
q < supabase/58_rollback.sql >/dev/null || { echo "FAIL  58_rollback.sql"; exit 1; }
after58=$(echo "SELECT count(*) || '/' || (to_regclass('public.rapport_goals') IS NULL)::text FROM rapport_cards" | q)
( echo "SET check_function_bodies = off;"; cat supabase/58_rapport_lesdoelen.sql ) | q >/dev/null || { echo "FAIL  re-applying 58"; exit 1; }
if [ "$after58" = "$cards58/true" ]; then echo "PASS  58_rollback keeps all $cards58 score rapports and removes the goal tables"; ok58=1
else echo "FAIL  58_rollback: score rapports $cards58 -> $after58"; ok58=0; fi
echo "── rapports made by the lesdoelen screen (59)"
ensure=$(q < scripts/rls-bench/52_doelen_ensure.sql) || { echo "FAIL  52_doelen_ensure.sql"; exit 1; }
echo "$ensure"
q < supabase/59_rollback.sql >/dev/null || { echo "FAIL  59_rollback.sql"; exit 1; }
gone59=$(echo "SELECT to_regprocedure('public.rapport_doelen_ensure(uuid,int)') IS NULL" | q)
( echo "SET check_function_bodies = off;"; cat supabase/59_rapport_doelen_ensure.sql ) | q >/dev/null || { echo "FAIL  re-applying 59"; exit 1; }
[ "$gone59" = "t" ] && echo "PASS  59_rollback removes the function" || echo "FAIL  59_rollback leaves the function"
echo "── the lesdoelen screen tidies up (60)"
( echo "SET check_function_bodies = off;"; cat supabase/60_rapport_doelen_tidy.sql ) | q >/dev/null || { echo "FAIL  re-applying 60"; exit 1; }
tidy=$(q < scripts/rls-bench/53_doelen_tidy.sql) || { echo "FAIL  53_doelen_tidy.sql"; exit 1; }
echo "$tidy"
q < supabase/60_rollback.sql >/dev/null || { echo "FAIL  60_rollback.sql"; exit 1; }
back59=$(echo "SELECT position('v_emptied' in prosrc) = 0 FROM pg_proc WHERE oid = 'public.rapport_doelen_ensure(uuid,int)'::regprocedure" | q)
( echo "SET check_function_bodies = off;"; cat supabase/60_rapport_doelen_tidy.sql ) | q >/dev/null || { echo "FAIL  re-applying 60 after its rollback"; exit 1; }
[ "$back59" = "t" ] && echo "PASS  60_rollback puts 59's function back" || echo "FAIL  60_rollback does not restore 59"
echo "── rapport bekeken (61)"
seen61=$(q < scripts/rls-bench/54_rapport_seen.sql) || { echo "FAIL  54_rapport_seen.sql"; exit 1; }
echo "$seen61"
q < supabase/61_rollback.sql >/dev/null || { echo "FAIL  61_rollback.sql"; exit 1; }
gone61=$(echo "SELECT to_regclass('public.rapport_card_seen') IS NULL AND to_regprocedure('public.rapport_card_seen_allowed(uuid,timestamptz,uuid)') IS NULL" | q)
( echo "SET check_function_bodies = off;"; cat supabase/61_rapport_seen.sql ) | q >/dev/null || { echo "FAIL  re-applying 61"; exit 1; }
[ "$gone61" = "t" ] && echo "PASS  61_rollback removes the table and its function" || echo "FAIL  61_rollback leaves something behind"
echo "── start of semester 2 (62)"
sem62=$(q < scripts/rls-bench/55_semester2_start.sql) || { echo "FAIL  55_semester2_start.sql"; exit 1; }
echo "$sem62"
q < supabase/62_rollback.sql >/dev/null || { echo "FAIL  62_rollback.sql"; exit 1; }
gone62=$(echo "SELECT count(*) = 0 FROM information_schema.columns WHERE table_schema='public' AND table_name='school_years' AND column_name='semester2_start'" | q)
( echo "SET check_function_bodies = off;"; cat supabase/62_semester2_start.sql ) | q >/dev/null || { echo "FAIL  re-applying 62"; exit 1; }
[ "$gone62" = "t" ] && echo "PASS  62_rollback removes the column" || echo "FAIL  62_rollback leaves the column"
echo "── eindrapport (63)"
# 58 was re-applied above and put its own list of kinds back.
( echo "SET check_function_bodies = off;"; cat supabase/63_eindrapport.sql ) | q >/dev/null || { echo "FAIL  re-applying 63"; exit 1; }
eind=$(q < scripts/rls-bench/56_eindrapport.sql) || { echo "FAIL  56_eindrapport.sql"; exit 1; }
echo "$eind"
# The rollback removes eindrapporten and nothing else, also when there are some.
before63=$(echo "SELECT count(*) FROM rapport_cards" | q)
q <<'SQL' >/dev/null || { echo "FAIL  seeding an eindrapport for the 63 probe"; exit 1; }
INSERT INTO rapport_cards (tenant_id, student_id, school_year_id, semester, kind)
  SELECT tenant_id, student_id, school_year_id, 2, 'eind' FROM rapport_cards WHERE kind = 'cijfer' LIMIT 1;
SQL
q < supabase/63_rollback.sql >/dev/null || { echo "FAIL  63_rollback.sql"; exit 1; }
after63=$(echo "SELECT count(*) FROM rapport_cards" | q)
( echo "SET check_function_bodies = off;"; cat supabase/63_eindrapport.sql ) | q >/dev/null || { echo "FAIL  re-applying 63"; exit 1; }
if [ "$before63" = "$after63" ]; then echo "PASS  63_rollback removes the eindrapport and keeps all $after63 other rapports"; ok63=1
else echo "FAIL  63_rollback: other rapports $before63 -> $after63"; ok63=0; fi
echo "── Koran-beurten (64)"
koran=$(q < scripts/rls-bench/57_koran_turns.sql) || { echo "FAIL  57_koran_turns.sql"; exit 1; }
echo "$koran"
q < supabase/64_rollback.sql >/dev/null || { echo "FAIL  64_rollback.sql"; exit 1; }
gone64=$(echo "SELECT to_regclass('public.koran_turns') IS NULL AND to_regprocedure('public.koran_turn_allowed(uuid,uuid)') IS NULL AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'classes' AND column_name = 'koran_turns')" | q)
( echo "SET check_function_bodies = off;"; cat supabase/64_koran_turns.sql ) | q >/dev/null || { echo "FAIL  re-applying 64"; exit 1; }
[ "$gone64" = "t" ] && echo "PASS  64_rollback removes everything it added" || echo "FAIL  64_rollback leaves something behind"
echo "── beoordelingen per semester (65)"
sem65=$(q < scripts/rls-bench/58_scores_per_semester.sql) || { echo "FAIL  58_scores_per_semester.sql"; exit 1; }
echo "$sem65"
# The rollback keeps every score of semester 1.
before65=$(echo "SELECT count(*) FROM category_scores" | q)
echo "INSERT INTO category_scores (category_id, student_id, semester, score, max_score) SELECT category_id, student_id, 2, 5, 10 FROM category_scores WHERE semester = 1 LIMIT 1" | q >/dev/null
q < supabase/65_rollback.sql >/dev/null || { echo "FAIL  65_rollback.sql"; exit 1; }
after65=$(echo "SELECT count(*) FROM category_scores" | q)
( echo "SET check_function_bodies = off;"; cat supabase/65_scores_per_semester.sql ) | q >/dev/null || { echo "FAIL  re-applying 65"; exit 1; }
[ "$before65" = "$after65" ] && echo "PASS  65_rollback keeps the $after65 scores of semester 1" || echo "FAIL  65_rollback: $before65 -> $after65 scores"
echo "── re-applied: $walls walls on $tables tables"

q <<'SQL'
\pset format aligned
\pset tuples_only off
\echo
\echo '1. Wall breaks nothing: own-school census, with vs without wall (expect 0 rows)'
SELECT w.who, w.tbl, w.metric, n.value AS without_wall, w.value AS with_wall
  FROM bench.results w JOIN bench.results n
    ON n.label = 'nowall' AND w.label = 'wall' AND (n.who, n.tbl, n.metric) = (w.who, w.tbl, w.metric)
 WHERE w.metric NOT LIKE 'atk_%' AND w.value IS DISTINCT FROM n.value
   AND NOT (w.metric = 'insert_own' AND w.value = 'E23505' AND n.value = 'E23505')
   AND NOT (w.tbl = 'audit_logs' AND w.metric IN ('update_own', 'delete_own', 'insert_own') AND w.value = 'E42501')  -- 47: append-only, intended
 ORDER BY 2, 1, 3;

\echo '2. Wall holds under a USING(true) policy on every table (expect 0 rows)'
SELECT who, tbl, metric, value FROM bench.results
 WHERE label = 'wall' AND (
      (metric IN ('atk_read', 'atk_update', 'atk_delete') AND value NOT IN ('0') AND value NOT LIKE 'E%')
   OR (metric IN ('atk_insert') AND value NOT LIKE 'E%')
   OR (metric = 'atk_repoint' AND value NOT IN ('0') AND value NOT LIKE 'E%'))
 ORDER BY 2, 1, 3;

\echo '3. The test can see a leak: same attack without the wall (expect many rows)'
SELECT metric, count(*) AS succeeded, count(DISTINCT tbl) AS tables
  FROM bench.results
 WHERE label = 'nowall' AND metric LIKE 'atk_%'
   AND value NOT LIKE 'E%' AND value <> '0'
 GROUP BY 1 ORDER BY 1;
SQL

fail=0
broken=$(echo "SELECT count(*) FROM bench.results w JOIN bench.results n ON n.label='nowall' AND w.label='wall' AND (n.who,n.tbl,n.metric)=(w.who,w.tbl,w.metric) WHERE w.metric NOT LIKE 'atk_%' AND w.value IS DISTINCT FROM n.value AND NOT (w.metric='insert_own' AND w.value='E23505' AND n.value='E23505') AND NOT (w.tbl='audit_logs' AND w.metric IN ('update_own','delete_own','insert_own') AND w.value='E42501')" | q)
leaks=$(echo "SELECT count(*) FROM bench.results WHERE label='wall' AND metric LIKE 'atk_%' AND value NOT LIKE 'E%' AND value <> '0'" | q)
seen=$(echo "SELECT count(DISTINCT tbl) FROM bench.results WHERE label='nowall' AND metric LIKE 'atk_%' AND value NOT LIKE 'E%' AND value <> '0'" | q)
echo "$audit" | grep -q "^FAIL" && { echo "FAIL  audit log checks (above)"; fail=1; }
echo "$signup" | grep -q "^FAIL" && { echo "FAIL  signup trigger checks (above)"; fail=1; }
echo "$signup" | grep -q "^PASS" || { echo "FAIL  signup trigger checks printed nothing"; fail=1; }
echo "$guards" | grep -q "^FAIL" && { echo "FAIL  inactive/erasure guard checks (above)"; fail=1; }
echo "$guards" | grep -q "^PASS" || { echo "FAIL  inactive/erasure guard checks printed nothing"; fail=1; }
echo "$contacts" | grep -q "^FAIL" && { echo "FAIL  contact lookup checks (above)"; fail=1; }
echo "$contacts" | grep -q "^PASS" || { echo "FAIL  contact lookup checks printed nothing"; fail=1; }
echo "$colcheck" | grep -q "^PASS" || fail=1
echo "$columns" | grep -q "^FAIL" && { echo "FAIL  contact column checks (above)"; fail=1; }
echo "$columns" | grep -q "^PASS" || { echo "FAIL  contact column checks printed nothing"; fail=1; }
[ "$changed52" = "0" ]     || { echo "FAIL  migration 52 changes $changed52 outcomes"; fail=1; }
echo "$marks" | grep -q "^FAIL" && { echo "FAIL  rapport marks checks (above)"; fail=1; }
echo "$marks" | grep -q "^PASS" || { echo "FAIL  rapport marks checks printed nothing"; fail=1; }
[ "$changed53" = "0" ]     || { echo "FAIL  migration 53 changes $changed53 outcomes"; fail=1; }
[ "$changed54" = "0" ]     || { echo "FAIL  migration 54 changes $changed54 outcomes"; fail=1; }
[ "$ok55" = "1" ]          || { echo "FAIL  migration 55 guard checks (above)"; fail=1; }
[ "$ok56" = "1" ]          || { echo "FAIL  migration 56 checks (above)"; fail=1; }
echo "$coll" | grep -q "^FAIL" && { echo "FAIL  attendance of a colleague checks (above)"; fail=1; }
echo "$coll" | grep -q "^PASS" || { echo "FAIL  attendance of a colleague checks printed nothing"; fail=1; }
[ "$gone66" = "t" ]        || { echo "FAIL  66_rollback (above)"; fail=1; }
echo "$ouder" | grep -q "^FAIL" && { echo "FAIL  oudercontact checks (above)"; fail=1; }
echo "$ouder" | grep -q "^PASS" || { echo "FAIL  oudercontact checks printed nothing"; fail=1; }
echo "$doelen" | grep -q "^FAIL" && { echo "FAIL  lesdoelen checks (above)"; fail=1; }
echo "$doelen" | grep -q "^PASS" || { echo "FAIL  lesdoelen checks printed nothing"; fail=1; }
echo "$ensure" | grep -q "^FAIL" && { echo "FAIL  rapport_doelen_ensure checks (above)"; fail=1; }
echo "$ensure" | grep -q "^PASS" || { echo "FAIL  rapport_doelen_ensure checks printed nothing"; fail=1; }
[ "$gone59" = "t" ]        || { echo "FAIL  migration 59 rollback check (above)"; fail=1; }
echo "$tidy" | grep -q "^FAIL" && { echo "FAIL  rapport_doelen_ensure tidy checks (above)"; fail=1; }
echo "$tidy" | grep -q "^PASS" || { echo "FAIL  rapport_doelen_ensure tidy checks printed nothing"; fail=1; }
[ "$back59" = "t" ]        || { echo "FAIL  migration 60 rollback check (above)"; fail=1; }
echo "$koran" | grep -q "^FAIL" && { echo "FAIL  Koran-beurten checks (above)"; fail=1; }
echo "$koran" | grep -q "^PASS" || { echo "FAIL  Koran-beurten checks printed nothing"; fail=1; }
[ "$gone64" = "t" ]        || { echo "FAIL  64_rollback (above)"; fail=1; }
echo "$sem65" | grep -q "^FAIL" && { echo "FAIL  beoordelingen per semester checks (above)"; fail=1; }
echo "$sem65" | grep -q "^PASS" || { echo "FAIL  beoordelingen per semester checks printed nothing"; fail=1; }
[ "$before65" = "$after65" ] || { echo "FAIL  65_rollback (above)"; fail=1; }
echo "$eind" | grep -q "^FAIL" && { echo "FAIL  eindrapport checks (above)"; fail=1; }
echo "$eind" | grep -q "^PASS" || { echo "FAIL  eindrapport checks printed nothing"; fail=1; }
[ "$ok63" = "1" ]          || { echo "FAIL  63_rollback (above)"; fail=1; }
echo "$sem62" | grep -q "^FAIL" && { echo "FAIL  semester 2 checks (above)"; fail=1; }
echo "$sem62" | grep -q "^PASS" || { echo "FAIL  semester 2 checks printed nothing"; fail=1; }
[ "$gone62" = "t" ]        || { echo "FAIL  62_rollback (above)"; fail=1; }
echo "$seen61" | grep -q "^FAIL" && { echo "FAIL  rapport bekeken checks (above)"; fail=1; }
echo "$seen61" | grep -q "^PASS" || { echo "FAIL  rapport bekeken checks printed nothing"; fail=1; }
[ "$gone61" = "t" ]        || { echo "FAIL  migration 61 rollback check (above)"; fail=1; }
[ "$ok58" = "1" ]          || { echo "FAIL  migration 58 rollback check (above)"; fail=1; }
[ "$changed50" = "0" ]     || { echo "FAIL  migration 50 changes $changed50 outcomes for active people"; fail=1; }
[ "$left" = "0" ]          || { echo "FAIL  rollback left $left walls"; fail=1; }
[ "$walls" = "$tables" ]   || { echo "FAIL  $walls walls for $tables tables"; fail=1; }
[ "$broken" = "0" ]        || { echo "FAIL  the wall changes $broken own-school outcomes (list 1)"; fail=1; }
[ "$leaks" = "0" ]         || { echo "FAIL  $leaks cross-school attacks got through the wall (list 2)"; fail=1; }
[ "$seen" = "$tables" ]    || { echo "FAIL  without the wall the attack only reached $seen of $tables tables -- the test is blind to the rest"; fail=1; }
[ $fail = 0 ] && echo "PASS  $walls/$tables tables walled · 0 own-school changes · 0 leaks with the wall · attack reaches all $seen tables without it"
exit $fail
