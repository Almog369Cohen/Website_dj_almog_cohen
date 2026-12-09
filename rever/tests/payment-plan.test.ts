/** הצעת תוכנית תשלומים 30/40/30. נתונים סינתטיים */
import assert from "node:assert/strict";
import { suggestPlan } from "../src/lib/paymentPlan";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));

ok("30/40/30, מעוגל ל-100, הסופי סוגר את ההפרש", () => {
  const p = suggestPlan(25_050, "2026-12-09", "2027-06-01");
  assert.deepEqual(p.map((x) => x.amount), [7500, 10000, 7550]);
  assert.equal(p.reduce((a, x) => a + x.amount, 0), 25_050);
  assert.deepEqual(p.map((x) => x.name), ["מקדמה", "תשלום ביניים", "תשלום סופי"]);
});
ok("מועדים: היום · 30 יום לפני · ביום האירוע", () => {
  const p = suggestPlan(30_000, "2026-12-09", "2027-06-01");
  assert.deepEqual(p.map((x) => x.due), ["2026-12-09", "2027-05-02", "2027-06-01"]);
});
ok("אירוע קרוב (פחות מ-30 יום): לביניים אין מועד", () => {
  assert.equal(suggestPlan(30_000, "2026-12-09", "2026-12-20")[1].due, undefined);
});
ok("בלי סכום: אין הצעה", () => assert.deepEqual(suggestPlan(0, "2026-12-09"), []));
ok("אחוזים לא תקינים → 30/40/30", () => assert.deepEqual(suggestPlan(10_000, "2026-12-09", undefined, [50, 10]).map((x) => x.amount), [3000, 4000, 3000]));
ok("אחוזים אחרים (50/50)", () => assert.deepEqual(suggestPlan(10_000, "2026-12-09", undefined, [50, 50]).map((x) => x.amount), [5000, 5000]));
console.log(`\n✓ כל ${n} הבדיקות עברו`);
