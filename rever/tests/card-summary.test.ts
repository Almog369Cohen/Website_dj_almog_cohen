// כרטיס אירוע / ליד: "מה הלאה" ושורות הסיכום של האקורדיונים (src/lib/cardSummary.ts). נתונים סינתטיים
import assert from "node:assert/strict";
import { eventSummaries, lateText, moneyLine, nextUp } from "../src/lib/cardSummary";
import { planView } from "../src/lib/events";
import type { Guest, Lead, TeamTask } from "../src/lib/types";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const T = (id: string, p: Partial<TeamTask> = {}): TeamTask => ({ id, title: id, status: "open", lead_id: "L1", ...p });
const L = (p: Partial<Lead> = {}) => ({ id: "L1", name: "זוג", phone: "050", status: "won", event_type: "חתונה", source: "אתר", created_at: "2026-01-01", ...p }) as Lead;
const TODAY = "2026-12-08";

ok("מה הלאה: המשימה הפתוחה הכי מוקדמת של הצוות (לא של הזוג, לא של אירוע אחר), עם ימי איחור וכמה נוספות", () => {
  const tasks = [
    T("later", { due: "2026-12-20" }), T("nodate"), T("late", { due: "2026-12-06", assignee: "liel" }), T("done", { due: "2026-11-01", status: "done" }),
    T("couple", { due: "2026-11-01", who: "couple" }), T("other", { due: "2026-11-01", lead_id: "L2" }),
  ];
  const r = nextUp(tasks, L(), TODAY)!;
  assert.equal(r.kind, "task");
  assert.equal(r.kind === "task" && r.task.id, "late");
  assert.equal(r.kind === "task" && r.late, 2);
  assert.equal(r.kind === "task" && r.more, 2);
  assert.equal(lateText(2), "באיחור יומיים");
  assert.equal(lateText(1), "באיחור יום");
  assert.equal(lateText(5), "באיחור 5 ימים");
});

ok("מה הלאה: בלי משימות פתוחות = הפולואפ של הליד (באיחור אם עבר); בלי כלום = null", () => {
  assert.deepEqual(nextUp([T("d", { status: "done" })], L({ next_followup: "2026-12-07T09:00:00Z", followup_note: "לחזור" }), TODAY), { kind: "followup", at: "2026-12-07T09:00:00Z", note: "לחזור", late: true });
  assert.equal(nextUp([], L(), TODAY), null);
});

ok("שורות סיכום: ספקים (סגורים), מוזמנים (אישרו, לפי כמות), לו\"ז, הכנה, כסף רק עם הרשאה, קישור ללקוח", () => {
  const v = planView({
    id: "L1",
    suppliers: JSON.stringify([{ id: "1", role: "צילום", name: "א", confirmed: true }, { id: "2", role: "DJ", name: "ב", confirmed: true }, { id: "3", role: "פרחים", name: "ג" }]),
    timeline: JSON.stringify([{ id: "a", time: "20:00", title: "חופה" }, { id: "b", time: "19:00", title: "קבלת פנים" }]),
    portal_enabled: true, portal_token: "t", portal_sections: JSON.stringify({ status: true, guests: true }),
  });
  const guests = [{ id: "g1", lead_id: "L1", name: "א", count: 3, rsvp: "yes" }, { id: "g2", lead_id: "L1", name: "ב", count: 2, rsvp: "pending" }] as Guest[];
  const lead = L({ money_items: JSON.stringify([{ id: "m", service: "הפקה", price: 60000 }]), money_plan: JSON.stringify([{ id: "p", name: "מקדמה", amount: 36000, paid: { date: "2026-01-01", amount: 36000, method: "transfer" } }]) });
  const s = eventSummaries({ tasks: [T("x", { due: "2026-12-01" }), T("y")], guests, files: [] }, lead, v, { prices: true, today: TODAY });
  assert.equal(s.suppliers, "3 · 2 סגורים");
  assert.equal(s.guests, "5 · 3 אישרו");
  assert.equal(s.timeline, "2 שורות · מ-19:00");
  assert.match(s.prep, /2 משימות פתוחות \(1 באיחור\)/);
  assert.equal(s.payments, "שולם 60% · נותר ₪24,000");
  assert.equal(s.portal, "פעיל · 2 חלקים מוצגים");
  assert.equal(s.docs, "אין מסמכים");
  const noMoney = eventSummaries({ tasks: [], guests: [], files: [] }, lead, v, { prices: false, today: TODAY });
  assert.equal(noMoney.payments, undefined, "כסף רק למי שרואה מחירים");
  assert.equal(noMoney.guests, "עוד אין מוזמנים");
  assert.equal(moneyLine(L()), "אין סכומים");
});

console.log(`כל ${n} בדיקות הסיכום בכרטיס עברו`);
