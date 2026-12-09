/**
 * כתיבה ליומן Google (שלב 1: יצירה ועריכה, בלי מחיקה) מאחורי gcal_write_mode. נתונים סינתטיים, Google מדומה, Postgres אמיתי (pglite).
 * - כבוי (ברירת המחדל, גם עם הרשאה רחבה ישנה): אפס קריאות שאינן GET, ושום פעולת כתיבה לא עוברת. המסכים מקבלים "off"
 * - הפעלה: מנהל בלבד, עם הקלדת אישור; אין מצב מחיקה. בלי הרשאת כתיבה (חיבור רגיל) = עדיין כלום
 * - חיבור "שדרוג" עם הרשאת כתיבה → מצב ניסיון: נרשם "היה נכתב ליומן: …", לא נשלח. רק מנהלים
 * - "להתחיל לכתוב באמת" (הקלדה) → יצירה (POST) מכרטיס ליד ועריכה (PATCH) בלבד; הסנכרון לא מכפיל
 * - DELETE: אף פעם, בשום מצב ובשום מסלול
 * - מכסות, יומן ניסיון, שלב 2 (פנוי/תפוס, יום חתונה בתצוגה בלבד)
 */
process.env.TZ = "Asia/Jerusalem";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal, SCOPE } from "../supabase/functions/rever-gcal/gcal.ts";
import { freeSlots, hasWriteScope, israelTime, LIVE_CONFIRM, MAX_WRITES_PER_HOUR, previewLine, weddingPreview, WRITE_CONFIRM, WRITE_SCOPE, writeGate, writeModeOf, writeState } from "../supabase/functions/rever-gcal/write.ts";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const NEWC = "newc@group.calendar.google.com";
const A = "https://www.googleapis.com/auth/";
const day = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const OFF = "הכתיבה ליומן Google כבויה";

