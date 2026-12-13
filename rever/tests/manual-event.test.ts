/**
 * "➕ אירוע חדש" ידני: wonPatch אחד לשני המקומות, ליד שנולד כ-won מקבל משימות צוות מהתבנית (טריגר 023 ב-insert,
 * Code.gs ב-Edge מול Postgres אמיתי, pglite) וזהה למה שהדמו יוצר, כפילות לפי טלפון, מקור "ידני", דף הזוג כבוי.
 * נתונים סינתטיים בלבד.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { wonPatch } from "../src/lib/leads";
import { H_WON } from "../src/lib/leadSheet";
import { DEFAULT_TASK_TEMPLATE, eventTemplateTasks } from "../src/lib/taskTemplate";
import { MANUAL_EVENT_LOG, MANUAL_SOURCE, NEW_LEAD_SOURCES, samePhone } from "../src/components/NewLeadForm";
import type { Lead } from "../src/lib/types";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
const src = (f: string) => readFileSync(new URL("../src/" + f, import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const iso = (d: Date) => d.toISOString().slice(0, 10);
const TODAY = iso(new Date());
const addDays = (s: string, k: number) => iso(new Date(Date.parse(s + "T00:00:00Z") + k * 864e5));

(async () => {
  await ok("wonPatch: patch אחד (won + H_WON, מנקה פולואפ), שכר הפקה רק במצב מנהל; WonModal ו'אירוע חדש' משתמשים בו, בלי patch כפול", () => {
    const fee = { fee_type: "fixed" as const, fee_value: 1000, fee_vat: "excl" as const };
    assert.deepEqual(wonPatch({ date: "2027-05-01", owner: "m1", guests: "250", fee, adminOn: false }), {
      status: "won", handling_status: H_WON, event_date: "2027-05-01", assigned_to: "m1", next_followup: undefined, followup_note: undefined, pending_message: undefined, guests: 250,
    });
    assert.equal(wonPatch({ fee, adminOn: true }).fee_value, 1000);
    const p = wonPatch({ guests: "" });
    assert.equal(p.event_date, undefined);
    assert.equal("guests" in p, false);
    assert.equal("fee_value" in wonPatch({ fee: { fee_value: 0 }, adminOn: true }), false);
    for (const f of ["components/forms.tsx", "components/NewLeadForm.tsx"]) {
      assert.match(src(f), /wonPatch\(/, f);
      assert.doesNotMatch(src(f), /status: "won", handling_status/, `${f}: אין patch משוכפל`);
    }
  });

  await ok("מקור 'ידני' ברשימת המקורות וברירת מחדל באירוע ידני; כפילות לפי טלפון (פורמטים שונים, אנשי קשר)", () => {
    assert.ok(NEW_LEAD_SOURCES.includes(MANUAL_SOURCE));
    assert.equal(MANUAL_SOURCE, "ידני");
    assert.equal(MANUAL_EVENT_LOG, "📋 נוצר כאירוע ידני");
    const leads = [
      { id: "a", name: "זוג א", phone: "050-1234567" },
      { id: "b", name: "זוג ב", phone: "0529999999", contacts: "אמא: +972 50 123 4567" },
      { id: "c", name: "זוג ג", phone: "0541111111" },
    ] as Lead[];
    assert.deepEqual(samePhone(leads, "+972501234567").map((l) => l.id), ["a", "b"]);
    assert.deepEqual(samePhone(leads, "0501234567").map((l) => l.id), ["a", "b"]);
    assert.deepEqual(samePhone(leads, "050-12"), [], "מספר חלקי = בלי התראה");
  });

  await ok("משימות מהתבנית לליד שנולד כאירוע (דמו): עם תאריך / בלי תאריך / תאריך שעבר / לא משכפל", () => {
    const N = DEFAULT_TASK_TEMPLATE.length;
    const date = addDays(TODAY, 200);
    const t = eventTemplateTasks({ id: "x", event_date: date }, undefined, TODAY);
    assert.equal(t.length, N);
    const ev = DEFAULT_TASK_TEMPLATE.find((i) => i.anchor !== "close")!;
    assert.equal(t.find((x) => x.template_id === ev.id)!.due, addDays(date, -(ev.days_before ?? 0)));
    const nd = eventTemplateTasks({ id: "y" }, undefined, TODAY);
    assert.ok(nd.filter((x) => DEFAULT_TASK_TEMPLATE.find((i) => i.id === x.template_id)!.anchor !== "close").every((x) => !x.due && x.notes?.startsWith("אין תאריך חתונה")));
    assert.deepEqual(eventTemplateTasks({ id: "z", event_date: addDays(TODAY, -1) }, undefined, TODAY), []);
    assert.equal(eventTemplateTasks({ id: "x", event_date: date }, undefined, TODAY, new Set(t.map((x) => x.id))).length, 0);
  });

  await ok("שרת (Code.gs ב-Edge מול Postgres): insert של ליד won יוצר את משימות הצוות מהתבנית (טריגר 023) — זהה לדמו; עובד רגיל יכול; בלי דף זוג", async () => {
    const pg = await freshPg();
    const handle = makeHandler(pgSupabase(pg), CODE, (e) => console.error("api:", String(e)), { syncOverlapMs: 0 });
    const post = async (body: object): Promise<R> => (await handle(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
    const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
    const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
    assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
    assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
    const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
    const date = addDays(TODAY, 300);
    const mk = (id: string, extra: Partial<Lead>) => ({ id, name: "זוג " + id, phone: "0500000" + id.padStart(3, "0"), event_type: "חתונה", source: MANUAL_SOURCE, created_at: new Date().toISOString(), inquiry_at: TODAY, ...wonPatch({ owner: "arad", ...extra }) });

    const clean = (o: R) => JSON.parse(JSON.stringify(o));
    let r = await post({ action: "upsert", token: arad, table: "leads", row: clean(mk("101", { date } as never)) });
    assert.ok(r.ok, JSON.stringify(r));
    const lead = (await q("select status, handling_status, source, event_date::text as d from leads where id = '101'"))[0];
    assert.deepEqual([lead.status, lead.handling_status, lead.source, lead.d], ["won", H_WON, "ידני", date]);
    const rows = await q("select id, title, assignee, due::text as due, status, notes, template_id, who from tasks where lead_id = '101' order by id");
    const demo = eventTemplateTasks({ id: "101", event_date: date }, undefined, TODAY).sort((a, b) => a.id.localeCompare(b.id));
    assert.equal(rows.length, DEFAULT_TASK_TEMPLATE.length, "כל התבנית נוצרה ב-insert (לא רק ב-update)");
    assert.deepEqual(
      rows.map((x) => [x.id, x.title, x.assignee ?? undefined, x.due ?? undefined, x.status, x.notes ?? undefined, x.template_id, x.who]),
      demo.map((x) => [x.id, x.title, x.assignee, x.due, x.status, x.notes, x.template_id, x.who]),
      "השרת והדמו יוצרים אותו דבר",
    );

    // בלי תאריך: נוצרות, "אין תאריך חתונה" בהערה
    r = await post({ action: "upsert", token: arad, table: "leads", row: clean(mk("102", {})) });
    assert.ok(r.ok, JSON.stringify(r));
    const nd = await q("select due, notes from tasks where lead_id = '102' and due is null");
    assert.ok(nd.length > 0 && nd.every((x) => String(x.notes).startsWith("אין תאריך חתונה")));

    // פרטיות: אין דף זוג (אין שורת event_plans / לא דלוק)
    const plans = await q("select id, portal_enabled from event_plans where id in ('101','102')");
    assert.ok(plans.every((p) => p.portal_enabled !== true));
    // שכר הפקה בלי מצב מנהל: השרת מתעלם
    r = await post({ action: "upsert", token: arad, table: "leads", row: clean({ ...mk("103", {}), fee_type: "fixed", fee_value: 5000 }) });
    assert.ok(r.ok, JSON.stringify(r));
    assert.ok(!(await q("select fee_value from leads where id = '103'"))[0].fee_value, "עובד בלי מצב מנהל לא קובע שכר הפקה");
  });

  console.log(`\n${n} בדיקות אירוע ידני עברו ✓`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
