/** רשימת האירועים: חודשים, התנגשות סוף שבוע, חיפוש. נתונים סינתטיים */
import assert from "node:assert/strict";
import { byMonth, matchEvent, monthLabel, weekendConflicts, weekendKey } from "../src/lib/eventList";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));

ok("כותרת חודש בעברית", () => assert.equal(monthLabel("2026-12-24"), "דצמבר 2026"));
ok("קבוצות לפי חודש בסדר הרשימה", () => {
  const g = byMonth(["2026-12-10", "2026-12-30", "2027-01-02"], (x) => x);
  assert.deepEqual(g.map((x) => [x.key, x.items.length]), [["2026-12", 2], ["2027-01", 1]]);
});
ok("סוף שבוע: חמישי–שבת לאותו מפתח, ראשון–רביעי בלי", () => {
  // 2026-12-10 = חמישי
  assert.equal(weekendKey("2026-12-10"), "2026-12-10");
  assert.equal(weekendKey("2026-12-11"), "2026-12-10");
  assert.equal(weekendKey("2026-12-12"), "2026-12-10");
  assert.equal(weekendKey("2026-12-13"), null);
  assert.equal(weekendKey("2026-12-09"), null);
});
ok("התנגשות: שני אירועים באותו סוף שבוע; אותו יום מסומן", () => {
  const m = weekendConflicts([
    { id: "a", event_date: "2026-12-10" },
    { id: "b", event_date: "2026-12-12" },
    { id: "c", event_date: "2026-12-12" },
    { id: "d", event_date: "2026-12-17" },
    { id: "e", event_date: "2026-12-14" },
  ]);
  assert.deepEqual(m.get("a"), { others: 2, sameDay: false });
  assert.deepEqual(m.get("b"), { others: 2, sameDay: true });
  assert.equal(m.has("d"), false);
  assert.equal(m.has("e"), false);
});
ok("חיפוש לפי שם / מקום / טלפון (בלי מקפים)", () => {
  const l = { name: "שירן ועומר", venue: "אולם הגן", phone: "050-1234567", event_type: "חתונה" };
  assert.ok(matchEvent(l, "שירן"));
  assert.ok(matchEvent(l, "הגן"));
  assert.ok(matchEvent(l, "0501234"));
  assert.ok(matchEvent(l, ""));
  assert.ok(!matchEvent(l, "בר מצווה"));
  // כמה מילים: כל המילים, בכל סדר ובכל שדה; מילה שלא קיימת = לא נמצא
  assert.ok(matchEvent(l, "שירן הגן"));
  assert.ok(matchEvent(l, "הגן שירן"));
  assert.ok(!matchEvent(l, "שירן דוד"));
  assert.ok(matchEvent(l, "050 123 4567"));
});
console.log(`\n✓ כל ${n} הבדיקות עברו`);
