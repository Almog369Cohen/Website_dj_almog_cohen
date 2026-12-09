/** שלב האירוע: אילו חלקים פתוחים, ו"יום האירוע" (לו"ז + ספקים + עכשיו). נתונים סינתטיים */
import assert from "node:assert/strict";
import { eventStage, matchWho, runOfShow, stageFolds } from "../src/lib/eventStage";
import type { Supplier, TimelineItem } from "../src/lib/types";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const open = (d: number | null) => Object.entries(stageFolds(eventStage(d))).filter(([, v]) => v).map(([k]) => k).sort();

ok("בלי תאריך / מעל 60 יום: רק הכנה", () => {
  assert.deepEqual(open(null), ["prep"]);
  assert.deepEqual(open(61), ["prep"]);
});
ok("15–60: הכנה + ספקים", () => {
  assert.deepEqual(open(60), ["prep", "suppliers"]);
  assert.deepEqual(open(15), ["prep", "suppliers"]);
});
ok("2–14: לו״ז + ספקים + הכנה", () => {
  assert.deepEqual(open(14), ["prep", "suppliers", "timeline"]);
  assert.deepEqual(open(2), ["prep", "suppliers", "timeline"]);
});
ok("0–1: מצב יום האירוע (כל החלקים סגורים, הכרטיס מעליהם)", () => {
  assert.equal(eventStage(1), "day");
  assert.equal(eventStage(0), "day");
  assert.deepEqual(open(0), []);
});
ok("עבר: הכנה (אחרי האירוע) + כסף", () => {
  assert.equal(eventStage(-1), "past");
  assert.deepEqual(open(-3), ["payments", "prep"]);
});

const S = (id: string, p: Partial<Supplier>): Supplier => ({ id, role: "", name: "", ...p });
const sup = [S("s1", { role: "צלם", name: "יוסי כהן", phone: "0501111111", arrival_time: "17:30" }), S("s2", { role: "די ג׳יי", name: "רבר", arrival_time: "16:00" }), S("s3", { role: "בר", name: "בר-אקספרס" })];
ok("'מי' בלו״ז מותאם לספק לפי תפקיד או שם", () => {
  assert.deepEqual(matchWho("צלם", sup).map((s) => s.id), ["s1"]);
  assert.deepEqual(matchWho("יוסי כהן", sup).map((s) => s.id), ["s1"]);
  assert.deepEqual(matchWho("די ג'יי", sup).map((s) => s.id), ["s2"]);
  assert.deepEqual(matchWho("", sup), []);
  assert.deepEqual(matchWho("קייטרינג", sup), []);
});

const tl: TimelineItem[] = [
  { id: "a", time: "19:30", title: "קבלת פנים", who: "בר" },
  { id: "b", time: "18:00", title: "צילומי זוג", who: "צלם" },
  { id: "c", time: "00:30", title: "סיום", who: "די ג׳יי" },
  { id: "d", time: "21:00", title: "חופה" },
];
ok("לו״ז ממוין (אחרי חצות בסוף), 'עכשיו' = השורה האחרונה שהתחילה", () => {
  const r = runOfShow(tl, sup, "19:45");
  assert.deepEqual(r.rows.map((x) => x.item.id), ["b", "a", "d", "c"]);
  assert.equal(r.now, 1);
  assert.deepEqual(r.rows[0].who.map((s) => s.id), ["s1"]);
  assert.equal(runOfShow(tl, sup, "12:00").now, -1);
  assert.equal(runOfShow(tl, sup, "01:00").now, 3);
  assert.equal(runOfShow(tl, sup, null).now, -1);
});
ok("שעות הגעה של ספקים, ממוינות", () => {
  assert.deepEqual(runOfShow(tl, sup, null).arrivals.map((s) => s.id), ["s2", "s1"]);
});
console.log(`\n✓ כל ${n} הבדיקות עברו`);
