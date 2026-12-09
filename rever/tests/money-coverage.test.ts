// כספים: כיסוי (כמה אירועים סגורים עם סכום / תוכנית) ו"—" במקום ₪0 שאינו עובדה. סינתטי
import assert from "node:assert/strict";
import { kpiValue, moneyCoverage } from "../src/lib/moneyCoverage";
import type { Lead } from "../src/lib/types";

const W = (id: string, x: Partial<Lead> = {}) => ({ id, name: id, phone: "", status: "won", event_type: "חתונה", source: "", created_at: "2026-01-01", ...x }) as Lead;
const won = [
  ...Array.from({ length: 24 }, (_, i) => W("e" + i)),
  W("paid", { money_items: JSON.stringify([{ id: "a", service: "הפקה", price: 12000 }]), money_plan: JSON.stringify([{ id: "p", name: "מקדמה", amount: 3000, paid: { amount: 3000, date: "2026-01-02", method: "transfer" } }]) }),
];
const c = moneyCoverage(won);
assert.deepEqual([c.won, c.withTotal, c.withPlan, c.missing.length, c.low], [25, 1, 1, 24, true]);
assert.deepEqual(kpiValue(c, "₪12,000"), { v: "—", note: "חסר ב-24 אירועים" });
const most = moneyCoverage([won[24], won[24], won[0]].map((l, i) => ({ ...l, id: "x" + i })));
assert.deepEqual([most.low, kpiValue(most, "₪24,000").v, kpiValue(most, "₪24,000").note], [false, "₪24,000", "חלקי: חסר ב-1 אירועים"]);
assert.deepEqual(kpiValue(moneyCoverage([]), "₪0"), { v: "—", note: undefined });
assert.deepEqual(kpiValue(moneyCoverage([won[24]]), "₪12,000"), { v: "₪12,000" });
console.log("✓ כיסוי כספים: 25 סגורים · 1 עם סכום · 1 עם תוכנית → '—' + 'חסר ב-24 אירועים'; חלקי; מלא; ריק");
