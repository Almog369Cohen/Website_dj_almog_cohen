// הכנסה של רבר לאירוע (החלטת אלמוג 15.12): שכר הפקה (נסגר, אחרת צפוי שהוזן) + רווח מספקים (מחיר − עלות בשורה).
// התקציב של הזוג (מחיר הליד, שורות בלי עלות, תשלומים לספקים / לאולם) לא נספר כהכנסה. בלי שכר שהוזן = "חסר שכר הפקה".
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { enteredExpected, feeAmounts, monthlyBalance, reverIncomeOf, reverIncomeSummary } from "../src/lib/money";
import { incomeKpi } from "../src/lib/moneyCoverage";
import { clientView } from "../src/lib/portal";
import type { DB, EventPlan, Lead } from "../src/lib/types";

let seq = 0;
const L = (x: Partial<Lead>): Lead => ({ id: "R" + ++seq, name: "זוג סינתטי " + seq, phone: "050", status: "won", event_type: "חתונה", source: "אתר", created_at: "2026-01-01T00:00:00Z", ...x }) as Lead;
const items = (xs: object[]) => JSON.stringify(xs.map((x, i) => ({ id: "i" + i, service: "שירות " + i, show_client: true, ...x })));
let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));

ok("סכום קבוע: הסכום כמו שהוזן; כולל מע\"מ (ברירת מחדל) / לפני מע\"מ", () => {
  const incl = reverIncomeOf(L({ price: 200000, fee_type: "fixed", fee_value: 11800 }));
  assert.deepEqual([incl.feeSource, incl.feeType, incl.fee, incl.feeNet, incl.income], ["actual", "fixed", 11800, 10000, 11800]);
  const excl = reverIncomeOf(L({ price: 200000, fee_type: "fixed", fee_value: 10000, fee_vat: "excl" }));
  assert.deepEqual([excl.fee, excl.feeNet, excl.incomeNet], [11800, 10000, 10000]);
  // מע"מ מההגדרות
  assert.deepEqual(feeAmounts({ fee_type: "fixed", fee_value: 10000, fee_vat: "excl" }, undefined, 17), { gross: 11700, net: 10000 });
});

ok("אחוז: % ממחיר העסקה (l.price), גם '% מהעסקה' וגם '% בנוסף'; אחוז בלי מחיר = חסר", () => {
  assert.equal(reverIncomeOf(L({ price: 150000, fee_type: "pct", fee_value: 10 })).fee, 15000);
  const plus = reverIncomeOf(L({ price: 100000, fee_type: "pct_plus", fee_value: 10, fee_vat: "excl" }));
  assert.deepEqual([plus.fee, plus.feeNet], [11800, 10000]);
  const noBase = reverIncomeOf(L({ fee_type: "pct", fee_value: 10 }));
  assert.deepEqual([noBase.feeSource, noBase.fee, noBase.income], ["missing", 0, 0]);
});

ok("נסגר גובר על צפוי; בלי נסגר: הצפוי שהוזן, מסומן 'צפוי'", () => {
  const both = reverIncomeOf(L({ price: 100000, fee_type: "fixed", fee_value: 9000, exp_fee_type: "fixed", exp_fee_value: 5000 }));
  assert.deepEqual([both.feeSource, both.fee], ["actual", 9000]);
  const exp = reverIncomeOf(L({ price: 100000, exp_fee_type: "pct", exp_fee_value: 8, exp_fee_vat: "excl" }));
  assert.deepEqual([exp.feeSource, exp.feeType, exp.fee, exp.feeNet], ["expected", "pct", 9440, 8000]);
  // אחוז רבר שנשמר בליד = צפוי (% מהעסקה, כולל מע"מ)
  const pct = reverIncomeOf(L({ price: 100000, rever_pct: 7 }));
  assert.deepEqual([pct.feeSource, pct.fee], ["expected", 7000]);
  // שכר שנסגר בלי ערך: נופל לצפוי
  assert.equal(reverIncomeOf(L({ price: 100000, fee_type: "fixed", exp_fee_type: "fixed", exp_fee_value: 4000 })).feeSource, "expected");
});

ok("חסר שכר הפקה: בלי נסגר ובלי צפוי שהוזן. ברירת המחדל 10% לא נספרת (ניחוש)", () => {
  const l = L({ price: 300000 });
  assert.equal(enteredExpected(l), null);
  const r = reverIncomeOf(l);
  assert.deepEqual([r.feeSource, r.fee, r.income, r.turnover], ["missing", 0, 0, 300000]);
  assert.equal(reverIncomeOf(L({ price: 300000, rever_pct: 0, exp_fee_value: 0 })).feeSource, "missing");
});

