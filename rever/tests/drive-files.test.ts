/**
 * קבצים נפרדים מהדרייב (event_plans.drive_files, מיגרציה 045, 14.12): אירועים ישנים עם גיליון לכל סוג.
 * 1. גאנט בפורמט הישן ("תאריך ביצוע | פירוט | הערות", בלי סטטוס, מועדים כטקסט).
 * 2. סנכרון הגאנט מקובץ גנט נפרד (Postgres אמיתי + Google מדומה), קריאה בלבד.
 * 3. ייבוא קובץ הוצאות / מוזמנים / ספקים נפרד לליד הנכון (לפי drive_files), ממלא רק ריק, הרצה חוזרת = אפס, ביטול.
 * 4. פרטיות: drive_files לעולם לא בדף הזוג (Code.gs + portal.ts), והצוות יכול לשמור אותו (לא GUARDED).
 * נתונים סינתטיים בלבד.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal } from "../supabase/functions/rever-gcal/gcal.ts";
import { ganttLate, ganttProgress, parseGantt, parseGanttData } from "../supabase/functions/_shared/gantt.ts";
import { driveKindSheets, parseSheets } from "../supabase/functions/_shared/eventFiles.ts";
import { guessDriveKind, parseDriveFiles } from "../supabase/functions/_shared/driveFiles.ts";
import { clientGantt, clientView } from "../src/lib/portal";
import type { DB, EventPlan, Lead } from "../src/lib/types";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | void) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const day = (k: number) => new Date(Date.now() + k * 864e5).toISOString().slice(0, 10);
const fid = (k: string) => `1Drive${k}`.padEnd(40, "x");
const url = (id: string) => `https://docs.google.com/spreadsheets/d/${id}/edit#gid=0`;

/** "גנט משימות חתונה - בר ולירון 5.5.26": לשונית "גיליון1", בלי סטטוס */
const OLD_GANTT = [
  ["גנט משימות חתונה - זוג לדוגמה"],
  ["תאריך ביצוע", "פירוט", "הערות"],
  ["עד 3 חודשים לפני", "סגירת אולם", 'ע"י חברת ההפקה'],
  ["12.4.2026", "פגישת טעימות", 'ע"י הזוג'],
  ["26.4.26", "בחירת שמלה", "ע״י הזוג"],
  ["שבוע לפני", "אישורי הגעה", ""],
  ["יום האירוע", "הגעת ספקים", 'ע"י חברת ההפקה'],
  ["x", "בלי מועד", ""],
  ["", "", ""],
];
/** "טבלת הוצאות חתונה …": אותו פורמט כמו בתיק, "כמות אנשים" מעל הכותרת, שורות סיכום בסוף */
const EXPENSES = [
  ["כמות אנשים", "450"],
  ["שירות", "ספק ופירוט", "מחיר", "שולם", "נותר לתשלום", "שיטת תשלום"],
  ["אולם", "גן לדוגמה - כולל קייטרינג", "120,000", "40,000", "80,000", "העברה בנקאית"],
  ["צילום", "סטודיו לדוגמה", "9000", "", "9000", "מזומן"],
  ["DJ", "די ג'יי לדוגמה", "8000", "2000", "6000", "ביט"],
  ["", "", "", "", "", ""],
  ['סה"כ', "", "137000", "42000", "95000", ""],
  ["סה״כ לתשלום", "", "95000", "", "", ""],
];
const GUEST_HEAD = ["שם מלא", "צד", "טלפון", "כמות", "סוג קבוצה", "שולחן", "אישורי הגעה", "הגיעו בפועל", "ילדים", "הערות"];

