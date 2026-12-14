/** דף הלקוח, אמון: המפיק שמלווה, "עודכן לאחרונה", "הצעד הבא שלכם". זהה ב-portal.ts וב-Code.gs. נתונים סינתטיים */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { clientView } from "../src/lib/portal";
import { timelineTemplate } from "../src/lib/events";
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

ok("מפיק: כשהודלק + 'טלפון אישי' = שם, תפקיד, טלפון (המטפל בליד). updated_at לא נשלח", () => {
  const v = both(lead, { id: "e", updated_at: "2026-12-08T10:00:00.000Z", portal_sections: JSON.stringify({ producer: true, producer_phone: true }) } as EventPlan, M);
  assert.deepEqual(v.producer, { name: "ליאל", title: "מפיקה", phone: "050-1112233" });
  assert.equal(v.updated_at, undefined);
});
ok("בלי מטפל: אין מפיק (לא עובד אחר)", () => {
  const v = both({ ...lead, assigned_to: "" }, { id: "e" } as EventPlan, M);
  assert.equal(v.producer, undefined);
  assert.equal(v.updated_at, undefined);
});
// ב23 (14.12): הצעד הבא = משימת הגאנט "ע"י הזוג" הפתוחה עם תאריך היעד הקרוב. client_tasks כבר לא מקור
const gantt = JSON.stringify({ at: "x", items: [
  { title: "הושבה", status: "todo", due: "2027-01-20", note: 'ע"י הזוג', couple: true },
  { title: "פנימי-צוות", status: "todo", due: "2027-01-01" },
  { title: "תיק אישי", status: "doing", due: "2027-01-10", note: 'ע"י הזוג', couple: true },
  { title: "בוצע", status: "done", due: "2027-01-05", couple: true },
] });
ok("הצעד הבא: משימת הזוג הפתוחה הקרובה מהגאנט, רק כשחלק המשימות מוצג", () => {
  const on = both(lead, { id: "e", gantt, client_tasks: tasks, portal_sections: JSON.stringify({ tasks: true }) } as EventPlan, M);
  assert.deepEqual(on.next_step, { title: "תיק אישי", start: "2027-01-10" });
  const off = both(lead, { id: "e", gantt, client_tasks: tasks } as EventPlan, M);
  assert.equal(off.next_step, undefined);
});
ok("כל משימות הזוג בגאנט הושלמו: אין צעד הבא", () => {
  const v = both(lead, { id: "e", gantt: JSON.stringify({ items: [{ title: "x", status: "done", couple: true }] }), client_tasks: tasks, portal_sections: JSON.stringify({ tasks: true }) } as EventPlan, M);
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
ok("פרטיות קודם (11.12): המפיק כבוי כברירת מחדל; כשהודלק בלי 'טלפון אישי' = שם ותפקיד בלבד", () => {
  for (const ps of [{}, { timeline: true }, { producer: false }]) {
    const off = both(lead, { id: "e", portal_sections: JSON.stringify(ps) } as EventPlan, M);
    assert.equal(off.producer, undefined, "המפיק יצא בלי שהודלק");
    assert.ok(!JSON.stringify(off).includes("050-1112233"), "הטלפון האישי של המפיק יצא");
  }
  const on = both(lead, { id: "e", portal_sections: JSON.stringify({ producer: true }) } as EventPlan, M);
  assert.deepEqual(on.producer, { name: "ליאל", title: "מפיקה" });
  assert.ok(!JSON.stringify(on).includes("050-1112233"), "טלפון אישי יצא בלי סימון");
});
ok("מועצה 11.12: ספק – הערת יום האירוע (place) לא יוצאת לזוג, ספק שלא הוצע ולא מוצג לא מגיע בכלל", () => {
  const sup = JSON.stringify([
    { id: "s1", name: "צלם-גלוי", category: "photo", show_client: true, confirmed: true, arrival_time: "16:30", arrival_note: "כניסה-מהחניה-סודית" },
    { id: "s2", name: "די-ג'יי-מוסתר", category: "dj", show_client: false, confirmed: true },
    { id: "s3", name: "די-ג'יי-מוסתר-2", category: "dj", show_client: false, confirmed: true, phone: "059" },
  ]);
  const catalog = [{ id: "c2", name: "די-ג'יי-מוסתר", category: "dj", instagram: "", includes: "" }];
  const plan = { id: "e", suppliers: sup, suggested_suppliers: JSON.stringify(["c2"]), portal_sections: JSON.stringify({ suppliers: true }) } as EventPlan;
  const a = JSON.parse(JSON.stringify(clientView({ lead, plan, db: { payments: [], docs: [], settings: [{ id: "main", business_name: "רבר" }], members: M, suppliers: catalog } as unknown as DB })));
  const b = JSON.parse(JSON.stringify((ctx.clientView_ as (...x: unknown[]) => unknown)(lead, plan, [], [], [{ id: "main", business_name: "רבר" }], M, catalog)));
  for (const v of [a, b]) {
    const out = JSON.stringify(v);
    assert.ok(!out.includes("כניסה-מהחניה-סודית"), "הערת יום האירוע של ספק דלפה לזוג");
    assert.ok(out.includes("16:30"), "שעת ההגעה (מוצהרת במתג) לא יצאה");
    const items = v.suppliers.flatMap((g: { items: { name: string; closed: boolean }[] }) => g.items);
    assert.ok(!items.some((i: { name: string }) => i.name === "די-ג'יי-מוסתר-2"), "ספק מוסתר שלא הוצע דלף");
    assert.equal(items.find((i: { name: string }) => i.name === "צלם-גלוי")?.closed, true);
  }
  assert.deepEqual(a.suppliers, b.suppliers, "portal.ts ו-Code.gs שולחים ספקים שונים");
});
ok("מועצה 11.12: בתבנית לו\"ז, הקמה ופירוק נוצרים 'לא ללקוח'; שאר הערב גלוי", () => {
  for (const t of ["חתונה", "בר מצווה", "כנס חברה", "חינה"]) {
    const rows = timelineTemplate(t);
    for (const r of rows) assert.equal(r.show_client === false, /הגעת ספקים|פירוק/.test(r.title), `${t}: ${r.title}`);
  }
});
ok("פרטיות קודם (11.12): ברירת מחדל מוסתרת – שורת כסף / לו\"ז בלי סימון, איש קשר ביום, תוכנית תשלומים; רק true מפורש פותח; זהה בשני השרתים", () => {
  const L2 = { ...lead, money_items: JSON.stringify([{ id: "a", service: "אולם-גלוי", price: 1000, show_client: true }, { id: "b", service: "שורה-בלי-סימון", price: 2222 }]), money_plan: JSON.stringify([{ id: "p", name: "תשלום-סודי", amount: 1000, paid: { date: "2026-01-01", amount: 1000 } }]) } as Lead;
  const base = { id: "e", contact_name: "איש-קשר-סודי", timeline: JSON.stringify([{ id: "1", time: "19:00", title: "שורה-מסומנת", show_client: true }, { id: "2", time: "20:00", title: "שורה-לא-מסומנת" }]) };
  const mk = (ps: object) => ({ ...base, portal_sections: JSON.stringify(ps) }) as EventPlan;
  const run = (plan: EventPlan) => {
    const a = JSON.parse(JSON.stringify(clientView({ lead: L2, plan, db: { payments: [], docs: [], settings: [{ id: "main", business_name: "רבר" }], members: M } as unknown as DB })));
    const b = JSON.parse(JSON.stringify((ctx.clientView_ as (...x: unknown[]) => unknown)(L2, plan, [], [], [{ id: "main", business_name: "רבר" }], M, [])));
    assert.deepEqual(a, b, "portal.ts ו-Code.gs שונים");
    return JSON.stringify(a);
  };
  const off = run(mk({ payments: true, timeline: true, details: true }));
  for (const secret of ["שורה-בלי-סימון", "2222", "שורה-לא-מסומנת", "איש-קשר-סודי", "תשלום-סודי"]) assert.ok(!off.includes(secret), "יצא בלי שהודלק: " + secret);
  assert.ok(off.includes("אולם-גלוי") && off.includes("שורה-מסומנת"));
  const on = run(mk({ payments: true, timeline: true, details: true, day_contact: true, payment_plan: true }));
  assert.ok(on.includes("איש-קשר-סודי") && on.includes("תשלום-סודי"));
  assert.ok(!on.includes("שורה-בלי-סימון") && !on.includes("שורה-לא-מסומנת"));
});
console.log(`\n✓ כל ${n} הבדיקות עברו`);
