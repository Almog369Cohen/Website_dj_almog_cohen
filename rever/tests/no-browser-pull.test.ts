/**
 * תוכנית המועצה 17.12, שלב 0, מבחן ח: באתר החי אין ייבוא מהדפדפן.
 * כל קריאה ל-pull() (משיכה מגיליון ציבורי מהדפדפן) חסומה ב-!onServer(), ו-onServer() מזהה את כתובת השרת.
 * נכשל אם נוסף מקום חדש שמפעיל משיכה, או אם השמירה הוסרה. בלי רשת, קריאת קוד בלבד.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("../src/", import.meta.url).pathname;
const files: string[] = [];
const walk = (d: string) => readdirSync(d).forEach((n) => { const p = join(d, n); statSync(p).isDirectory() ? walk(p) : /\.(tsx?|jsx?)$/.test(n) && files.push(p); });
walk(ROOT);

const sites: { file: string; line: number; ctx: string }[] = [];
for (const f of files) {
  if (f.endsWith("components/ImportSheet.tsx")) continue; // ההגדרה עצמה
  const lines = readFileSync(f, "utf8").split("\n");
  lines.forEach((l, i) => { if (/\bpull\((true)?\)/.test(l)) sites.push({ file: f.replace(ROOT, ""), line: i + 1, ctx: lines.slice(Math.max(0, i - 6), i + 1).join("\n") }); });
}
assert.equal(sites.length, 3, "בדיוק 3 מקומות קוראים ל-pull(): " + sites.map((s) => `${s.file}:${s.line}`).join(", "));
// כפתור: {… && !onServer() && (<button…pull()>)}; משיכה אוטומטית: if (… || onServer() || …) return; לפני pull(true)
for (const s of sites) assert.ok(/!onServer\(\)\s*(&&|\?)/.test(s.ctx) || /if \([^)]*\|\|\s*onServer\(\)\s*\|\|[^\n]*\) return;/.test(s.ctx), `${s.file}:${s.line} לא חסום ב-onServer()`);
const usages = files.filter((f) => !f.endsWith("components/ImportSheet.tsx") && /usePullSheet\(\)/.test(readFileSync(f, "utf8"))).map((f) => f.replace(ROOT, "")).sort();
assert.deepEqual(usages, ["app/(staff)/leads/page.tsx", "app/(staff)/today/page.tsx", "components/Shell.tsx"], "רק שלושת המקומות המוכרים משתמשים במשיכה");

// חלון "ייבוא מגיליון" (ImportSheet) מהדפדפן: רק בדמו. בלידים: כפתור תחת !onServer(); בהגדרות: DemoConnections רק כש-live = onServer() כבוי
const LEADS = readFileSync(new URL("../src/app/(staff)/leads/page.tsx", import.meta.url), "utf8");
assert.ok(/\{!onServer\(\) && \(\s*<button className="btn" onClick=\{\(\) => setImporting\(true\)\}/.test(LEADS), "כפתור הייבוא בלידים רק בדמו");
const SET = readFileSync(new URL("../src/app/(staff)/settings/page.tsx", import.meta.url), "utf8");
assert.ok(SET.includes("const live = onServer();") && /\{live \? \([^]*?\) : \([^]*?<DemoConnections /.test(SET), "בהגדרות: חיבורי הדמו (ייבוא מגיליון) רק כשלא מחוברים לשרת");
assert.equal((SET.match(/<DemoConnections /g) ?? []).length, 1, "DemoConnections מוצג במקום אחד בלבד");
// onServer() מזהה את כתובת השרת החי
const REPO = readFileSync(new URL("../src/lib/repo.ts", import.meta.url), "utf8");
assert.ok(REPO.includes("export const onServer = () => /\\/functions\\/v1\\/rever-api/.test("), "onServer לפי כתובת rever-api");
assert.ok(/\/functions\/v1\/rever-api/.test("https://x.supabase.co/functions/v1/rever-api"), "כתובת השרת החי נחשבת שרת");
console.log("✓ 8 בדיקות: אין משיכה מהדפדפן באתר החי (3 מקומות, כולם חסומים)");