(async () => {
  /* ───────── 1. פורמט ישן ───────── */
  await ok("גאנט ישן: 'תאריך ביצוע | פירוט | הערות' בשורה 2, בלי סטטוס = none, מועד טקסט נשמר, תאריכים 12.4.2026 / 26.4.26, 'ע\"י הזוג'", () => {
    const items = parseGantt(OLD_GANTT)!;
    assert.ok(items, "נמצאו כותרות");
    assert.equal(items.length, 6);
    assert.ok(items.every((i) => i.status === "none"));
    assert.deepEqual(items.map((i) => i.title), ["סגירת אולם", "פגישת טעימות", "בחירת שמלה", "אישורי הגעה", "הגעת ספקים", "בלי מועד"]);
    assert.equal(items[0].dueText, "עד 3 חודשים לפני");
    assert.equal(items[0].due, undefined);
    assert.equal(items[1].due, "2026-04-12");
    assert.equal(items[2].due, "2026-04-26");
    assert.equal(items[3].dueText, "שבוע לפני");
    assert.equal(items[4].dueText, "יום האירוע");
    assert.equal(items[5].due, undefined);
    assert.equal(items[5].dueText, undefined, "'x' הוא לא מועד");
    assert.deepEqual(items.map((i) => !!i.couple), [false, true, true, false, false, false]);
    assert.equal(items[0].note, 'ע"י חברת ההפקה');
  });
  await ok("מוכנות: none לא נספר (כמו 'לא רלוונטי'); תאריך שעבר עם none לא 'באיחור'", () => {
    const items = parseGantt(OLD_GANTT)!;
    assert.deepEqual(ganttProgress(items, "2026-12-14"), { total: 0, done: 0, late: 0, pct: 0 });
    assert.equal(ganttLate(items[1], "2026-12-14"), false);
    const mixed = [...items, { title: "חדש", status: "done" as const }, { title: "פתוח", status: "todo" as const, due: "2026-01-01" }];
    assert.deepEqual(ganttProgress(mixed, "2026-12-14"), { total: 2, done: 1, late: 1, pct: 50 });
  });
  await ok("כותרות: 'משימה' עדיפה על 'פירוט'; 'מתי' = תאריך; בלי משימה / בלי סטטוס ותאריך = null", () => {
    const a = parseGantt([["פירוט", "משימה", "סטטוס"], ["פרטים", "סגירת צלם", "בעבודה"]])!;
    assert.deepEqual(a, [{ title: "סגירת צלם", status: "doing" }]);
    const b = parseGantt([["מה", "מתי"], ["חינה", "01/03/2027"]])!;
    assert.deepEqual(b, [{ title: "חינה", status: "none", due: "2027-03-01" }]);
    assert.equal(parseGantt([["פירוט", "הערות"], ["x", "y"]]), null);
  });
  await ok("סוג משם הקובץ (השמות האמיתיים) ו-drive_files שבור / לא https = מסונן", () => {
    assert.equal(guessDriveKind("גנט משימות חתונה - בר ולירון 5.5.26"), "gantt");
    assert.equal(guessDriveKind("גנט (צ'ק ליסט) עד האירוע - בר ורומי"), "gantt");
    assert.equal(guessDriveKind("טבלת הוצאות חתונה בר ולירון 5.5.26"), "expenses");
    assert.equal(guessDriveKind("רשימת מוזמנים דור אנגל יובל ארדון"), "guests");
    assert.equal(guessDriveKind("פורמט מוזמנים - בר ורומי"), "guests");
    assert.equal(guessDriveKind("טבלת ספקים - דור אנגל ויובל ארדון"), "suppliers");
    assert.equal(guessDriveKind("השוואת אולמות בר ובן"), "venues");
    assert.deepEqual(parseDriveFiles("{bad"), []);
    assert.deepEqual(parseDriveFiles(JSON.stringify([{ kind: "gantt", url: "javascript:alert(1)" }, { kind: "hack", url: "https://x.test/a", title: "  t  " }, null])), [{ kind: "other", url: "https://x.test/a", title: "t" }]);
  });
  await ok("קובץ הוצאות נפרד: הלשונית הראשונה מקבלת את השם הקנוני; שורות סיכום לא נכנסות; 'ספק ופירוט' בהערה; show_client false; בלי 'חסרה לשונית'", () => {
    const sheets = driveKindSheets([{ name: "גיליון1", rows: EXPENSES }, { name: "גיליון2", rows: [["x"]] }], "expenses");
    assert.deepEqual(sheets.map((s) => s.name), ["הוצאות ותשלומים"]);
    const p = parseSheets(sheets, "F", { kind: "expenses" });
    assert.equal(p.template, "A");
    assert.deepEqual(p.money.map((m: R) => [m.service, m.price, m.deposit ?? 0, m.method]), [["אולם", 120000, 40000, "transfer"], ["צילום", 9000, 0, "cash"], ["DJ", 8000, 2000, "bit"]]);
    assert.ok(p.money.every((m: R) => m.show_client === false));
    assert.match(p.money[0].note, /גן לדוגמה/);
    assert.ok(!p.ex.some((x: R) => /חסרה לשונית|תבנית ישנה/.test(x.what)), JSON.stringify(p.ex));
    // הלשונית לפי השם קודם, ואז הראשונה
    assert.equal(driveKindSheets([{ name: "גיליון1", rows: [] }, { name: "מוזמנים", rows: [["a"]] }], "guests")[0].rows[0][0], "a");
    assert.deepEqual(driveKindSheets([{ name: "גיליון1", rows: [] }], "venues"), []);
  });

  /* ───────── 2 + 3: שרת ───────── */
  const pg = await freshPg();
  const G = makeGoogleMock();
  const api = makeHandler(pgSupabase(pg), CODE, () => {});
  let batchN = 0;
  const gcal = makeGcal(pgSupabase(pg), CODE, {
    clientId: "cid", clientSecret: "csec", cronSecret: "c", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal",
    google: G.U, fetch: G.fetch, log: (e: unknown) => process.env.DBG && console.error("LOG", e), sleep: async () => {}, batchId: () => "imp_drive" + ++batchN,
  } as never);
  const post = async (body: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const cron = async (): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/cron", { method: "POST", headers: { "x-cron-secret": "c" }, body: "{}" }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const count = async (sql: string, p: unknown[] = []) => Number((await q(sql, p))[0].c);
  const setCfg = (k: string, v: string | null) => q("insert into app_config (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value", [k, v]);
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
  const st = new URL((await gpost({ action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
  await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: st }), { method: "GET" }));

  const GF1 = fid("GanttOne"), EF1 = fid("ExpOne"), GU1 = fid("GuestsOne"), SU1 = fid("SupOne"), VF1 = fid("VenOne");
  const MAIN2 = fid("MainTwo"), GF2 = fid("GanttTwo"), EF3 = fid("ExpThree");
  const L = (id: string, name: string, x: R = {}) =>
    q("insert into leads (id, name, phone, status, event_type, source, event_file_url, event_date, handling_status) values ($1,$2,'',$3,'חתונה','שאלון',$4,$5,'אירוע נסגר')", [id, name, x.status ?? "won", x.url ?? null, day(120)]);
  await L("D1", "זוג ישן אחד"); // בלי תיק אירוע: רק קבצים נפרדים
  await L("D2", "זוג ישן שניים", { url: url(MAIN2) }); // תיק בלי לשונית גאנט + קובץ גנט נפרד
  await L("D3", "זוג פתוח", { status: "talk" }); // לא סגור: לא נכנס לסנכרון היומי
  const files1 = [
    { kind: "gantt", url: url(GF1), title: "גנט משימות חתונה - זוג ישן אחד 5.5.26" },
    { kind: "expenses", url: url(EF1), title: "טבלת הוצאות חתונה זוג ישן אחד" },
    { kind: "guests", url: url(GU1), title: "רשימת מוזמנים זוג ישן אחד" },
    { kind: "suppliers", url: url(SU1), title: "טבלת ספקים - זוג ישן אחד" },
    { kind: "venues", url: url(VF1), title: "השוואת אולמות זוג ישן אחד" },
  ];
  G.setSheet(GF1, { "גיליון1": OLD_GANTT }, files1[0].title);
  G.setSheet(EF1, { "גיליון1": EXPENSES }, files1[1].title);
  G.setSheet(GU1, { "Sheet1": [GUEST_HEAD, ["דודה לדוגמה", "כלה", "052-0000001", "2", "משפחה", "", "", "", "", ""], ["חבר לדוגמה", "חתן", "", "1", "חברים", "", "", "", "", ""]] }, files1[2].title);
  G.setSheet(SU1, { "גיליון1": [["סוג שירות", "שם ספק", "פירוט", "לינק"], ["צילום", "סטודיו לדוגמה", "סטילס ווידאו", "@studio.example"], ["עיצוב", "פרחים לדוגמה", "", ""]] }, files1[3].title);
  G.setSheet(VF1, { "אולמות": [["שם", "מחיר"], ["אולם א", "300"]] }, files1[4].title);
  G.setSheet(MAIN2, { "הוצאות ותשלומים": [["שירות", "ספק", "מחיר"], ["הפקה", "רבר", "10000"]] }, "תיק אירוע - זוג ישן שניים");
  G.setSheet(GF2, { "הערות": [["x"]], "גנט (צ'ק ליסט) עד האירוע": [["משימה", "סטטוס", "תאריך יעד", "הערות"], ["סגירת רב", "הושלמה", "01/01/2026", ""], ["הושבה", "לא התחילה", "01/01/2026", 'ע"י הזוג']] }, "גנט (צ'ק ליסט) עד האירוע - זוג ישן שניים");
  G.setSheet(EF3, { "גיליון1": [["שירות", "ספק", "מחיר"], ["אולם", "אולם פתוח", "5000"]] }, "טבלת הוצאות זוג פתוח");

  await ok("הצוות (לא מנהל) שומר drive_files בשמירה רגילה (לא GUARDED), והוא נטען לצוות", async () => {
    for (const [id, files] of [["D1", files1], ["D2", [{ kind: "gantt", url: url(GF2) }]], ["D3", [{ kind: "expenses", url: url(EF3) }]]] as const) {
      const r = await post({ action: "upsert", token: arad, table: "event_plans", row: { id, drive_files: JSON.stringify(files) } });
      assert.ok(r.ok, JSON.stringify(r));
    }
    const db = (await post({ action: "load", token: arad })).db;
    assert.equal(parseDriveFiles(db.event_plans.find((p: R) => p.id === "D1").drive_files).length, 5);
  });

  await ok("cron: גאנט מקובץ הגנט בדרייב (בלי תיק אירוע); תיק בלי לשונית גאנט → קובץ הגנט; קריאה בלבד", async () => {
    await cron();
    const g1 = parseGanttData((await q("select gantt from event_plans where id = 'D1'"))[0].gantt)!;
    assert.equal(g1.error, undefined, String(g1.error));
    assert.equal(g1.src, "drive");
    assert.equal(g1.tab, "גיליון1");
    assert.equal(g1.items.length, 6);
    assert.ok(g1.items.every((i) => i.status === "none"));
    assert.equal(g1.items[3].dueText, "שבוע לפני");
    const g2 = parseGanttData((await q("select gantt from event_plans where id = 'D2'"))[0].gantt)!;
    assert.equal(g2.error, undefined, String(g2.error));
    assert.equal(g2.src, "drive");
    assert.equal(g2.tab, "גנט (צ'ק ליסט) עד האירוע");
    assert.deepEqual(g2.items.map((i) => i.status), ["done", "todo"]);
    assert.equal((await q("select gantt from event_plans where id = 'D3'"))[0].gantt, null);
    assert.ok(G.sheetLog.length > 0 && G.sheetLog.every((x: R) => x.method === "GET"));
  });

  await ok("'רענן': קובץ גנט שנמחק = הודעה בעברית על קובץ הגנט, והמשימות הקודמות נשארות", async () => {
    G.setSheet(GF1, {}); // אין לשוניות
    const r0 = await gpost({ action: "gantt_refresh", token: arad, id: "D1" });
    assert.equal(r0.gantt.items.length, 6);
    await post({ action: "upsert", token: arad, table: "event_plans", row: { id: "D1", drive_files: JSON.stringify([{ kind: "gantt", url: url(fid("GoneGantt")) }, ...files1.slice(1)]) }, base: (await q("select * from event_plans where id='D1'"))[0] });
    const r = await gpost({ action: "gantt_refresh", token: arad, id: "D1" });
    assert.match(String(r.gantt.error), /קובץ הגנט מהדרייב/);
    assert.equal(r.gantt.items.length, 6);
    G.setSheet(GF1, { "גיליון1": OLD_GANTT });
    const base = (await q("select * from event_plans where id='D1'"))[0];
    assert.ok((await post({ action: "upsert", token: arad, table: "event_plans", row: { id: "D1", drive_files: JSON.stringify(files1) }, base })).ok);
  });

  const snap = async () => ({
    money: (await q("select money_items from leads where id = 'D1'"))[0].money_items,
    guests: await count("select count(*) c from guests where lead_id = 'D1'"),
    sup: (await q("select suppliers from event_plans where id = 'D1'"))[0].suppliers,
    files: (await q("select file_id, lead_id from import_files order by file_id")).map((r) => `${r.file_id}:${r.lead_id}`).join(","),
    d3: (await q("select money_items from leads where id = 'D3'"))[0].money_items,
  });

  await ok("סנכרון יומי (sync, אירועים סגורים): הוצאות / מוזמנים / ספקים נפרדים נכנסים לליד של האירוע; גאנט / אולמות רק קישור; ליד פתוח לא", async () => {
    await setCfg("events_import_auto", "sync");
    const before = G.sheetLog.length;
    await cron();
    const s = await snap();
    const money = JSON.parse(s.money);
    assert.deepEqual(money.map((m: R) => m.service), ["אולם", "צילום", "DJ"]);
    assert.ok(money.every((m: R) => m.show_client === false));
    assert.equal(s.guests, 2);
    const sup = JSON.parse(s.sup);
    assert.deepEqual(sup.map((x: R) => x.name).sort(), ["סטודיו לדוגמה", "פרחים לדוגמה"]);
    assert.ok(sup.every((x: R) => x.show_client === false));
    assert.equal(sup.find((x: R) => x.name === "סטודיו לדוגמה").link, "https://instagram.com/studio.example");
    for (const f of [EF1, GU1, SU1]) assert.ok(s.files.includes(`${f}:D1`), `${f} → D1 (${s.files})`);
    assert.ok(s.files.includes(`${MAIN2}:D2`), "תיק האירוע של D2 ממשיך כרגיל");
    for (const f of [GF1, VF1, GF2, EF3]) assert.ok(!s.files.includes(f), `${f} לא מיובא`);
    assert.equal(s.d3, null, "ליד פתוח: לא בסנכרון היומי");
    assert.equal(await count("select count(*) c from leads"), 3, "בלי לידים חדשים מקבצים נפרדים");
    const read = G.sheetLog.slice(before).map((x) => x.path).join("\n");
    assert.ok(!read.includes(EF3) && !read.includes(VF1), "קבצים שלא מיובאים לא נקראים");
    assert.ok(G.sheetLog.every((x: R) => x.method === "GET"));
  });

  await ok("הרצה חוזרת = אפס שינויים (מפתח לפי קובץ); ממלא רק ריק: ליד שכבר יש לו כסף לא נדרס", async () => {
    const s0 = await snap();
    await q("delete from app_config where key = 'events_sync_at'");
    await cron();
    assert.deepEqual(await snap(), s0);
    // ריצה מלאה (לא רק אירועים סגורים) מאפס, על ליד שכבר יש לו כסף: לא נדרס
    await q("update leads set money_items = $1 where id = 'D3'", [JSON.stringify([{ id: "x", service: "קיים", price: 1 }])]);
    let r = await gpost({ action: "gcal_events_import", token: gal, dry: false, confirm: true, restart: true });
    for (let i = 0; i < 5 && r.ok && !r.done; i++) r = await gpost({ action: "gcal_events_import", token: gal, dry: false, confirm: true });
    assert.ok(r.ok && r.done, JSON.stringify(r));
    assert.equal(JSON.parse((await q("select money_items from leads where id = 'D3'"))[0].money_items)[0].service, "קיים");
    assert.ok((await snap()).files.includes(`${EF3}:D3`));
    assert.deepEqual({ ...(await snap()), files: "", d3: "" }, { ...s0, files: "", d3: "" });
  });

  await ok("ביטול חבילה: מה שיובא מהקבצים הנפרדים חוזר (כסף, מוזמנים, ספקים) והקבצים נפתחים לייבוא חוזר", async () => {
    const first = "imp_drive1";
    const u = await gpost({ action: "gcal_events_import_undo", token: gal, confirm: true, batch: first });
    assert.ok(u.ok, JSON.stringify(u));
    const s = await snap();
    assert.ok(s.money === null || s.money === "" || JSON.parse(s.money).length === 0, String(s.money));
    assert.equal(s.guests, 0);
    for (const f of [EF1, GU1, SU1]) assert.ok(!s.files.includes(f));
  });

  /* ───────── 4. פרטיות ───────── */
  await ok("פרטיות: drive_files לעולם לא בדף הזוג (Code.gs + portal.ts), גם כשהכל דלוק; לא ב-VIEW_PLAN_COLS; לא GUARDED", () => {
    const ctx: Record<string, unknown> = {};
    vm.createContext(ctx);
    vm.runInContext(CODE, ctx);
    const ALL = JSON.stringify({ status: true, tasks: true, guests: true, timeline: true, payments: true, suppliers: true, details: true, producer: true });
    const lead = { id: "p1", name: "זוג", status: "won", event_type: "חתונה", event_date: "2027-03-01", phone: "0", source: "x", created_at: "x" } as unknown as Lead;
    const gantt = JSON.stringify({ at: "x", src: "drive", url: "https://docs.google.com/spreadsheets/d/CANARY-GANTT-URL", tab: "CANARY-TAB", items: parseGantt(OLD_GANTT) });
    const plan = { id: "p1", portal_sections: ALL, gantt, drive_files: JSON.stringify([{ kind: "expenses", url: "https://docs.google.com/spreadsheets/d/CANARY-DRIVE-FILE", title: "CANARY-TITLE" }]) } as EventPlan;
    const settings = [{ id: "main", business_name: "עסק", vat_rate: 18 }];
    const ts = JSON.parse(JSON.stringify(clientView({ lead, plan, db: { payments: [], docs: [], settings, members: [] } as unknown as DB })));
    const gs = JSON.parse(JSON.stringify((ctx.clientView_ as (...a: unknown[]) => unknown)(lead, plan, [], [], settings, [], [])));
    assert.deepEqual(gs, ts, "Code.gs = portal.ts");
    const f = JSON.stringify(ts);
    assert.ok(!f.includes("CANARY") && !f.includes("drive_files") && !f.includes("docs.google.com"), f);
    // משימות הזוג מהגאנט הישן: בלי סטטוס (none) ועם המועד כטקסט
    assert.deepEqual(ts.tasks.gantt, [
      { title: "פגישת טעימות", status: "none", due: "2026-04-12" },
      { title: "בחירת שמלה", status: "none", due: "2026-04-26" },
    ]);
    const withText = clientGantt(JSON.stringify({ items: [{ title: "תיק אישי", status: "none", dueText: "  שבוע   לפני ", couple: true }] }));
    assert.deepEqual(withText, [{ title: "תיק אישי", status: "none", dueText: "שבוע לפני" }]);
    assert.deepEqual(JSON.parse(JSON.stringify((ctx.clientGantt_ as (r: string) => unknown)(JSON.stringify({ items: [{ title: "תיק אישי", status: "none", dueText: "  שבוע   לפני ", couple: true }] })))), withText);
    const access = readFileSync(new URL("../src/lib/server/access.ts", import.meta.url), "utf8");
    const VIEW_PLAN_COLS = JSON.parse(access.match(/export const VIEW_PLAN_COLS = (\[[^\]]*\]);/)![1]) as string[];
    assert.ok(!VIEW_PLAN_COLS.includes("drive_files"));
    assert.ok(!/const GUARDED = \[[^\]]*drive_files/.test(access) && !/var GUARDED = \[[^\]]*drive_files/.test(CODE));
    assert.ok(/\["drive_files", "קבצים נוספים מהדרייב"\]/.test(CODE));
    assert.ok(/"drive_files"(, "gantt_rows")?\]/.test(access.match(/event_plans: \[[^\]]*\]/)![0]));
    const edge = readFileSync(new URL("../supabase/functions/rever-api/code.ts", import.meta.url), "utf8");
    assert.ok(edge.includes("קבצים נוספים מהדרייב"), "npm run edge");
  });

  await ok("פרטיות דרך השרת (Code.gs ב-edge): דף הזוג עם קוד לא מחזיר drive_files", async () => {
    await q("update event_plans set portal_enabled = true, portal_token = $1, portal_code = '135792', portal_code_ver = 0, portal_sections = $2 where id = 'D1'", ["tok_drivefiles_test_0000000000", JSON.stringify({ status: true, tasks: true, suppliers: true, payments: true, details: true })]);
    const s = await post({ action: "portal_login", portal_token: "tok_drivefiles_test_0000000000", code: "135792" });
    assert.ok(s.session, JSON.stringify(s).slice(0, 300));
    const v = await post({ action: "portal_view", session: s.session });
    assert.ok(v.view && v.view.tasks, JSON.stringify(v).slice(0, 300));
    const f = JSON.stringify(v);
    assert.ok(!f.includes(GF1) && !f.includes(EF1) && !f.includes("drive_files") && !f.includes("השוואת אולמות"), f.slice(0, 400));
  });

  console.log(`\n✓ ${n} בדיקות קבצים מהדרייב`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
