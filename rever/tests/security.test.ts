/**
 * הקשחת אבטחה (ביקורת 09.12): מפתח חתימה מ-Edge secrets, מגבלת קצב, דיווח שגיאות, מפתחות AI, "מצב המערכת",
 * חיבור Google (state לשימוש אחד, רשימת חשבונות מותרים, טוקן ישן אחרי החלפת מפתח). נתונים סינתטיים, Postgres אמיתי (pglite).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AI_KEYS_OFF, CLIENT_ERRORS_MAX, makeHandler, RATE } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal } from "../supabase/functions/rever-gcal/gcal.ts";
import { applyTokenSecret } from "../supabase/functions/_shared/tokenSecret.ts";
import { planLeads } from "../supabase/functions/_shared/leadIntake.ts";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ENV_SECRET = "env-token-secret-" + "k".repeat(40);
const gopts = (G: ReturnType<typeof makeGoogleMock>, errors: unknown[], o: Record<string, unknown> = {}) => ({ clientId: "cid", clientSecret: "csec", cronSecret: "c", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, log: (e: unknown) => errors.push(e), ...o });

(async () => {
  await ok("applyTokenSecret: בלי משתנה = בדיוק כמו קודם; עם משתנה = SECRET מה-env, והישן מהמסד בנפרד", () => {
    assert.deepEqual(applyTokenSecret({ SECRET: "db", a: "1" }), { cfg: { SECRET: "db", a: "1" } });
    assert.deepEqual(applyTokenSecret({ SECRET: "db", a: "1" }, "env"), { cfg: { SECRET: "env", a: "1" }, legacy: "db" });
    assert.deepEqual(applyTokenSecret({ a: "1" }, "env"), { cfg: { SECRET: "env", a: "1" }, legacy: undefined });
  });

  await ok("קליטת לידים מהגיליון: קישור לתיק אירוע רק https://; http:// / טקסט לא נשמר כקישור (להערות + חריג בדוח)", () => {
    const row = (tab: "q" | "fb", url: string, i: number) => ({ tab, tabName: tab, row: i, data: { name: "זוג " + i, phone: "05000000" + String(10 + i), event_file_url: url } });
    const p = planLeads({ rows: [row("q", "https://drive.test/a", 1), row("q", "http://drive.test/b", 2), row("fb", "javascript:alert(1)", 3)], tabs: [], exceptions: [] });
    const leads = p.leads as R[];
    const urls = JSON.stringify(leads);
    assert.ok(urls.includes("https://drive.test/a"));
    assert.ok(!/"event_file_url":"http:\/\/|"event_file_url":"javascript:/.test(urls), urls);
    assert.ok((p.exceptions as R[]).some((e) => e.row === 2) && (p.exceptions as R[]).some((e) => e.row === 3 && /https/.test(e.what)));
  });

  const pg = await freshPg();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const errors: unknown[] = [];

  await ok("REVER_TOKEN_SECRET ב-rever-api: לא נוצר / נקרא SECRET במסד; אסימונים נחתמים במפתח מה-env; אסימון של מפתח המסד לא תקף", async () => {
    const api = makeHandler(pgSupabase(pg), CODE, (e) => errors.push(e), { tokenSecret: ENV_SECRET });
    const post = async (b: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(b) }))).json();
    const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
    assert.ok(gal);
    assert.ok((await post({ action: "load", token: gal })).db);
    assert.equal((await q("select count(*)::int c from app_config where key = 'SECRET'"))[0].c, 0, "SECRET לא נשמר במסד");
    // בלי המשתנה (התנהגות קודמת): נוצר SECRET במסד, ואסימון שנחתם במפתח ה-env לא תקף שם
    const old = makeHandler(pgSupabase(pg), CODE, () => {});
    const r = await (await old(new Request("https://x/f", { method: "POST", body: JSON.stringify({ action: "load", token: gal }) }))).json();
    assert.equal(r.code, "auth");
    assert.equal((await q("select count(*)::int c from app_config where key = 'SECRET'"))[0].c, 1);
    // ועם המשתנה שוב: ה-SECRET שבמסד לא משנה כלום
    assert.ok((await post({ action: "load", token: gal })).db);
  });

  const api = makeHandler(pgSupabase(pg), CODE, (e) => errors.push(e), { tokenSecret: ENV_SECRET });
  const post = async (b: object, headers: Record<string, string> = {}): Promise<R> => (await api(new Request("https://x/f", { method: "POST", headers, body: JSON.stringify(b) }))).json();
  const gal = (await post({ action: "login", staff_id: (await q("select id from members limit 1"))[0].id, pin: "111111" })).token as string;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;

  await ok("מגבלת קצב: המונה הכללי (any:all) רק לבקשות בלי הזדהות; עם אסימון רק לפי IP (אי אפשר לחסום את כל המשרד מבחוץ)", async () => {
    await pg.exec("delete from rate_hits");
    await post({ action: "load", token: gal }, { "cf-connecting-ip": "1.1.1.1" });
    assert.deepEqual((await q("select key from rate_hits where key like 'any:%' order by key")).map((r) => r.key.replace(/:\d+$/, "")), ["any:ip:1.1.1.1"]);
    await post({ action: "staff" }, { "cf-connecting-ip": "2.2.2.2" });
    assert.deepEqual((await q("select key from rate_hits where key like 'any:%' order by key")).map((r) => r.key.replace(/:\d+$/, "")), ["any:all", "any:ip:1.1.1.1", "any:ip:2.2.2.2"]);
    // המונה הכללי מלא: בקשות בלי אסימון נחסמות, עובד מחובר ממשיך
    await pg.query("update rate_hits set n = $1 where key like 'any:all:%'", [RATE.any.all]);
    const blocked = await api(new Request("https://x/f", { method: "POST", headers: { "cf-connecting-ip": "3.3.3.3" }, body: JSON.stringify({ action: "staff" }) }));
    assert.equal(blocked.status, 429);
    assert.ok((await post({ action: "load", token: gal }, { "cf-connecting-ip": "4.4.4.4" })).db);
  });

  await ok("client_error: עד 60 לדקה בסך הכל; ua עד 120 תווים; תקרה של 5,000 שורות (הישנות נמחקות)", async () => {
    assert.equal(RATE.client_error.all, 60);
    await pg.exec("delete from rate_hits");
    assert.ok((await post({ action: "client_error", message: "x", ua: "U".repeat(500) })).ok);
    assert.equal((await q("select length(ua)::int l from client_errors order by id desc limit 1"))[0].l, 120);
    await pg.exec(`insert into client_errors (message) select 'old ' || i from generate_series(1, ${CLIENT_ERRORS_MAX + 20}) i`);
    const newest = await (async () => (assert.ok((await post({ action: "client_error", message: "החדשה" })).ok), (await q("select max(id)::int m from client_errors"))[0].m))();
    const c = (await q("select count(*)::int c, min(id)::int lo from client_errors"))[0];
    assert.equal(c.c, CLIENT_ERRORS_MAX);
    assert.equal((await q("select message from client_errors where id = $1", [newest]))[0].message, "החדשה");
    // 60 בדקה מכל הכתובות יחד
    await pg.exec("delete from rate_hits");
    let last = 200;
    for (let i = 0; i < 61; i++) last = (await api(new Request("https://x/f", { method: "POST", headers: { "cf-connecting-ip": `9.9.${i}.1` }, body: JSON.stringify({ action: "client_error", message: "m" + i }) }))).status;
    assert.equal(last, 429);
  });

  await ok("מפתחות AI: בלי REVER_MCP_ENABLED=1 כל פעולות ai_key* נדחות בשרת; עם = עובד כרגיל", async () => {
    for (const action of ["ai_keys", "ai_key_create", "ai_key_revoke"]) assert.deepEqual(await post({ action, token: gal }), { error: AI_KEYS_OFF, code: "off" });
    assert.equal((await q("select count(*)::int c from ai_keys"))[0].c, 0);
    const on = makeHandler(pgSupabase(pg), CODE, () => {}, { tokenSecret: ENV_SECRET, mcpEnabled: true });
    const r = await (await on(new Request("https://x/f", { method: "POST", body: JSON.stringify({ action: "ai_key_create", token: gal }) }))).json();
    assert.match(r.key, /^rvr_/);
    const idx = readFileSync(new URL("../supabase/functions/rever-api/index.ts", import.meta.url), "utf8");
    assert.match(idx, /mcpEnabled: Deno\.env\.get\("REVER_MCP_ENABLED"\) === "1"/);
  });

  await ok("health ('מצב המערכת'): מנהל בלבד, קריאה בלבד: גיל הגיבוי האחרון, תקלת גיבוי, תקלת יומן", async () => {
    assert.match((await post({ action: "health", token: arad })).error, /רק מנהלים/);
    assert.equal((await post({ action: "health" })).code, "auth");
    let h = await post({ action: "health", token: gal });
    assert.deepEqual([h.ok, h.backup_last, h.backup_age_hours, h.backup_error, h.gcal_error], [true, null, null, null, null]);
    const at = new Date(Date.now() - 30 * 3600_000).toISOString();
    await pg.query("insert into app_config (key, value) values ('backup_last', $1), ('backup_error', $2), ('gcal_error', 'החיבור ליומן Google פג')", [
      JSON.stringify({ at, day: "2026-12-08", bytes: 100, rows: 5, trigger: "cron", path: "daily/x", counts: { leads: 5 } }),
      JSON.stringify({ at, error: "הגיבוי נכשל" }),
    ]);
    const cfgBefore = (await q("select count(*)::int c from app_config"))[0].c;
    h = await post({ action: "health", token: gal });
    assert.equal(h.backup_last.day, "2026-12-08");
    assert.equal(h.backup_last.path, undefined); // בלי פרטים פנימיים
    assert.ok(h.backup_age_hours >= 29.9 && h.backup_age_hours <= 30.1, String(h.backup_age_hours));
    assert.deepEqual([h.backup_error.error, h.gcal_error], ["הגיבוי נכשל", "החיבור ליומן Google פג"]);
    assert.equal((await q("select count(*)::int c from app_config"))[0].c, cfgBefore, "לא כותב");
    // שגיאות מהמסך: רק 7 הימים האחרונים
    await pg.query("delete from client_errors");
    await pg.query("insert into client_errors (at, message) values (now() - interval '2 days', 'x'), (now() - interval '10 days', 'y')");
    assert.equal((await post({ action: "health", token: gal })).errors_7d, 1);
  });

  await ok("Google: state לשימוש אחד; ALLOWED_GOOGLE_EMAILS = רק החשבון המורשה (אחר: לא נשמר + מבוטל בגוגל)", async () => {
    const G = makeGoogleMock();
    const deny = makeGcal(pgSupabase(pg), CODE, gopts(G, errors, { tokenSecret: ENV_SECRET, allowedEmails: "someone@else.test, other@x.test" }));
    const gpost = async (g: typeof deny, b: object): Promise<R> => (await g.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(b) }))).json();
    const cb = async (g: typeof deny, state: string) => (await g.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state }), { method: "GET" }))).headers.get("location") ?? "";
    const st1 = new URL((await gpost(deny, { action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
    assert.match(await cb(deny, st1), /gcal=wrong_account/);
    assert.equal((await q("select count(*)::int c from app_secrets"))[0].c, 0, "לא נשמר");
    assert.ok(G.isRevoked(), "ההרשאה בוטלה בגוגל");
    const allow = makeGcal(pgSupabase(pg), CODE, gopts(G, errors, { tokenSecret: ENV_SECRET, allowedEmails: "Owner@Example.com" }));
    const st2 = new URL((await gpost(allow, { action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
    assert.match(await cb(allow, st2), /gcal=connected/);
    assert.match(await cb(allow, st2), /gcal=denied/, "אותו state פעם שנייה");
    assert.equal((await q("select count(*)::int c from app_secrets"))[0].c, 1);
    const idx = readFileSync(new URL("../supabase/functions/rever-gcal/index.ts", import.meta.url), "utf8");
    assert.match(idx, /allowedEmails: Deno\.env\.get\("ALLOWED_GOOGLE_EMAILS"\)/);
    assert.match(idx, /tokenSecret: Deno\.env\.get\("REVER_TOKEN_SECRET"\)/);
  });

  await ok("Google אחרי הגדרת REVER_TOKEN_SECRET: טוקן ישן (v1, הוצפן ב-SECRET של המסד) נפתח ומוצפן מחדש במפתח החדש; אחר כך המסד לא נחוץ", async () => {
    const pg2 = await freshPg();
    const q2 = async (sql: string) => (await pg2.query<R>(sql)).rows;
    const G = makeGoogleMock();
    const e2: unknown[] = [];
    // לפני: בלי המשתנה (SECRET במסד)
    const api0 = makeHandler(pgSupabase(pg2), CODE, () => {});
    const p0 = async (b: object): Promise<R> => (await api0(new Request("https://x/f", { method: "POST", body: JSON.stringify(b) }))).json();
    const t0 = (await p0({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
    const g0 = makeGcal(pgSupabase(pg2), CODE, gopts(G, e2));
    const st = new URL((await (await g0.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify({ action: "gcal_connect", token: t0 }) }))).json()).url).searchParams.get("state")!;
    await g0.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: st }), { method: "GET" }));
    const box0 = (await q2("select value from app_secrets where key = 'gcal_refresh'"))[0].value as string;
    assert.match(box0, /^v1\./);
    // אחרי: עם המשתנה. כניסה מחדש (אסימון במפתח החדש), סנכרון עובד, והטוקן הוצפן מחדש
    const api1 = makeHandler(pgSupabase(pg2), CODE, () => {}, { tokenSecret: ENV_SECRET });
    const id = (await q2("select id from members limit 1"))[0].id;
    const t1 = (await (await api1(new Request("https://x/f", { method: "POST", body: JSON.stringify({ action: "login", staff_id: id, pin: "111111" }) }))).json()).token as string;
    const g1 = makeGcal(pgSupabase(pg2), CODE, gopts(G, e2, { tokenSecret: ENV_SECRET }));
    const r = (await g1.sync("x")) as R;
    assert.ok(!("error" in r), JSON.stringify(r));
    const box1 = (await q2("select value from app_secrets where key = 'gcal_refresh'"))[0].value as string;
    assert.notEqual(box1, box0, "הוצפן מחדש");
    // ה-SECRET הישן נמחק מהמסד (כמו במדריך): הכל ממשיך לעבוד
    await pg2.exec("delete from app_config where key = 'SECRET'");
    const g2 = makeGcal(pgSupabase(pg2), CODE, gopts(G, e2, { tokenSecret: ENV_SECRET }));
    assert.ok(!("error" in ((await g2.sync("x")) as R)));
    const s2 = await (await g2.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify({ action: "gcal_status", token: t1 }) }))).json();
    assert.equal(s2.connected, true);
    assert.deepEqual(e2, [], String(e2[0]));
  });

  assert.deepEqual(errors.filter((e) => !/ALLOWED_GOOGLE_EMAILS/.test(String((e as Error)?.message ?? e))), [], String(errors[0]));
  console.log(`\nכל ${n} בדיקות הקשחת האבטחה עברו`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
