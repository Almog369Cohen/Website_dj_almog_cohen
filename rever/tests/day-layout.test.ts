/**
 * תצוגת יום ביומן (אפיון ב3): כל פריט ברוחב מלא, ועמודות רק כשיש חפיפה אמיתית.
 * פריט ארוך (4 שעות ומעלה, למשל "יום במשרד" 09:30–18:00) הוא רקע: לא תופס עמודה ולא מצר את הפגישות. נתונים סינתטיים (14.12).
 */
import assert from "node:assert/strict";
import { BG_MIN, layoutGrid } from "../src/lib/agenda";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const day = new Date(2026, 11, 14);
const at = (h: number, m = 0) => new Date(2026, 11, 14, h, m).toISOString();
const it = (key: string, s: [number, number], e: [number, number]) => ({ key, start: at(...s), end: at(...e) });

ok("יום כמו 14.12: פריט 09:30–18:00 ברקע, והפגישות שלא חופפות זו לזו ברוחב מלא", () => {
  const items = [it("office", [9, 30], [18, 0]), it("a", [11, 15], [12, 15]), it("b", [13, 30], [14, 0]), it("c", [16, 0], [16, 30]), it("d", [20, 30], [21, 0])];
  const { placed } = layoutGrid(items as never, day, 3);
  const by = Object.fromEntries(placed.map((p) => [p.it.key, p]));
  assert.equal(by.office.bg, true);
  for (const k of ["b", "c", "d"]) assert.deepEqual([by[k].col, by[k].cols, by[k].span], [0, 1, 1], k);
  assert.equal(by.c.overBg, true);
  assert.equal(by.d.overBg, undefined, "20:30 אחרי הרקע: לא מוזח");
});
ok("חפיפה אמיתית בין פגישות: עדיין זו לצד זו", () => {
  const items = [it("office", [9, 30], [18, 0]), it("x", [12, 0], [12, 30]), it("y", [12, 0], [13, 0])];
  const { placed } = layoutGrid(items as never, day, 3);
  const fg = placed.filter((p) => !p.bg);
  assert.deepEqual(fg.map((p) => p.cols), [2, 2]);
});
ok(`קצר מ-${BG_MIN / 60} שעות = פריט רגיל`, () => {
  const { placed } = layoutGrid([it("long3", [9, 0], [12, 0]), it("m", [10, 0], [11, 0])] as never, day, 3);
  assert.ok(placed.every((p) => !p.bg));
  assert.deepEqual(placed.map((p) => p.cols), [2, 2]);
});
console.log(`\n✓ ${n} בדיקות תצוגת יום`);
