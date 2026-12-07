#!/usr/bin/env bash
# A local copy of the MasjidConnect database, for building and testing a
# migration before it goes anywhere near production.
#
#   bash scripts/local-db.sh up      start Docker containers, load schema + fictional school
#   bash scripts/local-db.sh fresh   throw everything away and start again from scratch
#   bash scripts/local-db.sh apply supabase/59_x.sql   run one migration file locally
#   bash scripts/local-db.sh psql    open a SQL prompt on the local database
#   bash scripts/local-db.sh down    stop the containers (data is kept)
#
# Then `npm run dev:local` runs the app against it (http://localhost:3000).
# Logins: see the end of `up`. All people and data are fictional.
#
# Everything here talks to 127.0.0.1 only. It refuses to run if the local
# Supabase is not the one it expects.
set -euo pipefail
cd "$(dirname "$0")/.."

DB=supabase_db_masjidconnect-local
PASSWORD='lokaal-test-123'
SQL()  { docker exec -i "$DB" psql -q -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"; }
ROOT() { docker exec -i "$DB" psql -q -v ON_ERROR_STOP=1 -U supabase_admin -d postgres "$@"; }

local_env() {
  supabase status -o env 2>/dev/null | grep -E '^(API_URL|SERVICE_ROLE_KEY)=' | sed 's/"//g'
}

guard() {
  docker ps --format '{{.Names}}' | grep -qx "$DB" || { echo "Local Supabase is not running (bash scripts/local-db.sh up)"; exit 1; }
  eval "$(local_env)"
  case "${API_URL:-}" in http://127.0.0.1:*|http://localhost:*) ;; *) echo "REFUSING: API_URL is not local: ${API_URL:-unset}"; exit 2;; esac
}

load_schema() {
  echo "── schema"
  # Same order as the bench (scripts/rls-bench/load.sh), minus its auth/storage
  # stand-ins: here Supabase's real ones are running.
  # schema.sql has two known ordering faults that later migrations repair.
  local out
  out=$( { echo "SET check_function_bodies = off;"; cat supabase/schema.sql; } \
    | docker exec -i "$DB" psql -q -U postgres -d postgres 2>&1 | grep -E "ERROR" \
    | grep -v -E 'relation "public.rapport_cards" does not exist|function public.assignment_is_targeted\(uuid\) does not exist' || true)
  [ -z "$out" ] || { echo "FAIL schema.sql"; echo "$out"; exit 1; }
  for n in $(seq 14 99); do
    for f in supabase/${n}_*.sql; do
      [ -e "$f" ] || continue
      case "$f" in *rollback*|*dryrun*) continue;; esac
      apply_file "$f" quiet
    done
  done
  echo "   loaded schema.sql + migrations 14..$(ls supabase/[0-9]*_*.sql | grep -v -E 'rollback|dryrun' | sed -E 's#supabase/([0-9]+).*#\1#' | sort -n | tail -1)"

  # Not in any migration file (made in the Supabase dashboard long ago): the
  # trigger that turns a new login into a profile row, and the storage buckets.
  ROOT <<'SQL'
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
INSERT INTO storage.buckets (id, name, public) VALUES
  ('submission-files', 'submission-files', false),
  ('module-documents', 'module-documents', false),
  ('student-documents', 'student-documents', false),
  ('tenant-documents', 'tenant-documents', false),
  ('avatars', 'avatars', true),
  ('tenant-logos', 'tenant-logos', true)
ON CONFLICT (id) DO NOTHING;
SQL
}

apply_file() {  # apply_file <file> [quiet]
  local out
  out=$( { echo "SET check_function_bodies = off;"; cat "$1"; } \
    | docker exec -i "$DB" psql -q -v ON_ERROR_STOP=1 -U postgres -d postgres 2>&1 >/dev/null | grep -E "ERROR" || true)
  if [ -n "$out" ]; then echo "FAIL $1"; echo "$out"; exit 1; fi
  [ "${2:-}" = quiet ] || echo "ok   $1"
}

new_user() {  # new_user <email> <first> <last> <role> <tenant_id>  → prints the id
  curl -sf "$API_URL/auth/v1/admin/users" \
    -H "apikey: $SERVICE_ROLE_KEY" -H "Authorization: Bearer $SERVICE_ROLE_KEY" -H 'Content-Type: application/json' \
    -d "{\"email\":\"$1\",\"password\":\"$PASSWORD\",\"email_confirm\":true,
         \"user_metadata\":{\"first_name\":\"$2\",\"last_name\":\"$3\"},
         \"app_metadata\":{\"role\":\"$4\",\"tenant_id\":\"$5\"}}" \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])'
}

