/**
 * ייבוא "תיק אירוע" בשרת (rever-gcal/eventImport.ts + מיגרציה 027) מול Postgres אמיתי (pglite) ו-Google מדומה.
 * הקבצים סינתטיים, באותו פורמט כמו tests/import-event-files.test.ts. קריאה בלבד מ-Google: אפס בקשות כתיבה.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal } from "../supabase/functions/rever-gcal/gcal.ts";
import { CHUNK } from "../supabase/functions/rever-gcal/eventImport.ts";
import { IMPORT_BY } from "../supabase/functions/_shared/eventFiles.ts";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown>) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const day = (k: number) => new Date(Date.now() + k * 864e5).toISOString().slice(0, 10);
const FUTURE = day(200), PAST = day(-100);
const SHEET = "1LeadsSheetSyntheticIdForEventImport_x";
const Q = "טופס שאלון";
const Q_HEAD = ["תאריך פניה", "שם הזוג", "סטאטוס טיפול", "בטיפול של", "הערות שיחה", "לינק לתיק אירוע", "טלפון", "מייל", "תאריך מועדף", "כמות מוזמנים"];
const fid = (k: string) => `1File${k}`.padEnd(44, k.slice(-1));
const ID1 = fid("One1"), ID2 = fid("Two2"), ID3 = fid("Three3"), ID4 = fid("Four4"), MISSING = fid("Gone9");
const EXTRA = Array.from({ length: 10 }, (_, i) => fid("Extra" + String.fromCharCode(65 + i)));
const GUEST_HEAD = ["שם מלא", "צד", "טלפון", "כמות", "סוג קבוצה", "שולחן", "אישורי הגעה", "הגיעו בפועל", "ילדים", "הערות"];
const SECRET_NAMES = ["שירה ועידו", "נועה וגיא", "מאיה ורון", "דנה ויוסי", "דודה רחל", "סטודיו אור", "אבא של הכלה"];

(async () => {
  const pg = await freshPg();
  const G = makeGoogleMock();
  const api = makeHandler(pgSupabase(pg), CODE, () => {});
  const errors: unknown[] = [];
  let batchN = 0;
  const gcal = makeGcal(pgSupabase(pg), CODE, {
    clientId: "cid", clientSecret: "csec", cronSecret: "c", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal",
    google: G.U, fetch: G.fetch, log: (e) => (errors.push(e), process.env.DBG && console.error("LOG", e)), sleep: async () => {}, batchId: () => "imp_test" + ++batchN,
  });
  const post = async (body: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const cron = async (): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/cron", { method: "POST", headers: { "x-cron-secret": "c" }, body: "{}" }))).json();
  const db = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const count = async (sql: string, p: unknown[] = []) => Number((await db(sql, p))[0].c);
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  const st = new URL((await gpost({ action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
  await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: st }), { method: "GET" }));
  await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } });
  await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" });
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;

  // ── הלידים (כמו אחרי הקליטה): קישור לתיק בעמודה F ──
  const L = (id: string, name: string, x: R = {}) =>
    db("insert into leads (id, name, phone, status, event_type, source, event_file_url, event_date, handling_status) values ($1,$2,'',$3,'חתונה','שאלון',$4,$5,'אירוע נסגר')", [id, name, x.status ?? "won", x.url ?? null, x.date ?? null]);
  await L("L1", "שירה ועידו", { url: `https://docs.google.com/spreadsheets/d/${ID1}/edit#gid=0`, date: FUTURE });
  await L("L2", "מאיה ורון", { url: `https://docs.google.com/spreadsheets/d/${ID2}`, date: PAST });
  await L("L4", "דנה ויוסי", { url: ID4, date: FUTURE });
  await L("L5", "נועה וגיא", { status: "talk" }); // אותו זוג כמו קובץ 3, בלי קישור
  for (const [i, id] of EXTRA.entries()) await L("LX" + i, "זוג נוסף " + i, { url: `https://docs.google.com/spreadsheets/d/${id}`, date: FUTURE });
  // גיליון הלידים: קובץ 3 (בלי ליד במערכת) וקובץ שלא קיים רק בעמודה F
  const qrow = (name: string, link: string) => ["2026-11-01 10:00", name, "", "", "", link, "050-0000000", "", "", ""];
  G.setSheet(SHEET, { [Q]: [Q_HEAD, qrow("נועה וגיא", `https://docs.google.com/spreadsheets/d/${ID3}/edit`), qrow("לא קיים", `https://docs.google.com/spreadsheets/d/${MISSING}`)] });
  assert.ok((await gpost({ action: "gcal_intake_save", token: gal, sheet_id: SHEET, tabs: [Q] })).ok);

  // ── הקבצים ──
  G.setSheet(ID1, {
    "גאנט": [["סטטוס", "משימה", "אחראי", "תאריך יעד"], ["הושלמה", "סגירת רב", "גל", ""], ["בעבודה", "בחירת צלם", "", day(30)]],
    "הוצאות ותשלומים": [["תיק אירוע"], ["ספק", "שירות", "מחיר", "שולם", "נותר", "עלות", "רווח"], ["סטודיו אור", "צילום", "₪12,000", "3,000", "9000", "10000", ""], ["די ג'יי רון", "DJ", "8000", "", "8000", "", "1500"]],
    "מוזמנים": [GUEST_HEAD, ["דודה רחל", "כלה", "052-1234567", "3", "משפחה", "4", "מגיע", "", "1", ""], ["יוסי", "חתן", "", "2", "חברים", "", "לא מגיע", "", "", ""]],
    "אנשי קשר": [["שם", "תפקיד", "טלפון"], ["אבא של הכלה", "הורה", "054-7654321"], ["שירה", "כלה", "050-1111111"]],
  }, "תיק אירוע - שירה ועידו");
  G.setSheet(ID2, { "הוצאות ותשלומים": [["שירות", "ספק", "מחיר"], ["עיצוב", "פרחי בר", "5000"]], "גאנט": [["משימה", "סטטוס"], ["יום טעימות", "הושלמה"]] }, "תיק אירוע - מאיה ורון");
  G.setSheet(ID3, { "הוצאות ותשלומים": [["שירות", "ספק", "מחיר", "שולם"], ["אולם", "גן ורדים", "60000", "20000"]], "גאנט": [["משימה", "סטטוס"], ["שליחת הזמנות לאורחים", "לא התחילה"]] }, "תיק אירוע - נועה וגיא 12.06.2027");
  G.setSheet(ID4, { "אולם השקמה": [["פריט", "מחיר"], ["מנה", "350"]], "מוזמנים": [GUEST_HEAD, ["חבר מהצבא", "חתן", "", "2", "", "", "", "", "", ""]] }, "דנה ויוסי - ישן");
  for (const [i, id] of EXTRA.entries()) G.setSheet(id, { "הוצאות ותשלומים": [["שירות", "ספק", "מחיר"], ["הפקה", "רבר", String(1000 + i)]], "מוזמנים": [GUEST_HEAD, ["אורח " + i, "", "", "1", "", "", "", "", "", ""]] }, "זוג נוסף " + i);
  const TOTAL = 4 + EXTRA.length + 1; // כולל הקובץ שלא קיים
  const leads0 = await count("select count(*) c from leads");
  const run = (o: R = {}) => gpost({ action: "gcal_events_import", token: gal, ...o });
  const runAll = async (o: R) => {
    let r = await run(o);
    for (let i = 0; i < 20 && r.ok && !r.done; i++) r = await run({ ...o, restart: false });
    return r;
  };

  await ok("רק מנהל; בדיקה כברירת מחדל: חבילות של 10 קבצים (הסמן נשמר), ה-cron ממשיך עד הסוף; שום דבר לא נכתב", async () => {
    assert.match((await gpost({ action: "gcal_events_import", token: arad })).error, /רק מנהלים/);
    const r1 = await run();
    assert.equal(r1.ok, true, JSON.stringify(r1));
    assert.deepEqual([r1.mode, r1.done, r1.pos, r1.total], ["dry", false, CHUNK, TOTAL]);
    assert.equal((await gpost({ action: "gcal_status", token: gal })).events_import.running.pos, CHUNK);
    const c = await cron();
    assert.equal(c.events_import, "ok");
    const s = (await gpost({ action: "gcal_status", token: gal })).events_import;
    assert.equal(s.running, null);
    assert.equal(s.last.done, true);
    assert.equal(s.last.mode, "dry");
    assert.equal(await count("select count(*) c from leads"), leads0);
    assert.equal(await count("select count(*) c from import_files"), 0);
    assert.equal(await count("select count(*) c from guests"), 0);
    assert.ok(G.sheetLog.every((x: R) => x.method === "GET"), "רק קריאה מ-Google");
  });

  await ok("דוח הבדיקה: ספירות בלבד (בלי שמות): נקראו / מקושרים / חדשים / עברו / חלקי / שגיאות לפי סוג / ספקים / משימות / מוזמנים", async () => {
    const s = (await gpost({ action: "gcal_status", token: gal })).events_import;
    const t = s.last.totals;
    assert.equal(t.files_total, TOTAL);
    assert.equal(t.read, TOTAL - 1);
    assert.equal(t.errors.not_found, 1);
    assert.equal(t.matched, 3 + EXTRA.length);
    assert.equal(t.created, 1); // קובץ 3: אין ליד → כרטיס מהקובץ
    assert.equal(t.past, 1); // קובץ 2: אירוע שעבר (ב"📁 עברו" לפי התאריך)
    assert.equal(t.partial, 1); // קובץ 4: תבנית ישנה
    assert.equal(t.suspects, 1); // קובץ 3 מול "נועה וגיא"
    assert.equal(t.guests, 2 + 1 + EXTRA.length);
    assert.equal(t.contacts, 2);
    assert.ok(t.suppliers >= 4 && t.tasks >= 3 && t.money >= 4, JSON.stringify(t));
    assert.equal(t.skipped.pastTasks, 1); // הגאנט של אירוע שעבר לא נכנס
    const all = JSON.stringify(s);
    for (const nm of SECRET_NAMES) assert.ok(!all.includes(nm), `שם בדוח: ${nm}`);
    for (const id of [ID1, ID3]) assert.ok(!all.includes(id), "מזהה קובץ בדוח");
  });

  await ok("מכסה של Sheets API (429): מחכים ומנסים שוב, בלי לאבד קבצים", async () => {
    G.rateLimit(3);
    const r = await runAll({ restart: true });
    assert.equal(r.done, true);
    assert.equal(r.totals.read, TOTAL - 1);
    assert.equal(r.totals.errors.rate_limited, 0);
  });

  let batch = "";
  let g14Before: R | undefined;
  await ok("ייבוא אמיתי (confirm): כסף + עלות (מצב מנהל בלבד), ספקי האירוע, גאנט → משימות התבנית בלי כפילויות, מוזמנים, אנשי קשר; הכל מוסתר מהזוג", async () => {
    const noConfirm = await run({ dry: false, restart: true }); // בלי confirm = עדיין בדיקה
    assert.equal(noConfirm.mode, "dry");
    await run({ cancel: true });
    assert.equal(await count("select count(*) c from import_files"), 0);
    // לפני הייבוא (סנכרון הגאנט מתיק האירוע, 15.12, יכול כבר לקדם משימת תבנית לפי השיטס): לזה הביטול מחזיר
    g14Before = (await db("select status, created_by from tasks where id = 'tpl:L1:g14'"))[0];
    const r = await runAll({ dry: false, confirm: true, restart: true });
    assert.equal(r.done, true, JSON.stringify(r));
    batch = r.batch;
    assert.equal(batch, "imp_test1");
    const w = r.totals.written;
    assert.deepEqual([w.leads, w.files], [1, TOTAL - 1]);
    const l1 = (await db("select money_items, contacts from leads where id = 'L1'"))[0];
    const money = JSON.parse(l1.money_items);
    assert.equal(money.length, 2);
    assert.ok(money.every((m: R) => m.show_client === false));
    assert.equal(money.find((m: R) => m.supplier === "סטודיו אור").cost, 10000);
    assert.equal(money.find((m: R) => m.service === "DJ").cost, 6500); // מחיר פחות רווח
    assert.deepEqual(JSON.parse(l1.contacts).map((c: R) => [c.name, c.role]), [["אבא של הכלה", "הורה"], ["שירה", "כלה"]]);
    const sup = JSON.parse((await db("select suppliers from event_plans where id = 'L1'"))[0].suppliers);
    assert.ok(sup.length === 2 && sup.every((s: R) => s.show_client === false));
    // "סגירת רב" = פריט g14 בתבנית: אותה משימה (tpl:L1:g14), לא כפולה, ומסומנת כבוצעה מהקובץ
    const g14 = (await db("select status, created_by from tasks where id = 'tpl:L1:g14'"))[0];
    assert.deepEqual([g14.status, g14.created_by], ["done", IMPORT_BY]);
    assert.equal(await count("select count(*) c from tasks where lead_id = 'L1' and title = 'סגירת רב'"), 1);
    assert.equal(await count("select count(*) c from tasks where lead_id = 'L1' and title = 'בחירת צלם' and import_batch = $1", [batch]), 1);
    assert.equal(await count("select count(*) c from tasks where lead_id = 'L2' and created_by = $1", [IMPORT_BY]), 0); // אירוע שעבר: בלי גאנט
    assert.equal(await count("select count(*) c from guests where lead_id = 'L1' and import_batch = $1", [batch]), 2);
    // קובץ בלי ליד: כרטיס חדש "נסגר" עם "⚠️ אולי כפול" מול "נועה וגיא", ושניהם מסומנים
    const nl = (await db("select id, name, status, event_date::text d, dup_suspect from leads where import_batch = $1", [batch]))[0];
    assert.deepEqual([nl.name, nl.status, nl.d], ["נועה וגיא", "won", "2027-06-12"]);
    assert.equal(JSON.parse(nl.dup_suspect)[0].id, "L5");
    assert.equal(JSON.parse((await db("select dup_suspect from leads where id = 'L5'"))[0].dup_suspect)[0].id, nl.id);
    // תבנית ישנה: נכנס רק מה שבטוח (מוזמנים) + הערה לבדיקה ידנית
    assert.equal(await count("select count(*) c from guests where lead_id = 'L4'"), 1);
    assert.equal(await count("select count(*) c from activities where lead_id = 'L4' and text like '%תבנית הישנה%'"), 1);
    assert.equal(await count("select count(*) c from import_files where batch = $1", [batch]), TOTAL - 1);
  });

  await ok("בלי דליפה לזוג: בדף הזוג אין עלויות, אין ספקים מהייבוא ואין כספים (הכל כבוי כברירת מחדל); עובד בלי מצב מנהל לא רואה עלויות", async () => {
    await db("update event_plans set portal_token = 'tokL1abcdefghijklmnop', portal_enabled = true where id = 'L1'");
    const v = await post({ action: "portal_preview", token: gal, portal_token: "tokL1abcdefghijklmnop" });
    assert.ok(v.view && v.view.event, "תצוגת הזוג נטענה: " + JSON.stringify(v).slice(0, 200));
    const txt = JSON.stringify(v);
    assert.ok(!txt.includes("10000") && !txt.includes("6500"), "עלות בדף הזוג");
    assert.ok(!txt.includes("סטודיו אור"), "ספק מהייבוא בדף הזוג");
    assert.ok(!txt.includes("אבא של הכלה"), "איש קשר בדף הזוג");
    const team = await post({ action: "load", token: arad });
    const l1 = team.db.leads.find((l: R) => l.id === "L1");
    assert.ok(l1 && Array.isArray(JSON.parse(l1.money_items ?? "[]")), "העובד קיבל את הליד");
    assert.ok(!JSON.stringify(l1).includes("10000") && !JSON.stringify(l1).includes("6500"), "עלות לעובד בלי מצב מנהל");
  });

  await ok("הרצה חוזרת = אפס שינויים (מפתח לפי קובץ): כל הקבצים 'כבר יובאו', לא נקראים ולא נכתבים", async () => {
    const before = await db("select (select count(*) from leads) l, (select count(*) from tasks) t, (select count(*) from guests) g, (select count(*) from activities) a");
    const reads = G.sheetLog.length;
    const r = await runAll({ dry: false, confirm: true, restart: true });
    assert.equal(r.done, true);
    assert.equal(r.totals.already, TOTAL - 1);
    assert.equal(r.totals.written ?? null, null);
    assert.deepEqual(await db("select (select count(*) from leads) l, (select count(*) from tasks) t, (select count(*) from guests) g, (select count(*) from activities) a"), before);
    assert.ok(G.sheetLog.length - reads <= 2, "לא קוראים שוב את הקבצים"); // רק גיליון הלידים
  });

  await ok("ביטול הייבוא: רק עם אישור; מה שנוצר נמחק (כולל הכרטיס החדש והמשימות שלו), מה שעודכן חוזר, ומה שנערך אחרי הייבוא נשאר", async () => {
    // אחרי הייבוא מישהו ערך את שורות הכסף של L1: זה נשאר
    await db("update leads set money_items = '[{\"id\":\"m-edit\",\"service\":\"נערך ביד\",\"price\":1}]' where id = 'L1'");
    assert.match((await gpost({ action: "gcal_events_import_undo", token: gal })).error, /אישור/);
    assert.match((await gpost({ action: "gcal_events_import_undo", token: arad, confirm: true })).error, /רק מנהלים/);
    const u = await gpost({ action: "gcal_events_import_undo", token: gal, confirm: true });
    assert.equal(u.ok, true, JSON.stringify(u));
    assert.equal(u.batch, batch);
    assert.equal(u.leads, 1);
    assert.ok(u.kept_edited >= 1);
    assert.equal(await count("select count(*) c from leads"), leads0);
    assert.equal(await count("select count(*) c from tasks where lead_id is null"), 0, "בלי משימות יתומות");
    assert.equal(await count("select count(*) c from guests"), 0);
    assert.equal(await count("select count(*) c from import_files"), 0);
    assert.equal(await count("select count(*) c from import_undo"), 0);
    const l1 = (await db("select money_items, contacts from leads where id = 'L1'"))[0];
    assert.match(l1.money_items, /נערך ביד/); // נערך אחרי הייבוא: לא נמחק
    assert.equal(l1.contacts, null);
    assert.equal((await db("select suppliers from event_plans where id = 'L1'"))[0].suppliers, null);
    const g14 = (await db("select status, created_by from tasks where id = 'tpl:L1:g14'"))[0];
    assert.deepEqual([g14.status, g14.created_by], [g14Before?.status ?? "open", "🔁 תבנית"]); // חזרה למה שהיה לפני הייבוא
    assert.equal(await count("select count(*) c from tasks where created_by = $1", [IMPORT_BY]), 0);
    assert.equal((await db("select dup_suspect from leads where id = 'L5'"))[0].dup_suspect, null);
    // אחרי ביטול אפשר לייבא שוב (והפעם הכרטיס החדש נוצר מחדש)
    const again = await runAll({ dry: false, confirm: true, restart: true });
    assert.equal(again.totals.written.leads, 1);
  });

  await ok("ריצה אמיתית באמצע: בדיקה לא מתחילה מעליה; עצירה (cancel)", async () => {
    await gpost({ action: "gcal_events_import_undo", token: gal, confirm: true });
    const r = await run({ dry: false, confirm: true, restart: true });
    assert.equal(r.done, false);
    assert.match((await run()).error, /באמצע/);
    assert.equal((await run({ cancel: true })).cancelled, true);
    assert.equal((await gpost({ action: "gcal_status", token: gal })).events_import.running, null);
    assert.ok((await gpost({ action: "gcal_events_import_undo", token: gal, confirm: true, batch: r.batch })).ok); // מה שנכתב עד העצירה
    assert.equal(await count("select count(*) c from import_files"), 0);
  });

  await ok("מהשרת (14.12): תיק מהדרייב בלי ליד (events_import_extra) נכנס; check → checked בלי כתיבה, apply → done עם כרטיס חדש", async () => {
    const XID = "1XtraFileFromDriveNoLead_aaaaaaaaaaaaaaaa";
    G.setSheet(XID, { "הוצאות ותשלומים": [["שירות", "ספק", "מחיר"], ["הפקה", "רבר", "2000"]] }, "תיק אירוע - טל ויונתן - מפיק בקליק");
    const set = (k: string, v: string) => db("insert into app_config(key,value) values ($1,$2) on conflict (key) do update set value=excluded.value", [k, v]);
    await set("events_import_extra", JSON.stringify([XID, "not a file id"]));
    await set("events_import_auto", "check");
    for (let i = 0; i < 8 && !/checked/.test(String((await db("select value from app_config where key='events_import_auto'"))[0].value)); i++) await cron();
    assert.equal((await db("select value from app_config where key='events_import_auto'"))[0].value, "checked");
    assert.equal(await count("select count(*) c from leads where event_file_url like $1", ["%" + XID + "%"]), 0);
    await set("events_import_auto", "apply");
    for (let i = 0; i < 8 && !/done/.test(String((await db("select value from app_config where key='events_import_auto'"))[0].value)); i++) await cron();
    assert.equal((await db("select value from app_config where key='events_import_auto'"))[0].value, "done");
    const nl = await db("select name, status from leads where event_file_url like $1", ["%" + XID + "%"]);
    assert.deepEqual(nl.map((x) => [x.name, x.status]), [["טל ויונתן", "won"]]);
  });

  await ok("sync יומי (14.12): תיק חדש של אירוע סגור נכנס; תיק של ליד לא סגור לא נקרא; פעם ביום", async () => {
    const W = "1SyncWonFileaaaaaaaaaaaaaaaaaaaaaaaaaaaa", T = "1SyncTalkFilebbbbbbbbbbbbbbbbbbbbbbbbbbb";
    G.setSheet(W, { "הוצאות ותשלומים": [["שירות", "ספק", "מחיר"], ["צילום", "צלם", "7000"]] }, "תיק אירוע - סנכרון וסגור");
    G.setSheet(T, { "הוצאות ותשלומים": [["שירות", "ספק", "מחיר"], ["צילום", "צלם", "7000"]] }, "תיק אירוע - פתוח ופתוחה");
    await L("SW", "סנכרון וסגור", { url: `https://docs.google.com/spreadsheets/d/${W}`, date: FUTURE });
    await L("ST", "פתוח ופתוחה", { url: `https://docs.google.com/spreadsheets/d/${T}`, status: "talk" });
    const set = (k: string, v: string) => db("insert into app_config(key,value) values ($1,$2) on conflict (key) do update set value=excluded.value", [k, v]);
    await set("events_import_auto", "sync");
    for (let i = 0; i < 6; i++) await cron();
    const imp = async (id: string) => count("select count(*) c from import_files where file_id = $1", [id]);
    assert.equal(await imp(W), 1);
    assert.equal(await imp(T), 0);
    assert.equal((await db("select value from app_config where key='events_import_auto'"))[0].value, "sync");
    assert.ok((await db("select value from app_config where key='events_sync_at'"))[0]?.value);
  });

  await ok("השלמת ספקים (17.12, סעיף 49): תיק שכבר יובא בלי ספקים נקרא שוב; רק ספקים, רק לאירוע שרשימת הספקים שלו ריקה; בדיקה לא כותבת; שוב = אפס", async () => {
    await runAll({ dry: false, confirm: true, restart: true }); // כל התיקים יובאו
    await db("update event_plans set suppliers = '[]' where id = 'L1'"); // כמו אירוע שיובא לפני שקראנו את לשונית הספקים
    const keep = await db("select money_items, contacts, row_rev from leads where id = 'L1'");
    const tasks0 = await count("select count(*) c from tasks"), guests0 = await count("select count(*) c from guests"), leads1 = await count("select count(*) c from leads");
    assert.match((await gpost({ action: "gcal_events_import", token: arad, refill: "suppliers" })).error, /רק מנהלים/);
    const dry = await runAll({ refill: "suppliers", restart: true });
    assert.equal(dry.done, true, JSON.stringify(dry));
    assert.deepEqual([dry.mode, dry.refill], ["dry", "suppliers"]);
    assert.ok(dry.totals.suppliers >= 2, JSON.stringify(dry.totals));
    assert.equal(dry.totals.money + dry.totals.tasks + dry.totals.guests + dry.totals.created, 0, "בדיקה: רק ספירת ספקים");
    assert.equal((await db("select suppliers from event_plans where id = 'L1'"))[0].suppliers, "[]", "בדיקה לא כותבת");
    const w = await runAll({ refill: "suppliers", dry: false, confirm: true, restart: true });
    assert.equal(w.done, true, JSON.stringify(w));
    const sup = JSON.parse((await db("select suppliers from event_plans where id = 'L1'"))[0].suppliers);
    assert.ok(sup.length === 2 && sup.every((x: R) => x.show_client === false), JSON.stringify(sup));
    assert.deepEqual(await db("select money_items, contacts, row_rev from leads where id = 'L1'"), keep, "הליד לא השתנה");
    assert.deepEqual([await count("select count(*) c from tasks"), await count("select count(*) c from guests"), await count("select count(*) c from leads")], [tasks0, guests0, leads1], "רק ספקים נכתבו");
    // המשך בלי לציין את הסוג (כמו המסך, חבילה אחרי חבילה): נשאר "השלמת ספקים", לא הופך לייבוא מלא
    await db("update event_plans set suppliers = '[]' where id = 'L1'");
    const first = await run({ refill: "suppliers", dry: false, confirm: true, restart: true });
    let cont = first;
    for (let i = 0; i < 20 && cont.ok && !cont.done; i++) cont = await run({ dry: false, confirm: true });
    assert.equal(cont.refill, "suppliers", JSON.stringify(cont).slice(0, 200));
    assert.deepEqual([await count("select count(*) c from tasks"), await count("select count(*) c from guests"), await count("select count(*) c from leads")], [tasks0, guests0, leads1], "ההמשך לא ייבא שום דבר מלבד ספקים");
    const again = await runAll({ refill: "suppliers", dry: false, confirm: true, restart: true });
    assert.equal(again.totals.suppliers, 0, "אירוע שכבר יש לו ספקים לא נוגעים בו");
  });

  assert.equal(errors.length, 0, errors.map(String).join("\n"));
  console.log(`כל ${n} בדיקות ייבוא תיקי האירוע בשרת עברו`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
