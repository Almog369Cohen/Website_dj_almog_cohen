/**
 * "📥 ייבוא אירועים סגורים": גיליון סינתטי, Google מדומה, Postgres אמיתי (pglite).
 * - זיהוי עמודות לפי כותרות שונות / לפי ערכים; עמודה לא מוכרת → הערות פנימיות (sheet_notes)
 * - אירוע קיים: רק שדות ריקים; תאריך שונה = הצעה. חדש: אירוע (won) עם משימות מהתבנית, בלי event_plans.
 *   ליד שלא נסגר: "להפוך לאירוע" רק בסימון. לבדיקה (כפול / תאריך / לא חד-משמעי): לא מיובא
 * - כסף רק במצב מנהל; ביטול לא דורס עריכה מאוחרת; אפס כתיבה לגוגל; מנהל בלבד; TS = Code.gs
 */
process.env.TZ = "Asia/Jerusalem";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { detectMapping, planClosedEvents } from "../supabase/functions/_shared/closedEvents.ts";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal } from "../supabase/functions/rever-gcal/gcal.ts";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const SHEET = "1SynthEventsSynthEventsSynthEvents000001";
const LINK = `https://docs.google.com/spreadsheets/d/${SHEET}/edit#gid=555`;
const ROWS = [
  ["אירועים סגורים"],
  ["שם הזוג", "נייד", "מייל", "תאריך האירוע", "סוג", "אולם", "מוזמנים", "מפיקה", "מחיר", "שכר הפקה", "תיק", "הערות", "צבע אהוב"],
  ["דנה ויובל", "052-777-1234", "dana@example.com", "15/05/2026", "חתונה", "אולם חדש", "300", "גל", "₪90,000", "8000", "https://drive.example/d1", "VIP", "כחול"], // קיים (won): רק ריקים
  ["רון ומאיה", "050-333-4444", "", "1/9/2026", "חתונה", "", "", "", "", "", "", "", ""], // קיים, תאריך אחר → הצעה
  ["שירה ועומר", "054-111-2222", "s@example.com", "10.10.27", "בר מצווה", "גן אירועים", "150", "ארד", "50000", "", "", "שתי חופות", ""], // חדש
  ["נועה ואיתי", "", "", "20/10/2026", "", "", "", "", "", "", "", "", ""], // ליד פתוח לפי שם → להפוך לאירוע
  ["כפול", "058-123-0000", "", "01/11/2026", "", "", "", "", "", "", "", "", ""],
  ["כפול שוב", "058-123-0000", "", "02/11/2026", "", "", "", "", "", "", "", "", ""], // אותו טלפון פעמיים → לבדיקה
  ["תאריך שבור", "053-999-8888", "", "לא ידוע", "", "", "", "", "", "", "", "", ""], // לבדיקה
  ["", "", "", "", "", "", "", "", "", "", "", "", ""],
];

