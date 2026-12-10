/**
 * חוק הפריסה (docs/LAYOUT-LAW.md), בדיקת קוד: אסור grid-template-columns עם יחס קבוע (fr מספרי שונה, למשל 2fr 1fr).
 * יחס קבוע נשבר ברוחבים שלא תוכננו (1366 של ליאל). במקום: auto-fill / minmax, או עמודה גמישה ליד עמודה ברוחב קבוע.
 * חריגים ישנים מאושרים לפי קובץ + ערך (בעלים אחרים, מתוכננים למעבר ל-Board). חריג חדש: רק עם הסבר כאן.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;

/** קובץ → ערכים מאושרים (כפי שהם כתובים, בלי רווחים) */
const APPROVED: Record<string, string[]> = {
  "src/app/globals.css": [
    "1.7fr1fr", // .grid2: מסך כספים (dev4)
    "minmax(0,1.6fr)minmax(0,1fr)", // .bal-grid: מאזן וכרטיס ספק (dev4)
    "2fr1fr1fr1fr", // .gl-filters: סינון רשימת מוזמנים
    "minmax(0,1.3fr)minmax(0,2fr)auto", // .gl-staff .gl-row: שורת מוזמן
  ],
  "src/components/mobile.css": ["minmax(0,1.6fr)minmax(0,1fr)"], // .today-grid: מסך היום (dev3)
  "src/components/filterBar.css": ["1.3fr1fr1.1fr"], // .lc-edit: עריכה בשורת ליד (dev1)
  "src/app/e/portal.css": ["1.15fr1fr"], // דף הלקוח: שתי עמודות קריאה, נשבר לעמודה אחת מתחת ל-900
};

const files: string[] = [];
const walk = (d: string) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(css|tsx)$/.test(f)) files.push(p);
  }
};
walk(join(ROOT, "src"));

/** יחס קבוע: יותר מערך fr מספרי אחד באותה הגדרה */
export const fixedRatio = (value: string) => new Set([...value.matchAll(/(\d*\.?\d+)fr\b/g)].map((m) => Number(m[1]))).size > 1;

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));

ok("הזיהוי עצמו", () => {
  assert.equal(fixedRatio("minmax(0,2fr) minmax(300px,1fr)"), true);
  assert.equal(fixedRatio("1.3fr 1fr"), true);
  assert.equal(fixedRatio("1fr 1fr"), false);
  assert.equal(fixedRatio("repeat(auto-fill,minmax(min(100%,340px),1fr))"), false);
  assert.equal(fixedRatio("minmax(0,1fr) 320px"), false);
});

const hits: string[] = [];
const used = new Set<string>();
for (const file of files) {
  const rel = relative(ROOT, file);
  const src = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const re = file.endsWith(".css") ? /grid-template-columns\s*:\s*([^;}]+)/g : /gridTemplateColumns\s*:\s*["'`]([^"'`]+)["'`]/g;
  for (const m of src.matchAll(re)) {
    const v = m[1].trim();
    if (!fixedRatio(v)) continue;
    const flat = v.replace(/\s+/g, "");
    if (APPROVED[rel]?.includes(flat)) {
      used.add(rel + "|" + flat);
      continue;
    }
    const line = src.slice(0, m.index).split("\n").length;
    hits.push(`${rel}:${line}  ${v}`);
  }
}
ok("אין יחס קבוע בעמודות grid מחוץ לחריגים המאושרים", () =>
  assert.equal(hits.length, 0, "יחס קבוע (fr שונה). להשתמש ב-auto-fill/minmax או ב-Board:\n" + hits.join("\n")),
);
ok("כל חריג מאושר עדיין קיים (חריג שתוקן יוצא מהרשימה)", () => {
  const stale = Object.entries(APPROVED).flatMap(([f, vs]) => vs.filter((v) => !used.has(f + "|" + v)).map((v) => `${f}: ${v}`));
  assert.equal(stale.length, 0, "להסיר מ-APPROVED:\n" + stale.join("\n"));
});