seed() {
  echo "── fictional school"
  local T Y
  T=$(SQL -tA <<'SQL'
INSERT INTO public.tenants (name, slug, city, subscription_status)
VALUES ('Lokale Testschool', 'lokaal', 'Teststad', 'active') RETURNING id;
SQL
)
  T=$(echo "$T" | tr -d '[:space:]')

  local admin t1 t2 lb
  admin=$(new_user admin@lokaal.test   Amina  Beheer     admin   "$T")
  t1=$(new_user    leerkracht1@lokaal.test Karim Arabisch teacher "$T")
  t2=$(new_user    leerkracht2@lokaal.test Sara  Koran    teacher "$T")
  lb=$(new_user    begeleiding@lokaal.test Nadia Zorg     leerlingenbegeleiding "$T")
  local pupils=() i
  local first=(Adam Bilal Dina Elias Fatima Hamza Ines Jonas)
  for i in "${!first[@]}"; do
    pupils+=("$(new_user "leerling$((i+1))@lokaal.test" "${first[$i]}" "Test" student "$T")")
  done
  local list; list=$(printf "'%s'," "${pupils[@]}"); list=${list%,}

  # GoTrue inserts the user first and adds app_metadata in a second write, so
  # the signup trigger saw neither role nor school: set them from the login.
  SQL <<SQL
UPDATE public.profiles p SET role = u.raw_app_meta_data->>'role', tenant_id = (u.raw_app_meta_data->>'tenant_id')::uuid
  FROM auth.users u WHERE u.id = p.id AND u.raw_app_meta_data->>'tenant_id' = '$T';
UPDATE public.profiles SET terms_accepted_at = now(), terms_version = 2, must_change_password = false
 WHERE tenant_id = '$T';
WITH y AS (
  INSERT INTO public.school_years (tenant_id, name, start_date, end_date, is_active)
  VALUES ('$T', '2026-2027', '2026-09-01', '2027-06-30', true) RETURNING id
), g AS (
  INSERT INTO public.groups (tenant_id, school_year_id, name) SELECT '$T', id, 'Groep 3' FROM y RETURNING id, school_year_id
), c AS (
  INSERT INTO public.classes (tenant_id, school_year_id, group_id, name)
  SELECT '$T', school_year_id, id, n FROM g, unnest(ARRAY['Groep 3 Arabisch', 'Groep 3 Koran']) n
  RETURNING id, name
), ct AS (
  INSERT INTO public.class_teachers (class_id, teacher_id)
  SELECT id, CASE WHEN name LIKE '%Arabisch' THEN '$t1'::uuid ELSE '$t2'::uuid END FROM c
)
-- Every pupil takes Arabisch; the last one does not take Koran (not every
-- pupil takes every subject, as at a real school).
INSERT INTO public.class_students (class_id, student_id)
SELECT c.id, p FROM c, unnest(ARRAY[$list]::uuid[]) WITH ORDINALITY AS u(p, n)
 WHERE c.name LIKE '%Arabisch' OR n < ${#pupils[@]};
SQL
  echo "   school 'Lokale Testschool': 1 admin, 2 teachers, 1 begeleiding, ${#pupils[@]} pupils, 2 classes"
}

case "${1:-}" in
  up)
    docker ps --format '{{.Names}}' | grep -qx "$DB" || supabase start >/dev/null
    guard
    if [ "$(SQL -tA -c "SELECT to_regclass('public.tenants') IS NOT NULL")" = t ]; then
      echo "Already loaded. Use 'fresh' to start over."
    else
      load_schema; seed
    fi
    cat <<EOF

Local database ready.  App:    npm run dev:local  → http://localhost:3000
                       Studio: http://127.0.0.1:54323   Mail: http://127.0.0.1:54324
Logins (password: $PASSWORD)
  admin@lokaal.test   leerkracht1@lokaal.test (Arabisch)   leerkracht2@lokaal.test (Koran)
  begeleiding@lokaal.test   leerling1..8@lokaal.test
EOF
    ;;
  fresh)
    docker ps --format '{{.Names}}' | grep -qx "$DB" && supabase stop --no-backup >/dev/null
    bash "$0" up ;;
  apply)
    guard; [ -f "${2:-}" ] || { echo "usage: $0 apply <file.sql>"; exit 1; }
    apply_file "$2" ;;
  psql)
    guard; docker exec -it "$DB" psql -U postgres -d postgres ;;
  down)
    supabase stop ;;
  *)
    sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
