/**
 * rever-gcal (סנכרון יומני Google) מול Postgres אמיתי (pglite) ו-Google מדומה (tests/gcal-mock.ts).
 * אצל רבר כל סוג הוא יומן נפרד: קטגוריה ↔ יומן. מסונכרנים רק ארבעת יומני העסק; היומן האישי וימי ההולדת: לא נוגעים.
 * חיבור והרשאות, יצירה / עדכון / מחיקה בשני הכיוונים, מעבר יומן, syncToken לכל יומן, 410, טוקן שפג, התנגשות, בלי לולאות.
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
const PROD = "prod@group.calendar.google.com", NEWC = "newc@group.calendar.google.com", SUPP = "supp@group.calendar.google.com", TOUR = "tour@group.calendar.google.com", BDAY = "bday@group.v.calendar.google.com";

(async () => {
  const pg = await freshPg();
  await pg.exec("update settings set task_template = '[]'"); // בלי משימות אוטומטיות לאירועים (023): הבדיקות כאן סופרות אירועים ביומן
  await pg.exec("insert into app_config (key, value) values ('gcal_read_only', '0')"); // סנכרון בשני הכיוונים (ברירת המחדל: קריאה בלבד, ב-gcal-readonly.test.ts)
  const G = makeGoogleMock();
  const pings: { topic: string; payload: R }[] = [];
  const realtime = { url: "https://rt.test", anonKey: "anon", broadcast: async (topic: string, _e: string, payload: R) => void pings.push({ topic, payload }) };
  const errors: unknown[] = [];
  const api = makeHandler(pgSupabase(pg), CODE, (e) => errors.push(e), { realtime });
  const gcal = makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "cron-secret-xyz", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, unsafeTwoWayForTests: true, realtime, log: (e) => errors.push(e) });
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
  const cats = async () => JSON.parse((await q("select calendar_cats from settings"))[0].calendar_cats || "[]") as R[];
  const untouched = () => {
    assert.deepEqual(G.touched("primary"), [], "נגעו ביומן האישי");
    assert.deepEqual(G.touched("owner@example.com"), [], "נגעו ביומן האישי");
    assert.deepEqual(G.touched(BDAY), [], "נגעו בימי ההולדת");
  };

  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token;
  // ביומנים בגוגל לפני החיבור: גם באישי ובימי ההולדת (שלא יסונכרנו)
  G.human.create("primary", { summary: "רופא שיניים (אישי)", start: { dateTime: "2026-12-09T10:00:00Z" }, end: { dateTime: "2026-12-09T11:00:00Z" } });
  G.human.create(BDAY, { summary: "יום הולדת לדנה", start: { date: "2026-12-14" }, end: { date: "2026-12-15" } });

  await ok("חיבור: רק מנהל (עובד צוות / בלי אסימון = נדחה); הכתובת לגוגל עם scope, offline, consent, redirect_uri מדויק ו-state חתום", async () => {
    assert.match((await gpost({ action: "gcal_connect", token: arad })).error, /רק מנהלים/);
    assert.equal((await gpost({ action: "gcal_connect", token: "bad" })).code, "auth");
    for (const action of ["gcal_sync", "gcal_calendars", "gcal_map_save", "gcal_disconnect"]) assert.match((await gpost({ action, token: arad })).error, /רק מנהלים/, action);
    const u = new URL((await gpost({ action: "gcal_connect", token: gal })).url);
    assert.equal(u.origin + u.pathname, G.U.auth);
    assert.deepEqual(["client_id", "scope", "access_type", "prompt", "redirect_uri"].map((k) => u.searchParams.get(k)), ["cid", "https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/spreadsheets.readonly", "offline", "consent", "https://p.test/functions/v1/rever-gcal/auth/callback"]);
    assert.match(String(u.searchParams.get("state")), /^[\w-]+\.[0-9a-f]{64}$/);
    assert.deepEqual(((s) => [s.connected, s.configured])(await gpost({ action: "gcal_status", token: gal })), [false, true]);
  });

  let state = "";
  const callback = async (params: Record<string, string>) => {
    const res = await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams(params), { method: "GET" }));
    return res.headers.get("location") ?? "";
  };
  await ok("החזרה מגוגל: state מזויף = נדחה; תקין = refresh token מוצפן, וברירת המחדל: רק ארבעת יומני העסק (לא האישי, לא ימי הולדת), בצבע של כל יומן", async () => {
    state = new URL((await gpost({ action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
    assert.match(await callback({ code: "good-code", state: state.slice(0, -2) + (state.endsWith("00") ? "11" : "00") }), /gcal=denied/); // תמיד שונה מהחתימה
    assert.match(await callback({ code: "good-code", state: "x.y" }), /gcal=denied/);
    assert.match(await callback({ error: "access_denied", state }), /gcal=cancelled/);
    assert.equal((await q("select count(*)::int c from app_secrets"))[0].c, 0);
    assert.match(await callback({ code: "good-code", state }), /gcal=denied/); // state לשימוש אחד: אחרי ביטול כבר לא תקף
    state = new URL((await gpost({ action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
    assert.equal(await callback({ code: "good-code", state }), "https://site.test/settings?gcal=connected");
    assert.match(await callback({ code: "good-code", state }), /gcal=denied/); // ושוב אותו state (העתקה / שליחה חוזרת): נדחה
    // אחרי חיבור: מצב ניסיון דלוק ואין סנכרון ברקע. מכבים במפורש (כמו מנהל אחרי הבדיקה)
    assert.equal((await gpost({ action: "gcal_status", token: gal })).dry_run, true);
    assert.ok((await gpost({ action: "gcal_options_save", token: gal, dry_run: false })).ok);
    const box = (await q("select value from app_secrets where key = 'gcal_refresh'"))[0].value as string;
    assert.match(box, /^v1\.[\w-]+\.[\w-]+$/);
    assert.ok(!box.includes("R-secret"));
    await syncNow();
    const c = await cats();
    const calOf = (id: string) => c.find((x) => x.id === id)?.gcal_calendar_id;
    assert.deepEqual(["event", "new_client", "supplier_client", "existing_client", "meeting", "tasks"].map(calOf), [PROD, NEWC, SUPP, TOUR, undefined, undefined]);
    assert.deepEqual(["event", "new_client", "supplier_client", "existing_client"].map((id) => c.find((x) => x.id === id)!.color), ["green", "violet", "blue", "gold"]);
    assert.equal(c.find((x) => x.id === "event")!.gcal_calendar_name, "רבר הפקה");
    const list = (await gpost({ action: "gcal_calendars", token: gal })).calendars as R[];
    assert.equal(list.length, 6);
    assert.deepEqual(list.filter((x) => x.cat).map((x) => x.summary).sort(), ["סבב אולמות\\פגישת לקוח", "פגישה עם לקוח חדש", "פגישת לקוח & ספק", "רבר הפקה"].sort());
    assert.equal(list.find((x) => x.summary === "ימי הולדת")!.writable, false);
    assert.equal((await q("select count(*)::int c from calendar_items"))[0].c, 0); // האישי וימי ההולדת לא נכנסו
    untouched();
  });

  await ok("גוגל → מערכת: כל יומן מסונכרן עם syncToken משלו; האירוע מקבל את הקטגוריה של היומן; יום שלם; נקישה לערוץ המשרד", async () => {
    G.human.create(NEWC, { summary: "פגישה עם זוג חדש", location: "המשרד", start: { dateTime: "2026-12-10T10:00:00+02:00" }, end: { dateTime: "2026-12-10T11:00:00+02:00" } });
    G.human.create(TOUR, { summary: "סבב אולמות עם מאיה", start: { date: "2026-12-12" }, end: { date: "2026-12-13" } });
    G.human.create(SUPP, { summary: "צלם + זוג", colorId: "11", start: { dateTime: "2026-12-11T09:00:00Z" }, end: { dateTime: "2026-12-11T09:30:00Z" } });
    G.human.create("primary", { summary: "עוד משהו אישי", start: { dateTime: "2026-12-10T18:00:00Z" }, end: { dateTime: "2026-12-10T19:00:00Z" } });
    pings.length = 0;
    const r = await syncNow();
    assert.equal(r.pulled.created, 3, JSON.stringify(r));
    const items = await q("select * from calendar_items where source = 'google'");
    const by = (t: string) => items.find((i) => i.title === t)!;
    assert.deepEqual([by("פגישה עם זוג חדש").cat, by("פגישה עם זוג חדש").location, new Date(by("פגישה עם זוג חדש").start).toISOString()], ["new_client", "המשרד", "2026-12-10T08:00:00.000Z"]);
    assert.deepEqual([by("סבב אולמות עם מאיה").cat, by("סבב אולמות עם מאיה").all_day, new Date(by("סבב אולמות עם מאיה").start).toISOString()], ["existing_client", true, israelMidnight("2026-12-12")]);
    assert.equal(by("צלם + זוג").cat, "supplier_client"); // לפי היומן, לא לפי צבע האירוע
    assert.ok(!items.some((i) => /אישי/.test(i.title)));
    assert.ok(pings.some((p) => p.topic.startsWith("office:") && p.payload.tables?.includes("calendar_items")));
    assert.equal((await q("select key from app_config where key like 'gcal_sync:%'")).length, 4);
    untouched();
  });

  await ok("מערכת → גוגל: פגישה נכתבת ליומן של הקטגוריה שלה; תאריך חתונה ל\"רבר הפקה\"; קטגוריה בלי יומן = לא לגוגל, עד שבוחרים ברירת מחדל", async () => {
    assert.ok((await post({ action: "upsert", token: arad, table: "calendar_items", row: { id: "c1", kind: "meeting", title: "פגישה: דנה ויוסי", start: "2026-12-15T16:00:00.000Z", cat: "new_client", location: "קפה" } })).ok);
    assert.ok((await post({ action: "upsert", token: arad, table: "calendar_items", row: { id: "c3", kind: "meeting", title: "פגישה כללית", start: "2026-12-16T16:00:00.000Z", cat: "meeting" } })).ok);
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { id: "L1", name: "דנה ויוסי", phone: "050", status: "won", event_type: "חתונה", source: "אתר", event_date: "2027-06-20", venue: "גן ורדים", created_at: "2026-11-01T00:00:00Z" } })).ok);
    let r = await syncNow();
    assert.equal(r.pushed.created, 2, JSON.stringify(r));
    const meet = G.events(NEWC).find((e) => e.summary === "פגישה: דנה ויוסי")!;
    assert.deepEqual([meet.location, (meet.start as R).dateTime, meet.colorId], ["קפה", "2026-12-15T16:00:00.000Z", undefined]); // הצבע = של היומן
    const wed = G.events(PROD).find((e) => e.summary === "חתונה: דנה ויוסי")!;
    assert.deepEqual([(wed.start as R).date, (wed.end as R).date, wed.location], ["2027-06-20", "2027-06-21", "גן ורדים"]);
    assert.match(String(wed.description), /site\.test\/events\/view\?id=L1/);
    assert.equal((await q("select gcal_id from calendar_items where id = 'c1'"))[0].gcal_id, meet.id);
    assert.ok(![NEWC, SUPP, TOUR, PROD].some((c) => G.events(c).some((e) => e.summary === "פגישה כללית")));
    const map = Object.fromEntries(((await gpost({ action: "gcal_calendars", token: gal })).calendars as R[]).map((c) => [c.id, c.cat]));
    assert.ok((await gpost({ action: "gcal_map_save", token: gal, mapping: map, default_cat: "new_client" })).ok);
    r = await syncNow();
    assert.equal(r.pushed.created, 1);
    assert.ok(G.events(NEWC).some((e) => e.summary === "פגישה כללית"));
    untouched();
  });

  await ok("בלי לולאה: סנכרון נוסף בלי שינויים = אפס כתיבות לגוגל ואפס שינויים במערכת; כל קריאה עם syncToken", async () => {
    const w = G.writes();
    const rev = await q("select id, row_rev from calendar_items order by id");
    const r = await syncNow();
    assert.deepEqual([r.pulled, r.pushed], [{ created: 0, updated: 0, deleted: 0 }, { created: 0, updated: 0, deleted: 0 }]);
    assert.equal(G.writes(), w);
    assert.deepEqual(await q("select id, row_rev from calendar_items order by id"), rev);
    const lists = G.log.filter((l) => l.method === "GET" && l.path.endsWith("/events")).slice(-4);
    assert.equal(lists.length, 4);
    assert.ok(lists.every((l) => l.query.includes("syncToken=")), JSON.stringify(lists));
  });

  await ok("עדכון בגוגל → במערכת (בלי לכתוב חזרה); עריכה במערכת של פריט מגוגל → מתעדכן באותו יומן, ואז שקט", async () => {
    const ev = G.events(NEWC).find((e) => e.summary === "פגישה עם זוג חדש")!;
    G.advance(60000);
    G.human.edit(NEWC, ev.id, { summary: "פגישה עם זוג חדש (הוזז)", start: { dateTime: "2026-12-10T12:00:00+02:00" }, end: { dateTime: "2026-12-10T13:00:00+02:00" } });
    let w = G.writes();
    let r = await syncNow();
    assert.equal(r.pulled.updated, 1);
    assert.equal(G.writes(), w);
    const local = (await q("select * from calendar_items where gcal_id = $1", [ev.id]))[0];
    assert.deepEqual([local.title, new Date(local.start).toISOString()], ["פגישה עם זוג חדש (הוזז)", "2026-12-10T10:00:00.000Z"]);
    const it = (await post({ action: "load", token: arad })).db.calendar_items.find((x: R) => x.id === local.id);
    assert.ok((await post({ action: "upsert", token: arad, table: "calendar_items", row: { ...it, location: "זום" }, base: it })).ok);
    assert.equal((await q("select source from calendar_items where id = $1", [local.id]))[0].source, "google");
    w = G.writes();
    r = await syncNow();
    assert.equal(r.pushed.updated, 1);
    assert.equal(G.writes(), w + 1);
    assert.equal(G.events(NEWC).find((e) => e.id === ev.id)!.location, "זום");
    w = G.writes();
    await syncNow();
    assert.equal(G.writes(), w);
  });

  await ok("החלפת קטגוריה במערכת = האירוע עובר ליומן של הקטגוריה החדשה; עריכה ומחיקה במערכת → בגוגל; אירוע שכבר לא סגור → החתונה נמחקת", async () => {
    let db = (await post({ action: "load", token: gal })).db;
    let c1 = db.calendar_items.find((x: R) => x.id === "c1");
    assert.ok((await post({ action: "upsert", token: gal, table: "calendar_items", row: { ...c1, cat: "supplier_client", title: "פגישה: דנה ויוסי + צלם" }, base: c1 })).ok);
    await syncNow();
    assert.ok(!G.events(NEWC).some((e) => e.summary?.startsWith("פגישה: דנה ויוסי")));
    assert.ok(G.events(SUPP).some((e) => e.summary === "פגישה: דנה ויוסי + צלם"));
    const w = G.writes();
    await syncNow();
    assert.equal(G.writes(), w);
    db = (await post({ action: "load", token: gal })).db;
    c1 = db.calendar_items.find((x: R) => x.id === "c1");
    assert.equal(c1.cat, "supplier_client");
    assert.ok((await post({ action: "remove", token: gal, table: "calendar_items", id: "c1" })).ok);
    const L1 = db.leads.find((x: R) => x.id === "L1");
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { ...L1, status: "lost" }, base: L1 })).ok);
    const r = await syncNow();
    assert.equal(r.pushed.deleted, 2);
    assert.ok(!G.events(SUPP).some((e) => e.summary?.startsWith("פגישה: דנה")));
    assert.equal(G.events(PROD).length, 0);
  });

  await ok("מחיקה בגוגל → נמחק במערכת; אירוע חדש ביומן \"פגישת לקוח & ספק\" → נכנס בקטגוריה שלו", async () => {
    const ev = G.events(TOUR).find((e) => e.summary === "סבב אולמות עם מאיה")!;
    G.human.cancel(TOUR, ev.id);
    G.human.create(SUPP, { summary: "די ג'יי + זוג", start: { dateTime: "2026-12-20T10:00:00Z" }, end: { dateTime: "2026-12-20T11:00:00Z" } });
    const r = await syncNow();
    assert.deepEqual([r.pulled.deleted, r.pulled.created], [1, 1]);
    assert.equal((await q("select count(*)::int c from calendar_items where gcal_id = $1", [ev.id]))[0].c, 0);
    assert.equal((await q("select cat from calendar_items where title = $1", ["די ג'יי + זוג"]))[0].cat, "supplier_client");
  });

  await ok("התנגשות: שני הצדדים שינו מאז הסנכרון. המאוחר גובר (פעם המערכת, פעם גוגל), ונרשם בהיסטוריה של הליד", async () => {
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { id: "L2", name: "מאיה", phone: "052", status: "meeting", event_type: "חתונה", source: "אתר", created_at: "2026-11-01T00:00:00Z" } })).ok);
    assert.ok((await post({ action: "upsert", token: gal, table: "calendar_items", row: { id: "c2", kind: "meeting", title: "פגישה: מאיה", start: "2026-12-18T10:00:00.000Z", lead_id: "L2", cat: "existing_client" } })).ok);
    await syncNow();
    const gid = (await q("select gcal_id from calendar_items where id = 'c2'"))[0].gcal_id as string;
    assert.ok(G.events(TOUR).some((e) => e.id === gid));
    G.setClock(new Date(Date.now() - 3600000).toISOString());
    G.human.edit(TOUR, gid, { summary: "שינוי בגוגל" });
    let it = (await post({ action: "load", token: gal })).db.calendar_items.find((x: R) => x.id === "c2");
    assert.ok((await post({ action: "upsert", token: gal, table: "calendar_items", row: { ...it, title: "שינוי במערכת" }, base: it })).ok);
    let r = await syncNow();
    assert.equal(r.conflicts.length, 1);
    assert.match(r.conflicts[0], /המערכת/);
    assert.equal(G.events(TOUR).find((e) => e.id === gid)!.summary, "שינוי במערכת");
    it = (await post({ action: "load", token: gal })).db.calendar_items.find((x: R) => x.id === "c2");
    assert.ok((await post({ action: "upsert", token: gal, table: "calendar_items", row: { ...it, title: "שוב במערכת" }, base: it })).ok);
    G.setClock(new Date(Date.now() + 3600000).toISOString());
    G.human.edit(TOUR, gid, { summary: "שוב בגוגל" });
    r = await syncNow();
    assert.equal(r.conflicts.length, 1);
    assert.match(r.conflicts[0], /Google/);
    assert.deepEqual(((x) => [x.title, x.cat])((await q("select title, cat from calendar_items where id = 'c2'"))[0]), ["שוב בגוגל", "existing_client"]);
    const acts = await q("select text from activities where lead_id = 'L2'");
    assert.equal(acts.filter((a) => /^📅 .*השתנה גם ביומן Google וגם במערכת/.test(a.text)).length, 2);
    const w = G.writes();
    r = await syncNow();
    assert.deepEqual([G.writes(), r.conflicts.length], [w, 0]);
  });

  await ok("תאריך חתונה: המערכת קובעת. שינוי / מחיקה ב\"רבר הפקה\" נכתבים מחדש", async () => {
    const L1 = (await post({ action: "load", token: gal })).db.leads.find((x: R) => x.id === "L1");
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { ...L1, status: "won" }, base: L1 })).ok);
    await syncNow();
    const wed = G.events(PROD).find((e) => e.summary === "חתונה: דנה ויוסי")!;
    G.human.edit(PROD, wed.id, { start: { date: "2027-07-01" }, end: { date: "2027-07-02" } });
    await syncNow();
    assert.equal((G.events(PROD).find((e) => e.id === wed.id)!.start as R).date, "2027-06-20");
    assert.equal((await q("select event_date::text d from leads where id = 'L1'"))[0].d, "2027-06-20");
    G.human.cancel(PROD, wed.id);
    await syncNow();
    assert.ok(G.events(PROD).some((e) => e.summary === "חתונה: דנה ויוסי" && e.id !== wed.id));
  });

  await ok("410 (syncToken פג): סנכרון מלא בלי כפילויות; אירוע שנמחק בזמן הזה נמחק במערכת; עם דפים", async () => {
    const before = (await q("select count(*)::int c from calendar_items"))[0].c;
    const ev = G.events(SUPP).find((e) => e.summary === "צלם + זוג")!;
    G.human.purge(SUPP, ev.id);
    G.invalidateSyncTokens();
    G.setPageSize(1);
    const r = await syncNow();
    G.setPageSize(250);
    assert.equal(r.pulled.deleted, 1, JSON.stringify(r));
    assert.equal((await q("select count(*)::int c from calendar_items"))[0].c, before - 1);
    const w = G.writes();
    await syncNow();
    assert.equal(G.writes(), w);
  });

  await ok("יומן שמפסיקים לסנכרן: מה שנמשך ממנו יוצא מהמערכת, ובגוגל לא נוגעים בו יותר", async () => {
    const map = Object.fromEntries(((await gpost({ action: "gcal_calendars", token: gal })).calendars as R[]).map((c) => [c.id, c.cat]));
    map[TOUR] = "";
    const touringBefore = G.events(TOUR).length;
    assert.ok((await gpost({ action: "gcal_map_save", token: gal, mapping: map, default_cat: "new_client" })).ok);
    const calls = G.touched(TOUR).length;
    const r = await syncNow();
    assert.ok(r.ok);
    assert.equal(G.touched(TOUR).length, calls); // אפס קריאות ליומן שלא מסונכרן
    assert.equal(G.events(TOUR).length, touringBefore); // שום אירוע שם לא נמחק
    assert.equal((await q("select count(*)::int c from calendar_items where source = 'google' and cat = 'existing_client'"))[0].c, 0);
    assert.equal((await cats()).find((c) => c.id === "existing_client")!.gcal_calendar_id, undefined);
    untouched();
  });

  await ok("טוקן גישה שפג: מרענן וממשיך. refresh שבוטל = שגיאה ברורה במצב, בלי לחשוף טוקן", async () => {
    G.expireAccess();
    const t0 = G.tokenCalls.length;
    G.human.create(NEWC, { summary: "אחרי תפוגה", start: { dateTime: "2026-12-22T10:00:00Z" }, end: { dateTime: "2026-12-22T11:00:00Z" } });
    const r = await syncNow();
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(G.tokenCalls.slice(t0).filter((x) => x === "refresh_token").length, 1);
    assert.equal((await q("select count(*)::int c from calendar_items where title = 'אחרי תפוגה'"))[0].c, 1);
    G.revokeRefresh();
    G.expireAccess();
    assert.match((await syncNow()).error, /פג או בוטל/);
    assert.match((await gpost({ action: "gcal_status", token: gal })).error, /פג או בוטל/);
  });

  await ok("cron: סוד שגוי = 401; נכון = סנכרון. חיבור מחדש לאותו חשבון שומר את הבחירה. ניתוק: מבטל בגוגל ומוחק את הטוקן", async () => {
    assert.equal((await gpost({}, "/cron")).status, 401);
    assert.equal((await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/cron", { method: "POST", headers: { "x-cron-secret": "nope" } }))).status, 401);
    state = new URL((await gpost({ action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
    assert.match(await callback({ code: "good-code", state }), /gcal=connected/);
    await syncNow();
    assert.equal((await cats()).find((c) => c.id === "existing_client")!.gcal_calendar_id, undefined);
    assert.equal((await cats()).find((c) => c.id === "new_client")!.gcal_calendar_id, NEWC);
    const cj = await (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/cron", { method: "POST", headers: { "x-cron-secret": "cron-secret-xyz" } }))).json();
    assert.ok(cj.ok, JSON.stringify(cj));
    assert.ok((await gpost({ action: "gcal_disconnect", token: gal })).ok);
    assert.equal((await q("select count(*)::int c from app_secrets"))[0].c, 0);
    assert.equal((await gpost({ action: "gcal_status", token: gal })).connected, false);
  });

  await ok("לאורך כל הבדיקה: היומן האישי וימי ההולדת לא נגעו; הטוקנים לא מופיעים באף תשובה, ב-app_config או בטעינה", async () => {
    untouched();
    assert.equal(G.events("primary").length, 2);
    assert.equal(G.events(BDAY).length, 1);
    assert.ok(!/R-secret-|"A-\d+"|access_token|refresh_token/.test(responses.join("\n")), "טוקן דלף בתשובה");
    assert.ok(!/R-secret-|A-\d/.test(JSON.stringify(await q("select * from app_config"))));
    assert.ok(!/R-secret-|app_secrets|gcal_refresh/.test(JSON.stringify(await post({ action: "load", token: gal }))));
  });

  assert.deepEqual(errors, []);
  console.log(`כל ${n} בדיקות סנכרון יומני Google עברו`);
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
