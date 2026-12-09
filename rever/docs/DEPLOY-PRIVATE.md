# פריסה בלי GitHub ציבורי (כדי שה-repo יוכל להיות פרטי)

## המצב היום
ה-`index.ts` שנפרס בכל פונקציה (rever-api / rever-gcal / rever-backup) הוא loader: מושך חבילה (`deploy/*.bundle.js`) ואת
`Code.gs` מ-`raw.githubusercontent.com`, מוצמד ל-commit ול-SHA-256. זה עובד רק כל עוד ה-repo ציבורי. אם הוא יהפוך לפרטי,
הפונקציות לא יעלו (404 מ-GitHub) בהפעלה הקרה הבאה.

בעיה נוספת שתוקנה בתבנית (`scripts/edge-loader.template.ts`): אם ה-init נכשל פעם אחת (רשת / SHA), ההבטחה השמורה נשארה כושלת
עד שהפונקציה עולה מחדש. עכשיו:

```ts
let p: Promise<Handler> | undefined;
const ready = () => (p ??= init().catch((e) => { p = undefined; throw e; }));
```
בקשות במקביל מחכות לאותו init (בלי טעינה כפולה), וכישלון לא נשמר: הבקשה הבאה מנסה שוב. בזמן כישלון: 503 עם
"תקלה זמנית. נסו שוב בעוד רגע" (code: net), שהמסך כבר מטפל בו.

## גדלים (נמדד על הקוד בענף הזה, 09.12)

| פונקציה | `build-deploy.mjs` (כמה קבצים, בלי הערות ב-Code.gs) | gzip | קובץ אחד (esbuild, minify, כולל Code.gs) | gzip |
|---|---|---|---|---|
| rever-api | 206 KB · 9 קבצים | 58 KB | 186 KB | 46 KB |
| rever-gcal | 408 KB · 20 קבצים | 118 KB | 268 KB | 70 KB |
| rever-backup | 228 KB · 10 קבצים | 65 KB | 165 KB | 40 KB |
| rever-mcp | 259 KB · 12 קבצים | 74 KB | 224 KB | 56 KB |

(`apps-script/Code.gs` לבד: 130 KB; אחרי הסרת הערות ~104 KB.) מגבלת Supabase לפונקציה (אחרי bundle) היא בסדר גודל של מגה-בייטים,
כך שהגבול האמיתי הוא כמה תוכן אפשר להעביר בקריאה אחת של `deploy_edge_function` ב-MCP. את זה לא מדדתי (אין לי גישה לפריסה
מכאן): **בדיקה ראשונה לפני שבוחרים = פריסה של rever-backup (הקטנה, 165 KB) כקובץ אחד לפרויקט בדיקה / ענף Supabase.**

## אפשרות A: חבילות עצמאיות (מומלץ אם הפריסה מקבלת ~270 KB)
אין שום משיכה בזמן ריצה: הקוד כולו בפונקציה. אין תלות ב-GitHub, ב-Storage או ב-SHA בזמן ריצה, ואין loader בכלל.

```bash
cd rever
npm run edge                                   # code.ts מעודכן מ-Code.gs
node --import tsx scripts/build-deploy.mjs     # dist/deploy/<fn>/ (כבר נבדק ב-npm test: deploy.test.ts)
# קובץ אחד לכל פונקציה (אם הפריסה נוחה יותר עם קובץ יחיד):
for f in rever-api rever-gcal rever-backup; do
  npx esbuild dist/deploy/$f/index.ts --bundle --format=esm --platform=neutral --minify \
    --external:'npm:*' --external:'node:*' --outfile=dist/single/$f/index.ts
done
```
פריסה: `deploy_edge_function` עם `entrypoint_path = index.ts`, `verify_jwt = false`, והקבצים מ-`dist/deploy/<fn>/`
(או הקובץ היחיד מ-`dist/single/<fn>/`). Secrets נשארים כמו שהם.

## אפשרות B: חבילות ב-Storage פרטי (אם A לא עובר במגבלת הגודל)
ה-loader נשאר קטן, אבל מושך מ-bucket פרטי של הפרויקט עצמו במקום מ-GitHub, עם service key ובדיקת SHA-256.
1. מיגרציה (פעם אחת):
   ```sql
   insert into storage.buckets (id, name, public) values ('rever-deploy', 'rever-deploy', false) on conflict (id) do update set public = false;
   -- בלי שום מדיניות על storage.objects ל-rever-deploy: רק service_role קורא
   ```
2. בכל פריסה: בונים (`deploy/*.bundle.js` כמו היום + `Code.gs`), מעלים ל-`rever-deploy/<fn>/<commit>/...`
   (Supabase Dashboard → Storage, או `supabase storage cp`, או REST עם service key), ומחשבים `sha256sum`.
3. ה-`index.ts` מ-`scripts/edge-loader.template.ts` עם `LIB_PATH` / `LIB_SHA256` / `CODE_PATH` / `CODE_SHA256` של הפריסה.
4. פריסה של ה-loader בלבד (קובץ אחד, קטן).
5. בדיקה: הפעלה קרה (פריסה מחדש) → בקשה ראשונה עובדת; SHA שגוי בכוונה בענף בדיקה → 503 ובקשה אחרי תיקון עובדת.

## המלצה
**A**, אם בדיקת הגודל עוברת: פחות חלקים זזים (אין loader, אין bucket, אין SHA לעדכן ידנית), ואין דרך שקוד שלא נבדק ירוץ.
B רק אם הפריסה דרך ה-MCP לא מקבלת ~270 KB. בשני המקרים, אחרי המעבר ובדיקה של הפעלה קרה בכל פונקציה, אפשר להפוך את ה-repo לפרטי.

לפני שהופכים לפרטי, לבדוק גם: ענף `gh-pages` (כל 145 הקבצים בו הם build סטטי ישן של Rever מ-06.12, commit 6e67f34; האתר עבר
ל-Cloudflare Pages, ו-`github.io` כבר לא ב-CORS של השרת), ו-workflows שמושכים מ-raw.githubusercontent.
