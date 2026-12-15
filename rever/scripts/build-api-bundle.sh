#!/usr/bin/env bash
# חבילת השרת (rever-api) שהטוען ב-Supabase מושך לפי commit + sha256. מקור אחד לבנייה: מקומי וב-CI.
#   scripts/build-api-bundle.sh            → כותב deploy/api.bundle.js
#   scripts/build-api-bundle.sh --check    → נכשל אם הקובץ השמור לא תואם לקוד (שכחו לבנות מחדש)
set -euo pipefail
cd "$(dirname "$0")/.."
ENTRY="$(mktemp -p . _entry.XXXX).ts"; trap 'rm -f "$ENTRY" "${ENTRY%.ts}"' EXIT
printf 'export { makeHandler } from "./supabase/functions/rever-api/handler.ts";\nexport { makeRealtime } from "./supabase/functions/rever-api/realtime.ts";\n' > "$ENTRY"
OUT="$(mktemp)"
npx esbuild "$ENTRY" --bundle --format=cjs --minify --platform=node --log-level=error > "$OUT"
if [ "${1:-}" = "--check" ]; then
  if ! cmp -s "$OUT" deploy/api.bundle.js; then echo "✗ deploy/api.bundle.js לא תואם לקוד. להריץ: scripts/build-api-bundle.sh"; exit 1; fi
  echo "✓ חבילת השרת תואמת לקוד"
else
  mv "$OUT" deploy/api.bundle.js; echo "✓ deploy/api.bundle.js נבנה"
fi
