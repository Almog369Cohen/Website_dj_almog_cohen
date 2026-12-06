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
const gas = (b: unknown, m: unknown, t: unknown) => JSON.parse(JSON.stringify((ctx.merge3_ as (...a: unknown[]) => unknown)(b, m, t)));
const J = JSON.stringify;
const both = (b: unknown, m: unknown, t: unknown) => {
  const a = merge3(b, m, t);
  assert.deepEqual(JSON.parse(J(a)), gas(b, m, t), `TS ≠ Code.gs: ${J([b, m, t])}`);
  return a;
};

ok("לו״ז: שני עובדים מוסיפים שורה במקביל = שתיהן נשמרות; מחיקה של אחד ועריכה של השני נשמרות", () => {
  const base = J([{ id: "1", time: "19:00", title: "קבלת פנים" }]);
  const mine = J([{ id: "1", time: "19:00", title: "קבלת פנים" }, { id: "a", time: "21:00", title: "חופה" }]);
  const theirs = J([{ id: "1", time: "19:00", title: "קבלת פנים" }, { id: "b", time: "23:00", title: "ריקודים" }]);
  const r0 = both(base, mine, theirs);
  assert.deepEqual([JSON.parse(String(r0.value)).map((x: { id: string }) => x.id), r0.clash], [["1", "b", "a"], false]);
  const m2 = J([{ id: "1", time: "19:30", title: "קבלת פנים" }]), t2 = J([]);
  const r2 = both(base, m2, t2); // הם מחקו, אני ערכתי (אחרון): העריכה מחזירה את הפריט, עם הודעה
  assert.deepEqual(JSON.parse(String(r2.value)).map((x: { time: string }) => x.time), ["19:30"]); assert.equal(r2.clash, true);
  const m3 = J([]), t3 = J([{ id: "1", time: "19:00", title: "קבלת פנים" }, { id: "b", title: "x" }]);
  assert.deepEqual(JSON.parse(String(both(base, m3, t3).value)).map((x: { id: string }) => x.id), ["b"]);
});
ok("אותו פריט: מיזוג לפי שדה; אותו שדה ממש / טקסט ששניהם שינו = האחרון נשמר + clash (להודעה)", () => {
  const base = J([{ id: "1", title: "א", time: "19:00" }]);
  const same = both(base, J([{ id: "1", title: "ב", time: "19:00" }]), J([{ id: "1", title: "ג", time: "19:00" }]));
  assert.deepEqual([JSON.parse(String(same.value))[0].title, same.clash], ["ב", true]);
  const diff = both(base, J([{ id: "1", title: "ב", time: "19:00" }]), J([{ id: "1", title: "א", time: "20:00" }])); // אני שיניתי שם, הוא שעה
  assert.deepEqual([JSON.parse(String(diff.value))[0], diff.clash], [{ id: "1", title: "ב", time: "20:00" }, false]);
  assert.deepEqual(both("הערה", "הערה שלי", "הערה שלהם"), { value: "הערה שלי", clash: true });
  assert.deepEqual(both("הערה", "הערה שלי", "הערה"), { value: "הערה שלי", clash: false });
  assert.deepEqual(both("הערה", "הערה", "הערה שלהם"), { value: "הערה שלהם", clash: false });
  assert.deepEqual(both("", "חדש", "חדש"), { value: "חדש", clash: false });
});
ok("צ'קליסט (אובייקט) ופריטים נוספים (רשימת ערכים): מיזוג לפי מפתח / ערך", () => {
  const r = both(J({ contract: true }), J({ contract: true, deposit: true }), J({ contract: true, meeting: true }));
  assert.deepEqual(JSON.parse(String(r.value)), { contract: true, meeting: true, deposit: true });
  assert.deepEqual(both(J({ a: true }), J({ a: false }), J({ a: "x" })), { value: J({ a: false }), clash: true });
  // check_meta: מפתח-אובייקט ממוזג שוב לפי מפתח (אני תאריך יעד, הוא הערה, לאותו פריט)
  const cm = both(J({ items: { venue: { due: "1" } } }), J({ items: { venue: { due: "2" } } }), J({ items: { venue: { due: "1", note: "x" } } }));
  assert.deepEqual([JSON.parse(String(cm.value)), cm.clash], [{ items: { venue: { due: "2", note: "x" } } }, false]);
  assert.deepEqual(JSON.parse(String(both(J(["x"]), J(["x", "y"]), J([])).value)), ["y"]);
  assert.deepEqual(JSON.parse(String(both(undefined, J([{ id: "a" }]), J([{ id: "b" }])).value)).map((x: { id: string }) => x.id), ["b", "a"]);
});
ok("בלי בסיס: אותו פריט אצל שנינו = מיזוג לפי שדה (העריכה שלי לא נבלעת), פריטים שונים = שניהם", () => {
  const r = both(undefined, J([{ id: "1", price: 21000 }, { id: "m", t: "שלי" }]), J([{ id: "1", price: 20000, cost: 14000 }, { id: "t", t: "שלו" }]));
  assert.deepEqual([JSON.parse(String(r.value)), r.clash], [[{ id: "1", price: 21000, cost: 14000 }, { id: "t", t: "שלו" }, { id: "m", t: "שלי" }], true]);
});
ok("אחד מוחק פריט ואחד עורך פריט אחר: שניהם נשמרים, בלי הודעה", () => {
  const base = J([{ id: "1", t: "א" }, { id: "2", t: "ב" }]);
  const r = both(base, J([{ id: "2", t: "ב" }]), J([{ id: "1", t: "א" }, { id: "2", t: "ב2" }]));
  assert.deepEqual([JSON.parse(String(r.value)), r.clash], [[{ id: "2", t: "ב2" }], false]);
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
