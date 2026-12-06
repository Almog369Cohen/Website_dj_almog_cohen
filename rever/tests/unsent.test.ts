/** שינויים שעוד לא נשמרו: רענון לא זורק אותם (מונחים מעל מה שהגיע מהשרת), ויוצאים מהתור רק באישור השרת */
import assert from "node:assert/strict";
import { ack, overlay, rebaseRow, type Unsent } from "../src/lib/unsent";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const J = JSON.stringify;

ok("רענון באמצע הקלדה: הכותרת שלי נשארת, ומה שאחרים הוסיפו בינתיים מופיע", () => {
  const base = { id: "P", timeline: J([{ id: "g2", title: "" }]), requests: "ישן" };
  const local = { ...base, timeline: J([{ id: "g2", title: "גל 2" }]) }; // הקלדתי, השרת עוד לא אישר
  const server = { id: "P", timeline: J([{ id: "g2", title: "" }, { id: "a1", title: "של ארד" }]), requests: "חדש", row_rev: 19 };
  const r = rebaseRow(server, local, base);
  assert.deepEqual(JSON.parse(String(r.timeline)), [{ id: "g2", title: "גל 2" }, { id: "a1", title: "של ארד" }]);
  assert.equal(r.requests, "חדש"); // שדה שלא נגעתי בו: מהשרת
  assert.equal(r.row_rev, 19);
});

ok("שורה חדשה שעוד לא הגיעה לשרת לא נעלמת ברענון; שורה של טבלה אחרת לא מושפעת", () => {
  const u: Unsent = { table: "event_plans", row: { id: "NEW", timeline: J([{ id: "x", title: "שלי" }]) }, base: { id: "NEW" }, seq: 1, tries: 0 };
  const db = { event_plans: [{ id: "P" }], leads: [{ id: "L" }] };
  const out = overlay(db, [u]);
  assert.deepEqual(out.event_plans.map((p) => p.id), ["P", "NEW"]);
  assert.equal(out.leads, db.leads);
});

ok("יוצא מהתור רק באישור; שינוי שנוסף בזמן השליחה נשאר, עם הבסיס = מה שנשלח", () => {
  const m = new Map<string, Unsent>();
  const a: Unsent = { table: "event_plans", row: { id: "P", t: "1" }, base: { id: "P" }, seq: 1, tries: 2 };
  m.set("k", a);
  ack(m, "k", a);
  assert.equal(m.size, 0);
  m.set("k", a);
  const b: Unsent = { ...a, row: { id: "P", t: "2" }, seq: 2 };
  m.set("k", b); // נוסף בזמן ש-a באוויר
  ack(m, "k", a);
  assert.deepEqual(m.get("k"), { ...b, base: a.row, tries: 0, error: undefined });
});

console.log(`\nכל ${n} בדיקות השינויים שלא נשמרו עברו`);
