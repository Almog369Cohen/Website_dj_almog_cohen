#!/usr/bin/env bash
# חבילות השרת שהטוענים ב-Supabase מושכים לפי commit + sha256. מקור אחד לבנייה: מקומי וב-CI.
#   scripts/build-api-bundle.sh            → כותב deploy/api.bundle.js + deploy/gcal.bundle.js
#   scripts/build-api-bundle.sh --check    → נכשל אם קובץ שמור לא תואם לקוד (שכחו לבנות מחדש)
set -euo pipefail
cd "$(dirname "$0")/.."
build() { # <שם> <ייצוא ראשי> <קובץ>
  local entry; entry="$(mktemp -p . _entry.XXXX)"; mv "$entry" "$entry.ts"; entry="$entry.ts"
  printf 'export { %s } from "./supabase/functions/%s";\nexport { makeRealtime } from "./supabase/functions/rever-api/realtime.ts";\n' "$2" "$3" > "$entry"
  local out; out="$(mktemp)"
  npx esbuild "$entry" --bundle --format=cjs --minify --platform=node --log-level=error > "$out"; rm -f "$entry"
  if [ "$CHECK" = 1 ]; then
    if ! cmp -s "$out" "deploy/$1.bundle.js"; then echo "✗ deploy/$1.bundle.js לא תואם לקוד. להריץ: scripts/build-api-bundle.sh"; FAIL=1; else echo "✓ $1: החבילה תואמת לקוד"; fi
    rm -f "$out"
  else mv "$out" "deploy/$1.bundle.js"; echo "✓ deploy/$1.bundle.js נבנה"; fi
}
CHECK=0; FAIL=0; [ "${1:-}" = "--check" ] && CHECK=1
build api makeHandler rever-api/handler.ts
build gcal makeGcal rever-gcal/gcal.ts
exit $FAIL
