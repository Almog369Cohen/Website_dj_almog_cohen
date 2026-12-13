/**
 * תיקונים לפני העלייה לאוויר (ייבוא אירועים סגורים + דף הזוג). Postgres אמיתי (pglite, כל המיגרציות כולל 042) + Code.gs ב-runtime.
 * 1. ליד שיוצא מ-won / נכנס ל-won: דף הזוג נכבה + גרסה (הקישור והקוד נשארים) בכל נתיב (שמירה, פעולה על כמה, rever_apply, ייבוא, ביטול).
 *    מיגרציה 042: תיקון חד-פעמי אידמפוטנטי. TS = Code.gs (גם בלי הטריגר, בגיליון)
 * 2. יומן הייבוא: בלי ערכי כסף והערות פנימיות, רק "עודכנו: מחיר, שכר הפקה"
 * 3. sheet_notes: מוסתר ממי שאין לו הרשאת מחירים, נכתב רק על ידי מנהל; עמודת כסף לא נכנסת להערות בלי מצב מנהל
 * 4. ביטול: חסום אם נוספו נתונים; פג אחרי 7 ימים; deleted_by; הפיכה לאירוע: משימות תבנית שלא נערכו נמחקות
 * 5. ייבוא חוזר אחרי ביטול: האירוע חוזר מ"נמחקו לאחרונה" (אותו מזהה), לא שורה כפולה
 */
