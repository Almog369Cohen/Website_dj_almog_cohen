/**
 * אכיפה: כל שדה שעורך רשומה משותפת עובד "חי" (מי מקליד, נעילה, "גל שינה ל-…", ובלי לדרוס בשקט).
 * - אין <input>/<textarea> שנשמר ביציאה ממנו (onBlur) או עם defaultValue: רק CommitInput / CommitArea
 * - לכל CommitInput / CommitArea יש live (מפתח: טבלה:שורה:שדה)
 * - חלון עריכה של רשומה קיימת שומר עם "כפי שנפתח" (רק מה ששינו), ושדות הליד בחלון הם LiveText
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

let n = 0;
const ok = async (name: string, fn: () => void | Promise<void>) => (await fn(), console.log(`✓ ${++n}. ${name}`));
const ROOT = new URL("../src/", import.meta.url).pathname;
const files: string[] = [];
const walk = (d: string) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (p.endsWith(".tsx")) files.push(p);
  }
};
walk(join(ROOT, "app/(staff)"));
walk(join(ROOT, "components"));
const SKIP = ["components/ui.tsx"]; // הרכיבים עצמם
const src = files.filter((f) => !SKIP.some((s) => f.endsWith(s))).map((f) => ({ f: f.slice(ROOT.length), s: readFileSync(f, "utf8") }));

/** כל תגית JSX בשם הזה, עד ה-> שסוגר אותה (בלי להתבלבל מ-> בתוך {…}) */
function tags(s: string, name: string) {
  const out: { text: string; line: number }[] = [];
  const re = new RegExp("<" + name + "(?=[\\s/>])", "g");
  for (let m; (m = re.exec(s)); ) {
    let depth = 0, i = m.index + 1;
    for (; i < s.length; i++) {
      const c = s[i];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    out.push({ text: s.slice(m.index, i + 1), line: s.slice(0, m.index).split("\n").length });
  }
  return out;
}

ok("אין שדה שנשמר ביציאה ממנו (onBlur) או עם defaultValue מחוץ ל-CommitInput / CommitArea", () => {
  const bad: string[] = [];
  for (const { f, s } of src)
    for (const t of [...tags(s, "input"), ...tags(s, "textarea")])
      if (/\bonBlur=|\bdefaultValue=/.test(t.text)) bad.push(`${f}:${t.line}`);
  assert.deepEqual(bad, [], "שדות שנשמרים בלי התנהגות 'חיה' (להחליף ב-CommitInput / CommitArea עם live)");
});

ok("לכל CommitInput / CommitArea יש live", () => {
  const bad: string[] = [];
  let count = 0;
  for (const { f, s } of src)
    for (const t of [...tags(s, "CommitInput"), ...tags(s, "CommitArea")]) {
      count++;
      if (!/\blive=/.test(t.text)) bad.push(`${f}:${t.line}`);
    }
  assert.deepEqual(bad, []);
  assert.ok(count >= 26, `רק ${count} שדות חיים: משהו הוסר?`);
});

ok("חלונות עריכה של רשומה קיימת שומרים 'כפי שנפתח' (רק מה ששינו), ושדות הליד בחלון חיים", () => {
  const need: [string, RegExp][] = [
    ["components/forms.tsx", /save\("leads", f, opened\)/],
    ["components/forms.tsx", /save\("calendar_items", \{[^;]*\}, item\)/],
    ["components/TeamTasks.tsx", /save\("tasks", \{ \.\.\.f[^;]*\}, t\)/],
    ["components/SupplierModal.tsx", /\}, isNew \? undefined : s\)/],
    ["app/(staff)/balance/page.tsx", /save\("expenses", \{[^;]*\}, isNew \? undefined : exp\)/],
    ["app/(staff)/settings/page.tsx", /save\("settings", \{ \.\.\.f[^;]*\}, \{ \.\.\.opened/],
    ["app/(staff)/messages/page.tsx", /save\("templates", edit, opened\)/],
  ];
  for (const [f, re] of need) assert.match(src.find((x) => x.f === f)!.s, re, f);
  const lead = src.find((x) => x.f === "components/forms.tsx")!.s;
  const modal = lead.slice(lead.indexOf("export function LeadModal"), lead.indexOf("export function", lead.indexOf("export function LeadModal") + 10));
  for (const k of ["name", "phone", "email", "venue", "guests", "price", "followup_note", "notes"]) assert.match(modal, new RegExp(`LiveText \\{\\.\\.\\.lt\\("${k}"\\)\\}`), k);
});

ok("כרטיס הליד וכרטיס האירוע מחוברים לערוץ החי (נוכחות + מקליד)", () => {
  assert.match(src.find((x) => x.f === "app/(staff)/leads/view/page.tsx")!.s, /<LiveCard leadId=\{l\.id\}/);
  assert.match(src.find((x) => x.f === "app/(staff)/leads/view/page.tsx")!.s, /<LivePeers \/>/);
  assert.match(src.find((x) => x.f === "app/(staff)/events/view/page.tsx")!.s, /useCardLive\(l\.id\)/);
  assert.match(src.find((x) => x.f === "components/Shell.tsx")!.s, /useOfficeLive\(\)/);
});

const last = ok("כרטיס הליד: 20 העמודות של הגיליון בסדר שלו, כל אחת חיה, ומחוברת לשני השרתים ול-rever_patch", async () => {
  const { SHEET_FIELDS, FB_FIELDS } = await import("../src/lib/leadSheet");
  const { PATCH_COLS } = await import("../supabase/functions/rever-api/patchOps");
  const SHEET = ["תאריך פניה", "שם הזוג", "סטאטוס טיפול", "בטיפול של", "הערות שיחה", "לינק לתיק אירוע", "טלפון", "מייל", "תאריך מועדף", "כמות מוזמנים", "איזורים מועדפים לאולם", "סוג לוקיישן מועדף", "עשו רשימת מוזמנים?", "לוקיישנים ספציפיים שראיתי ואהבתי", "אטרקציות שאני רוצה", "הערות", "סגרתם אולם", "שם האולם", "תאריך חתונה", "מינימום אולם"];
  assert.deepEqual(SHEET_FIELDS.map((f) => f.sheet ?? f.label), SHEET);
  const gs = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
  const acc = readFileSync(new URL("../src/lib/server/access.ts", import.meta.url), "utf8");
  for (const f of [...SHEET_FIELDS, ...FB_FIELDS]) {
    assert.ok(PATCH_COLS.leads.includes(f.key), `PATCH_COLS: ${f.key}`);
    assert.ok(gs.includes(`["${f.key}", `), `Code.gs: ${f.key}`);
    assert.ok(acc.includes(`"${f.key}"`), `access.ts: ${f.key}`);
  }
  const sheet = src.find((x) => x.f === "components/LeadSheet.tsx")!.s;
  assert.match(sheet, /const live = `lead:\$\{l\.id\}:\$\{f\.key\}`/);
  assert.match(src.find((x) => x.f === "app/(staff)/leads/view/page.tsx")!.s, /<LeadSheetFields l=\{l\}/);
  // רשימת הלידים: הטבלה (LeadsGrid) בנויה מעמודות הגיליון, ועורכת סטאטוס ומטפל בתוך הטבלה
  assert.match(src.find((x) => x.f === "app/(staff)/leads/page.tsx")!.s, /<LeadsGrid\s+rows=\{rows\}/);
  const grid = src.find((x) => x.f === "components/LeadsGrid.tsx")!.s;
  assert.match(grid, /GRID_FIELDS: Col\[\] = \[\.\.\.SHEET_FIELDS,/);
  assert.match(grid, /visibleColumns\(prefs, GRID_FIELDS\)/);
  assert.match(grid, /<HandlingSelect /);
  assert.match(grid, /<OwnerSelect /);
});

last.then(
  () => console.log(`\nכל ${n} בדיקות השדות החיים עברו`),
  (e) => (console.error("✗", e), process.exit(1)),
);
