/** טבלת הלידים (src/lib/leadsGrid.ts): העדפות עמודות, מיון, תאריכים חופשיים, חיפוש מהיר וחלון גלילה. נתונים סינתטיים */
import assert from "node:assert/strict";
import { looseDate, matches, moveColumn, sanitizePrefs, searchIndex, sortRows, visibleColumns, windowRange, inDateRange, defaultPrefs, MIN_W, MAX_W } from "../src/lib/leadsGrid";
import { SHEET_FIELDS } from "../src/lib/leadSheet";
import type { Lead } from "../src/lib/types";

let n = 0;
const pending: Promise<unknown>[] = [];
const ok = (name: string, fn: () => void | Promise<void>) => {
  const r = fn();
  if (r instanceof Promise) pending.push(r.then(() => console.log(`✓ ${++n}. ${name}`)));
  else console.log(`✓ ${++n}. ${name}`);
};
const L = (id: string, p: Partial<Lead> = {}) => ({ id, name: "זוג " + id, phone: "050-000000" + id.slice(-1), status: "new", event_type: "חתונה", source: "x", created_at: "2026-01-01", ...p }) as Lead;
const keys = SHEET_FIELDS.map((f) => f.key);

ok("העדפות: ערכים זרים נזרקים, עמודה חדשה נכנסת בסוף, השם לא מוסתר, רוחב בגבולות", () => {
  const p = sanitizePrefs({ order: ["phone", "bogus", "name", "phone"], hidden: ["name", "email", "nope"], widths: { phone: 5, email: 99999, x: 100, notes: "abc" }, density: "weird", sort: { key: "phone", dir: 2 }, date: { key: "event_date", from: "2026-13-1" } }, SHEET_FIELDS);
  assert.deepEqual(p.order.slice(0, 2), ["phone", "name"]);
  assert.equal(p.order.length, keys.length);
  assert.deepEqual(new Set(p.order), new Set(keys));
  assert.deepEqual(p.hidden, ["email"]);
  assert.deepEqual(p.widths, { phone: MIN_W, email: MAX_W });
  assert.equal(p.density, "comfortable");
  assert.equal(p.sort, null);
  assert.equal(p.date, null);
  assert.deepEqual(sanitizePrefs("garbage", SHEET_FIELDS), defaultPrefs(SHEET_FIELDS));
  assert.deepEqual(sanitizePrefs(null, SHEET_FIELDS), defaultPrefs(SHEET_FIELDS));
});

ok("עמודות מוצגות: השם תמיד ראשון גם אם זז, בלי המוסתרות; גרירה מזיזה ולא את השם", () => {
  const p = { ...defaultPrefs(SHEET_FIELDS), order: ["phone", "name", ...keys.filter((k) => !["phone", "name"].includes(k))], hidden: ["email", "notes"] };
  const cols = visibleColumns(p, SHEET_FIELDS).map((f) => f.key);
  assert.equal(cols[0], "name");
  assert.equal(cols[1], "phone");
  assert.ok(!cols.includes("email") && !cols.includes("notes"));
  const o = ["name", "a", "b", "c", "d"];
  assert.deepEqual(moveColumn(o, "a", "c"), ["name", "b", "c", "a", "d"]);
  assert.deepEqual(moveColumn(o, "d", "b"), ["name", "a", "d", "b", "c"]);
  assert.deepEqual(moveColumn(o, "name", "c"), o);
  assert.deepEqual(moveColumn(o, "a", "name"), o);
});

ok("תאריכים חופשיים מהגיליון: ISO, d/m/yyyy, d.m.yy, mm/yyyy, 'מאי 2026'; לא תאריך = NaN", () => {
  const d = (y: number, m: number, day: number) => Date.UTC(y, m - 1, day);
  assert.equal(looseDate("2026-05-01"), d(2026, 5, 1));
  assert.equal(looseDate("1/5/2026"), d(2026, 5, 1));
  assert.equal(looseDate("1.5.26"), d(2026, 5, 1));
  assert.equal(looseDate("05/2026"), d(2026, 5, 1));
  assert.equal(looseDate("מאי 2026"), d(2026, 5, 1));
  assert.ok(Number.isNaN(looseDate("גמישים")) && Number.isNaN(looseDate("")));
});

