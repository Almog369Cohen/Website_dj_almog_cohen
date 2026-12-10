/** דף הלקוח, אמון: המפיק שמלווה, "עודכן לאחרונה", "הצעד הבא שלכם". זהה ב-portal.ts וב-Code.gs. נתונים סינתטיים */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { clientView } from "../src/lib/portal";
import type { DB, EventPlan, Lead, Member } from "../src/lib/types";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const ctx: Record<string, unknown> = {};
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx);
const gs = (lead: Lead, plan: EventPlan, members: Partial<Member>[]) => JSON.parse(JSON.stringify((ctx.clientView_ as (...a: unknown[]) => unknown)(lead, plan, [], [], [{ id: "main", business_name: "רבר" }], members, [])));
const ts = (lead: Lead, plan: EventPlan, members: Partial<Member>[]) => JSON.parse(JSON.stringify(clientView({ lead, plan, db: { payments: [], docs: [], settings: [{ id: "main", business_name: "רבר" }], members } as unknown as DB })));
const both = (lead: Lead, plan: EventPlan, members: Partial<Member>[]) => {
  const a = ts(lead, plan, members), b = gs(lead, plan, members);
  assert.deepEqual({ p: a.producer, u: a.updated_at, n: a.next_step }, { p: b.producer, u: b.updated_at, n: b.next_step });
  return a;
};
const lead = { id: "e", name: "דנה ויובל", status: "won", event_type: "חתונה", phone: "0", source: "x", created_at: "x", assigned_to: "m1" } as Lead;
const M = [{ id: "m1", name: "ליאל", title: "מפיקה", phone: "050-1112233", role: "member" }, { id: "m2", name: "ארד" }] as Partial<Member>[];
const tasks = JSON.stringify([
  { id: "t1", title: "לבחור שיר כניסה", done: true, order: 0 },
  { id: "t2", title: "תודה לאורחים", section: "after", order: 1 },
  { id: "t3", title: "לשלוח רשימת מוזמנים", start: "2027-01-10", order: 2 },
  { id: "t4", title: "טעימות", order: 3 },
]);

ok("מפיק: שם, תפקיד, טלפון (המטפל בליד)", () => {
  const v = both(lead, { id: "e", updated_at: "2026-12-08T10:00:00.000Z" } as EventPlan, M);
  assert.deepEqual(v.producer, { name: "ליאל", title: "מפיקה", phone: "050-1112233" });
  assert.equal(v.updated_at, "2026-12-08T10:00:00.000Z");
});
ok("בלי מטפל: אין מפיק (לא עובד אחר)", () => {
  const v = both({ ...lead, assigned_to: "" }, { id: "e" } as EventPlan, M);
  assert.equal(v.producer, undefined);
  assert.equal(v.updated_at, undefined);
});
ok("הצעד הבא: המשימה הפתוחה הראשונה של הזוג (לא 'אחרי'), רק כשחלק המשימות מוצג", () => {
  const on = both(lead, { id: "e", client_tasks: tasks, portal_sections: JSON.stringify({ tasks: true }) } as EventPlan, M);
  assert.deepEqual(on.next_step, { title: "לשלוח רשימת מוזמנים", start: "2027-01-10" });
  const off = both(lead, { id: "e", client_tasks: tasks } as EventPlan, M);
  assert.equal(off.next_step, undefined);
});
ok("כל המשימות בוצעו: אין צעד הבא", () => {
  const v = both(lead, { id: "e", client_tasks: JSON.stringify([{ id: "t1", title: "x", done: true }]), portal_sections: JSON.stringify({ tasks: true }) } as EventPlan, M);
  assert.equal(v.next_step, undefined);
});
ok("משימות צוות (רק הצוות רואה) לא יוצאות לדף הלקוח, גם כשכל החלקים פתוחים ויש הערות פנימיות", () => {
  const all = JSON.stringify({ status: true, tasks: true, guests: true, timeline: true, payments: true, suppliers: true, details: true });
  const plan = { id: "e", client_tasks: tasks, portal_sections: all, internal_notes: "הערה-פנימית-סודית" } as EventPlan;
  const db = { payments: [], docs: [], settings: [{ id: "main", business_name: "רבר" }], members: M, tasks: [{ id: "tk1", title: "משימת-צוות-סודית", lead_id: "e", status: "open" }] } as unknown as DB;
  const a = JSON.stringify(clientView({ lead, plan, db }));
  const b = JSON.stringify((ctx.clientView_ as (...a: unknown[]) => unknown)(lead, plan, [], [], [{ id: "main", business_name: "רבר" }], M, []));
  for (const out of [a, b]) {
    assert.ok(!out.includes("משימת-צוות-סודית"), "משימת צוות דלפה לדף הלקוח");
    assert.ok(!out.includes("הערה-פנימית-סודית"), "הערה פנימית דלפה לדף הלקוח");
  }
});
console.log(`\n✓ כל ${n} הבדיקות עברו`);
