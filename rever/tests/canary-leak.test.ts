/**
 * בדיקת "סימנים" (canary) לדף הזוג, בלי דפדפן: שותלים ערך ייחודי בכל שדה רגיש (עלות, שולם לספק, רווח / שכר הפקה,
 * חוזה, טלפון ספק, הערות פנימיות, הערות, משימות צוות, אירוע אחר, קוד וקישור הזוג, ...) ומריצים את clientView (TS)
 * ואת clientView_ (Code.gs, דרך ה-runtime של Edge) במצבי מתגים: הכל כבוי, הכל דלוק, ומעורב. נכשל אם סימן מופיע בפלט.
 * העיקרון: עדיף שהזוג לא יראה משהו, מאשר שיראה משהו שלא צריך.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clientView } from "../src/lib/portal";
import { valuesText } from "../supabase/functions/_shared/closedEvents.ts";
import { createRuntime } from "../supabase/functions/rever-api/runtime.ts";
import { deps } from "../supabase/functions/rever-api/deps.ts";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, unknown>;

// סימנים: מחרוזות ייחודיות, ומספרים ייחודיים (לשדות מספריים)
const C = (k: string) => `CANARY_${k}_7Q`;
const NUM = { cost: 913571, cost_paid: 824681, rever_pct: 37, fee_value: 731953, exp_fee_value: 642863, deposit_other: 553771 };
const canaries = (o: unknown): string[] => {
  const s = JSON.stringify(o);
  const out = [...new Set([...s.matchAll(/CANARY_[A-Za-z_]+_7Q/g)].map((m) => m[0]))];
  for (const [k, v] of Object.entries(NUM)) if (k !== "rever_pct" && s.includes(String(v))) out.push(`${k}=${v}`);
  return out;
};

const LEAD = "L1", OTHER = "L2";
const lead: R = {
  id: LEAD, name: "זוג בדיקה", phone: "0500000001", email: C("lead_email") + "@x.test", event_type: "חתונה", event_date: "2027-06-01", venue: "אולם", guests: 200,
  source: C("source"), status: "won", price: 100000, notes: C("lead_notes"), call_notes: C("call_notes"), khalif_notes: C("khalif_notes"),
  followup_note: C("followup_note"), pending_message: C("pending_message"), lost_reason: C("lost_reason"), assigned_to: "m_owner",
  rever_pct: NUM.rever_pct, fee_type: "pct_add", fee_value: NUM.fee_value, fee_vat: "incl", fee_show_client: false, exp_fee_type: "fixed", exp_fee_value: NUM.exp_fee_value,
  money_items: JSON.stringify([
    { id: "i1", service: "צילום", supplier: "צלם", price: 12000, show_client: true, cost: NUM.cost, cost_paid: NUM.cost_paid, note: C("item_note"), method: "transfer" },
    { id: "i2", service: C("hidden_item"), supplier: C("hidden_supplier"), price: 5000, show_client: false, cost: NUM.cost },
  ]),
  money_plan: JSON.stringify([{ id: "p1", name: "מקדמה", to: C("pay_to"), amount: 30000, due: "2027-01-01" }]),
  call_at: C("call_at"), handling_status: C("handling_status"), dup_suspect: C("dup"), merge_moved: C("merge_moved"),
  // ייבוא אירועים סגורים: הערות מהגיליון (עמודות לא מוכרות, טלפונים נוספים) וקישור לתיק האירוע: פנימי בלבד
  sheet_notes: C("sheet_notes"), event_file_url: "https://" + C("event_file_url") + ".test",
};
const plan = (sections: R): R => ({
  id: LEAD, portal_enabled: true, portal_token: C("portal_token") + "xxxxxxxxxxxxxxxxxxxx", portal_code: "918273", portal_code_ver: 3,
  portal_sections: JSON.stringify(sections), internal_notes: C("internal_notes"), notes: C("plan_notes"), contact_phone: C("contact_phone"),
  contract_status: "signed", payment_plan: C("payment_plan"), after: JSON.stringify({ review_note: C("after_note") }),
  check_meta: JSON.stringify({ contract: { note: C("check_note") } }),
  timeline: JSON.stringify([{ id: "t1", time: "18:00", title: "קבלת פנים", who: C("timeline_who"), show_client: true }, { id: "t2", time: "19:00", title: C("timeline_hidden"), show_client: false }]),
  suppliers: JSON.stringify([
    { id: "s1", role: "צלם", name: "צלם גלוי", category: "photo", show_client: true, phone: C("sup_phone"), cost: NUM.cost, contract_url: "https://" + C("contract_url") + ".test", contract_note: C("contract_note") },
    { id: "s2", role: C("hidden_role"), name: C("hidden_sup"), category: "dj", show_client: false, phone: C("hidden_sup_phone") },
  ]),
  client_tasks: JSON.stringify([{ id: "ct1", title: "לבחור שמלה", done: false, section: "before", staff_note: C("client_task_extra") }]),
  client_tasks_rev: 1, contact_name: "איש קשר", requests: "בקשה", partner_a: "א", partner_b: "ב", portal_fails: 2, portal_seq: 9,
});
const payments: R[] = [
  { id: "pay1", lead_id: LEAD, amount: 1000, method: C("pay_method"), notes: C("pay_notes"), date: "2026-01-01" },
  { id: "pay2", lead_id: OTHER, amount: NUM.deposit_other, notes: C("other_event_payment"), date: "2026-01-01" },
];
const docs: R[] = [{ id: "d1", lead_id: OTHER, kind: "receipt", number: C("other_doc"), amount: 1 }];
const settings: R[] = [{ id: "main", business_name: "רבר הפקות", contact_phone: "0500000009", vat_rate: 18, make_webhook_url: "https://" + C("webhook") + ".test", sheet_url: C("sheet_url") }];
const members: R[] = [
  { id: "m_owner", name: "מפיקה", title: "מפיקה", phone: "0500000002", pin_hash: C("pin_hash"), role: "team" },
  { id: "m_other", name: C("other_member"), phone: C("other_member_phone"), pin_hash: C("pin_hash2"), role: "admin" },
];
const catalog: R[] = [
  { id: "cat1", category: "photo", name: "צלם גלוי", instagram: "photo", includes: "צילום", phone: C("catalog_phone"), notes: C("catalog_notes"), price_min: NUM.cost, contract_url: "https://" + C("catalog_contract") + ".test" },
];
const tasks: R[] = [{ id: "tt1", lead_id: LEAD, title: C("team_task"), who: "production" }];

const ALL = { status: true, tasks: true, guests: true, timeline: true, payments: true, suppliers: true, details: true };
const MODES: [string, R][] = [
  ["הכל כבוי", {}],
  ["הכל דלוק", ALL],
  ["מעורב (תשלומים + ספקים, בלי פרטים)", { payments: true, suppliers: true, status: true }],
  ["מעורב (פרטים + לו״ז, בלי תשלומים)", { details: true, timeline: true, tasks: true, producer: false }],
];

const rt = createRuntime(CODE, deps);
const gsView = (p: R) => {
  // ה-runtime מנרמל כמו הגיליון / Postgres: כל ערך עובר toCell_/fromCell_
  const tables = rt.normalize({ leads: [lead], event_plans: [p], payments, docs, settings, members, suppliers: catalog, tasks } as never);
  const store = { tables, config: { SECRET: "s" } };
  const cat = (tables.suppliers as R[]).map((s) => ({ id: s.id, category: s.category, name: s.name, instagram: s.instagram, includes: s.includes }));
  return rt.invoke(store as never, "clientView_", [(tables.leads as R[])[0], (tables.event_plans as R[])[0], tables.payments, tables.docs, tables.settings, tables.members, cat]).result;
};
const tsView = (p: R) =>
  clientView({
    lead: lead as never,
    plan: p as never,
    db: { payments: payments as never, docs: docs as never, settings: settings as never, members: members as never, suppliers: catalog.map((s) => ({ id: s.id, category: s.category, name: s.name, instagram: s.instagram, includes: s.includes })) as never },
  });

for (const [label, sections] of MODES) {
  ok(`TS clientView · ${label}: אף סימן רגיש לא בפלט`, () => {
    const v = tsView(plan(sections));
    assert.deepEqual(canaries(v), [], JSON.stringify(v).slice(0, 400));
  });
  ok(`Code.gs clientView_ · ${label}: אף סימן רגיש לא בפלט`, () => {
    const v = gsView(plan(sections));
    assert.deepEqual(canaries(v), [], JSON.stringify(v).slice(0, 400));
  });
}

ok("הבדיקה לא ריקה: במצב 'הכל דלוק' יש בפועל תשלומים, ספקים, לו״ז, משימות ופרטים (בשני המימושים)", () => {
  for (const v of [tsView(plan(ALL)), gsView(plan(ALL))] as R[]) {
    const pay = v.payments as R, sup = v.suppliers as unknown[], tl = v.timeline as unknown[];
    assert.ok(pay && (pay.items as unknown[]).length === 1, JSON.stringify(pay));
    assert.ok(Array.isArray(sup) && sup.length >= 1, JSON.stringify(v.suppliers));
    assert.equal(tl.length, 1);
    assert.ok(v.tasks && v.details);
  }
});

ok("הבדיקה עצמה תופסת דליפה (סימן שהוכנס בכוונה לשדה גלוי נמצא)", () => {
  const p = plan(ALL);
  const v = tsView({ ...p, requests: C("planted_visible") });
  assert.deepEqual(canaries(v), [C("planted_visible")]);
  const g = gsView({ ...p, requests: C("planted_visible") });
  assert.deepEqual(canaries(g), [C("planted_visible")]);
});

ok("פריטים מתבנית / מקבץ (צ'קליסט וצוות) לא מגיעים לזוג; השלבים לזוג נשארים מהרשימה הקבועה (בשני המימושים)", () => {
  const tplSettings: R[] = [{
    ...settings[0],
    check_template: JSON.stringify({ items: [{ id: "contract", label: C("tpl_builtin_label") }, { id: "invoice", hidden: true }, { id: "t_abc", label: C("tpl_check"), section: "before" }] }),
    task_bundles: JSON.stringify([{ id: "b_chk", name: C("bundle_name"), kind: "check", default: true, items: [C("bundle_check")] }, { id: "b_team", name: C("bundle_team_name"), kind: "team", items: [C("bundle_team")] }]),
  }];
  const p = { ...plan(ALL), extra_checks: JSON.stringify(["t_abc", "c_bundle1"]), check_meta: JSON.stringify({ items: { "x:t_abc": { label: C("tpl_check") }, "x:c_bundle1": { label: C("bundle_check") } } }), checklist: JSON.stringify({ "x:t_abc": true }) };
  const ts = clientView({ lead: lead as never, plan: p as never, db: { payments: payments as never, docs: docs as never, settings: tplSettings as never, members: members as never, suppliers: [] as never } });
  assert.deepEqual(canaries(ts), [], JSON.stringify(ts).slice(0, 400));
  const tables = rt.normalize({ leads: [lead], event_plans: [p], payments, docs, settings: tplSettings, members, suppliers: catalog, tasks: [...tasks, { id: "bnd_1", lead_id: LEAD, title: C("bundle_team") }] } as never);
  const gs = rt.invoke({ tables, config: { SECRET: "s" } } as never, "clientView_", [(tables.leads as R[])[0], (tables.event_plans as R[])[0], tables.payments, tables.docs, tables.settings, tables.members, []]).result;
  assert.deepEqual(canaries(gs), [], JSON.stringify(gs).slice(0, 400));
  // השלבים לזוג: אותם שמות קבועים (לא השם מהתבנית)
  for (const v of [ts, gs] as R[]) assert.ok(((v.steps as R[]) ?? []).every((x) => !String(x.label).includes("CANARY")));
});

ok("ייבוא אירועים סגורים מול עובד בלי הרשאת מחירים: sheet_notes והסכומים לא נטענים (Code.gs); היומן בלי ערכי כסף / הערות", () => {
  const team = { id: "m_team", name: "עובד", role: "team", active: true, can_prices: false };
  const tables = rt.normalize({ leads: [{ ...lead, sheet_notes: C("sheet_notes_team") + " מקדמה: " + NUM.deposit_other }], activities: [{ id: "a1", lead_id: LEAD, kind: "note", text: "📥 ייבוא אירועים סגורים: " + valuesText({ venue: "אולם", price: NUM.cost, fee_value: NUM.fee_value, fee_type: "fixed", sheet_notes: C("sheet_notes_act") }) }], members: [team], settings } as never);
  const out = rt.invoke({ tables, config: { SECRET: "s" } } as never, "loadAll_", [team]).result as R;
  const leak = canaries({ leads: out.leads, activities: out.activities });
  assert.deepEqual(leak.filter((x) => /sheet_notes|deposit_other|cost=|fee_value=/.test(x)), [], JSON.stringify(leak));
  assert.deepEqual(canaries(valuesText({ price: NUM.cost, fee_value: NUM.fee_value, sheet_notes: C("x") })), []);
});

console.log(`\nכל ${n} בדיקות הסימנים (דף הזוג) עברו`);
