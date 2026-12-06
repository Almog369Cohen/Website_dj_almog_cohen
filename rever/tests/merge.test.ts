/** מיזוג שלושה-כיווני: שני עובדים עורכים במקביל, אף שינוי לא הולך לאיבוד, והתנגשות אמיתית מזוהה. זהה ב-TS וב-Code.gs */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { merge3 } from "../src/lib/merge";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const ctx: Record<string, unknown> = {};
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx);
const gas = (b: unknown, m: unknown, t: unknown) => JSON.parse(JSON.stringify((ctx.merge3_ as (...a: unknown[]) => unknown)(b, m, t) ?? null));
const J = JSON.stringify;
const both = (b: unknown, m: unknown, t: unknown) => {
  const a = merge3(b, m, t);
  assert.deepEqual(JSON.parse(J(a ?? null)), gas(b, m, t), `TS ≠ Code.gs: ${J([b, m, t])}`);
  return a;
};

ok("לו״ז: שני עובדים מוסיפים שורה במקביל = שתיהן נשמרות; מחיקה של אחד ועריכה של השני נשמרות", () => {
  const base = J([{ id: "1", time: "19:00", title: "קבלת פנים" }]);
  const mine = J([{ id: "1", time: "19:00", title: "קבלת פנים" }, { id: "a", time: "21:00", title: "חופה" }]);
  const theirs = J([{ id: "1", time: "19:00", title: "קבלת פנים" }, { id: "b", time: "23:00", title: "ריקודים" }]);
  assert.deepEqual(JSON.parse(String(both(base, mine, theirs)!.value)).map((x: { id: string }) => x.id), ["1", "b", "a"]);
  const m2 = J([{ id: "1", time: "19:30", title: "קבלת פנים" }]), t2 = J([]);
  assert.deepEqual(JSON.parse(String(both(base, m2, t2)!.value)), []); // הם מחקו, אני ערכתי: המחיקה נשארת
  const m3 = J([]), t3 = J([{ id: "1", time: "19:00", title: "קבלת פנים" }, { id: "b", title: "x" }]);
  assert.deepEqual(JSON.parse(String(both(base, m3, t3)!.value)).map((x: { id: string }) => x.id), ["b"]);
});
ok("אותו פריט נערך אחרת אצל שניהם / טקסט חופשי ששניהם שינו = התנגשות (לא דריסה שקטה)", () => {
  const base = J([{ id: "1", title: "א" }]);
  assert.equal(both(base, J([{ id: "1", title: "ב" }]), J([{ id: "1", title: "ג" }])), null);
  assert.equal(both("הערה", "הערה שלי", "הערה שלהם"), null);
  assert.deepEqual(both("הערה", "הערה שלי", "הערה"), { value: "הערה שלי" });
  assert.deepEqual(both("הערה", "הערה", "הערה שלהם"), { value: "הערה שלהם" });
  assert.deepEqual(both("", "חדש", "חדש"), { value: "חדש" });
});
ok("צ'קליסט (אובייקט) ופריטים נוספים (רשימת ערכים): מיזוג לפי מפתח / ערך", () => {
  const r = both(J({ contract: true }), J({ contract: true, deposit: true }), J({ contract: true, meeting: true }));
  assert.deepEqual(JSON.parse(String(r!.value)), { contract: true, meeting: true, deposit: true });
  assert.equal(both(J({ a: true }), J({ a: false }), J({ a: "x" })), null);
  assert.deepEqual(JSON.parse(String(both(J(["x"]), J(["x", "y"]), J([]))!.value)), ["y"]);
  assert.deepEqual(JSON.parse(String(both(undefined, J([{ id: "a" }]), J([{ id: "b" }]))!.value)).map((x: { id: string }) => x.id), ["b", "a"]);
});
ok("300 מקרים אקראיים: TS ו-Code.gs זהים", () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const list = () => J(Array.from({ length: Math.floor(rnd() * 4) }, () => ({ id: String(Math.floor(rnd() * 5)), v: Math.floor(rnd() * 3) })).filter((x, i, a) => a.findIndex((y) => y.id === x.id) === i));
  const obj = () => J(Object.fromEntries(Array.from({ length: Math.floor(rnd() * 3) }, () => ["k" + Math.floor(rnd() * 4), rnd() > 0.5])));
  for (let i = 0; i < 300; i++) {
    const g = [list, obj, () => (rnd() > 0.5 ? "טקסט" + Math.floor(rnd() * 3) : "")][i % 3];
    both(g(), g(), g());
  }
});
console.log(`כל ${n} בדיקות המיזוג עברו`);
