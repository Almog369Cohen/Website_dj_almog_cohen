// "📅 פולואפ": טקסט התא, כפתור השמירה, לוח החודש. סינתטי
process.env.TZ = "Asia/Jerusalem";
import assert from "node:assert/strict";
import { atTime, fuChip, fuFull, monthGrid, quickAt } from "../src/lib/followChip";

const now = new Date(2026, 11, 9, 9, 30); // רביעי 9.12.2026
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).toISOString();
assert.equal(fuChip(undefined, now), null);
assert.deepEqual(fuChip(at(10, 10), now), { text: "מחר 10:00", late: false });
assert.deepEqual(fuChip(at(9, 16, 30), now), { text: "היום 16:30", late: false });
assert.deepEqual(fuChip(at(9, 8), now), { text: "היום 08:00", late: false }); // היום, שעה שעברה: לא באיחור (כמו isOverdue)
assert.deepEqual(fuChip(at(11, 12), now), { text: "יום ו׳ 12:00", late: false });
assert.deepEqual(fuChip(at(17, 12), now), { text: "17.12 12:00", late: false });
assert.deepEqual(fuChip(at(8, 10), now), { text: "באיחור · אתמול 10:00", late: true });
assert.deepEqual(fuChip(at(1, 19), now), { text: "באיחור · 1.12 19:00", late: true });
console.log("✓ תא: מחר / היום / יום ו׳ / 17.12 / באיחור · אתמול");
assert.equal(fuFull(atTime(new Date(2026, 11, 11), "12:00")), "יום ו׳ 11.12 12:00");
assert.equal(+quickAt(1, now), +new Date(2026, 11, 10, 10));
assert.equal(+quickAt(7, now), +new Date(2026, 11, 16, 10));
assert.equal(atTime(new Date(2026, 11, 11), "7:05").getHours(), 7);
console.log("✓ שמירה: 'יום ו׳ 11.12 12:00'; מהיר = 10:00");
const g = monthGrid(2026, 11); // דצמבר 2026 מתחיל ביום שלישי
assert.equal(g[0].slice(0, 2).every((x) => x === null), true);
assert.equal(g[0][2]?.getDate(), 1);
assert.equal(g.flat().filter(Boolean).length, 31);
assert.ok(g.every((w) => w.length === 7));
console.log("✓ לוח: דצמבר 2026 מתחיל בשלישי, 31 ימים, שבועות של 7");
