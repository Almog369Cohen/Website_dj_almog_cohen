/** סדר החלקים בלוח (Board): שמור, חלק חדש, הזזה, גרירה, שמירה עמידה */
import assert from "node:assert/strict";
import { applyOrder, isCustom, moveBy, moveTo, orderKey, readOrder, writeOrder } from "../src/lib/boardOrder";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const ids = ["a", "b", "c", "d"];

ok("בלי שמור: סדר הקוד", () => assert.deepEqual(applyOrder(ids, null), ids));
ok("שמור מכובד", () => assert.deepEqual(applyOrder(ids, ["c", "a", "d", "b"]), ["c", "a", "d", "b"]));
ok("מזהה שנמחק נזרק, כפילות נזרקת", () => assert.deepEqual(applyOrder(ids, ["x", "b", "b", "a", "c", "d"]), ["b", "a", "c", "d"]));
ok("חלק חדש נכנס אחרי השכן שלו בקוד", () => assert.deepEqual(applyOrder(ids, ["d", "a", "b"]), ["d", "a", "b", "c"]));
ok("חלק חדש ראשון בקוד נכנס בהתחלה", () => assert.deepEqual(applyOrder(ids, ["c", "b", "d"]), ["a", "c", "b", "d"]));
ok("למעלה / למטה, ובקצה בלי שינוי", () => {
  assert.deepEqual(moveBy(ids, "b", -1), ["b", "a", "c", "d"]);
  assert.deepEqual(moveBy(ids, "b", 1), ["a", "c", "b", "d"]);
  assert.equal(moveBy(ids, "a", -1), ids);
  assert.equal(moveBy(ids, "d", 1), ids);
});
ok("גרירה למטה ולמעלה", () => {
  assert.deepEqual(moveTo(ids, "a", "c"), ["b", "c", "a", "d"]);
  assert.deepEqual(moveTo(ids, "d", "b"), ["a", "d", "b", "c"]);
  assert.equal(moveTo(ids, "a", "a"), ids);
});
ok("סדר מותאם מזוהה", () => {
  assert.equal(isCustom(ids, ids), false);
  assert.equal(isCustom(ids, ["b", "a", "c", "d"]), true);
});
ok("מפתח לכל עובד ומסך", () => assert.equal(orderKey("u1", "/events/view", "prep"), "rever-board:u1:/events/view:prep"));
ok("שמירה וקריאה; ערך פגום / אחסון חסום לא מפילים", () => {
  const m = new Map<string, string>();
  const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  writeOrder(store, "k", ["b", "a"]);
  assert.deepEqual(readOrder(store, "k"), ["b", "a"]);
  writeOrder(store, "k", null);
  assert.equal(readOrder(store, "k"), null);
  m.set("k", "{oops");
  assert.equal(readOrder(store, "k"), null);
  m.set("k", "[1,2]");
  assert.equal(readOrder(store, "k"), null);
  const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } };
  assert.equal(readOrder(broken, "k"), null);
  writeOrder(broken, "k", ["a"]);
});
