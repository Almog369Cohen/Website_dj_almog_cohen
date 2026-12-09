/**
 * בטיחות סנכרון יומני Google (Postgres אמיתי + Google מדומה). נתונים סינתטיים בלבד.
 * יומן ניסיון לסנכרון הראשון, מצב ניסיון (לא כותב כלום), תקרת מחיקות לריצה (עוצר ומחכה לאישור),
 * מקור שחזר ריק = לא מוחקים, והארכת המנעול.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal, MAX_DELETES } from "../supabase/functions/rever-gcal/gcal.ts";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown>) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const PROD = "prod@group.calendar.google.com", NEWC = "newc@group.calendar.google.com", SUPP = "supp@group.calendar.google.com", TOUR = "tour@group.calendar.google.com";

(async () => {
  const pg = await freshPg();
  await pg.exec("update settings set task_template = '[]'"); // בלי משימות אוטומטיות לאירועים (023): הבדיקות כאן סופרות אירועים ביומן
  await pg.exec("insert into app_config (key, value) values ('gcal_read_only', '0')"); // סנכרון בשני הכיוונים (ברירת המחדל: קריאה בלבד, ב-gcal-readonly.test.ts)
  const G = makeGoogleMock();
  const errors: unknown[] = [];
  const api = makeHandler(pgSupabase(pg), CODE, (e) => errors.push(e));
  const gcal = makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "cron-secret-xyz", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, unsafeTwoWayForTests: true, log: (e) => errors.push(e) });
  const post = async (body: object) => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const count = async (sql: string) => (await q(sql))[0].c as number;
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
  const meeting = (id: string, title: string, cat = "new_client") => post({ action: "upsert", token: gal, table: "calendar_items", row: { id, kind: "meeting", title, start: "2026-12-20T10:00:00.000Z", cat } });
  // חיבור
  const state = new URL((await gpost({ action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
  const cb = await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state }), { method: "GET" }));
  assert.match(cb.headers.get("location") ?? "", /gcal=connected/);
  assert.ok((await gpost({ action: "gcal_options_save", token: gal, dry_run: false })).ok);

  await ok("יומן ניסיון לסנכרון הראשון: הכל נכתב ונקרא רק ממנו; יומני העסק לא נגעים בכלל. ביטול = עובר ליומנים האמיתיים", async () => {
    assert.match((await gpost({ action: "gcal_options_save", token: gal, test_cal: "nope@x" })).error, /לא נמצא/);
    const TEST = ((await gpost({ action: "gcal_calendars", token: gal })).calendars as R[]).find((c) => c.primary)!.id as string; // היומן האישי משמש כאן כיומן ניסיון
    const set = await gpost({ action: "gcal_options_save", token: gal, test_cal: TEST });
    assert.ok(set.ok, JSON.stringify(set));
    assert.equal((await gpost({ action: "gcal_status", token: gal })).test_cal, TEST);
    const mark = G.log.length;
    assert.ok((await meeting("t1", "פגישת ניסיון")).ok);
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { id: "TL1", name: "זוג ניסיון", phone: "050", status: "won", event_type: "חתונה", source: "אתר", event_date: "2027-06-20", created_at: "2026-11-01T00:00:00Z" } })).ok);
    G.human.create(NEWC, { summary: "באמת בגוגל", start: { dateTime: "2026-12-21T10:00:00Z" }, end: { dateTime: "2026-12-21T11:00:00Z" } });
    const r = (await gcal.sync("test")) as R;
    assert.equal(r.pushed.created, 2, JSON.stringify(r));
    assert.deepEqual(G.events(TEST).map((e) => e.summary).sort(), ["חתונה: זוג ניסיון", "פגישת ניסיון"].sort());
    const after = G.log.slice(mark).map((l) => decodeURIComponent(l.path));
    for (const c of [PROD, NEWC, SUPP, TOUR]) assert.ok(!after.some((x) => x.startsWith(`/calendars/${c}/`)), c);
    assert.equal(await count("select count(*)::int c from calendar_items where source = 'google'"), 0);
    // ביטול יומן הניסיון: עובר ליומנים האמיתיים
    assert.ok((await gpost({ action: "gcal_options_save", token: gal, test_cal: "" })).ok);
    const r2 = (await gcal.sync("test")) as R;
    assert.ok(G.events(NEWC).some((e) => e.summary === "פגישת ניסיון") && G.events(PROD).some((e) => e.summary === "חתונה: זוג ניסיון"), JSON.stringify(r2));
    assert.ok(await count("select count(*)::int c from calendar_items where title = 'באמת בגוגל'"));
  });

  await ok("מצב ניסיון: 'בדיקה בלי לשנות' מחזיר תוכנית ולא כותב כלום (לא בגוגל, לא במסד, לא syncToken); הגדרה קבועה חלה גם על הסנכרון האוטומטי", async () => {
    assert.ok((await meeting("d1", "פגישה חדשה לבדיקה")).ok);
    G.human.create(SUPP, { summary: "חדש בגוגל לבדיקה", start: { dateTime: "2026-12-22T10:00:00Z" }, end: { dateTime: "2026-12-22T11:00:00Z" } });
    const w0 = G.writes(), items0 = await count("select count(*)::int c from calendar_items"), map0 = await count("select count(*)::int c from gcal_map");
    const tok0 = JSON.stringify(await q("select key, value from app_config where key like 'gcal_sync:%' order by key"));
    const r = await gpost({ action: "gcal_sync", token: gal, dry: true });
    assert.ok(r.dry && r.pushed.created === 1 && r.pulled.created === 1, JSON.stringify(r));
    assert.ok(r.plan.some((x: string) => x.includes("פגישה חדשה לבדיקה")) && r.plan.some((x: string) => x.includes("חדש בגוגל לבדיקה")));
    assert.equal(G.writes(), w0);
    assert.equal(await count("select count(*)::int c from calendar_items"), items0);
    assert.equal(await count("select count(*)::int c from gcal_map"), map0);
    assert.equal(JSON.stringify(await q("select key, value from app_config where key like 'gcal_sync:%' order by key")), tok0);
    assert.ok((await gpost({ action: "gcal_status", token: gal })).last_dry.plan.length >= 2);
    // הגדרה קבועה
    assert.ok((await gpost({ action: "gcal_options_save", token: gal, dry_run: true })).ok);
    const c = (await gcal.sync("cron")) as R;
    assert.ok(c.dry && G.writes() === w0, JSON.stringify(c));
    assert.ok((await gpost({ action: "gcal_options_save", token: gal, dry_run: false })).ok);
    const real = (await gcal.sync("test")) as R;
    assert.ok(!real.dry && real.pushed.created === 1 && real.pulled.created === 1, JSON.stringify(real));
  });

  await ok(`תקרת מחיקות מגוגל: יותר מ-${MAX_DELETES} אירועים שנמחקו בגוגל בבת אחת = לא נמחק אף אחד במערכת, אזהרה, ושוב בריצה הבאה; אישור מנהל = נמחקים`, async () => {
    const ids = Array.from({ length: MAX_DELETES + 5 }, (_, i) => G.human.create(TOUR, { summary: "סבב " + i, start: { dateTime: "2026-12-23T10:00:00Z" }, end: { dateTime: "2026-12-23T11:00:00Z" } }).id);
    assert.equal(((await gcal.sync("test")) as R).pulled.created, ids.length);
    for (const id of ids) G.human.cancel(TOUR, id);
    for (const round of [1, 2]) {
      const r = (await gcal.sync("test")) as R;
      assert.equal(r.held.local, ids.length, JSON.stringify(r));
      assert.equal(r.pulled.deleted, 0);
      assert.equal(await count("select count(*)::int c from calendar_items where title like 'סבב %'"), ids.length, "round " + round);
    }
    const st = await gpost({ action: "gcal_status", token: gal });
    assert.equal(st.held, ids.length);
    assert.match(st.error, /עצר \d+ מחיקות/);
    const r = await gpost({ action: "gcal_sync", token: gal, allow_deletes: true });
    assert.equal(r.pulled.deleted, ids.length, JSON.stringify(r));
    assert.equal(await count("select count(*)::int c from calendar_items where title like 'סבב %'"), 0);
    const st2 = await gpost({ action: "gcal_status", token: gal });
    assert.deepEqual([st2.held, st2.error], [0, null]);
  });

  await ok(`תקרת מחיקות לגוגל: יותר מ-${MAX_DELETES} פריטים שנמחקו במערכת = לא נמחק אף אחד בגוגל עד אישור`, async () => {
    for (let i = 0; i < MAX_DELETES + 3; i++) assert.ok((await meeting("bulk" + i, "המון " + i)).ok);
    await gcal.sync("test");
    assert.equal(G.events(NEWC).filter((e) => String(e.summary).startsWith("המון ")).length, MAX_DELETES + 3);
    await pg.query(`delete from calendar_items where id like 'bulk%'`);
    const r = (await gcal.sync("test")) as R;
    assert.equal(r.held.google, MAX_DELETES + 3, JSON.stringify(r));
    assert.equal(G.events(NEWC).filter((e) => String(e.summary).startsWith("המון ")).length, MAX_DELETES + 3);
    const ok2 = await gpost({ action: "gcal_sync", token: gal, allow_deletes: true });
    assert.equal(ok2.pushed.deleted, MAX_DELETES + 3, JSON.stringify(ok2));
    assert.equal(G.events(NEWC).filter((e) => String(e.summary).startsWith("המון ")).length, 0);
    // מתחת לתקרה: נמחק רגיל
    await pg.query(`delete from calendar_items where id = 'd1'`);
    assert.equal(((await gcal.sync("test")) as R).pushed.deleted, 1);
  });

  await ok("מקור שחזר ריק: המערכת בלי אף פריט וחתונה = לא מוחקים בגוגל (גם עם אישור); יומן שחזר ריק מגוגל בסנכרון מלא = לא מוחקים במערכת", async () => {
    const before = G.events(NEWC).length + G.events(PROD).length;
    assert.ok(before > 0);
    const saved = await q("select * from calendar_items");
    await pg.query(`delete from calendar_items`);
    await pg.query(`update leads set status = 'lost'`);
    const r = await gpost({ action: "gcal_sync", token: gal, allow_deletes: true });
    assert.ok(r.guard.some((x: string) => /המערכת חזרה ריקה/.test(x)), JSON.stringify(r));
    assert.equal(r.pushed.deleted, 0);
    assert.equal(G.events(NEWC).length + G.events(PROD).length, before);
    // מחזירים, ואז: יומן בגוגל שהתרוקן בסנכרון מלא (syncToken פג)
    await pg.query(`update leads set status = 'won'`);
    for (const row of saved) await pg.query(`insert into calendar_items (${Object.keys(row).filter((k) => row[k] !== null).join(",")}) values (${Object.keys(row).filter((k) => row[k] !== null).map((_, i) => "$" + (i + 1)).join(",")})`, Object.values(row).filter((v) => v !== null));
    await gcal.sync("test");
    G.human.create(SUPP, { summary: "יישאר", start: { dateTime: "2026-12-24T10:00:00Z" }, end: { dateTime: "2026-12-24T11:00:00Z" } });
    await gcal.sync("test");
    const local = await count("select count(*)::int c from calendar_items where source = 'google' and cat = 'supplier_client'");
    assert.ok(local >= 1);
    for (const e of G.events(SUPP)) G.human.purge(SUPP, String(e.id));
    G.invalidateSyncTokens();
    const r2 = (await gcal.sync("test")) as R;
    assert.ok(r2.guard.some((x: string) => x.includes(SUPP)), JSON.stringify(r2));
    assert.equal(await count("select count(*)::int c from calendar_items where source = 'google' and cat = 'supplier_client'"), local);
  });

  await ok("המנעול: סנכרון שני בזמן ריצה = busy; ההארכה נכשלת אם המנעול כבר לא שלנו (מיגרציה 019)", async () => {
    assert.equal((await q(`select rever_try_lock('gcal-sync', 120) as x`))[0].x, true);
    assert.deepEqual(await gcal.sync("test"), { busy: true });
    assert.equal((await q(`select rever_renew_lock('gcal-sync', 120) as x`))[0].x, true);
    await pg.query(`update app_locks set until = now() - interval '1 second' where key = 'gcal-sync'`);
    assert.equal((await q(`select rever_renew_lock('gcal-sync', 120) as x`))[0].x, false);
    await pg.query(`select rever_unlock('gcal-sync')`);
    assert.ok(!("busy" in ((await gcal.sync("test")) as R)));
  });

  console.log(`כל ${n} בדיקות הבטיחות של סנכרון היומן עברו`);
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
