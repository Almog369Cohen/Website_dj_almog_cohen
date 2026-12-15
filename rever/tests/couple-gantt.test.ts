/**
 * ב23 / ג7 / ג3 (החלטת אלמוג 14.12): משימות הזוג = שורות הגאנט "ע"י הזוג" מתיק האירוע, לקריאה בלבד.
 * פרטיות קודם: רק שם, סטטוס ותאריך יעד של שורות couple === true. בלי הערות, בלי שאר השורות, בלי קישור לשיטס.
 * צ'קליסט ההכנה (steps / readiness) ירד מדף הזוג. זהה ב-portal.ts (Next), ב-Code.gs וב-code.ts (edge). נתונים סינתטיים בלבד.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { CLIENT_GANTT_FIELDS, clientGantt, clientView } from "../src/lib/portal";
import { parseGantt } from "../supabase/functions/_shared/gantt";
import type { DB, EventPlan, Lead } from "../src/lib/types";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const ctx: Record<string, unknown> = {};
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx);
// access.ts מייבא server-only: קוראים את הרשימה מהטקסט (כמו view-settings-cols.test.ts)
const VIEW_PLAN_COLS = JSON.parse(readFileSync(new URL("../src/lib/server/access.ts", import.meta.url), "utf8").match(/export const VIEW_PLAN_COLS = (\[[^\]]*\]);/)![1]) as string[];
const settings = [{ id: "main", business_name: "עסק-בדיקה", vat_rate: 18 }];
const J = (x: unknown) => JSON.parse(JSON.stringify(x));
const ts = (lead: Lead, plan: EventPlan) => J(clientView({ lead, plan, db: { payments: [], docs: [], settings, members: [] } as unknown as DB }));
const gs = (lead: Lead, plan: EventPlan) => J((ctx.clientView_ as (...a: unknown[]) => unknown)(lead, plan, [], [], settings, [], []));
const both = (lead: Lead, plan: EventPlan) => {
  const a = ts(lead, plan), b = gs(lead, plan);
  assert.deepEqual(b, a, "Code.gs = portal.ts");
  return a;
};

const SHEET = "https://docs.google.com/spreadsheets/d/CANARY-SHEET-ID/edit";
const lead = { id: "g1", name: "זוג לדוגמה", status: "won", event_type: "חתונה", event_date: "2027-03-01", phone: "0", source: "x", created_at: "x", event_file_url: SHEET } as unknown as Lead;
const gantt = JSON.stringify({
  at: "2026-12-14T09:00:00.000Z",
  tab: "גאנט-CANARY-TAB",
  error: "CANARY-ERROR",
  url: SHEET,
  items: [
    { title: "CANARY-צוות סגירת ספקים", status: "doing", due: "2027-01-01", note: "CANARY-NOTE-STAFF" },
    { title: "  הושבה  ", status: "todo", due: "2027-02-27", note: 'ע"י הזוג CANARY-NOTE-COUPLE', couple: true, cost: 9999, owner: "CANARY-OWNER" },
    { title: "תיק אישי", status: "doing", due: "2027-02-28", note: 'ע"י הזוג', couple: true },
    { title: "לבחור שיר", status: "done", couple: true },
    { title: "CANARY-NA לינה", status: "na", due: "2027-02-01", couple: true },
    { title: "CANARY-COUPLE-STRING", status: "todo", couple: "true" },
    { title: "CANARY-BAD-STATUS", status: "hacked", couple: true },
    { title: "תאריך שבור", status: "todo", due: "CANARY-DUE<script>", couple: true },
    { title: "", status: "todo", couple: true },
    "לא אובייקט",
    null,
  ],
});
const ON = JSON.stringify({ tasks: true });
const ALL = JSON.stringify({ status: true, tasks: true, guests: true, timeline: true, payments: true, suppliers: true, details: true, producer: true });

ok("רק שורות couple === true, רק שם / סטטוס / תאריך. בלי 'לא רלוונטי', בלי סטטוס לא מוכר, בלי ריקים", () => {
  const v = both(lead, { id: "g1", gantt, portal_sections: ON } as EventPlan);
  assert.deepEqual(v.tasks, {
    gantt: [
      { title: "הושבה", status: "todo", due: "2027-02-27" },
      { title: "תיק אישי", status: "doing", due: "2027-02-28" },
      { title: "לבחור שיר", status: "done" },
      { title: "תאריך שבור", status: "todo" },
    ],
  });
  for (const t of v.tasks.gantt) assert.ok(Object.keys(t).every((k) => (CLIENT_GANTT_FIELDS as readonly string[]).includes(k)), JSON.stringify(t));
  assert.deepEqual(v.next_step, { title: "הושבה", start: "2027-02-27" });
});

ok("שורות שאינן של הזוג, הערות, קישור לשיטס, tab / at / error: לעולם לא בדף הזוג (Next + Code.gs), גם כשהכל דלוק", () => {
  for (const sections of [ON, ALL]) {
    const plan = { id: "g1", gantt, gantt_at: "2026-12-14T09:00:00.000Z", portal_sections: sections } as EventPlan;
    for (const v of [ts(lead, plan), gs(lead, plan)]) {
      const f = JSON.stringify(v);
      assert.ok(!f.includes("CANARY"), "דלף: " + (f.match(/[^"]*CANARY[^"]*/) ?? [""])[0]);
      for (const secret of ["docs.google.com", "ע\\\"י הזוג", "9999", "2026-12-14", "note", "gantt_at", "2027-01-01", "2027-02-01"]) assert.ok(!f.includes(secret), "דלף: " + secret);
    }
  }
});