process.env.TZ = "Asia/Jerusalem";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { looksLikeMoney, valuesText } from "../supabase/functions/_shared/closedEvents.ts";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { createRuntime } from "../supabase/functions/rever-api/runtime.ts";
import { deps } from "../supabase/functions/rever-api/deps.ts";
import { makeGcal } from "../supabase/functions/rever-gcal/gcal.ts";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
const MIG = readFileSync(new URL("../supabase/migrations/042_portal_off_not_won.sql", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const SHEET = "1SafeEventsSafeEventsSafeEvents000000001";
const LINK = `https://docs.google.com/spreadsheets/d/${SHEET}/edit#gid=777`;
const HEAD = ["שם הזוג", "טלפון", "תאריך האירוע", "מחיר", "שכר הפקה", "מקדמה", "הערות"];

(async () => {
  const pg = await freshPg();
  const G = makeGoogleMock();
  const errors: unknown[] = [];
  const db = pgSupabase(pg);
  const api = makeHandler(db, CODE, (e) => errors.push(e));
  const gcal = makeGcal(db, CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "cron-x", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, log: (e) => errors.push(e), sleep: async () => {} });
  const post = async (body: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
  const am = (await post({ action: "admin_mode_unlock", token: gal, pin: "111111" })).am as string;
  const url = new URL((await gpost({ action: "gcal_connect", token: gal })).url);
  await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: url.searchParams.get("state")! }), { method: "GET" }));
  G.setGid(SHEET, "סגורים", 777);
  const sheet = (...rows: string[][]) => G.setSheet(SHEET, { "סגורים": [HEAD, ...rows] });
  const lead = async (id: string) => (await q("select *, event_date::text d from leads where id = $1", [id]))[0];
  const plan = async (id: string) => (await q("select portal_enabled, portal_code_ver from event_plans where id = $1", [id]))[0];
  let ph = 0;
  const mkLead = async (id: string, status: string, extra: R = {}) =>
    { const r = await post({ action: "upsert", token: gal, table: "leads", row: { id, name: "זוג " + id, phone: "054-999-" + String(++ph).padStart(4, "0"), status, event_type: "חתונה", source: "x", created_at: "2026-01-01T00:00:00Z", ...extra } }); assert.ok(r.ok, id + JSON.stringify(r)); }
  /** דף זוג דלוק "מתקופה קודמת" (ישירות במסד, כמו בחי) */
  const portalOn = (id: string, ver = 3) => q("insert into event_plans (id, portal_enabled, portal_code_ver, portal_token, portal_code) values ($1, true, $2, $3, '123456') on conflict (id) do update set portal_enabled = true, portal_code_ver = excluded.portal_code_ver", [id, ver, "tok-" + id + "-xxxxxxxxxxxxxxxxxxxx"]);
  const save = async (id: string, patch: R) => {
    const base = await lead(id);
    delete base.d;
    const r = await post({ action: "upsert", token: gal, table: "leads", row: { ...base, ...patch }, base });
    assert.ok(r.ok, JSON.stringify(r));
  };
  const importRows = async (token: string, rows: string[][], pick: (r: R) => boolean, o: { am?: string } = {}) => {
    sheet(...rows);
    const c = await gpost({ action: "closed_events_check", token, link: LINK, ...(o.am ? { am: o.am } : {}) });
    assert.ok(c.ok, JSON.stringify(c));
    const items = c.rows.filter(pick).map((r: R) => ({ row: r.row, lead_id: r.lead_id, sig: r.sig }));
    const r = await gpost({ action: "closed_events_confirm", token, confirm: true, items, ...(o.am ? { am: o.am } : {}) });
    assert.ok(r.ok, JSON.stringify(r));
    return { c, r };
  };

  // ───── 1. דף הזוג ─────
  await ok("1. יציאה מ-won (שמירה רגילה): דף הזוג נכבה + גרסה; won → won בלי שינוי שלב: לא נוגעים", async () => {
    await mkLead("P1", "won", { event_date: "2027-06-01", handling_status: "אירוע נסגר" });
    await portalOn("P1", 3);
    const ok1 = await post({ action: "portal_login", portal_token: "tok-P1-xxxxxxxxxxxxxxxxxxxx", code: "123456" });
    assert.ok(ok1.session, "לפני: הזוג נכנס " + JSON.stringify(ok1));
    await save("P1", { venue: "אולם חדש" });
    assert.deepEqual(await plan("P1"), { portal_enabled: true, portal_code_ver: 3 }, "שינוי אחר: הדף נשאר");
    await save("P1", { status: "quote", handling_status: "נשלח תיק אירוע" });
    assert.deepEqual(await plan("P1"), { portal_enabled: false, portal_code_ver: 4 });
    // קישור שנשאר אצל הזוג: לא נכנס
    const login = await post({ action: "portal_login", portal_token: "tok-P1-xxxxxxxxxxxxxxxxxxxx", code: "123456" });
    assert.ok(!login.session && /לא פעיל/.test(String(login.error)), JSON.stringify(login));
  });

  await ok("1. כניסה ל-won לא מדליקה את הדף; דף שעוד דלוק מתקופה קודמת: נכבה + גרסה; פותחים שוב רק במתג", async () => {
    await mkLead("P2", "quote");
    await save("P2", { status: "won", handling_status: "אירוע נסגר", event_date: "2027-07-01" });
    assert.equal(await plan("P2"), undefined, "אין דף זוג: לא נוצר");
    await save("P2", { status: "quote", handling_status: "נשלח תיק אירוע" });
    await portalOn("P2", 5); // דלוק "מתקופה קודמת" (כמו השורה בחי)
    await save("P2", { status: "won", handling_status: "אירוע נסגר" });
    assert.deepEqual(await plan("P2"), { portal_enabled: false, portal_code_ver: 6 });
    // המתג עובד כשהאירוע סגור
    const p = (await q("select * from event_plans where id = 'P2'"))[0];
    const r = await post({ action: "upsert", token: gal, table: "event_plans", row: { id: "P2", portal_enabled: true, portal_code_ver: 7, portal_token: p.portal_token, portal_code: "654321" }, base: { id: "P2", portal_enabled: false, portal_code_ver: 6, portal_token: p.portal_token, portal_code: p.portal_code } });
    assert.ok(r.ok, JSON.stringify(r));
    assert.deepEqual(await plan("P2"), { portal_enabled: true, portal_code_ver: 7 });
  });

  await ok("1. כל נתיב: פעולה על כמה לידים, rever_apply ישיר, אישור + ביטול של ייבוא (הפיכה לאירוע)", async () => {
    await mkLead("P3", "won", { handling_status: "אירוע נסגר", event_date: "2027-08-01" });
    await portalOn("P3", 1);
    const b = await post({ action: "leads_bulk", token: gal, items: [{ id: "P3", set: { handling_status: "פולואפ" } }], note: "" });
    assert.ok(b.ok, JSON.stringify(b));
    assert.deepEqual([(await lead("P3")).status, await plan("P3")], ["talk", { portal_enabled: false, portal_code_ver: 2 }]);
    await portalOn("P3", 2);
    const res = await db.rpc("rever_apply", { p_changes: [{ table: "leads", op: "update", id: "P3", values: { status: "won" } }], p_order: ["leads"] });
    assert.equal(res.error, null);
    assert.deepEqual(await plan("P3"), { portal_enabled: false, portal_code_ver: 3 });
    // ייבוא: ליד פתוח עם דף דלוק ישן → הפיכה לאירוע מכבה; פותחים בכפתור; ביטול ההמרה (יוצא מ-won) מכבה שוב
    await mkLead("P4", "quote", { phone: "052-444-0004", event_date: "2027-09-09" });
    await portalOn("P4", 1);
    const { r } = await importRows(gal, [["זוג P4", "052-444-0004", "09/09/2027", "", "", "", ""]], (x) => x.lead_id === "P4");
    assert.equal(r.converted, 1);
    assert.deepEqual([(await lead("P4")).status, await plan("P4")], ["won", { portal_enabled: false, portal_code_ver: 2 }]);
    await portalOn("P4", 3);
    const u = await gpost({ action: "closed_events_undo", token: gal, confirm: true });
    assert.deepEqual([u.restored, u.kept], [1, 0], JSON.stringify(u));
    assert.deepEqual([(await lead("P4")).status, await plan("P4")], ["quote", { portal_enabled: false, portal_code_ver: 4 }]);
  });

  await ok("1. TS = Code.gs: גם בגיליון (בלי טריגר) Code.gs מכבה ומעלה גרסה באותה שמירה, לאותם ערכים כמו ב-Postgres", async () => {
    const rt = createRuntime(CODE, deps);
    const me = { id: "m1", name: "גל", role: "admin", active: true };
    const tables = rt.normalize({ leads: [{ id: "S1", name: "זוג", status: "won", handling_status: "אירוע נסגר", row_rev: 1 }], event_plans: [{ id: "S1", portal_enabled: true, portal_code_ver: 3, portal_token: "t".repeat(24), portal_code: "123456" }], members: [me], settings: [{ id: "main" }] } as never);
    const store = { tables, config: { SECRET: "s" } };
    const r1 = rt.invoke(store as never, "upsert_", [me, "leads", { id: "S1", name: "זוג", status: "quote", handling_status: "נשלח תיק אירוע" }, { id: "S1", name: "זוג", status: "won", handling_status: "אירוע נסגר" }]);
    const ch = r1.changes.find((c: R) => c.table === "event_plans");
    assert.deepEqual([ch?.values?.portal_enabled, ch?.values?.portal_code_ver], [false, 4], JSON.stringify(r1.changes));
    // won → won: לא נוגעים
    const r2 = rt.invoke(store as never, "upsert_", [me, "leads", { id: "S1", name: "זוג ב", status: "won", handling_status: "אירוע נסגר" }, { id: "S1", name: "זוג", status: "won", handling_status: "אירוע נסגר" }]);
    assert.equal(r2.changes.filter((c: R) => c.table === "event_plans").length, 0);
    // אותה החלטה כמו הטריגר (מקור אחד לכלל): מעבר quote→won עם דף דלוק
    const st2 = rt.normalize({ leads: [{ id: "S2", name: "זוג", status: "quote", row_rev: 1 }], event_plans: [{ id: "S2", portal_enabled: true, portal_code_ver: 5 }], members: [me], settings: [{ id: "main" }] } as never);
    const r3 = rt.invoke({ tables: st2, config: { SECRET: "s" } } as never, "upsert_", [me, "leads", { id: "S2", name: "זוג", status: "won", handling_status: "אירוע נסגר" }, { id: "S2", name: "זוג", status: "quote" }]);
    const ch3 = r3.changes.find((c: R) => c.table === "event_plans");
    assert.deepEqual([ch3?.values?.portal_enabled, ch3?.values?.portal_code_ver], [false, 6]); // = P2 ב-Postgres (5 → 6)
  });

  await ok("1. מיגרציה 042: רק מוסיפה; התיקון החד-פעמי מכבה דף דלוק של ליד שלא סגור, ולא נוגע באירוע סגור; הרצה שנייה לא משנה", async () => {
    assert.doesNotMatch(MIG, /drop\s+(table|column)|delete\s+from|truncate|alter\s+table/i);
    await mkLead("M1", "quote");
    await mkLead("M2", "won", { handling_status: "אירוע נסגר" });
    await portalOn("M1", 2);
    await portalOn("M2", 2);
    await pg.exec(MIG);
    assert.deepEqual([await plan("M1"), await plan("M2")], [{ portal_enabled: false, portal_code_ver: 3 }, { portal_enabled: true, portal_code_ver: 2 }]);
    await pg.exec(MIG);
    assert.deepEqual([await plan("M1"), await plan("M2")], [{ portal_enabled: false, portal_code_ver: 3 }, { portal_enabled: true, portal_code_ver: 2 }], "אידמפוטנטי");
    assert.deepEqual((await q("select portal_token, portal_code from event_plans where id = 'M1'"))[0], { portal_token: "tok-M1-xxxxxxxxxxxxxxxxxxxx", portal_code: "123456" }, "הקישור והקוד לא משתנים");
  });

  await ok("1. קישור הזוג קבוע עד האירוע (Postgres + Code.gs ב-Edge): יוצא מ-won → חוזר → מדליקים במתג: אותו קישור ואותו קוד, הזוג נכנס; עדכונים רגילים לא נוגעים בקישור / קוד / גרסה", async () => {
    await mkLead("Q1", "won", { handling_status: "אירוע נסגר", event_date: "2027-11-11" });
    const TOK = "tok-Q1-xxxxxxxxxxxxxxxxxxxx";
    await q("insert into event_plans (id, portal_enabled, portal_code_ver, portal_token, portal_code) values ('Q1', true, 2, $1, '424242')", [TOK]);
    const full = async () => (await q("select portal_token, portal_code, portal_code_ver, portal_enabled from event_plans where id = 'Q1'"))[0];
    const login = () => post({ action: "portal_login", portal_token: TOK, code: "424242" });
    assert.ok((await login()).session);
    // עדכונים רגילים של אירוע סגור: לו״ז, ספקים, מה הזוג רואה, משימה, פרטי הליד
    const p0 = (await q("select * from event_plans where id = 'Q1'"))[0];
    const base = { id: "Q1", row_rev: p0.row_rev ?? undefined };
    assert.ok((await post({ action: "upsert", token: gal, table: "event_plans", row: { id: "Q1", timeline: JSON.stringify([{ id: "t1", time: "19:00", title: "חופה" }]), suppliers: JSON.stringify([{ id: "s1", role: "צלם", name: "x" }]), portal_sections: JSON.stringify({ details: true, payments: true }) }, base })).ok);
    assert.ok((await post({ action: "upsert", token: gal, table: "tasks", row: { id: "q1-task", title: "להתקשר", lead_id: "Q1", status: "open" } })).ok);
    await save("Q1", { venue: "אולם", guests: 300 });
    assert.deepEqual(await full(), { portal_token: TOK, portal_code: "424242", portal_code_ver: 2, portal_enabled: true });
    // יוצא מ-won: רק כיבוי + גרסה. הקישור והקוד נשארים
    await save("Q1", { status: "quote", handling_status: "נשלח תיק אירוע" });
    assert.deepEqual(await full(), { portal_token: TOK, portal_code: "424242", portal_code_ver: 3, portal_enabled: false });
    assert.ok(!(await login()).session);
    // חוזר ל-won: הדף לא נדלק לבד, ושום דבר לא משתנה
    await save("Q1", { status: "won", handling_status: "אירוע נסגר" });
    assert.deepEqual(await full(), { portal_token: TOK, portal_code: "424242", portal_code_ver: 3, portal_enabled: false });
    // המתג "הדף פעיל" (כמו המסך: portal_enabled + גרסה+1)
    const r = await post({ action: "upsert", token: gal, table: "event_plans", row: { id: "Q1", portal_enabled: true, portal_code_ver: 4 }, base: { id: "Q1", portal_enabled: false, portal_code_ver: 3 } });
    assert.ok(r.ok, JSON.stringify(r));
    assert.deepEqual(await full(), { portal_token: TOK, portal_code: "424242", portal_code_ver: 4, portal_enabled: true });
    assert.ok((await login()).session, "הזוג נכנס עם אותו קישור ואותו קוד");
  });

  await ok("1. אותו דבר ב-Code.gs בגיליון (בלי טריגר): יציאה וחזרה ל-won, הדלקה במתג = אותו קישור וקוד והזוג נכנס", async () => {
    const rt = createRuntime(CODE, deps);
    const me = { id: "m1", name: "גל", role: "admin", active: true };
    const TOK = "tok-G1-xxxxxxxxxxxxxxxxxxxx";
    let store: R = { tables: rt.normalize({ leads: [{ id: "G1", name: "זוג", phone: "0520000000", status: "won", handling_status: "אירוע נסגר", row_rev: 1 }], event_plans: [{ id: "G1", portal_enabled: true, portal_code_ver: 2, portal_token: TOK, portal_code: "424242" }], members: [me], settings: [{ id: "main" }] } as never), config: { SECRET: "s" } };
    const step = (fn: string, args: unknown[]) => {
      const r = rt.invoke(store as never, fn, args);
      store = rt.apply(store as never, r.changes, r.config ?? {}) as R;
      return r;
    };
    const plan = () => (store.tables.event_plans as R[])[0];
    const L = () => (store.tables.leads as R[])[0];
    const login = () => rt.invoke(store as never, "portalLogin_", [TOK, "424242"]);
    assert.ok((login().result as R)?.session);
    step("upsert_", [me, "event_plans", { id: "G1", timeline: JSON.stringify([{ id: "t1", title: "חופה" }]), portal_sections: JSON.stringify({ details: true }) }, { id: "G1" }]);
    step("upsert_", [me, "leads", { ...L(), venue: "אולם" }, { ...L() }]);
    assert.deepEqual([plan().portal_token, plan().portal_code, Number(plan().portal_code_ver), plan().portal_enabled], [TOK, "424242", 2, true], "עדכון רגיל לא נוגע");
    step("upsert_", [me, "leads", { ...L(), status: "quote", handling_status: "נשלח תיק אירוע" }, { ...L() }]);
    assert.deepEqual([plan().portal_token, plan().portal_code, Number(plan().portal_code_ver), plan().portal_enabled], [TOK, "424242", 3, false]);
    assert.throws(() => login());
    step("upsert_", [me, "leads", { ...L(), status: "won", handling_status: "אירוע נסגר" }, { ...L() }]);
    assert.deepEqual([Number(plan().portal_code_ver), plan().portal_enabled], [3, false], "חזרה ל-won: לא נדלק לבד");
    step("upsert_", [me, "event_plans", { id: "G1", portal_enabled: true, portal_code_ver: 4 }, { id: "G1", portal_enabled: false, portal_code_ver: 3 }]);
    assert.deepEqual([plan().portal_token, plan().portal_code, Number(plan().portal_code_ver), plan().portal_enabled], [TOK, "424242", 4, true]);
    assert.ok((login().result as R)?.session, "הזוג נכנס עם אותו קוד");
  });

  // ───── 2. היומן בלי כסף ─────
  await ok("2. יומן הייבוא: בלי ערכי מחיר / שכר הפקה / הערות פנימיות, רק 'עודכנו: מחיר, שכר הפקה'", async () => {
    assert.equal(valuesText({ venue: "אולם", price: 91234, fee_value: 7777, fee_type: "fixed", sheet_notes: "סוד" }), "מקום: אולם · עודכנו: מחיר, שכר הפקה, הערות פנימיות");
    await mkLead("A1", "won", { phone: "052-100-0001", handling_status: "אירוע נסגר", event_date: "2027-10-01" });
    await importRows(gal, [["זוג A1", "052-100-0001", "01/10/2027", "₪91,234", "7777", "", "סוד פנימי"], ["זוג חדש A2", "052-100-0002", "02/10/2027", "₪91,235", "7778", "", "סוד פנימי 2"]], () => true, { am });
    assert.equal(Number((await lead("A1")).price), 91234, "המחיר נכנס (מצב מנהל)");
    const acts = await q("select text from activities where text like '%ייבוא אירועים סגורים%'");
    assert.ok(acts.length >= 2);
    for (const a of acts) assert.doesNotMatch(a.text, /91[,.]?23[45]|777[78]|סוד/, a.text);
    assert.ok(acts.some((a) => /עודכנו: מחיר, שכר הפקה, הערות פנימיות/.test(a.text)), JSON.stringify(acts));
  });

  // ───── 3. sheet_notes ─────
  await ok("3. sheet_notes: מוסתר ממי שאין לו הרשאת מחירים (כמו המחיר); נכתב רק על ידי מנהל", async () => {
    const loadA = (await post({ action: "load", token: arad })).db;
    const loadG = (await post({ action: "load", token: gal })).db;
    const a1 = loadA.leads.find((l: R) => l.id === "A1"), g1 = loadG.leads.find((l: R) => l.id === "A1");
    assert.equal(a1.sheet_notes, undefined);
    assert.equal(a1.price, undefined);
    assert.match(String(g1.sheet_notes), /סוד פנימי/);
    // עובד שומר עם הערות אחרות: לא נכתב
    const base = await lead("A1");
    delete base.d;
    assert.ok((await post({ action: "upsert", token: arad, table: "leads", row: { ...base, sheet_notes: "נדרס", venue: "אולם של ארד" }, base })).ok);
    assert.deepEqual([(await lead("A1")).sheet_notes, (await lead("A1")).venue], ["הערות: סוד פנימי", "אולם של ארד"]);
    // מנהל: נכתב
    await save("A1", { sheet_notes: "עודכן ביד" });
    assert.equal((await lead("A1")).sheet_notes, "עודכן ביד");
  });

  await ok("3. TS = Code.gs: loadAll_ בגיליון מסתיר sheet_notes ממי שאין לו מחירים; עם הרשאת מחירים מוצג", async () => {
    const rt = createRuntime(CODE, deps);
    const team = { id: "t1", name: "ארד", role: "team", active: true }, pricer = { ...team, id: "t2", can_prices: true };
    const tables = rt.normalize({ leads: [{ id: "N1", name: "זוג", status: "won", price: 5000, sheet_notes: "מקדמה: 4000" }], members: [team, pricer], settings: [{ id: "main" }] } as never);
    const store = { tables, config: { SECRET: "s" } };
    const a = rt.invoke(store as never, "loadAll_", [team]).result as R, b = rt.invoke(store as never, "loadAll_", [pricer]).result as R;
    assert.deepEqual([a.leads[0].sheet_notes, a.leads[0].price], [undefined, undefined]);
    assert.equal(b.leads[0].sheet_notes, "מקדמה: 4000");
    const access = readFileSync(new URL("../src/lib/server/access.ts", import.meta.url), "utf8");
    assert.match(access, /money_plan: _m, sheet_notes: _n, \.\.\.r/, "TS readAll: אותו כלל");
    assert.match(access, /me\.role !== "admin"\) \{\n    \/\/ הערות מגיליון האירועים: רק מנהל כותב/, "TS writeRow: אותו כלל");
  });

  await ok("3. עמודה שנראית כמו כסף (מקדמה / ₪ / סכומים) לא נכנסת להערות בלי מצב מנהל, ומדווח 'דולגו עמודות כסף'", async () => {
    assert.deepEqual(["מקדמה", "יתרה", "תשלום שני", "צבע", "שעת קבלת פנים"].map((h) => looksLikeMoney(h, [])), [true, true, true, false, false]);
    assert.deepEqual([looksLikeMoney("x", ["₪2,000"]), looksLikeMoney("x", ["15000", "12,500"]), looksLikeMoney("x", ["0521234567"]), looksLikeMoney("x", ["250"])], [true, true, false, false]);
    sheet(["זוג C1", "052-300-0001", "03/03/2028", "", "", "4000", "שתי חופות"]);
    const c = await gpost({ action: "closed_events_check", token: gal, link: LINK });
    const r = c.rows.find((x: R) => x.name === "זוג C1");
    assert.deepEqual(c.money_columns, ["מקדמה"]);
    assert.equal(r.values.sheet_notes, "הערות: שתי חופות");
    const c2 = await gpost({ action: "closed_events_check", token: gal, am, link: LINK });
    assert.deepEqual([c2.money_columns, c2.rows.find((x: R) => x.name === "זוג C1").values.sheet_notes], [[], "מקדמה: 4000\nהערות: שתי חופות"]);
  });

  // ───── 4. ביטול ─────
  await ok("4. ביטול אירוע שנוצר: חסום אם נוספו תשלום / דף זוג / מוזמן / משימה שלא מהתבנית; השאר ל'נמחקו לאחרונה' עם deleted_by", async () => {
    const rows = ["D1", "D2", "D3", "D4", "D5"].map((k, i) => [`זוג ${k}`, `052-400-000${i + 1}`, `0${i + 1}/04/2028`, "", "", "", ""]);
    const { r } = await importRows(gal, rows, (x) => x.status === "new");
    assert.equal(r.created, 5);
    const id = async (name: string) => (await q("select id from leads where name = $1 and deleted_at is null", [name]))[0].id as string;
    const [d1, d2, d3, d4, d5] = await Promise.all(["זוג D1", "זוג D2", "זוג D3", "זוג D4", "זוג D5"].map(id));
    assert.ok((await q("select count(*)::int c from tasks where lead_id = $1 and template_id is not null", [d5]))[0].c > 0, "משימות תבנית");
    await q("insert into payments (id, lead_id, kind, amount, date, method) values ('pay-d1', $1, 'deposit', 100, '2027-01-01', 'cash')", [d1]);
    await q("insert into event_plans (id) values ($1)", [d2]);
    await q("insert into guests (id, lead_id, name) values ('g-d3', $1, 'אורח')", [d3]);
    assert.ok((await post({ action: "upsert", token: gal, table: "tasks", row: { id: "t-d4", title: "להתקשר לצלם", lead_id: d4, status: "open" } })).ok);
    const u = await gpost({ action: "closed_events_undo", token: gal, confirm: true });
    assert.deepEqual([u.restored, u.kept, u.blocked, u.notice], [1, 0, 4, "נוספו נתונים לאירוע מאז הייבוא. לא ניתן לבטל אוטומטית"], JSON.stringify(u));
    for (const x of [d1, d2, d3, d4]) assert.equal((await lead(x)).deleted_at, null, x);
    const l5 = await lead(d5);
    assert.ok(l5.deleted_at);
    assert.equal(l5.deleted_by, "גל");
    // משימות התבנית שלו יצאו איתו (לא נטענות לאף אחד)
    const loaded = (await post({ action: "load", token: gal })).db;
    assert.equal(loaded.tasks.filter((t: R) => t.lead_id === d5).length, 0);
    assert.ok(loaded.tasks.filter((t: R) => t.lead_id === d1).length > 0);
  });

  await ok("5. ייבוא חוזר אחרי ביטול: אותו אירוע חוזר מ'נמחקו לאחרונה' ומתעדכן (לא שורה כפולה), המשימות חוזרות", async () => {
    const before = (await q("select id from leads where name = 'זוג D5'"))[0].id;
    const { r } = await importRows(gal, [["זוג D5", "052-400-0005", "05/04/2028", "", "", "", "אולם בגן"]], (x) => x.name === "זוג D5");
    assert.equal(r.created, 1, JSON.stringify(r));
    const all = await q("select id, deleted_at, deleted_by, sheet_notes from leads where name = 'זוג D5'");
    assert.deepEqual(all, [{ id: before, deleted_at: null, deleted_by: null, sheet_notes: "הערות: אולם בגן" }]);
    assert.ok((await post({ action: "load", token: gal })).db.tasks.some((t: R) => t.lead_id === before));
    assert.ok((await q("select text from activities where lead_id = $1", [before])).some((a) => /שוחזר מ"נמחקו לאחרונה"/.test(a.text)));
    // וביטול שלו שוב: חוזר לסל
    const u = await gpost({ action: "closed_events_undo", token: gal, confirm: true });
    assert.deepEqual([u.restored, u.blocked], [1, 0]);
    assert.ok((await lead(before)).deleted_at);
  });

  await ok("4. הפיכה לאירוע ובוטלה: משימות התבנית שנוצרו ממנה ולא נערכו נמחקות; משימה שנערכה נשארת", async () => {
    await mkLead("K1", "quote", { phone: "052-500-0001", event_date: "2028-05-05" });
    assert.equal((await q("select count(*)::int c from tasks where lead_id = 'K1'"))[0].c, 0);
    await importRows(gal, [["זוג K1", "052-500-0001", "05/05/2028", "", "", "", ""]], (x) => x.lead_id === "K1");
    const tasks = await q("select * from tasks where lead_id = 'K1' and template_id is not null order by id");
    assert.ok(tasks.length > 1);
    const t0 = tasks[0];
    assert.ok((await post({ action: "upsert", token: gal, table: "tasks", row: { ...Object.fromEntries(Object.entries(t0).filter(([, v]) => v !== null)), title: t0.title + " (נערך)", due: t0.due ? String(t0.due instanceof Date ? t0.due.toISOString().slice(0, 10) : t0.due).slice(0, 10) : undefined }, base: Object.fromEntries(Object.entries(t0).filter(([, v]) => v !== null).map(([k, v]) => [k, v instanceof Date ? v.toISOString().slice(0, 10) : v])) })).ok);
    const u = await gpost({ action: "closed_events_undo", token: gal, confirm: true });
    assert.deepEqual([u.restored, u.kept], [1, 0], JSON.stringify(u));
    assert.equal((await lead("K1")).status, "quote");
    assert.deepEqual((await q("select id from tasks where lead_id = 'K1'")).map((t) => t.id), [t0.id], "רק המשימה שנערכה נשארה");
  });

  await ok("4. הביטול פג אחרי 7 ימים: לא מוצג, והבקשה נדחית בהודעה", async () => {
    await importRows(gal, [["זוג E1", "052-600-0001", "06/06/2028", "", "", "", ""]], (x) => x.status === "new");
    assert.ok((await gpost({ action: "gcal_status", token: gal })).closed_events?.undo);
    const old = new Date(Date.now() - 8 * 86400000).toISOString();
    await q("update app_config set value = jsonb_set(value::jsonb, '{at}', to_jsonb($1::text))::text where key = 'closed_events_undo'", [old]);
    assert.equal((await gpost({ action: "gcal_status", token: gal })).closed_events?.undo, null);
    const u = await gpost({ action: "closed_events_undo", token: gal, confirm: true });
    assert.match(String(u.error), /עברו יותר מ-7 ימים מהייבוא/);
    assert.equal((await q("select deleted_at from leads where name = 'זוג E1'"))[0].deleted_at, null);
  });

  assert.equal(G.log.filter((l) => l.method !== "GET").length + G.sheetLog.filter((l) => l.method !== "GET").length, 0, "אפס כתיבה לגוגל");
  assert.deepEqual(errors.filter((e) => !/ReadOnly/.test(String(e))), []);
  console.log(`\n${n} בדיקות תיקוני העלייה לאוויר (ייבוא + דף הזוג) עברו ✓`);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