ok("מיון: עברית לפי א-ב, תאריכים לפי זמן, מטפל לפי שם העובד, ריקים בסוף בשני הכיוונים, יציב", () => {
  const rows = [L("1", { name: "בתיה", preferred_date: "1/6/2026", assigned_to: "m2" }), L("2", { name: "אורי", preferred_date: "", assigned_to: "m1" }), L("3", { name: "גל", preferred_date: "2026-03-01" }), L("4", { name: "אורי", preferred_date: "מאי 2026", assigned_to: "m1" })];
  const nameOf = (id?: string) => ({ m1: "שירה", m2: "אבי" })[id as "m1"];
  const by = (key: string, dir: 1 | -1) => sortRows(rows, { key, dir }, SHEET_FIELDS, nameOf).map((r) => r.id).join();
  assert.equal(by("name", 1), "2,4,1,3");
  assert.equal(by("name", -1), "3,1,2,4");
  assert.equal(by("preferred_date", 1), "3,4,1,2");
  assert.equal(by("preferred_date", -1), "1,4,3,2");
  assert.equal(by("assigned_to", 1), "1,2,4,3");
  assert.equal(sortRows(rows, null, SHEET_FIELDS, nameOf), rows);
});

ok("סינון תאריך: כולל הקצוות, ליד בלי תאריך קריא יוצא", () => {
  const f = { key: "event_date", from: "2026-05-01", to: "2026-05-31" };
  assert.ok(inDateRange(L("1", { event_date: "2026-05-01" }), f));
  assert.ok(inDateRange(L("1", { event_date: "2026-05-31" }), f));
  assert.ok(!inDateRange(L("1", { event_date: "2026-06-01" }), f));
  assert.ok(!inDateRange(L("1"), f));
  assert.ok(inDateRange(L("1"), null));
});

ok("חיפוש: כמה מילים בכל סדר, בלי תלות באותיות גדולות, טלפון גם בלי מקפים; אינדקס של 1,200 לידים + 5 חיפושים מתחת ל-300ms", () => {
  const leads = Array.from({ length: 1200 }, (_, i) => L("x" + i, { name: i === 777 ? "Dana ויובל כהן" : "זוג " + i, phone: `050-123-${String(i).padStart(4, "0")}`, venue: i % 2 ? "גן ורדים" : "אולם הים" }));
  const t0 = performance.now();
  const idx = searchIndex(leads);
  const hit = (q: string) => leads.filter((l) => matches(idx, l.id, q)).map((l) => l.id);
  assert.deepEqual(hit("כהן dana"), ["x777"]);
  assert.deepEqual(hit("0501230777"), ["x777"]);
  assert.deepEqual(hit("050-123-0777"), ["x777"]);
  assert.equal(hit("ורדים").length, 600);
  assert.equal(hit("").length, 1200);
  const ms = performance.now() - t0;
  assert.ok(ms < 300, `איטי: ${ms}ms`);
});

ok('כמה מילים = AND: "בדיקה 1199" מתוך 1,200 לידים "בדיקה N" = ליד אחד (לא 1,062); גם בחיפוש הכללי (⌘K) ובאירועים שעברו', async () => {
  const many = Array.from({ length: 1200 }, (_, i) => L("B" + (i + 1), { name: "בדיקה " + (i + 1), phone: "052-000-0000" }));
  const idx = searchIndex(many);
  assert.deepEqual(many.filter((l) => matches(idx, l.id, "בדיקה 1199")).map((l) => l.name), ["בדיקה 1199"]);
  assert.deepEqual(many.filter((l) => matches(idx, l.id, "1199 בדיקה")).map((l) => l.name), ["בדיקה 1199"]);
  assert.equal(many.filter((l) => matches(idx, l.id, "בדיקה")).length, 1200);
  assert.equal(many.filter((l) => matches(idx, l.id, "בדיקה 99999")).length, 0);
  const { globalSearch } = await import("../src/lib/globalSearch");
  const g = globalSearch({ leads: many, suppliers: [], calendar_items: [], tasks: [], members: [] }, "בדיקה 1199");
  assert.deepEqual(g.map((x) => [x.type, x.total]), [["lead", 1]]);
  const { matchEvent } = await import("../src/lib/eventList");
  assert.equal(many.filter((l) => matchEvent(l, "בדיקה 1199")).length, 1);
  assert.equal(many.filter((l) => matchEvent(l, "1199 בדיקה")).length, 1);
});

ok("חלון גלילה: רק השורות שעל המסך + עודף; הרווחים שומרים על גובה הרשימה", () => {
  const w = windowRange(4800, 800, 48, 1200, 10);
  assert.deepEqual([w.start, w.end], [90, 127]);
  assert.equal(w.top + (w.end - w.start) * 48 + w.bottom, 1200 * 48);
  const z = windowRange(0, 800, 48, 5);
  assert.deepEqual([z.start, z.end, z.bottom], [0, 5, 0]);
});

Promise.all(pending).then(
  () => console.log(`\nכל ${n} בדיקות טבלת הלידים עברו`),
  (e) => (console.error(e), process.exit(1)),
);
