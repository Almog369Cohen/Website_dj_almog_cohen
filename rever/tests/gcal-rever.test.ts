/**
 * סנכרון יומני Google בחשבון כמו של רבר: היומן הראשי הוא "רבר הפקה" (שמו בגוגל = כתובת המייל),
 * ובו משימות, שיחות וימי חתונה שנרשמו ידנית ("אירוע X ו-Y"). שלושה יומני פגישות לפי השם. יומן משפחה, חגים וימי הולדת: לא נוגעים.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal } from "../supabase/functions/rever-gcal/gcal.ts";
import { defaultCalMapping, isEventTitle, sameWedding, titleStatus } from "../supabase/functions/_shared/calCats.ts";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const NEWC = "newc@group.calendar.google.com", SUPP = "supp@group.calendar.google.com", TOUR = "tour@group.calendar.google.com";
const FAMILY = "family@group.calendar.google.com", HOLI = "holidays@group.v.calendar.google.com", BDAY = "bday@group.v.calendar.google.com";

(async () => {
  await ok("כללים: ✅/❌ בסוף כותרת, 'אירוע …', התאמת יום חתונה לליד, ברירת המחדל של היומנים", () => {
    assert.deepEqual(titleStatus("שיחה עם הצלם ✅"), { title: "שיחה עם הצלם", status: "done" });
    assert.deepEqual(titleStatus("פגישה ❌ "), { title: "פגישה", status: "cancelled" });
    assert.deepEqual(titleStatus("✅ בהתחלה לא נחשב"), { title: "✅ בהתחלה לא נחשב" });
    assert.deepEqual(titleStatus("רגיל"), { title: "רגיל" });
    assert.ok(isEventTitle("אירוע שירה ו-עידו") && isEventTitle("  אירוע דנה") && !isEventTitle("אירועים") && !isEventTitle("פגישת אירוע"));
    assert.ok(sameWedding("אירוע שירה ו-עידו", "שירה ועידו"));
    assert.ok(sameWedding("אירוע עידו ושירה ✅", "שירה כהן"));
    assert.ok(!sameWedding("אירוע מאיה ורון", "שירה ועידו"));
    assert.ok(!sameWedding("חתונה: שירה ועידו", "שירה ועידו")); // רק "אירוע …"
    const c = (id: string, summary: string, primary = false, access = "owner") => ({ id, summary, primary, access });
    // החשבון של רבר: אין יומן בשם "רבר הפקה" = היומן הראשי
    assert.deepEqual(defaultCalMapping([c("me@x", "me@x", true), c("n", "פגישה עם לקוח חדש"), c("s", "פגישה לקוח & ספק"), c("t", "סבב אולמות\\פגישת לקוח עם רבר"), c("f", "למשפחה"), c("h", "חגים בישראל", false, "reader")]), { "me@x": "event", n: "new_client", s: "supplier_client", t: "existing_client" });
    // יש יומן בשם "רבר הפקה": הוא (והראשי האישי לא)
    assert.deepEqual(defaultCalMapping([c("me@x", "אלמוג", true), c("p", "רבר הפקה")]), { p: "event" });
    // שניים בשם: הראשי קודם
    assert.deepEqual(defaultCalMapping([c("p", "רבר הפקות"), c("me@x", "רבר הפקה", true)]), { "me@x": "event" });
    // ראשי לקריאה בלבד: לא
    assert.deepEqual(defaultCalMapping([c("me@x", "me@x", true, "reader")]), {});
  });

  const pg = await freshPg();
  await pg.exec("update settings set task_template = '[]'"); // בלי משימות אוטומטיות לאירועים (023): הבדיקות כאן סופרות אירועים ביומן
  await pg.exec("insert into app_config (key, value) values ('gcal_read_only', '0')"); // סנכרון בשני הכיוונים (ברירת המחדל: קריאה בלבד, ב-gcal-readonly.test.ts)
  const G = makeGoogleMock("https://google.test", "rever");
  const errors: unknown[] = [];
  const api = makeHandler(pgSupabase(pg), CODE, (e) => errors.push(e), {});
  const gcal = makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "cron-secret-xyz", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, unsafeTwoWayForTests: true, log: (e) => errors.push(e) });
  const post = async (body: object) => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object) => (await (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json()) as R;
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const syncNow = async () => {
    for (let i = 0; i < 100; i++) {
      const r = (await gcal.sync("test")) as R;
      if (!r.busy) return r;
      await sleep(30);
    }
    throw new Error("sync busy");
  };
  const untouched = () => {
    for (const c of [FAMILY, HOLI, BDAY]) assert.deepEqual(G.touched(c), [], "נגעו ביומן " + c);
  };
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;

  // מה שכבר רשום בגוגל לפני החיבור
  const P = "primary";
  const wedShira = G.human.create(P, { summary: "אירוע שירה ו-עידו", start: { date: "2027-05-20" }, end: { date: "2027-05-21" } });
  G.human.create(P, { summary: "שיחה עם ספק הפרחים ✅", start: { dateTime: "2026-12-08T09:00:00Z" }, end: { dateTime: "2026-12-08T09:15:00Z" } });
  G.human.create(P, { summary: "לשלוח הצעת מחיר ❌", start: { dateTime: "2026-12-09T09:00:00Z" }, end: { dateTime: "2026-12-09T09:15:00Z" } });
  G.human.create(NEWC, { summary: "פגישה עם זוג חדש", start: { dateTime: "2026-12-10T10:00:00Z" }, end: { dateTime: "2026-12-10T11:00:00Z" } });
  G.human.create(FAMILY, { summary: "ארוחת שישי", start: { dateTime: "2026-12-11T17:00:00Z" }, end: { dateTime: "2026-12-11T19:00:00Z" } });
  G.human.create(BDAY, { summary: "יום הולדת לדנה", start: { date: "2026-12-14" }, end: { date: "2026-12-15" } });
  G.human.create(HOLI, { summary: "חנוכה", start: { date: "2026-12-15" }, end: { date: "2026-12-16" } });

  await ok("חיבור: ברירת המחדל = היומן הראשי ל'אירוע' + שלושת יומני הפגישות; משפחה / חגים / ימי הולדת לא מסונכרנים", async () => {
    const state = new URL((await gpost({ action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
    const res = await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state }), { method: "GET" }));
    assert.match(res.headers.get("location") ?? "", /gcal=connected/);
    assert.ok((await gpost({ action: "gcal_options_save", token: gal, dry_run: false })).ok); // אחרי חיבור: מצב ניסיון דלוק עד שמכבים
    await syncNow();
    const cats = JSON.parse((await q("select calendar_cats from settings"))[0].calendar_cats) as R[];
    const calOf = (id: string) => cats.find((x) => x.id === id)?.gcal_calendar_id;
    assert.deepEqual(["event", "new_client", "supplier_client", "existing_client", "tasks", "meeting"].map(calOf), ["owner@example.com", NEWC, SUPP, TOUR, undefined, undefined]);
    const list = (await gpost({ action: "gcal_calendars", token: gal })).calendars as R[];
    assert.equal(list.find((c) => c.primary)!.suggested, "event");
    assert.deepEqual(list.filter((c) => !c.cat).map((c) => c.summary).sort(), ["חגים בישראל", "ימי הולדת", "למשפחה"].sort());
  });

  await ok("גוגל → מערכת: ב'רבר הפקה' רק 'אירוע …' = אירוע (יום שלם); שאר הרשומות שם = משימות; ✅/❌ נשארים בכותרת; משפחה לא נכנסת", async () => {
    const items = await q("select * from calendar_items where source = 'google'");
    const by = (t: string) => items.find((i) => i.title === t)!;
    assert.deepEqual([by("אירוע שירה ו-עידו").kind, by("אירוע שירה ו-עידו").cat, by("אירוע שירה ו-עידו").all_day], ["event", "event", true]);
    assert.deepEqual([by("שיחה עם ספק הפרחים ✅").kind, by("שיחה עם ספק הפרחים ✅").cat], ["meeting", "tasks"]);
    assert.equal(by("לשלוח הצעת מחיר ❌").cat, "tasks");
    assert.equal(by("פגישה עם זוג חדש").cat, "new_client");
    assert.equal(items.length, 4);
    untouched();
  });

  await ok("תאריך חתונה של אירוע סגור נכתב ליומן הראשי; אם כבר רשום ידנית 'אירוע X ו-Y' באותו יום: בלי כפילות", async () => {
    for (const [id, name, date] of [["L1", "שירה ועידו", "2027-05-20"], ["L2", "מאיה ורון", "2027-07-01"]])
      assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { id, name, phone: "050", status: "won", event_type: "חתונה", source: "אתר", event_date: date, created_at: "2026-11-01T00:00:00Z" } })).ok);
    const r = await syncNow();
    assert.equal(r.pushed.created, 1, JSON.stringify(r));
    const prim = G.events(P);
    assert.ok(prim.some((e) => e.summary === "חתונה: מאיה ורון" && (e.start as R).date === "2027-07-01"));
    assert.ok(!prim.some((e) => e.summary === "חתונה: שירה ועידו"));
    assert.equal(prim.filter((e) => (e.start as R).date === "2027-05-20").length, 1);
    untouched();
  });

  await ok("'אירוע …' ידני: המערכת לא דורסת. עריכה במערכת לא נכתבת לגוגל; שינוי בגוגל גובר בלי 'התנגשות'", async () => {
    const id = (await q("select id from calendar_items where title = 'אירוע שירה ו-עידו'"))[0].id;
    const row = (await post({ action: "load", token: gal })).db.calendar_items.find((x: R) => x.id === id);
    assert.ok((await post({ action: "upsert", token: gal, table: "calendar_items", row: { ...row, title: "אירוע שירה ו-עידו (נערך במערכת)" } })).ok);
    const w = G.writes();
    let r = await syncNow();
    assert.equal(G.writes(), w, "נכתב לגוגל");
    assert.equal(G.events(P).find((e) => e.id === wedShira.id)!.summary, "אירוע שירה ו-עידו");
    G.human.edit(P, wedShira.id, { summary: "אירוע שירה ו-עידו ✅", location: "גן ורדים" });
    r = await syncNow();
    assert.equal(r.conflicts.length, 0, JSON.stringify(r.conflicts));
    const it = (await q("select * from calendar_items where id = $1", [id]))[0];
    assert.deepEqual([it.title, it.location, it.kind, it.cat], ["אירוע שירה ו-עידו ✅", "גן ורדים", "event", "event"]);
    assert.equal(G.writes(), w);
  });

  await ok("נרשם ידנית 'אירוע מאיה ורון' באותו יום: האירוע שהמערכת כתבה נמחק מגוגל (בלי כפילות), הידני נשאר", async () => {
    const man = G.human.create(P, { summary: "אירוע מאיה ו-רון", start: { date: "2027-07-01" }, end: { date: "2027-07-02" } });
    const r = await syncNow();
    assert.equal(r.pushed.deleted, 1, JSON.stringify(r));
    const day = G.events(P).filter((e) => (e.start as R).date === "2027-07-01");
    assert.deepEqual(day.map((e) => e.id), [man.id]);
  });

  await ok("'אירוע …' ידני שנמחק במערכת: לא נמחק מגוגל", async () => {
    const id = (await q("select id from calendar_items where title like 'אירוע שירה%'"))[0].id;
    assert.ok((await post({ action: "remove", token: gal, table: "calendar_items", id })).ok);
    const r = await syncNow();
    assert.equal(r.pushed.deleted, 0, JSON.stringify(r));
    assert.ok(G.events(P).some((e) => e.id === wedShira.id));
  });

  await ok("משימה שנערכה במערכת (לא 'אירוע'): כן נכתבת חזרה ליומן הראשי; ובלי לולאה", async () => {
    const id = (await q("select id from calendar_items where title = 'לשלוח הצעת מחיר ❌'"))[0].id;
    const row = (await post({ action: "load", token: gal })).db.calendar_items.find((x: R) => x.id === id);
    assert.ok((await post({ action: "upsert", token: gal, table: "calendar_items", row: { ...row, title: "לשלוח הצעת מחיר ✅" } })).ok);
    let r = await syncNow();
    assert.equal(r.pushed.updated, 1, JSON.stringify(r));
    assert.ok(G.events(P).some((e) => e.summary === "לשלוח הצעת מחיר ✅"));
    const w = G.writes();
    r = await syncNow();
    assert.deepEqual([G.writes() - w, r.pulled.created + r.pulled.updated + r.pulled.deleted], [0, 0]);
    untouched();
    assert.deepEqual(errors, []);
  });

  console.log(`כל ${n} בדיקות היומן של רבר (יומן ראשי) עברו`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
