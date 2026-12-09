// אזור הלידים (סבב 2): מי ברשימה, חיפוש, פולואפ נגזר, מתכנן פולואפים, נרמול סטאטוס. סינתטי
import assert from "node:assert/strict";
import { baseLeads, isOpenLead, sortLeads } from "../src/lib/leadList";
import { matches, searchIndex } from "../src/lib/leadsGrid";
import type { Lead } from "../src/lib/types";
import { applyFilters } from "../src/lib/filters";
import { leadFilterDefs } from "../src/lib/leadFilters";
import { sortRows } from "../src/lib/leadsGrid";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const L = (id: string, x: Partial<Lead> = {}): Lead => ({ id, name: "זוג " + id, phone: "050000000" + id.slice(-1), status: "new", event_type: "חתונה", source: "שאלון", created_at: "2026-11-01T10:00:00Z", ...x }) as Lead;

ok("ברירת מחדל: רק פתוחים (בלי לא רלוונטי ובלי נסגרו); הכותרת והרשימה מאותה פונקציה", () => {
  const leads = [L("a"), L("b", { status: "lost", handling_status: "לא רלוונטי" }), L("c", { status: "won", handling_status: "אירוע נסגר" }), L("d", { handling_status: "לא רלוונטי" }), L("e", { status: "talk", handling_status: "פולו אפ" })];
  assert.deepEqual(baseLeads(leads).map((l) => l.id), ["a", "e"]);
  assert.equal(leads.filter(isOpenLead).length, baseLeads(leads).length);
});

ok("חיפוש: גם לא רלוונטי ונסגרו, בסוף; זוג שמתקשר שוב נמצא לפי טלפון", () => {
  const leads = [L("lost1", { name: "נועה ועידו", phone: "052-1234567", status: "lost", handling_status: "לא רלוונטי" }), L("open1", { name: "נועה כהן", phone: "0549999999" })];
  const idx = searchIndex(leads);
  const hits = sortLeads(baseLeads(leads, { searching: true }).filter((l) => matches(idx, l.id, "נועה")));
  assert.deepEqual(hits.map((l) => l.id), ["open1", "lost1"]);
  assert.deepEqual(baseLeads(leads, { searching: true }).filter((l) => matches(idx, l.id, "0521234567")).map((l) => l.id), ["lost1"]);
  assert.deepEqual(baseLeads(leads).filter((l) => matches(idx, l.id, "0521234567")), [], "בלי חיפוש: לא ברשימה");
});

ok("תאריך מועדף: סינון לפי חפיפה, מיון לפי תחילת הטווח, 'התאריך עבר' רק לפתוחים", () => {
  const leads = [
    L("aug", { preferred_date: "אוגוסט 27", inquiry_at: "2026-03-01" }),
    L("sum", { preferred_date: "קיץ 2027", inquiry_at: "2026-03-01" }),
    L("day", { preferred_date: "12/9/27" }),
    L("old", { preferred_date: "מאי 26", inquiry_at: "2026-01-01" }),
    L("oldLost", { preferred_date: "מאי 26", status: "lost", handling_status: "לא רלוונטי" }),
    L("none", { preferred_date: "גמישים" }),
  ];
  const defs = leadFilterDefs({ members: [], statuses: [], isDup: () => false, now: new Date("2026-12-09T10:00:00") });
  assert.deepEqual(applyFilters(leads, defs, { preferred: { from: "2027-08-15", to: "2027-08-20" } }).map((l) => l.id), ["aug", "sum"]);
  assert.deepEqual(applyFilters(leads, defs, { preferred: { from: "2027-09-01" } }).map((l) => l.id), ["day"]);
  assert.deepEqual(applyFilters(leads, defs, { pref_past: true }).map((l) => l.id), ["old"]);
  const sorted = sortRows(leads, { key: "preferred_date", dir: 1 }, [{ key: "preferred_date", kind: "text" }], () => undefined).map((l) => l.id);
  assert.deepEqual(sorted, ["old", "oldLost", "sum", "aug", "day", "none"]);
});

console.log(`\n${n} בדיקות לידים (סבב 2) עברו`);
