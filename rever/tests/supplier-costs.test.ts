/** מקור עלות אחד: העברת עלויות מטבלת הספקים הישנה לשורות הכסף, בלי כפילות ובלי דריסה, והרצה חוזרת לא משנה */
import assert from "node:assert/strict";
import { migrateSupplierCosts, moneyItems } from "../src/lib/money";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));

const lead = { money_items: JSON.stringify([
  { id: "a", service: "צילום", supplier: "סטודיו א", supplier_id: "sp1", price: 9000 },
  { id: "b", service: "דיג'יי", supplier: "די ג'יי ב", price: 7000, cost: 5000 },
]) };
const sups = JSON.stringify([
  { id: "s1", role: "צילום", name: "סטודיו א", supplier_id: "sp1", cost: 6300, confirmed: true },
  { id: "s2", role: "דיג'יי", name: "די ג'יי ב", cost: 4800 }, // לשורה כבר יש עלות: לא דורסים, לא כופלים
  { id: "s3", role: "תאורה", name: "אורות ג", cost: 3000 }, // אין שורה: נוצרת
  { id: "s4", role: "הסעות", name: "ד", phone: "050" }, // בלי עלות
]);

ok("עלות עוברת לשורה הקיימת (לפי מזהה ואז שם), שורה חדשה רק כשאין, ולא דורסים עלות קיימת", () => {
  const r = migrateSupplierCosts(lead, sups)!;
  const items = moneyItems({ money_items: r.money_items });
  assert.equal(items.length, 3);
  assert.equal(items.find((i) => i.id === "a")!.cost, 6300);
  assert.equal(items.find((i) => i.id === "b")!.cost, 5000);
  const c = items.find((i) => i.id === "mi_s3")!;
  assert.deepEqual([c.service, c.supplier, c.price, c.show_client, c.cost], ["תאורה", "אורות ג", 0, false, 3000]);
  assert.deepEqual([r.moved, r.kept], [2, 1]);
  assert.ok(JSON.parse(r.suppliers).every((s: { cost?: number }) => s.cost === undefined));
  assert.equal(JSON.parse(r.suppliers)[3].phone, "050"); // שאר השדות נשארים
  // סה"כ עלות אחד: 6,300 + 5,000 + 3,000 (ולא 19,000 + 5,000 משני מקורות)
  assert.equal(items.reduce((s, i) => s + (Number(i.cost) || 0), 0), 14300);
});
ok("הרצה חוזרת (גם אם הטבלה הישנה עוד עם עלויות) לא יוצרת שורה שנייה ולא כופלת", () => {
  const r1 = migrateSupplierCosts(lead, sups)!;
  const r2 = migrateSupplierCosts({ money_items: r1.money_items }, sups)!; // למשל עותק ישן של הטבלה
  assert.equal(moneyItems({ money_items: r2.money_items }).length, 3);
  assert.equal(r2.moved, 0);
  assert.equal(migrateSupplierCosts({ money_items: r1.money_items }, r1.suppliers), null); // אחרי ההעברה: אין מה להעביר
});
ok("קלט לא תקין / בלי עלויות: null", () => {
  assert.equal(migrateSupplierCosts(lead, "not json"), null);
  assert.equal(migrateSupplierCosts(lead, "{}"), null);
  assert.equal(migrateSupplierCosts(lead, JSON.stringify([{ id: "x", name: "y" }])), null);
});
console.log(`כל ${n} בדיקות העברת העלויות עברו`);
