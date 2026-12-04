#!/usr/bin/env bash
# `npm run dev:local`: the app against the LOCAL database (scripts/local-db.sh),
# never production. Same hot reload as `npm run dev`, own build folder
# (.next-local), so the two never share one .next.
#
# The variables below beat .env.local (Next never overrides a variable that is
# already set). Mail, Discord and the rate limiter are switched off.
set -euo pipefail
cd "$(dirname "$0")/.."
docker ps --format '{{.Names}}' | grep -qx supabase_db_masjidconnect-local \
  || { echo "Local database is not running: bash scripts/local-db.sh up"; exit 1; }
eval "$(supabase status -o env 2>/dev/null | grep -E '^(API_URL|ANON_KEY|SERVICE_ROLE_KEY)=' | sed 's/"//g')"
[ "${API_URL:-}" = "http://127.0.0.1:54321" ] || { echo "REFUSING: unexpected API_URL ${API_URL:-unset}"; exit 2; }

export MC_LOCAL_DB=1
export NEXT_PUBLIC_SUPABASE_URL="$API_URL"
export NEXT_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY"
export SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY"
export NEXT_PUBLIC_SITE_URL="http://localhost:${PORT:-3000}"
export RESEND_KEY="" DISCORD_FEEDBACK_WEBHOOK_URL="" UPSTASH_REDIS_REST_URL="" UPSTASH_REDIS_REST_TOKEN=""
echo "▶ app on http://localhost:${PORT:-3000}  →  LOCAL database $API_URL"
exec npx next dev -p "${PORT:-3000}"
