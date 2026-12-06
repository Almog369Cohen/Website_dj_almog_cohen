/**
 * rever-gcal (סנכרון יומן Google) מול Postgres אמיתי (pglite) ו-Google מדומה (tests/gcal-mock.ts):
 * חיבור והרשאות, יצירה / עדכון / מחיקה בשני הכיוונים, syncToken, 410, טוקן שפג ורענון, התנגשות, ובלי לולאות.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal, israelMidnight } from "../supabase/functions/rever-gcal/gcal.ts";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown>) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const pg = await freshPg();
  const G = makeGoogleMock();
  const pings: { topic: string; payload: R }[] = [];
  const realtime = { url: "https://rt.test", anonKey: "anon", broadcast: async (topic: string, _e: string, payload: R) => void pings.push({ topic, payload }) };
  const errors: unknown[] = [];
  const api = makeHandler(pgSupabase(pg), CODE, (e) => errors.push(e), { realtime });
  const gcal = makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "cron-secret-xyz", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, realtime, log: (e) => errors.push(e) });
  const responses: string[] = []; // כל מה שחזר מהפונקציה: לבדוק שהטוקן לא מופיע אף פעם
  const post = async (body: object) => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object, path = "") => {
    const res = await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal" + path, { method: "POST", body: JSON.stringify(body) }));
    const t = await res.text();
    responses.push(t);
    return { status: res.status, ...(JSON.parse(t) as R) } as R;
  };
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const syncNow = async () => {
    for (let i = 0; i < 100; i++) {
      const r = (await gcal.sync("test")) as R;
      if (!r.busy) return r;
      await sleep(30);
    }
    throw new Error("sync busy");
  };

  const gal = (await post({ action: "setup_first", name: "גל", pin: "1111" })).token;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "3333" })).ok);
  const arad = (await post({ action: "login", staff_id: "arad", pin: "3333" })).token;
  // קטגוריות: צבע 3 = פגישה עם לקוח חדש, בלי צבע = משימות, 10 = אירוע, 5 = פגישה
  const cats = [{ id: "event", label: "אירוע", color: "green", gcal_color_id: "10" }, { id: "meeting", label: "פגישה", color: "violet", gcal_color_id: "5" }, { id: "followup", label: "פולואפ", color: "orange" }, { id: "tasks", label: "משימות", color: "teal", gcal_color_id: "default" }, { id: "new_client", label: "פגישה עם לקוח חדש", color: "blue", gcal_color_id: "3" }];
  const settings = (await post({ action: "load", token: gal })).db.settings[0];
  assert.ok((await post({ action: "upsert", token: gal, table: "settings", row: { ...settings, calendar_cats: JSON.stringify(cats) }, base: settings })).ok);

  await ok("חיבור: רק מנהל (עובד צוות / בלי אסימון = נדחה); הכתובת לגוגל עם scope, offline, consent, redirect_uri מדויק ו-state חתום", async () => {
    assert.match((await gpost({ action: "gcal_connect", token: arad })).error, /רק מנהלים/);
    assert.equal((await gpost({ action: "gcal_connect", token: "bad" })).code, "auth");
    assert.match((await gpost({ action: "gcal_sync", token: arad })).error, /רק מנהלים/);
    const r = await gpost({ action: "gcal_connect", token: gal });
    const u = new URL(r.url);
    assert.equal(u.origin + u.pathname, G.U.auth);
    assert.equal(u.searchParams.get("client_id"), "cid");
    assert.equal(u.searchParams.get("scope"), "https://www.googleapis.com/auth/calendar");
    assert.equal(u.searchParams.get("access_type"), "offline");
    assert.equal(u.searchParams.get("prompt"), "consent");
    assert.equal(u.searchParams.get("redirect_uri"), "https://p.test/functions/v1/rever-gcal/auth/callback");
    assert.match(String(u.searchParams.get("state")), /^[\w-]+\.[0-9a-f]{64}$/);
    const st = await gpost({ action: "gcal_status", token: gal });
    assert.deepEqual([st.connected, st.configured], [false, true]);
  });

  let state = "";
  const callback = async (params: Record<string, string>) => {
    const res = await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams(params), { method: "GET" }));
    return res.headers.get("location") ?? "";
  };
  await ok("החזרה מגוגל: state מזויף / שונה = נדחה; תקין = refresh token נשמר מוצפן (לא בטקסט), חזרה להגדרות", async () => {
    state = new URL((await gpost({ action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
    assert.match(await callback({ code: "good-code", state: state.slice(0, -2) + "00" }), /gcal=denied/);
    assert.match(await callback({ code: "good-code", state: "x.y" }), /gcal=denied/);
    assert.match(await callback({ error: "access_denied", state }), /gcal=cancelled/);
    assert.equal((await q("select count(*)::int c from app_secrets"))[0].c, 0);
    // עובד צוות לא יכול להשתמש ב-state של מנהל שהורד: ה-state חתום על מזהה + גרסת הקוד של המנהל
    const loc = await callback({ code: "good-code", state });
    assert.equal(loc, "https://site.test/settings?gcal=connected");
    const box = (await q("select value from app_secrets where key = 'gcal_refresh'"))[0].value as string;
    assert.match(box, /^v1\.[\w-]+\.[\w-]+$/);
    assert.ok(!box.includes(G.refresh) && !box.includes("R-secret"));
    await syncNow(); // הסנכרון הראשון (רץ ברקע אחרי החיבור)
    const st = await gpost({ action: "gcal_status", token: gal });
    assert.deepEqual([st.connected, st.connected_by], [true, "גל"]);
  });

  await ok("גוגל → מערכת: אירועים מהיומן הראשי נכנסים עם קטגוריה לפי colorId (בלי צבע = ברירת המחדל), יום שלם, source=google; נקישה לערוץ המשרד", async () => {
    G.human.create("primary", { summary: "פגישה עם זוג חדש", colorId: "3", location: "המשרד", start: { dateTime: "2026-12-10T10:00:00+02:00" }, end: { dateTime: "2026-12-10T11:00:00+02:00" } });
    G.human.create("primary", { summary: "סבב לוקיישנים", start: { date: "2026-12-12" }, end: { date: "2026-12-13" } });
    G.human.create("primary", { summary: "משהו בצבע לא ממופה", colorId: "8", start: { dateTime: "2026-12-11T09:00:00Z" }, end: { dateTime: "2026-12-11T09:30:00Z" } });
    pings.length = 0;
    const r = await syncNow();
    assert.equal(r.pulled.created, 3, JSON.stringify(r));
    const items = await q("select * from calendar_items where source = 'google' order by title");
    const by = (t: string) => items.find((i) => i.title === t)!;
    assert.deepEqual([by("פגישה עם זוג חדש").cat, by("פגישה עם זוג חדש").location, new Date(by("פגישה עם זוג חדש").start).toISOString()], ["new_client", "המשרד", "2026-12-10T08:00:00.000Z"]);
    assert.deepEqual([by("סבב לוקיישנים").cat, by("סבב לוקיישנים").all_day, new Date(by("סבב לוקיישנים").start).toISOString()], ["tasks", true, israelMidnight("2026-12-12")]);
    assert.equal(by("משהו בצבע לא ממופה").cat, "tasks"); // צבע לא ממופה = כמו בלי צבע (ברירת המחדל שסומנה)
    assert.ok(G.sysCal(), 'היומן "רבר · מערכת" נוצר');
    assert.ok(pings.some((p) => p.topic.startsWith("office:") && p.payload.tables?.includes("calendar_items")));
    assert.equal(G.events(G.sysCal()!.id).length, 0); // אירועים מגוגל לא משוכפלים ליומן המערכת
  });

  await ok("מערכת → גוגל: פגישה שנוצרה במערכת ותאריך חתונה של אירוע סגור נכתבים ליומן המערכת, בצבע הקטגוריה", async () => {
    assert.ok((await post({ action: "upsert", token: arad, table: "calendar_items", row: { id: "c1", kind: "meeting", title: "פגישה: דנה ויוסי", start: "2026-12-15T16:00:00.000Z", cat: "new_client", location: "קפה" } })).ok);
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { id: "L1", name: "דנה ויוסי", phone: "050", status: "won", event_type: "חתונה", source: "אתר", event_date: "2027-06-20", venue: "גן ורדים", created_at: "2026-11-01T00:00:00Z" } })).ok);
    const c1 = (await q("select source, updated_at from calendar_items where id = 'c1'"))[0];
    assert.equal(c1.source, "system");
    assert.ok(c1.updated_at);
    const r = await syncNow();
    assert.equal(r.pushed.created, 2, JSON.stringify(r));
    const sys = G.events(G.sysCal()!.id);
    const meet = sys.find((e) => e.summary === "פגישה: דנה ויוסי")!;
    assert.deepEqual([meet.colorId, meet.location, (meet.start as R).dateTime], ["3", "קפה", "2026-12-15T16:00:00.000Z"]);
    const wed = sys.find((e) => e.summary === "חתונה: דנה ויוסי")!;
    assert.deepEqual([wed.colorId, (wed.start as R).date, (wed.end as R).date, wed.location], ["10", "2027-06-20", "2027-06-21", "גן ורדים"]);
    assert.match(String(wed.description), /site\.test\/events\/view\?id=L1/);
    assert.equal((await q("select gcal_id from calendar_items where id = 'c1'"))[0].gcal_id, meet.id);
    assert.equal(G.events("primary").length, 3); // היומן הראשי לא קיבל כלום
  });

  await ok("בלי לולאה: סנכרון נוסף בלי שינויים = אפס כתיבות לגוגל ואפס שינויים במערכת; משתמש ב-syncToken", async () => {
    const w = G.writes();
    const rev = await q("select id, row_rev from calendar_items order by id");
    const r = await syncNow();
    assert.deepEqual([r.pulled, r.pushed], [{ created: 0, updated: 0, deleted: 0 }, { created: 0, updated: 0, deleted: 0 }]);
    assert.equal(G.writes(), w);
    assert.deepEqual(await q("select id, row_rev from calendar_items order by id"), rev);
    const lists = G.log.filter((l) => l.method === "GET" && l.path.endsWith("/events")).slice(-2);
    assert.ok(lists.every((l) => l.query.includes("syncToken=")), JSON.stringify(lists));
  });

  await ok("עדכון בגוגל → במערכת (בלי לכתוב חזרה); עריכה במערכת של פריט מגוגל → מתעדכן ביומן הראשי, ואז שקט", async () => {
    const ev = G.events("primary").find((e) => e.summary === "פגישה עם זוג חדש")!;
    G.advance(60000);
    G.human.edit("primary", ev.id, { summary: "פגישה עם זוג חדש (הוזז)", start: { dateTime: "2026-12-10T12:00:00+02:00" }, end: { dateTime: "2026-12-10T13:00:00+02:00" } });
    let w = G.writes();
    let r = await syncNow();
    assert.equal(r.pulled.updated, 1);
    assert.equal(G.writes(), w);
    const local = (await q("select * from calendar_items where gcal_id = $1", [ev.id]))[0];
    assert.deepEqual([local.title, new Date(local.start).toISOString()], ["פגישה עם זוג חדש (הוזז)", "2026-12-10T10:00:00.000Z"]);
    // במערכת: משנים מקום
    const db = (await post({ action: "load", token: arad })).db;
    const it = db.calendar_items.find((x: R) => x.id === local.id);
    assert.ok((await post({ action: "upsert", token: arad, table: "calendar_items", row: { ...it, location: "זום" }, base: it })).ok);
    assert.equal((await q("select source from calendar_items where id = $1", [local.id]))[0].source, "google"); // המקור לא משתנה מהדפדפן
    w = G.writes();
    r = await syncNow();
    assert.equal(r.pushed.updated, 1);
    assert.equal(G.writes(), w + 1);
    assert.equal(G.events("primary").find((e) => e.id === ev.id)!.location, "זום");
    w = G.writes();
    r = await syncNow();
    assert.equal(G.writes(), w);
    assert.equal(r.pulled.updated, 0);
  });

  await ok("עריכה ומחיקה במערכת → בגוגל; אירוע שכבר לא סגור → תאריך החתונה נמחק מגוגל", async () => {
    const db = (await post({ action: "load", token: gal })).db;
    const c1 = db.calendar_items.find((x: R) => x.id === "c1");
    assert.ok((await post({ action: "upsert", token: gal, table: "calendar_items", row: { ...c1, title: "פגישה: דנה ויוסי (אישור)" }, base: c1 })).ok);
    await syncNow();
    assert.ok(G.events(G.sysCal()!.id).some((e) => e.summary === "פגישה: דנה ויוסי (אישור)"));
    assert.ok((await post({ action: "remove", token: gal, table: "calendar_items", id: "c1" })).ok);
    const L1 = db.leads.find((x: R) => x.id === "L1");
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { ...L1, status: "lost" }, base: L1 })).ok);
    const r = await syncNow();
    assert.equal(r.pushed.deleted, 2);
    assert.equal(G.events(G.sysCal()!.id).length, 0);
    assert.equal((await q("select count(*)::int c from gcal_map where key in ('item:c1', 'lead:L1')"))[0].c, 0);
  });

  await ok("מחיקה בגוגל → נמחק במערכת; אירוע שנוסף ידנית ליומן המערכת בגוגל → נכנס", async () => {
    const ev = G.events("primary").find((e) => e.summary === "סבב לוקיישנים")!;
    G.human.cancel("primary", ev.id);
    const sys = G.sysCal()!.id;
    G.human.create(sys, { summary: "נוסף בגוגל ליומן המערכת", start: { dateTime: "2026-12-20T10:00:00Z" }, end: { dateTime: "2026-12-20T11:00:00Z" } });
    const r = await syncNow();
    assert.deepEqual([r.pulled.deleted, r.pulled.created], [1, 1]);
    assert.equal((await q("select count(*)::int c from calendar_items where gcal_id = $1", [ev.id]))[0].c, 0);
    assert.equal((await q("select source from calendar_items where title = 'נוסף בגוגל ליומן המערכת'"))[0].source, "google");
    const w = G.writes();
    await syncNow();
    assert.equal(G.writes(), w);
  });

  await ok("התנגשות: שני הצדדים שינו מאז הסנכרון. המאוחר גובר (פעם המערכת, פעם גוגל), ונרשם בהיסטוריה של הליד", async () => {
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { id: "L2", name: "מאיה", phone: "052", status: "meeting", event_type: "חתונה", source: "אתר", created_at: "2026-11-01T00:00:00Z" } })).ok);
    assert.ok((await post({ action: "upsert", token: gal, table: "calendar_items", row: { id: "c2", kind: "meeting", title: "פגישה: מאיה", start: "2026-12-18T10:00:00.000Z", lead_id: "L2" } })).ok);
    await syncNow();
    const sys = G.sysCal()!.id;
    const gid = (await q("select gcal_id from calendar_items where id = 'c2'"))[0].gcal_id as string;
    // (א) גוגל שינה קודם (שעון גוגל בעבר), המערכת אחר כך = המערכת גוברת
    G.setClock(new Date(Date.now() - 3600000).toISOString());
    G.human.edit(sys, gid, { summary: "שינוי בגוגל" });
    let it = (await post({ action: "load", token: gal })).db.calendar_items.find((x: R) => x.id === "c2");
    assert.ok((await post({ action: "upsert", token: gal, table: "calendar_items", row: { ...it, title: "שינוי במערכת" }, base: it })).ok);
    let r = await syncNow();
    assert.equal(r.conflicts.length, 1);
    assert.match(r.conflicts[0], /המערכת/);
    assert.equal(G.events(sys).find((e) => e.id === gid)!.summary, "שינוי במערכת");
    assert.equal((await q("select title from calendar_items where id = 'c2'"))[0].title, "שינוי במערכת");
    // (ב) המערכת שינתה קודם, גוגל אחר כך (שעון גוגל בעתיד) = גוגל גובר
    it = (await post({ action: "load", token: gal })).db.calendar_items.find((x: R) => x.id === "c2");
    assert.ok((await post({ action: "upsert", token: gal, table: "calendar_items", row: { ...it, title: "שוב במערכת" }, base: it })).ok);
    G.setClock(new Date(Date.now() + 3600000).toISOString());
    G.human.edit(sys, gid, { summary: "שוב בגוגל" });
    r = await syncNow();
    assert.equal(r.conflicts.length, 1);
    assert.match(r.conflicts[0], /Google/);
    assert.equal((await q("select title from calendar_items where id = 'c2'"))[0].title, "שוב בגוגל");
    const acts = await q("select text from activities where lead_id = 'L2'");
    assert.equal(acts.filter((a) => /^📅 .*השתנה גם ביומן Google וגם במערכת/.test(a.text)).length, 2);
    const w = G.writes();
    r = await syncNow();
    assert.deepEqual([G.writes(), r.conflicts.length], [w, 0]);
  });

  await ok("תאריך חתונה: המערכת קובעת. שינוי / מחיקה בגוגל נכתבים מחדש", async () => {
    const L1 = (await post({ action: "load", token: gal })).db.leads.find((x: R) => x.id === "L1");
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { ...L1, status: "won" }, base: L1 })).ok);
    await syncNow();
    const sys = G.sysCal()!.id;
    const wed = G.events(sys).find((e) => e.summary === "חתונה: דנה ויוסי")!;
    G.human.edit(sys, wed.id, { start: { date: "2027-07-01" }, end: { date: "2027-07-02" } });
    await syncNow();
    assert.equal((G.events(sys).find((e) => e.id === wed.id)!.start as R).date, "2027-06-20");
    assert.equal((await q("select event_date::text d from leads where id = 'L1'"))[0].d, "2027-06-20");
    G.human.cancel(sys, wed.id);
    await syncNow();
    assert.ok(G.events(sys).some((e) => e.summary === "חתונה: דנה ויוסי" && e.id !== wed.id));
  });

  await ok("410 (syncToken פג): סנכרון מלא בלי כפילויות; אירוע שנמחק בגוגל בזמן הזה נמחק גם במערכת; עם דפים", async () => {
    const before = (await q("select count(*)::int c from calendar_items"))[0].c;
    const ev = G.events("primary")[0];
    G.human.purge("primary", ev.id); // מחיקה שלא תופיע ברשימת שינויים
    G.invalidateSyncTokens();
    G.setPageSize(1);
    const r = await syncNow();
    G.setPageSize(250);
    assert.equal(r.pulled.deleted, 1, JSON.stringify(r));
    assert.equal((await q("select count(*)::int c from calendar_items"))[0].c, before - 1);
    assert.equal((await q("select count(*)::int c from calendar_items where gcal_id = $1", [ev.id]))[0].c, 0);
    const w = G.writes();
    await syncNow();
    assert.equal(G.writes(), w);
  });

  await ok("טוקן גישה שפג: מרענן עם ה-refresh token וממשיך. refresh שבוטל = שגיאה ברורה במצב, בלי לחשוף טוקן", async () => {
    G.expireAccess();
    const t0 = G.tokenCalls.length;
    G.human.create("primary", { summary: "אחרי תפוגה", start: { dateTime: "2026-12-22T10:00:00Z" }, end: { dateTime: "2026-12-22T11:00:00Z" } });
    const r = await syncNow();
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(G.tokenCalls.slice(t0).filter((x) => x === "refresh_token").length, 1);
    assert.equal((await q("select count(*)::int c from calendar_items where title = 'אחרי תפוגה'"))[0].c, 1);
    G.revokeRefresh();
    G.expireAccess();
    const bad = await syncNow();
    assert.match(bad.error, /פג או בוטל/);
    const st = await gpost({ action: "gcal_status", token: gal });
    assert.match(st.error, /פג או בוטל/);
  });

  await ok("cron: סוד שגוי = 401; נכון = סנכרון. ניתוק: מבטל בגוגל ומוחק את הטוקן", async () => {
    assert.equal((await gpost({}, "/cron")).status, 401);
    const bad = await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/cron", { method: "POST", headers: { "x-cron-secret": "nope" } }));
    assert.equal(bad.status, 401);
    // חיבור מחדש (ה-refresh הקודם בוטל)
    state = new URL((await gpost({ action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
    assert.match(await callback({ code: "good-code", state }), /gcal=connected/);
    await syncNow();
    const cron = await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/cron", { method: "POST", headers: { "x-cron-secret": "cron-secret-xyz" } }));
    const cj = await cron.json();
    assert.ok(cj.ok, JSON.stringify(cj));
    const refresh = G.refresh;
    assert.ok((await gpost({ action: "gcal_disconnect", token: arad })).error); // עובד צוות לא מנתק
    assert.ok((await gpost({ action: "gcal_disconnect", token: gal })).ok);
    assert.equal((await q("select count(*)::int c from app_secrets"))[0].c, 0);
    assert.equal((await gpost({ action: "gcal_status", token: gal })).connected, false);
    assert.ok(refresh && G.tokenCalls.length);
  });

  await ok("הטוקנים לא מופיעים באף תשובה (סטטוס, סנכרון, חיבור, שגיאות), לא ב-app_config ולא בטעינה של המערכת", async () => {
    const all = responses.join("\n");
    assert.ok(!/R-secret-|"A-\d+"|access_token|refresh_token/.test(all), "טוקן דלף בתשובה");
    const cfg = JSON.stringify(await q("select * from app_config"));
    assert.ok(!/R-secret-|A-\d/.test(cfg));
    const load = JSON.stringify(await post({ action: "load", token: gal }));
    assert.ok(!/R-secret-|app_secrets|gcal_refresh/.test(load));
  });

  assert.deepEqual(errors, []);
  console.log(`כל ${n} בדיקות סנכרון יומן Google עברו`);
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