(async () => {
  await ok("השער (טהור): DELETE אף פעם; כבוי / בלי הרשאה / ניסיון = חסום; מותר רק POST events, PATCH events/{id}, POST freeBusy", () => {
    const live = { gcal_write_mode: "create_edit", gcal_scope: `${SCOPE} ${WRITE_SCOPE}`, gcal_write_dry: "0" };
    const modes = [{}, { gcal_write_mode: "off" }, { gcal_write_mode: "delete" }, { gcal_write_mode: "create_edit" }, { gcal_write_mode: "create_edit", gcal_write_dry: "0" }, live, { ...live, gcal_scope: `${A}calendar` }];
    for (const cfg of modes) {
      for (const p of ["/calendars/c/events/e1", "/calendars/c/events", "/calendars/c", "/freeBusy"]) assert.equal(writeGate(cfg, "DELETE", p, "calendar"), "delete");
      assert.equal(writeGate(cfg, "delete", "/calendars/c/events/e1", "calendar"), "delete");
    }
    assert.equal(writeModeOf({ gcal_write_mode: "delete" }), "off");
    assert.equal(writeGate({}, "POST", "/calendars/c/events", "calendar"), "off");
    assert.equal(writeGate({ gcal_write_mode: "delete", gcal_scope: `${A}calendar`, gcal_write_dry: "0" }, "POST", "/calendars/c/events", "calendar"), "off");
    assert.equal(writeGate({ gcal_write_mode: "create_edit", gcal_scope: SCOPE, gcal_write_dry: "0" }, "POST", "/calendars/c/events", "calendar"), "scope");
    assert.equal(writeGate({ ...live, gcal_write_dry: "1" }, "POST", "/calendars/c/events", "calendar"), "dry");
    assert.equal(writeGate({ ...live, gcal_write_dry: undefined }, "PATCH", "/calendars/c/events/e1", "calendar"), "dry", "ניסיון כברירת מחדל");
    assert.equal(writeGate(live, "POST", "/calendars/c/events", "calendar"), "");
    assert.equal(writeGate(live, "PATCH", "/calendars/c/events/e1", "calendar"), "");
    assert.equal(writeGate(live, "POST", "/freeBusy", "calendar"), "");
    for (const [m, p] of [["PUT", "/calendars/c/events/e1"], ["POST", "/calendars/c/events/e1/move"], ["POST", "/calendars/c/events/import"], ["POST", "/calendars/c/events/quickAdd"], ["POST", "/calendars/c/events/watch"], ["PATCH", "/calendars/c"], ["POST", "/calendars"], ["POST", "/users/me/calendarList"], ["POST", "/calendars/c/acl"], ["PATCH", "/calendars/c/events"], ["POST", "/calendars/c/events?x=1"]] as const)
      assert.notEqual(writeGate(live, m, p, "calendar"), "", `${m} ${p}`);
    assert.equal(writeGate(live, "POST", "/spreadsheets/x/values:append", "sheets"), "sheets");
    assert.deepEqual([hasWriteScope(SCOPE), hasWriteScope(`${SCOPE} ${WRITE_SCOPE}`), hasWriteScope(`${A}calendar.events.owned`), hasWriteScope(`${A}calendar.events.readonly`)], [false, true, true, false]);
    assert.deepEqual([writeState({}), writeState({ gcal_write_mode: "create_edit", gcal_scope: SCOPE }), writeState({ gcal_write_mode: "create_edit", gcal_scope: WRITE_SCOPE }), writeState(live)], ["off", "no_scope", "dry", "live"]);
    assert.ok(!WRITE_SCOPE.split(" ").includes(`${A}calendar`), "אף פעם לא ההרשאה המלאה");
  });

  await ok("עזרים: שעה בישראל, שורת תצוגה, שעות פנויות (בלי עבר / שישי-שבת / חפיפה), יום חתונה רק לסגור עם תאריך", () => {
    assert.equal(israelTime("2026-12-20", "10:30"), "2026-12-20T08:30:00.000Z"); // חורף: +2
    assert.equal(israelTime("2026-07-20", "10:30"), "2026-07-20T07:30:00.000Z"); // קיץ: +3
    assert.equal(israelTime("2026-12-20", "25:00"), "");
    assert.match(previewLine({ op: "create", dry: true, cal: "c", cal_name: "פגישה עם לקוח חדש", title: "פגישה: דנה", start: "2026-12-20T08:30:00.000Z", end: "2026-12-20T09:30:00.000Z" }), /^היה נכתב ליומן "פגישה עם לקוח חדש": פגישה: דנה · יום ראשון 20\.12 · 10:30–11:30$/);
    const slots = freeSlots([{ start: "2026-12-20T08:00:00.000Z", end: "2026-12-20T10:00:00.000Z" }], { days: ["2026-12-18", "2026-12-20"], from: "10:00", to: "14:00", minutes: 60, step: 60, now: new Date("2026-12-01T00:00:00Z") });
    assert.deepEqual(slots.map((s) => s.start), ["2026-12-20T10:00:00.000Z", "2026-12-20T11:00:00.000Z"], "שישי מדולג; 10–12 תפוס");
    assert.deepEqual(freeSlots([], { days: ["2026-12-20"], now: new Date("2026-12-20T17:00:00Z"), minutes: 60, step: 60 }).length, 1, "רק 19:00 עוד לא עבר");
    assert.equal(weddingPreview({ id: "L", status: "new", event_date: "2027-05-01" }, "https://s"), null);
    assert.deepEqual(weddingPreview({ id: "L", name: "דנה ויובל", status: "won", event_type: "חתונה", event_date: "2027-05-01", venue: "אולם" }, "https://s/"), { summary: "חתונה: דנה ויובל", location: "אולם", description: "כרטיס האירוע במערכת: https://s/events/view?id=L", start: { date: "2027-05-01" }, end: { date: "2027-05-02" } });
  });

  await ok("מסכים: כפתורי כתיבה רק כשהשרת שולח live / dry (ובמערכת האמיתית); כבוי / חסר / ערך אחר / הדגמה = שום כפתור", async () => {
    const { gcalWriteUi } = await import("../src/components/GcalMeetingForms.tsx");
    for (const w of [undefined, null, "off", "", "delete", "create_edit", true, "LIVE"]) assert.equal(gcalWriteUi(w, true), null, String(w));
    assert.deepEqual([gcalWriteUi("live", true), gcalWriteUi("dry", true), gcalWriteUi("live", false)], ["live", "dry", null]);
    // הכפתורים עצמם עוברים רק דרך useGcalWrite
    // כרטיס ליד: אותו "📅 לקבוע פגישה"; כבוי = החלון הרגיל (רק במערכת), דלוק = ליומן Google
    const lv = readFileSync(new URL("../src/app/(staff)/leads/view/page.tsx", import.meta.url), "utf8");
    assert.match(lv, /const gw = useGcalWrite\(\)/);
    assert.match(lv, /modal === "meeting" && \(gw \? <ScheduleMeeting [^\n]*? : <CalendarModal leadId=\{l\.id\}/);
    const cal = readFileSync(new URL("../src/app/(staff)/calendar/page.tsx", import.meta.url), "utf8");
    assert.match(cal, /const canGEdit = !!\(gw && ro && item\?\.gcal_id && item\.kind !== "event"\)[\s\S]*\{canGEdit && \([\s\S]*gcal-edit/);
    const forms = readFileSync(new URL("../src/components/GcalMeetingForms.tsx", import.meta.url), "utf8");
    assert.deepEqual([...forms.matchAll(/gcalCall(?:<[^>]+>)?\("(\w+)"/g)].map((m) => m[1]).sort(), ["gcal_event_create", "gcal_event_patch"]);
    assert.ok(!/delete/i.test(forms.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "")), "אין מחיקה במסכי הכתיבה");
  });

  const pg = await freshPg();
  const G = makeGoogleMock();
  const errors: unknown[] = [];
  const api = makeHandler(pgSupabase(pg), CODE, (e) => errors.push(e));
  const gcal = makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "cron-x", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, log: (e) => errors.push(e), sleep: async () => {} });
  const post = async (body: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const sync = async () => {
    for (let i = 0; i < 100; i++) {
      const r = (await gcal.sync("test")) as R;
      if (!r.busy) return r;
      await sleep(30);
    }
    throw new Error("sync busy");
  };
  const nonGet = () => G.log.filter((l) => l.method !== "GET");
  const connect = async (scope: string, write = false) => {
    G.setGrantScope(scope);
    const url = new URL((await gpost({ action: write ? "gcal_connect_write" : "gcal_connect", token: gal })).url);
    const res = await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: url.searchParams.get("state")! }), { method: "GET" }));
    assert.match(res.headers.get("location") ?? "", /gcal=connected/);
    return url;
  };
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
  const flag = async (token: string) => (await post({ action: "load", token })).db.settings[0].gcal_write;
  assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { id: "L1", name: "דנה ויובל", phone: "052-777-1234", status: "new", event_type: "חתונה", source: "אתר", created_at: "2026-01-01T00:00:00Z" } })).ok);
  const create = (token: string, extra: object = {}) => gpost({ action: "gcal_event_create", token, lead_id: "L1", cat: "new_client", date: day(4), time: "10:30", minutes: 60, ...extra });

  let gItem: R;
  await ok("כבוי (ברירת מחדל), גם עם הרשאה רחבה ישנה: יצירה / עריכה / פנוי-תפוס נדחות, אפס קריאות שאינן GET, הסטטוס והמסכים: off", async () => {
    await connect(`${A}calendar`); // חיבור ישן: הרשאה מלאה. עדיין כבוי
    assert.ok((await gpost({ action: "gcal_options_save", token: gal, dry_run: false })).ok);
    G.human.create(NEWC, { summary: "פגישה מגוגל", start: { dateTime: day(3) + "T10:00:00Z" }, end: { dateTime: day(3) + "T11:00:00Z" } });
    await sync();
    gItem = (await q("select * from calendar_items where source = 'google'"))[0];
    assert.ok(gItem);
    const before = nonGet().length;
    for (const token of [gal, arad]) {
      assert.equal((await create(token)).error, OFF);
      assert.equal((await gpost({ action: "gcal_event_patch", token, id: gItem.id, title: "x" })).error, OFF);
    }
    assert.match((await gpost({ action: "gcal_free_slots", token: gal, calendars: [NEWC], days: [day(5)] })).error, /כבויה/);
    assert.match((await gpost({ action: "gcal_connect_write", token: gal })).error, /קודם מפעילים/);
    assert.match((await gpost({ action: "gcal_write_go_live", token: gal, confirm_text: LIVE_CONFIRM })).error, /קודם מפעילים/);
    assert.equal((await gpost({ action: "gcal_event_delete", token: gal, id: gItem.id })).error, "בקשה לא תקינה");
    await sync();
    assert.deepEqual(nonGet().slice(before), []);
    const st = await gpost({ action: "gcal_status", token: gal });
    assert.deepEqual([st.write.mode, st.write.state, st.read_only, st.wide_scope], ["off", "off", true, true]);
    assert.deepEqual([await flag(gal), await flag(arad)], ["off", "off"]);
    assert.equal((await q("select count(*)::int c from calendar_items where lead_id = 'L1'"))[0].c, 0);
  });

  await ok("הפעלה ב'מתקדם': מנהל בלבד, הקלדת אישור, אין מצב מחיקה; בלי הרשאת כתיבה (חיבור רגיל) = עדיין כלום", async () => {
    await connect(SCOPE); // חזרה לקריאה בלבד
    assert.match((await gpost({ action: "gcal_write_mode_save", token: arad, mode: "create_edit", confirm_text: WRITE_CONFIRM })).error, /רק מנהלים/);
    assert.match((await gpost({ action: "gcal_write_mode_save", token: gal, mode: "create_edit" })).error, new RegExp(WRITE_CONFIRM));
    assert.match((await gpost({ action: "gcal_write_mode_save", token: gal, mode: "create_edit", confirm_text: "כן" })).error, new RegExp(WRITE_CONFIRM));
    assert.match((await gpost({ action: "gcal_write_mode_save", token: gal, mode: "delete", confirm_text: WRITE_CONFIRM })).error, /מצב לא מוכר/);
    const r = await gpost({ action: "gcal_write_mode_save", token: gal, mode: "create_edit", confirm_text: WRITE_CONFIRM });
    assert.deepEqual([r.write.mode, r.write.state, r.write.dry], ["create_edit", "no_scope", true]);
    const before = nonGet().length;
    assert.equal((await create(gal)).error, OFF);
    assert.match((await gpost({ action: "gcal_write_go_live", token: gal, confirm_text: LIVE_CONFIRM })).error, /בלי הרשאת כתיבה/);
    assert.deepEqual(nonGet().slice(before), []);
    assert.deepEqual([await flag(gal), await flag(arad)], ["off", "off"]);
  });

  await ok("חיבור 'שדרוג': מבקש קריאה + calendar.events + freebusy (לא calendar המלא); ההרשאה נשמרת ומוצגת; לא 'כדאי לחבר מחדש'", async () => {
    assert.match((await gpost({ action: "gcal_connect_write", token: arad })).error, /רק מנהלים/);
    const url = await connect(`${SCOPE} ${WRITE_SCOPE}`, true);
    const asked = String(url.searchParams.get("scope")).split(" ");
    assert.deepEqual(asked, [...SCOPE.split(" "), `${A}calendar.events`, `${A}calendar.freebusy`]);
    assert.ok(!asked.includes(`${A}calendar`));
    const st = await gpost({ action: "gcal_status", token: gal });
    assert.deepEqual([st.write.state, st.write.scope_ok, st.wide_scope, st.read_only], ["dry", true, false, true]);
    assert.match(st.granted_scope, /calendar\.events /);
    assert.deepEqual([await flag(gal), await flag(arad)], ["dry", "off"], "מצב ניסיון: רק מנהלים רואים");
  });

  await ok("מצב ניסיון: 'היה נכתב ליומן: …' נרשם, לא נשלח (אפס POST/PATCH), ובלי פריט במערכת; רק מנהלים", async () => {
    const before = nonGet().length;
    const r = await create(gal);
    assert.ok(r.ok && r.dry, JSON.stringify(r));
    assert.match(r.preview, /^היה נכתב ליומן "פגישה עם לקוח חדש": פגישה: דנה ויובל · .* · 10:30–11:30$/);
    const p = await gpost({ action: "gcal_event_patch", token: gal, id: gItem.id, title: "פגישה מגוגל (עודכן)" });
    assert.ok(p.ok && p.dry);
    assert.match(p.preview, /^היה מתעדכן ביומן/);
    assert.equal((await create(arad)).error, OFF);
    assert.deepEqual(nonGet().slice(before), []);
    assert.equal((await q("select count(*)::int c from calendar_items where lead_id = 'L1'"))[0].c, 0);
    assert.equal((await q("select title from calendar_items where id = $1", [gItem.id]))[0].title, "פגישה מגוגל");
    const st = await gpost({ action: "gcal_status", token: gal });
    assert.deepEqual(st.write.preview.map((x: R) => x.op), ["edit", "create"]);
    assert.equal(st.write.written, 0);
  });

  await ok("'להתחיל לכתוב באמת': מנהל בלבד, בהקלדה; המסכים של כולם: live", async () => {
    assert.match((await gpost({ action: "gcal_write_go_live", token: arad, confirm_text: LIVE_CONFIRM })).error, /רק מנהלים/);
    assert.match((await gpost({ action: "gcal_write_go_live", token: gal, confirm_text: "כן" })).error, new RegExp(LIVE_CONFIRM));
    const r = await gpost({ action: "gcal_write_go_live", token: gal, confirm_text: LIVE_CONFIRM });
    assert.deepEqual([r.write.state, r.write.live_by], ["live", "גל"]);
    assert.deepEqual([await flag(gal), await flag(arad)], ["live", "live"]);
  });

  let created: R;
  await ok("יצירה מכרטיס ליד (כל עובד): POST אחד ליומן של הקטגוריה; כותרת, טלפון וקישור לכרטיס בתיאור; פריט מקושר + היסטוריה; הסנכרון לא מכפיל ולא כותב", async () => {
    const before = nonGet().length;
    const r = await create(arad, { notes: "להביא פלייליסט" });
    assert.ok(r.ok && !r.dry, JSON.stringify(r));
    const w = nonGet().slice(before);
    assert.deepEqual(w.map((l) => `${l.method} ${decodeURIComponent(l.path)}`), [`POST /calendars/${NEWC}/events`]);
    const ev = G.events(NEWC).find((e) => e.summary === "פגישה: דנה ויובל")!;
    assert.ok(ev);
    assert.match(String(ev.description), /להביא פלייליסט\nטלפון: 052-777-1234\nכרטיס במערכת: https:\/\/site\.test\/leads\/view\?id=L1/);
    assert.equal((ev as R).attendees, undefined, "בלי הזמנות");
    created = (await q("select * from calendar_items where lead_id = 'L1'"))[0];
    assert.deepEqual([created.source, created.gcal_id, created.kind, created.cat, created.id], ["google", ev.id, "meeting", "new_client", r.id]);
    assert.equal(new Date(created.start).toISOString(), israelTime(day(4), "10:30"));
    assert.ok((await q("select text from activities where lead_id = 'L1'")).some((a) => /נקבעה פגישה ביומן Google: פגישה: דנה ויובל/.test(a.text)));
    const b2 = nonGet().length;
    const s = await sync();
    assert.deepEqual(nonGet().slice(b2), [], "הסנכרון לא כותב");
    assert.equal(s.pulled.created, 0);
    assert.equal((await q("select count(*)::int c from calendar_items where gcal_id = $1", [ev.id]))[0].c, 1);
    assert.equal((await q("select lead_id from calendar_items where gcal_id = $1", [ev.id]))[0].lead_id, "L1");
  });

  await ok("עריכה מהיומן (כל עובד): PATCH אחד (כותרת / זמן / הערות); המערכת מתעדכנת; הסנכרון הבא בלי התנגשות ובלי כתיבה", async () => {
    const before = nonGet().length;
    const r = await gpost({ action: "gcal_event_patch", token: arad, id: created.id, title: "פגישה: דנה ויובל (סיור)", date: day(5), time: "12:00", minutes: 90, notes: "אולם בצפון" });
    assert.ok(r.ok && !r.dry, JSON.stringify(r));
    assert.deepEqual(nonGet().slice(before).map((l) => l.method), ["PATCH"]);
    const ev = G.events(NEWC).find((e) => e.id === created.gcal_id)!;
    assert.deepEqual([ev.summary, ev.description, (ev.start as R).dateTime, (ev.end as R).dateTime], ["פגישה: דנה ויובל (סיור)", "אולם בצפון", israelTime(day(5), "12:00"), new Date(Date.parse(israelTime(day(5), "12:00")) + 90 * 60000).toISOString()]);
    const it = (await q("select * from calendar_items where id = $1", [created.id]))[0];
    assert.deepEqual([it.title, it.description, new Date(it.start).toISOString()], ["פגישה: דנה ויובל (סיור)", "אולם בצפון", israelTime(day(5), "12:00")]);
    const b2 = nonGet().length;
    const s = await sync();
    assert.deepEqual([nonGet().slice(b2), s.conflicts], [[], []]);
    // שדה ריק / פריט שלא מגוגל / יום שלם: נדחה
    assert.match((await gpost({ action: "gcal_event_patch", token: arad, id: created.id, title: "  " })).error, /חסרה כותרת/);
    assert.ok((await post({ action: "upsert", token: gal, table: "calendar_items", row: { id: "loc1", kind: "meeting", title: "מקומית", start: new Date().toISOString(), cat: "new_client" } })).ok);
    assert.match((await gpost({ action: "gcal_event_patch", token: arad, id: "loc1", title: "x" })).error, /לא נמצא ביומן Google/);
    assert.match((await create(arad, { time: "9:99" })).error, /לא תקינים/);
    assert.match((await create(arad, { lead_id: "nope" })).error, /הליד לא נמצא/);
  });

  await ok("DELETE אף פעם: אין פעולה כזו, ובכל הבדיקה (כבוי / ניסיון / כתיבה) לא נשלחה אף בקשת DELETE; הקוד לא מעביר DELETE לנתיב הכתיבה", async () => {
    assert.equal((await gpost({ action: "gcal_event_delete", token: gal, id: created.id })).error, "בקשה לא תקינה");
    assert.match((await post({ action: "remove", token: gal, table: "calendar_items", id: created.id })).error, /עורכים אותו בגוגל/);
    await sync();
    assert.equal(G.log.filter((l) => l.method === "DELETE").length, 0);
    assert.ok(G.events(NEWC).some((e) => e.id === created.gcal_id));
    const src = readFileSync(new URL("../supabase/functions/rever-gcal/gcal.ts", import.meta.url), "utf8");
    const capCalls = [...src.matchAll(/gcall\(cfg, G\.api, "(\w+)", [^\n]*WRITE_CAP\)/g)].map((m) => m[1]);
    assert.deepEqual(capCalls.sort(), ["PATCH", "POST", "POST"]);
    const idx = readFileSync(new URL("../supabase/functions/rever-gcal/index.ts", import.meta.url), "utf8");
    assert.ok(!/unsafeTwoWayForTests/.test(idx));
  });

  await ok("מכסות: עד 20 שינויים לעובד בשעה (גם בניסיון); יומן ניסיון בסנכרון = הכתיבה מושהית", async () => {
    const at = new Date().toISOString();
    const fake = Array.from({ length: MAX_WRITES_PER_HOUR }, () => ({ at, by: "ארד", by_id: "arad", op: "create", dry: false, cal: NEWC, cal_name: "", title: "x", start: at, end: at }));
    const was = (await q("select value from app_config where key = 'gcal_write_log'"))[0].value;
    await pg.query("update app_config set value = $1 where key = 'gcal_write_log'", [JSON.stringify(fake)]);
    const before = nonGet().length;
    assert.match((await create(arad)).error, /יותר מדי שינויים/);
    assert.ok((await create(gal)).ok, "עובד אחר לא מושפע");
    await pg.query("update app_config set value = $1 where key = 'gcal_write_log'", [was]);
    assert.ok((await gpost({ action: "gcal_options_save", token: gal, dry_run: false, test_cal: NEWC })).ok);
    assert.match((await create(arad)).error, /יומן ניסיון/);
    assert.equal(await flag(arad), "off");
    assert.ok((await gpost({ action: "gcal_options_save", token: gal, dry_run: false, test_cal: "" })).ok);
    assert.equal(nonGet().slice(before).length, 1);
  });

  await ok("שלב 2 (לא במסך): פנוי/תפוס = שאילתה אחת (POST /freeBusy), בלי שעות תפוסות; יומן לא ידוע = אין הצעות; יום חתונה = תצוגה בלבד", async () => {
    const before = nonGet().length;
    const d = day(5);
    const r = await gpost({ action: "gcal_free_slots", token: gal, calendars: [NEWC], days: [d], from: "10:00", to: "15:00", minutes: 60 });
    assert.ok(r.ok, JSON.stringify(r));
    const busyS = Date.parse(israelTime(d, "12:00")), busyE = busyS + 90 * 60000;
    const wd = new Date(d + "T12:00:00Z").getUTCDay();
    if (wd !== 5 && wd !== 6) {
      assert.ok(r.slots.length > 0);
      assert.ok(r.slots.every((s: R) => Date.parse(s.end) <= busyS || Date.parse(s.start) >= busyE), JSON.stringify(r.slots));
    }
    const u = await gpost({ action: "gcal_free_slots", token: gal, calendars: ["nobody@example.com"], days: [d] });
    assert.deepEqual([u.slots, u.unknown], [[], ["nobody@example.com"]]);
    assert.deepEqual(nonGet().slice(before).map((l) => `${l.method} ${l.path}`), ["POST /freeBusy", "POST /freeBusy"]);
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { id: "W1", name: "זוג סגור", phone: "0500000000", status: "won", event_type: "חתונה", source: "אתר", event_date: day(200), created_at: "2026-01-01T00:00:00Z" } })).ok);
    const b2 = nonGet().length;
    const w = await gpost({ action: "gcal_wedding_preview", token: gal, lead_id: "W1" });
    assert.deepEqual([w.preview.summary, w.preview.start], ["חתונה: זוג סגור", { date: day(200) }]);
    assert.match((await gpost({ action: "gcal_wedding_preview", token: gal, lead_id: "L1" })).error, /רק לאירוע סגור/);
    assert.match((await gpost({ action: "gcal_wedding_preview", token: arad, lead_id: "W1" })).error, /רק מנהלים/);
    assert.deepEqual(nonGet().slice(b2), []);
  });

  await ok("כיבוי: חוזר ל-off מיד (בלי אישור); הכל נדחה שוב, אפס כתיבות; ההרשאה הרחבה נשארת = 'כדאי לחבר מחדש'", async () => {
    const r = await gpost({ action: "gcal_write_mode_save", token: gal, mode: "off" });
    assert.deepEqual([r.write.mode, r.write.state], ["off", "off"]);
    const before = nonGet().length;
    assert.equal((await create(gal)).error, OFF);
    assert.equal((await gpost({ action: "gcal_event_patch", token: arad, id: created.id, title: "x" })).error, OFF);
    await sync();
    assert.deepEqual(nonGet().slice(before), []);
    assert.deepEqual([await flag(gal), await flag(arad)], ["off", "off"]);
    assert.equal((await gpost({ action: "gcal_status", token: gal })).wide_scope, true);
    assert.deepEqual(errors.filter((e) => !/ReadOnly/.test(String(e))), []);
  });

  console.log(`\n${n} בדיקות כתיבה ליומן Google עברו ✓`);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