ok("מתג המשימות כבוי / חסר / לא true: אין משימות ואין צעד הבא (Next + Code.gs)", () => {
  for (const s of [undefined, "", "{bad", JSON.stringify({ tasks: "true" }), JSON.stringify({ tasks: 1 }), JSON.stringify({ tasks: false, status: true })]) {
    const v = both(lead, { id: "g1", gantt, portal_sections: s } as EventPlan);
    assert.equal(v.tasks, undefined, String(s));
    assert.equal(v.next_step, undefined, String(s));
    assert.ok(!JSON.stringify(v).includes("הושבה"));
  }
});

ok("ג3: צ'קליסט ההכנה ירד מדף הזוג: בלי steps / readiness גם כש'סטטוס' דלוק ונבחרו שלבים", () => {
  const plan = { id: "g1", gantt, portal_sections: ALL, client_steps: JSON.stringify(["contract", "deposit"]), checklist: JSON.stringify({ contract: true }) } as EventPlan;
  const v = both(lead, plan);
  assert.ok(!("steps" in v) && !("readiness" in v));
});

ok("ב23: הרשימה הישנה (client_tasks) וההצעות שהמערכת המציאה לא נשלחות לזוג", () => {
  const tpl = JSON.stringify({ wedding: { base: [], suggest: [{ key: "s1", title: "CANARY-SUGGEST", owner: "both", category: "other", section: "before" }] } });
  const plan = { id: "g1", gantt, portal_sections: ON, client_tasks: JSON.stringify([{ id: "t1", title: "CANARY-CLIENT-TASK", owner: "both", status: "todo", section: "before" }]), dismissed_suggestions: JSON.stringify(["CANARY-DISMISSED"]) } as EventPlan;
  const s2 = [{ ...settings[0], client_task_template: tpl }];
  const a = J(clientView({ lead, plan, db: { payments: [], docs: [], settings: s2, members: [] } as unknown as DB }));
  const b = J((ctx.clientView_ as (...x: unknown[]) => unknown)(lead, plan, [], [], s2, [], []));
  assert.deepEqual(b, a);
  assert.ok(!JSON.stringify(a).includes("CANARY"));
  assert.deepEqual(Object.keys(a.tasks), ["gantt"]);
});

ok("בלי גאנט / גאנט שבור: רשימה ריקה, אותו דבר בשני השרתים", () => {
  for (const g of [undefined, "", "{bad", "[]", JSON.stringify({ items: "x" }), JSON.stringify({ error: "CANARY-ERR", items: [] })]) {
    const v = both(lead, { id: "g1", gantt: g, portal_sections: ON } as EventPlan);
    assert.deepEqual(v.tasks, { gantt: [] }, String(g));
    assert.ok(!JSON.stringify(v).includes("CANARY"));
  }
});

ok("שרשרת מלאה: לשונית 'גאנט' מהשיטס → parseGantt → דף הזוג מקבל רק את שורות 'ע\"י הזוג'", () => {
  const items = parseGantt([
    ["משימה", "סטטוס", "תאריך יעד", "הערות"],
    ["סגירת ספקים", "בעבודה", "01/01/2027", "רק הצוות CANARY"],
    ["הושבה", "לא התחילה", "27/02/2027", 'ע"י הזוג'],
    ["תיק אישי", "הושלמה", "28/02/2027", "ע״י הזוג - CANARY-NOTE"],
  ])!;
  const v = both(lead, { id: "g1", gantt: JSON.stringify({ at: "x", items }), portal_sections: ON } as EventPlan);
  assert.deepEqual(v.tasks.gantt.map((t: { title: string }) => t.title), ["הושבה", "תיק אישי"]);
  assert.ok(!JSON.stringify(v).includes("CANARY") && !JSON.stringify(v).includes("סגירת ספקים"));
  assert.deepEqual(clientGantt(JSON.stringify({ items })), v.tasks.gantt);
});

ok("Next: VIEW_PLAN_COLS קורא את gantt (אחרת הזוג לא רואה), ולא את gantt_at", () => {
  assert.ok(VIEW_PLAN_COLS.includes("gantt") && VIEW_PLAN_COLS.includes("gantt_rows"));
  assert.ok(!VIEW_PLAN_COLS.includes("gantt_at"));
});

ok("edge (code.ts) נבנה מ-Code.gs העדכני: אותה פונקציה clientGantt_", () => {
  const code = readFileSync(new URL("../supabase/functions/rever-api/code.ts", import.meta.url), "utf8");
  assert.ok(code.includes("function clientGantt_(raw, rowsRaw, eventDate)"));
  assert.ok(code.includes('view.tasks = { gantt: clientGantt_(plan.gantt, plan.gantt_rows, lead.event_date) }'));
});

console.log(`\n${n} בדיקות עברו (משימות הזוג מהגאנט)`);
