/** הכנה ל-P2 (שכר הפקה בסה"כ + מע"מ לשורה): כבוי = הסה"כ זהה בדיוק להיום. נתונים סינתטיים בלבד */
import assert from "node:assert/strict";
import { moneyOf } from "../src/lib/money";
import { compareTotals, lineAmounts, MONEY_V2, totalsV2 } from "../src/lib/moneyV2";
import type { Lead } from "../src/lib/types";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const L = (x: Partial<Lead>): Lead => ({ id: "L" + Math.random().toString(36).slice(2, 7), name: "זוג סינתטי", phone: "050", status: "won", event_type: "חתונה", source: "אתר", created_at: "2026-01-01T00:00:00Z", ...x }) as Lead;
const items = (xs: object[]) => JSON.stringify(xs.map((x, i) => ({ id: "i" + i, service: "שירות " + i, ...x })));

ok("כבוי בברירת מחדל (ההחלטה עוד לא התקבלה)", () => assert.deepEqual(MONEY_V2, { feeInTotal: false, lineVat: false }));

ok("בלי הדגלים: הסה\"כ זהה בדיוק ל-moneyOf, בכל סוג ליד (שורות / מחיר בלבד / שכר מכל סוג / שורה עם vat)", () => {
  const leads = [
    L({ price: 50000 }),
    L({ money_items: items([{ price: 12000 }, { price: 3500.5 }, { price: 0 }]) }),
    L({ price: 80000, fee_type: "pct_plus", fee_value: 10, fee_vat: "excl" }),
    L({ price: 80000, fee_type: "pct", fee_value: 12, fee_vat: "incl" }),
    L({ price: 60000, exp_fee_type: "pct_plus", exp_fee_value: 8 }),
    L({ money_items: items([{ price: 10000, vat: "excl" }, { price: 2000, vat: "none" }]) }),
    L({}),
  ];
  for (const l of leads) assert.equal(totalsV2(l).total, moneyOf(l).total, JSON.stringify(l));
  assert.deepEqual(compareTotals(leads, {}), []);
});

ok("מע\"מ לשורה: כולל / לפני / פטור", () => {
  assert.deepEqual(lineAmounts({ price: 11800 }), { net: 10000, vat: 1800, gross: 11800, mode: "incl" });
  assert.deepEqual(lineAmounts({ price: 10000, vat: "excl" }), { net: 10000, vat: 1800, gross: 11800, mode: "excl" });
  assert.deepEqual(lineAmounts({ price: 10000, vat: "none" }), { net: 10000, vat: 0, gross: 10000, mode: "none" });
  const l = L({ money_items: items([{ price: 11800 }, { price: 10000, vat: "excl" }, { price: 500, vat: "none" }]) });
  assert.deepEqual(((t) => [t.total, t.net, t.vat])(totalsV2(l, { lineVat: true })), [24100, 20500, 3600]);
});

ok("שכר הפקה בסה\"כ: רק '% בנוסף לעסקה'; '% מהעסקה' וסכום קבוע לא משנים את הסה\"כ", () => {
  const plus = L({ price: 100000, fee_type: "pct_plus", fee_value: 10, fee_vat: "incl" });
  assert.deepEqual(((t) => [t.total, t.feeAdded])(totalsV2(plus, { feeInTotal: true })), [110000, 10000]);
  const plusExcl = L({ price: 100000, fee_type: "pct_plus", fee_value: 10, fee_vat: "excl" });
  assert.deepEqual(((t) => [t.total, t.feeAdded, t.vat])(totalsV2(plusExcl, { feeInTotal: true })), [111800, 11800, 17054.24]);
  for (const fee_type of ["pct", "fixed"] as const) {
    const l = L({ price: 100000, fee_type, fee_value: 10 });
    assert.equal(totalsV2(l, { feeInTotal: true }).total, 100000, fee_type);
  }
  // עוד לא נסגר: לפי הצפוי
  assert.equal(totalsV2(L({ price: 50000, exp_fee_type: "pct_plus", exp_fee_value: 10 }), { feeInTotal: true }).total, 55000);
});

ok("compareTotals: רק האירועים שהיו משתנים, עם לפני / אחרי / הפרש", () => {
  const a = L({ name: "א", price: 100000, fee_type: "pct_plus", fee_value: 10 });
  const b = L({ name: "ב", price: 100000, fee_type: "pct", fee_value: 10 });
  assert.deepEqual(compareTotals([a, b], { feeInTotal: true }), [{ id: a.id, name: "א", now: 100000, next: 110000, diff: 10000 }]);
});

console.log(`כל ${n} בדיקות ההכנה ל-P2 עברו`);
