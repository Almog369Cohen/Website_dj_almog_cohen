/**
 * "מי בכרטיס עכשיו" בטבלת הלידים (readOfficePeers): רק מזהה ושם עובד ומזהה ליד, בלי אותי, בלי מי שלא התעדכן,
 * ובלי רשומות שבורות. נתונים סינתטיים.
 */
import assert from "node:assert/strict";
import { readOfficePeers } from "../src/lib/live";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const NOW = 1_000_000_000;

ok("עובד אחר בכרטיס: מופיע עם הליד שלו", () => {
  const r = readOfficePeers({ a: [{ id: "liel", name: "ליאל", lead: "L1", ts: NOW - 1000 }] }, "gal", NOW);
  assert.deepEqual(r, [{ id: "liel", name: "ליאל", lead: "L1", ts: NOW - 1000 }]);
});
ok("אני לא מסמן את עצמי", () => {
  assert.equal(readOfficePeers({ a: [{ id: "gal", name: "גל", lead: "L1", ts: NOW }] }, "gal", NOW).length, 0);
});
ok("לא בכרטיס (lead ריק) = אין סימון", () => {
  assert.equal(readOfficePeers({ a: [{ id: "liel", name: "ליאל", lead: "", ts: NOW }] }, "gal", NOW).length, 0);
});
ok("לא התעדכן 30 שניות (טאב שנסגר) = נעלם", () => {
  assert.equal(readOfficePeers({ a: [{ id: "liel", name: "ליאל", lead: "L1", ts: NOW - 31_000 }] }, "gal", NOW).length, 0);
});
ok("אותו עובד בשני טאבים על אותו ליד = סימון אחד; על שני לידים = שניים", () => {
  const same = readOfficePeers({ a: [{ id: "liel", name: "ליאל", lead: "L1", ts: NOW - 5000 }], b: [{ id: "liel", name: "ליאל", lead: "L1", ts: NOW }] }, "gal", NOW);
  assert.equal(same.length, 1);
  assert.equal(same[0].ts, NOW);
  const two = readOfficePeers({ a: [{ id: "liel", name: "ליאל", lead: "L1", ts: NOW }], b: [{ id: "liel", name: "ליאל", lead: "L2", ts: NOW }] }, "gal", NOW);
  assert.deepEqual(two.map((p) => p.lead).sort(), ["L1", "L2"]);
});
ok("רשומות שבורות / בלי שם / בלי מזהה = מתעלמים, בלי שגיאה", () => {
  const r = readOfficePeers({ a: [null as never, { id: 5, name: "x", lead: "L1", ts: NOW } as never, { id: "x", lead: "L1", ts: NOW } as never, { id: "y", name: "י", lead: 7, ts: NOW } as never] }, "gal", NOW);
  assert.equal(r.length, 0);
});
ok("רק השדות האלה עוברים הלאה (שום נתון נוסף מהערוץ)", () => {
  const r = readOfficePeers({ a: [{ id: "liel", name: "ליאל", lead: "L1", ts: NOW, phone: "050", notes: "סוד" } as never] }, "gal", NOW);
  assert.deepEqual(Object.keys(r[0]).sort(), ["id", "lead", "name", "ts"]);
});
console.log(`\n✓ ${n} בדיקות`);