(async () => {
  await ok("זיהוי עמודות: כותרות שונות (נייד / מפיקה / תיק / שכר הפקה); 'תאריך פנייה' לא נבחר; לא מוכר → הערות; בלי כותרות = לפי הערכים; מיפוי שמור גובר", () => {
    const m = detectMapping(ROWS);
    assert.equal(m.header, 1);
    assert.deepEqual(m.columns.map((c) => c.field), ["name", "phone", "email", "event_date", "event_type", "venue", "guests", "assigned_to", "price", "fee", "event_file_url", "sheet_notes", "sheet_notes"]);
    assert.equal(detectMapping([["תאריך פנייה", "שם", "תאריך חתונה"], ["1/1/2026", "x", "2/2/2027"]]).columns.map((c) => c.field).join(), "sheet_notes,name,event_date");
    assert.deepEqual(detectMapping([["דנה ויובל", "15/05/2026", "052-777-1234"], ["רון ומאיה", "1.9.26", "0503334444"]]).columns.map((c) => c.field), ["name", "event_date", "phone"]);
    const saved = detectMapping(ROWS, { "צבע אהוב": "ignore", "אולם": "sheet_notes" });
    assert.deepEqual([saved.columns[12].field, saved.columns[12].auto, saved.columns[5].field], ["ignore", false, "sheet_notes"]);
  });

  const leads = [
    { id: "L1", name: "דנה ויובל כהן", phone: "0527771234", status: "won", venue: "אולם ישן", event_date: "2026-05-15" },
    { id: "L2", name: "רון ומאיה", phone: "050-3334444", status: "won", event_date: "2026-08-30" },
    { id: "L4", name: "נועה ואיתי", phone: "0500000004", status: "new" },
  ];
  const members = [{ id: "gal", name: "גל" }, { id: "arad", name: "ארד" }];
  await ok("תוכנית: קיים = רק ריקים (מקום קיים לא נדרס); תאריך שונה = הצעה; חדש; להפוך לאירוע; כפול / תאריך שבור = לבדיקה; עמודה לא מוכרת בהערות", () => {
    const p = planClosedEvents(ROWS, detectMapping(ROWS), leads, members, { admin: true });
    const by = Object.fromEntries(p.rows.map((r) => [r.name, r]));
    assert.deepEqual([by["דנה ויובל"].status, by["דנה ויובל"].lead_id], ["link", "L1"]);
    assert.equal(by["דנה ויובל"].values.venue, undefined, "מקום קיים לא נדרס");
    assert.deepEqual([by["דנה ויובל"].values.email, by["דנה ויובל"].values.guests, by["דנה ויובל"].values.assigned_to, by["דנה ויובל"].values.price, by["דנה ויובל"].values.fee_value], ["dana@example.com", 300, "gal", 90000, 8000]);
    assert.match(String(by["דנה ויובל"].values.sheet_notes), /הערות: VIP\nצבע אהוב: כחול/);
    assert.deepEqual(by["רון ומאיה"].date, { current: "2026-08-30", proposed: "2026-09-01" });
    assert.equal(by["רון ומאיה"].values.event_date, undefined, "תאריך שונה רק כהצעה");
    assert.deepEqual([by["שירה ועומר"].status, by["שירה ועומר"].values.event_type, by["שירה ועומר"].values.assigned_to, by["שירה ועומר"].values.event_date], ["new", "בר מצווה", "arad", "2027-10-10"]);
    assert.deepEqual([by["נועה ואיתי"].status, by["נועה ואיתי"].lead_id], ["convert", "L4"]);
    assert.deepEqual([by["כפול"].status, by["כפול"].reason, by["כפול שוב"].reason, by["תאריך שבור"].reason], ["review", "duplicate", "duplicate", "bad_date"]);
    assert.deepEqual(p.counts, { link: 2, new: 1, convert: 1, review: 3, skipped: 0, over_limit: 0, money_skipped: 0 });
  });

  await ok("כסף רק במצב מנהל: בלעדיו מחיר ושכר הפקה לא נכנסים, ומסומן שדילגנו", () => {
    const p = planClosedEvents(ROWS, detectMapping(ROWS), leads, members, { admin: false });
    const r = p.rows.find((x) => x.name === "דנה ויובל")!;
    assert.deepEqual([r.values.price, r.values.fee_value, r.money_skipped], [undefined, undefined, ["מחיר (מנהל)", "שכר הפקה (מנהל)"]]);
    assert.equal(p.counts.money_skipped, 2);
  });

  // ── שרת ──
  const pg = await freshPg();
  const G = makeGoogleMock();
  const errors: unknown[] = [];
  const api = makeHandler(pgSupabase(pg), CODE, (e) => errors.push(e));
  const gcal = makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "cron-x", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, log: (e) => errors.push(e), sleep: async () => {} });
  const post = async (body: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  const galId = (await q("select id from members limit 1"))[0].id;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
  for (const l of leads) assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { event_type: "חתונה", source: "x", created_at: "2026-01-01T00:00:00Z", ...l } })).ok, l.id);
  const url = new URL((await gpost({ action: "gcal_connect", token: gal })).url);
  await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: url.searchParams.get("state")! }), { method: "GET" }));
  G.setSheet(SHEET, { "סגורים": ROWS });
  G.setGid(SHEET, "סגורים", 555);
  const nonGet = () => G.log.filter((l) => l.method !== "GET").length + G.sheetLog.filter((l) => l.method !== "GET").length;
  const lead = async (id: string) => (await q("select *, event_date::text d from leads where id = $1", [id]))[0];

  let check: R;
  await ok("בדיקה בשרת: מנהל בלבד; מיפוי + שורות; בלי מצב מנהל = בלי כסף; לא כותב", async () => {
    assert.match((await gpost({ action: "closed_events_check", token: arad, link: LINK })).error, /רק מנהלים/);
    check = await gpost({ action: "closed_events_check", token: gal, link: LINK });
    assert.ok(check.ok && check.dry && check.admin_mode === false, JSON.stringify(check).slice(0, 300));
    assert.equal(check.columns.length, 13);
    assert.deepEqual(check.counts, { link: 2, new: 1, convert: 1, review: 3, skipped: 0, over_limit: 0, money_skipped: 2 });
    assert.equal((await q("select count(*)::int c from leads"))[0].c, 3);
  });

  await ok("מיפוי במסך: שינוי עמודה נשמר ב-app_config ומשפיע על הבדיקה הבאה", async () => {
    const c2 = await gpost({ action: "closed_events_check", token: gal, link: LINK, mapping: { "צבע אהוב": "ignore" } });
    assert.equal(c2.columns[12].field, "ignore");
    assert.equal(JSON.parse((await q("select value from app_config where key = 'closed_events_map'"))[0].value)["צבע אהוב"], "ignore");
    check = await gpost({ action: "closed_events_check", token: gal, link: LINK });
    assert.equal(check.columns[12].field, "ignore");
  });

  await ok("אישור (מצב מנהל): רק המסומנים, טרנזקציה אחת; קיים = רק ריקים; חדש = אירוע עם משימות, בלי event_plans; להפוך לאירוע רק כשסומן; לבדיקה לא מיובא; אפס כתיבה לגוגל", async () => {
    const am = (await post({ action: "admin_mode_unlock", token: gal, pin: "111111" })).am;
    const c = await gpost({ action: "closed_events_check", token: gal, am, link: LINK });
    assert.equal(c.admin_mode, true);
    const before = nonGet();
    const pick = c.rows.filter((r: R) => r.status === "link" || r.status === "new" || r.status === "review").map((r: R) => ({ row: r.row, lead_id: r.lead_id, sig: r.sig, take_date: r.name === "רון ומאיה" }));
    const r = await gpost({ action: "closed_events_confirm", token: gal, am, confirm: true, items: pick });
    assert.deepEqual([r.ok, r.created, r.linked, r.converted], [true, 1, 2, 0], JSON.stringify(r));
    const l1 = await lead("L1");
    assert.deepEqual([l1.venue, l1.email, l1.guests, l1.assigned_to, Number(l1.price), Number(l1.fee_value), l1.event_file_url], ["אולם ישן", "dana@example.com", 300, galId === "gal" ? "gal" : l1.assigned_to, 90000, 8000, "https://drive.example/d1"]);
    assert.match(l1.sheet_notes, /VIP/);
    assert.equal((await lead("L2")).d, "2026-09-01", "תאריך שסומן");
    const nw = (await q("select * from leads where source = 'גיליון אירועים סגורים'"))[0];
    assert.ok(nw && nw.status === "won" && nw.name === "שירה ועומר" && nw.event_type === "בר מצווה" && nw.assigned_to === "arad");
    assert.ok((await q("select count(*)::int c from tasks where lead_id = $1", [nw.id]))[0].c > 0, "הטריגר יצר משימות");
    assert.equal((await q("select count(*)::int c from event_plans where id = $1", [nw.id]))[0].c, 0, "בלי event_plans: דף הזוג כבוי");
    assert.equal((await lead("L4")).status, "new", "להפוך לאירוע: רק בסימון");
    assert.equal((await q("select count(*)::int c from leads where phone in ('058-123-0000','053-999-8888')"))[0].c, 0, "לבדיקה: לא מיובא");
    assert.ok((await q("select text from activities where lead_id = 'L1'")).some((a) => /ייבוא אירועים סגורים: הושלמו פרטים/.test(a.text)));
    assert.equal(nonGet(), before);
  });

  await ok("הגנה מדריסה: שדה שהתמלא בין הבדיקה לאישור = כל החבילה נעצרת, לא נכתב כלום", async () => {
    const c = await gpost({ action: "closed_events_check", token: gal, link: LINK });
    const conv = c.rows.find((r: R) => r.status === "convert");
    const l4 = await lead("L4");
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { id: "L4", name: l4.name, phone: l4.phone, status: "new", event_type: "חתונה", source: "x", created_at: "2026-01-01T00:00:00Z", event_date: "2026-12-31" }, base: { ...l4, event_date: null } })).ok);
    const r = await gpost({ action: "closed_events_confirm", token: gal, confirm: true, items: [{ row: conv.row, lead_id: "L4", sig: conv.sig }] });
    assert.match(r.error, /עדכן אירוע מהרשימה/);
    assert.equal(r.changed, 1);
    assert.deepEqual([(await lead("L4")).status, (await lead("L4")).d], ["new", "2026-12-31"]);
    // עכשיו (בלי התאריך, שכבר קיים): להפוך לאירוע עובד
    const c2 = await gpost({ action: "closed_events_check", token: gal, link: LINK });
    const conv2 = c2.rows.find((x: R) => x.status === "convert");
    assert.ok(conv2.date, "התאריך שבליד שונה מהגיליון: רק הצעה");
    const r2 = await gpost({ action: "closed_events_confirm", token: gal, confirm: true, items: [{ row: conv2.row, lead_id: "L4", sig: conv2.sig }] });
    assert.deepEqual([r2.converted], [1], JSON.stringify(r2));
    assert.deepEqual([(await lead("L4")).status, (await lead("L4")).d], ["won", "2026-12-31"]);
  });

  await ok("ביטול החבילה האחרונה: מחזיר מה שלא נערך מאז; לא דורס עריכה מאוחרת", async () => {
    const l4 = await lead("L4");
    // עריכה מאוחרת של L4: הביטול לא נוגע בו
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { id: "L4", name: "נועה ואיתי (ערוך)", phone: l4.phone, status: "won", event_type: "חתונה", source: "x", created_at: "2026-01-01T00:00:00Z", event_date: "2026-12-31" }, base: { ...l4, event_date: "2026-12-31" } })).ok);
    assert.match((await gpost({ action: "closed_events_undo", token: gal })).error, /אישור מפורש/);
    const u = await gpost({ action: "closed_events_undo", token: gal, confirm: true });
    assert.deepEqual([u.restored, u.kept], [0, 1]);
    assert.equal((await lead("L4")).status, "won");
    assert.match((await gpost({ action: "closed_events_undo", token: gal, confirm: true })).error, /אין מה לבטל/);
  });

  await ok("ביטול רגיל: אירוע שנוצר ולא נערך → לנמחקו לאחרונה; שדות שמולאו חוזרים לריק", async () => {
    // ייבוא חדש של שורה אחת (חדש) ואז ביטול
    G.setSheet(SHEET, { "סגורים": [ROWS[1], ["זוג לביטול", "052-000-1111", "u@example.com", "05/05/2027", "חתונה", "", "", "", "", "", "", "", ""]] });
    const c = await gpost({ action: "closed_events_check", token: gal, link: LINK });
    const r = await gpost({ action: "closed_events_confirm", token: gal, confirm: true, items: c.rows.map((x: R) => ({ row: x.row, lead_id: x.lead_id, sig: x.sig })) });
    assert.equal(r.created, 1);
    const id = (await q("select id from leads where name = 'זוג לביטול'"))[0].id;
    const u = await gpost({ action: "closed_events_undo", token: gal, confirm: true });
    assert.deepEqual([u.restored, u.kept], [1, 0]);
    assert.ok((await lead(id)).deleted_at, "לנמחקו לאחרונה");
  });

  await ok("ליד פתוח → אירוע (כמו wonPatch): השלב, מצב הטיפול והפולואפ מתאפסים; ביטול מחזיר אותם בדיוק", async () => {
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { id: "L5", name: "ליד עם פולואפ", phone: "052-555-6666", status: "quote", handling_status: "פולואפ", next_followup: "2027-01-20", followup_note: "להתקשר", event_type: "חתונה", source: "x", created_at: "2026-01-01T00:00:00Z" } })).ok);
    G.setSheet(SHEET, { "סגורים": [ROWS[1], ["ליד עם פולואפ", "052-555-6666", "", "12/12/2027", "חתונה", "", "", "", "", "", "", "", ""]] });
    const c = await gpost({ action: "closed_events_check", token: gal, link: LINK });
    const conv = c.rows.find((r: R) => r.lead_id === "L5");
    assert.equal(conv.status, "convert");
    const r = await gpost({ action: "closed_events_confirm", token: gal, confirm: true, items: [{ row: conv.row, lead_id: "L5", sig: conv.sig }] });
    assert.equal(r.converted, 1, JSON.stringify(r));
    const q5 = async () => (await q("select status, handling_status, left(next_followup::text, 10) nf, followup_note, event_date::text d from leads where id = 'L5'"))[0];
    assert.deepEqual(await q5(), { status: "won", handling_status: "אירוע נסגר", nf: null, followup_note: null, d: "2027-12-12" });
    assert.ok((await q("select count(*)::int c from tasks where lead_id = 'L5'"))[0].c > 0, "משימות מהתבנית");
    const u = await gpost({ action: "closed_events_undo", token: gal, confirm: true });
    assert.deepEqual([u.restored, u.kept], [1, 0]);
    assert.deepEqual(await q5(), { status: "quote", handling_status: "פולואפ", nf: "2027-01-20", followup_note: "להתקשר", d: null });
  });

  await ok("מקור אחד: wonPatch ב-_shared; leads.ts רק עוטף; השרת והדמו בלי עותק משלהם", async () => {
    const { wonPatch: app } = await import("../src/lib/leads");
    const { wonPatch: shared, wonPatchDb } = await import("../supabase/functions/_shared/wonPatch");
    const i = { date: "2027-05-05", owner: "gal", guests: "120", fee: { fee_type: "fixed" as const, fee_value: 5000 }, adminOn: true };
    assert.deepEqual(app(i), shared(i));
    assert.deepEqual(wonPatchDb({}), { status: "won", handling_status: "אירוע נסגר", event_date: null, assigned_to: null, next_followup: null, followup_note: null, pending_message: null });
    const src = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
    assert.match(src("../src/lib/leads.ts"), /return sharedWonPatch\(i\)/);
    for (const f of ["../supabase/functions/rever-gcal/closedEvents.ts", "../supabase/functions/_shared/closedEvents.ts", "../src/components/ClosedEvents.tsx"]) {
      assert.doesNotMatch(src(f), /wonFields|handling_status: H_WON/, f);
    }
  });

  await ok("TS = Code.gs: sheet_notes ברשימה הסגורה של שני המימושים, אותה הגבלת אורך; שגיאות בעברית; אפס כתיבה לגוגל", async () => {
    const access = readFileSync(new URL("../src/lib/server/access.ts", import.meta.url), "utf8");
    assert.match(CODE, /\["sheet_notes", "הערות מגיליון האירועים \(פנימי\)"\]/);
    assert.match(access, /"fee_show_client", "sheet_notes"[,\]]/);
    assert.match(CODE, /sheet_notes: 2000 \}/);
    assert.match(access, /sheet_notes: 2000 \}/);
    G.denySheets(true);
    assert.equal((await gpost({ action: "closed_events_check", token: gal, link: LINK })).error, "אין גישה לגיליון: צריך לשתף אותו עם חשבון הגוגל שמחובר ליומן");
    G.denySheets(false);
    assert.equal(nonGet(), 0);
    assert.deepEqual(errors.filter((e) => !/ReadOnly/.test(String(e))), []);
  });

  await ok("ליאל 14.12: אירוע שכבר התקיים ואין לו כרטיס לא נוצר; עתידי נוצר", () => {
    const rows = [["שם הזוג", "טלפון", "תאריך האירוע"], ["דנה ויובל", "0501111111", "01/03/2026"], ["נוי ועידו", "0502222222", "01/03/2027"]];
    const plan = planClosedEvents(rows, detectMapping(rows), [], [], { admin: true, today: "2026-12-16" });
    assert.deepEqual(plan.rows.filter((r) => r.status === "new").map((r) => r.name), ["נוי ועידו"]);
    assert.equal((plan.counts as { past?: number }).past, 1);
  });
  console.log(`\n${n} בדיקות ייבוא אירועים סגורים עברו ✓`);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