ok("רווח מספקים: מחיר − עלות בשורות עם שניהם; שורה בלי עלות = כסף של הזוג; עלות בלי מחיר = לא ידוע (נספר בנפרד)", () => {
  const r = reverIncomeOf(
    L({
      price: 1,
      fee_type: "fixed",
      fee_value: 5000,
      money_items: items([
        { service: "אולם", price: 120000 }, // הזוג משלם לאולם: לא הכנסה
        { service: "צילום", price: 9000, cost: 7500 }, // רווח 1500
        { service: "די ג'יי", price: 6000, cost: 6500 }, // הפסד 500 (נספר כמו שהוא)
        { service: "פרחים", price: 0, cost: 3000 }, // עלות בלי מחיר
      ]),
    }),
  );
  assert.deepEqual([r.supplierProfit, r.profitLines, r.costNoPrice, r.fee, r.income], [1000, 2, 1, 5000, 6000]);
  assert.equal(r.turnover, 135000); // הסה"כ של הזוג: מוצג בנפרד, לא בהכנסה
  assert.equal(r.incomeNet, Math.round(5000 / 1.18) + Math.round(1000 / 1.18));
});

ok("רווח מספקים בלי שכר הפקה: ההכנסה = הרווח, והאירוע עדיין 'חסר שכר הפקה'", () => {
  const r = reverIncomeOf(L({ money_items: items([{ price: 10000, cost: 8000 }]) }));
  assert.deepEqual([r.feeSource, r.income], ["missing", 2000]);
});

ok("סיכום: רק אירועים סגורים; נסגר / צפוי / חסר; התקציב של הזוג לא בהכנסה", () => {
  const leads = [
    L({ price: 400000, fee_type: "fixed", fee_value: 20000 }),
    L({ price: 250000, exp_fee_type: "fixed", exp_fee_value: 12000 }),
    L({ price: 6000000 }), // התקציב הגדול: חסר שכר הפקה, 0 הכנסה
    L({ price: 900000, status: "quote", fee_type: "fixed", fee_value: 50000 }), // לא סגור
  ];
  const s = reverIncomeSummary(leads);
  assert.deepEqual([s.events, s.income, s.feeActual, s.feeExpected, s.actual, s.expected, s.missingFee.length, s.turnover], [3, 32000, 20000, 12000, 1, 1, 1, 6650000]);
  assert.equal(s.missingFee[0].price, 6000000);
});

ok("סיכום חודשי: הכנסה, מתוכה צפוי, חסרים ומחזור בנפרד; רווח נקי = הכנסה − הוצאות", () => {
  const leads = [
    L({ event_date: "2027-03-01", price: 100000, fee_type: "fixed", fee_value: 10000 }),
    L({ event_date: "2027-03-15", price: 80000, exp_fee_type: "fixed", exp_fee_value: 6000 }),
    L({ event_date: "2027-03-20", price: 500000 }),
  ];
  const mar = monthlyBalance(leads, [{ date: "2027-03-05", amount: 4000 }], 2027).find((m) => m.month === "2027-03")!;
  assert.deepEqual([mar.events, mar.income, mar.expected, mar.missingFee, mar.turnover, mar.expenses, mar.net], [3, 16000, 6000, 1, 680000, 4000, 12000]);
});

ok("פרטיות: שום דבר חדש לא מגיע לזוג (שכר / רווח / עלות), בשני השרתים", () => {
  const lead = L({ id: "pv", price: 100000, fee_type: "fixed", fee_value: 7777, exp_fee_type: "fixed", exp_fee_value: 6666, rever_pct: 9, money_items: items([{ price: 9000, cost: 5555 }]) });
  const plan = { id: "pv", portal_enabled: true, portal_sections: JSON.stringify({ payments: true }) } as unknown as EventPlan;
  const db = { payments: [], docs: [], settings: [{ id: "main", business_name: "רבר" }], members: [], suppliers: [] } as unknown as DB;
  const ctx: Record<string, unknown> = {};
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx);
  for (const v of [clientView({ lead, plan, db }), (ctx.clientView_ as (...a: unknown[]) => unknown)(lead, plan, [], [], db.settings, [])]) {
    const flat = JSON.stringify(v);
    for (const secret of ["7777", "6666", "5555", "3445", "income", "supplierProfit", "feeSource", "turnover", "rever_pct"]) assert.ok(!flat.includes(secret), "דלף לזוג: " + secret);
  }
});

ok("KPI הכנסות: רוב האירועים בלי שכר = '—' (לא ₪0 ולא סכום חלקי); חלקי; מלא; ריק", () => {
  assert.deepEqual(incomeKpi({ events: 28, missing: 28, counted: 3 }, "₪4,700"), { v: "—", note: "חסר שכר הפקה ב-28 מ-28 אירועים" });
  assert.deepEqual(incomeKpi({ events: 5, missing: 5, counted: 0 }, "₪0"), { v: "—", note: "חסר שכר הפקה ב-5 אירועים" });
  assert.deepEqual(incomeKpi({ events: 4, missing: 1, counted: 3 }, "₪30,000"), { v: "₪30,000", note: "חלקי: חסר שכר הפקה ב-1 אירועים" });
  assert.deepEqual(incomeKpi({ events: 2, missing: 0, counted: 2 }, "₪9,000"), { v: "₪9,000" });
  assert.deepEqual(incomeKpi({ events: 0, missing: 0, counted: 0 }, "₪0"), { v: "—", note: undefined });
});

console.log(`\n${n} בדיקות הכנסת רבר עברו`);
