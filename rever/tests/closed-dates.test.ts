/**
 * "📅 תאריכים מאירועים סגורים" (סעיף 24): נתונים סינתטיים בלבד, Google מדומה, Postgres אמיתי (pglite).
 * - זיהוי עמודות (כותרות שונות / בלי כותרות), תאריכים dd/mm/yyyy, dd.mm.yy, מספר סידורי; טלפונים +972 / 05x
 * - התאמה: טלפון ואז שם מלא; שם כפול / בלי התאמה / סתירה = לבדיקה ידנית, בלי הצעה
 * - בשרת: לשונית לפי gid, ניסיון בלי כתיבה, אישור רק למסומנים ורק אם התאריך לא השתנה מאז, ביטול שלא דורס עריכה
 * - אף פעם לא כותבים לגיליון (אפס קריאות שאינן GET), ולא נשמר ממנו כלום מלבד הקישור
 */
process.env.TZ = "Asia/Jerusalem";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { detectColumns, nameKey, parseSheetLink, planClosedDates } from "../supabase/functions/_shared/closedDates.ts";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal } from "../supabase/functions/rever-gcal/gcal.ts";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const SHEET = "1SynthClosedSynthClosedSynthClosed000001";
const LINK = `https://docs.google.com/spreadsheets/d/${SHEET}/edit#gid=777`;
// 45000 = 2023-03-15 (מספר סידורי של Sheets / Excel)
const ROWS = [
  ["אירועים סגורים 2026"],
  ["שם הזוג", "טלפון נייד", "אולם", "תאריך האירוע", "הערות"],
  ["דנה ויובל", "+972 52-777-1234", "אולם א", "15/05/2026", ""], // לפי טלפון; שם בגיליון שונה מעט מהליד
  ["משפחת לוי", "", "גן ב", "20.06.26", ""], // לפי שם
  ["שירה ועומר", "054-111-2222", "", "45000", ""], // מספר סידורי; תאריך זהה לנוכחי → אין הצעה
  ["רון ומאיה", "050-333-4444", "", "1/9/2026", ""], // לליד יש תאריך אחר: הצעה שליאל מסמן ידנית
  ["נועה ואיתי", "", "", "10/10/2026", ""], // שם כפול (שני לידים) → לבדיקה ידנית
  ["זוג לא קיים", "058-999-0000", "", "11/11/2026", ""], // בלי התאמה
  ["דנה ויובל", "0527771234", "", "16/05/2026", ""], // אותו זוג עם תאריך אחר → סתירה
  ["תום וגל", "053-555-6666", "", "לא ידוע", ""], // תאריך לא מזוהה
  ["", "", "", "", ""],
];
const LEADS = [
  { id: "L1", name: "דנה ויובל כהן", phone: "052-777-1234", status: "won" },
  { id: "L2", name: "לוי משפחת", phone: "0500000002", status: "won" },
  { id: "L3", name: "שירה ועומר", phone: "0541112222", status: "won", event_date: "2023-03-15" },
  { id: "L4", name: "רון ומאיה", phone: "050-3334444", status: "won", event_date: "2026-08-30" },
  { id: "L5", name: "נועה ואיתי", phone: "0500000005", status: "won" },
  { id: "L6", name: "איתי ונועה", phone: "0500000006", status: "won" },
  { id: "L7", name: "זוג בארכיון", phone: "058-999-0000", status: "won", archived_at: "2026-01-01" },
  { id: "L8", name: "ליד פתוח", phone: "053-555-6666", status: "new" },
];

(async () => {
  await ok("קישור: מזהה + gid; מזהה לבד; לא גיליון = null", () => {
    assert.deepEqual(parseSheetLink(LINK), { id: SHEET, gid: 777 });
    assert.deepEqual(parseSheetLink(SHEET), { id: SHEET, gid: null });
    assert.equal(parseSheetLink("https://example.com/x"), null);
  });

  await ok("עמודות: כותרת בשורה 2 (שם הזוג / טלפון נייד / תאריך האירוע); 'תאריך פנייה' לא נבחר כשיש 'תאריך האירוע'; בלי כותרות = לפי הערכים", () => {
    const c = detectColumns(ROWS)!;
    assert.deepEqual([c.header, c.name, c.phone, c.date], [1, 0, 1, 3]);
    const c2 = detectColumns([["תאריך פנייה", "שם", "תאריך חתונה"], ["01/01/2026", "x y", "02/02/2027"]])!;
    assert.equal(c2.date, 2);
    const c3 = detectColumns([["דנה ויובל", "15/05/2026", "052-777-1234"], ["רון ומאיה", "1.9.26", "0503334444"], ["משה", "2/2/2027", "0541112222"]])!;
    assert.deepEqual([c3.header, c3.date, c3.phone, c3.name], [-1, 1, 2, 0]);
    assert.equal(detectColumns([["שם", "הערות"], ["x", "y"]]), null, "בלי עמודת תאריך");
    assert.equal(nameKey("יובל ודנה"), nameKey("דנה ויובל"));
  });

  await ok("תוכנית: הצעות רק כשהתאריך חדש / שונה; טלפון +972 ו-05x; שם כפול / בלי התאמה / סתירה / תאריך לא מזוהה = לבדיקה ידנית; ארכיון ולא-סגור לא נכנסים", () => {
    const p = planClosedDates(ROWS, LEADS);
    // דנה ויובל: שתי שורות עם תאריכים שונים → סתירה, בלי הצעה
    assert.deepEqual(p.proposals.map((x) => [x.lead_id, x.current, x.proposed]), [["L2", null, "2026-06-20"], ["L4", "2026-08-30", "2026-09-01"]]);
    assert.equal(p.same, 1, "שירה ועומר: מספר סידורי = התאריך הנוכחי");
    assert.equal(p.ambiguous_count, 2, "שם כפול + סתירה");
    assert.equal(p.unmatched_count, 1, "זוג לא קיים (הליד בארכיון לא נחשב)");
    assert.equal(p.bad_date, 1);
    assert.deepEqual(p.review.map((r) => r.reason).sort(), ["ambiguous", "bad_date", "conflict", "conflict", "unmatched"]);
    assert.ok(p.review.every((r) => Object.keys(r).join() === "row,reason"), "רק מספר שורה וסיבה");
    // בלי השורה הסותרת: דנה ויובל מותאמת לפי טלפון (+972), גם כשהשם בגיליון שונה
    const p2 = planClosedDates(ROWS.filter((r) => r[3] !== "16/05/2026"), LEADS);
    assert.deepEqual(p2.proposals.find((x) => x.lead_id === "L1"), { lead_id: "L1", name: "דנה ויובל כהן", current: null, proposed: "2026-05-15", row: 3 });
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
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
  for (const l of LEADS) assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { event_type: "חתונה", source: "x", created_at: "2026-01-01T00:00:00Z", ...l } })).ok, l.id);
  const url = new URL((await gpost({ action: "gcal_connect", token: gal })).url);
  await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: url.searchParams.get("state")! }), { method: "GET" }));
  G.setSheet(SHEET, { "לשונית אחרת": [["תאריך", "שם"], ["01/01/2030", "דנה ויובל"]], "סגורים": ROWS });
  G.setGid(SHEET, "סגורים", 777);
  const date = async (id: string) => (await q("select event_date::text d from leads where id = $1", [id]))[0].d as string | null;

  let check: R;
  await ok("בדיקה בשרת: רק מנהל; הלשונית לפי gid; ניסיון בלי כתיבה (אפס קריאות שאינן GET); הקישור נשמר, שום דבר מהגיליון לא", async () => {
    assert.match((await gpost({ action: "closed_dates_check", token: arad, link: LINK })).error, /רק מנהלים/);
    const before = G.sheetLog.length;
    check = await gpost({ action: "closed_dates_check", token: gal, link: LINK });
    assert.ok(check.ok && check.dry, JSON.stringify(check));
    assert.deepEqual(check.columns, { date: "תאריך האירוע", phone: "טלפון נייד", name: "שם הזוג" });
    assert.deepEqual(check.proposals.map((x: R) => x.lead_id), ["L2", "L4"]);
    assert.deepEqual([check.unmatched_count, check.ambiguous_count, check.bad_date, check.same], [1, 2, 1, 1]);
    assert.ok(G.sheetLog.slice(before).every((l) => l.method === "GET"));
    assert.ok(G.sheetLog.slice(before).some((l) => l.path.includes("סגורים")) && !G.sheetLog.slice(before).some((l) => l.path.includes("לשונית אחרת")), "רק הלשונית מה-gid");
    assert.deepEqual([await date("L2"), await date("L4")], [null, "2026-08-30"], "ניסיון לא כותב");
    const cfg = await q("select key, value from app_config where key like 'closed%'");
    assert.deepEqual(cfg.map((c) => c.key), ["closed_events_sheet"]);
    assert.equal(cfg[0].value, LINK);
    assert.ok(!JSON.stringify(await q("select value from app_config")).includes("זוג לא קיים"), "שום ערך מהגיליון לא נשמר");
  });

  await ok("שגיאות בעברית: אין גישה / לא נמצא / לשונית לא קיימת / קישור לא תקין", async () => {
    G.denySheets(true);
    assert.equal((await gpost({ action: "closed_dates_check", token: gal, link: LINK })).error, "אין גישה לגיליון: צריך לשתף אותו עם חשבון הגוגל שמחובר ליומן");
    G.denySheets(false);
    assert.equal((await gpost({ action: "closed_dates_check", token: gal, link: "https://docs.google.com/spreadsheets/d/1NoSuchSheetNoSuchSheetNoSuch/edit" })).error, "הגיליון לא נמצא. בדקו את הקישור");
    assert.equal((await gpost({ action: "closed_dates_check", token: gal, link: LINK.replace("777", "5") })).error, "הלשונית מהקישור לא נמצאה בגיליון");
    assert.match((await gpost({ action: "closed_dates_check", token: gal, link: "שלום" })).error, /לא נראה כמו גיליון/);
    assert.equal((await q("select value from app_config where key = 'closed_events_sheet'"))[0].value, LINK, "קישור שנכשל לא נשמר");
  });

  await ok("אישור: רק המסומנים, רק אם התאריך לא השתנה מאז ההצעה; היסטוריה לכל ליד; אפס כתיבות לגיליון", async () => {
    assert.match((await gpost({ action: "closed_dates_confirm", token: gal, items: [] })).error, /אישור מפורש/);
    // בינתיים מישהו קבע ל-L4 תאריך אחר: לא נדרס
    const l4 = (await q("select * from leads where id = 'L4'"))[0];
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { id: "L4", name: l4.name, status: "won", event_type: "חתונה", source: "x", created_at: "2026-01-01T00:00:00Z", phone: l4.phone, event_date: "2026-10-01" }, base: { ...l4, event_date: "2026-08-30" } })).ok);
    const before = G.sheetLog.length;
    const r = await gpost({ action: "closed_dates_confirm", token: gal, confirm: true, items: check.proposals.map((x: R) => ({ lead_id: x.lead_id, current: x.current })) });
    assert.deepEqual([r.ok, r.updated, r.skipped_changed], [true, 1, 1], JSON.stringify(r));
    assert.deepEqual([await date("L2"), await date("L4")], ["2026-06-20", "2026-10-01"]);
    assert.ok((await q("select text from activities where lead_id = 'L2'")).some((a) => /עודכן מהגיליון של האירועים הסגורים: ריק → 2026-06-20/.test(a.text)));
    assert.ok(G.sheetLog.slice(before).every((l) => l.method === "GET"));
    // ליד שלא סומן לא נכתב גם אם יש לו הצעה
    const c2 = await gpost({ action: "closed_dates_check", token: gal, link: LINK });
    assert.deepEqual(c2.proposals.map((x: R) => [x.lead_id, x.current, x.proposed]), [["L4", "2026-10-01", "2026-09-01"]]);
    assert.equal(c2.undo.n, 1);
  });

  await ok("ביטול העדכון האחרון: מחזיר מה שלא נערך מאז, לא דורס עריכה; פעם שנייה = אין מה לבטל", async () => {
    // L4 עודכן עכשיו מההצעה, ואז L4 נערך ידנית: הביטול שלו לא דורס
    const c = await gpost({ action: "closed_dates_check", token: gal, link: LINK });
    assert.equal((await gpost({ action: "closed_dates_confirm", token: gal, confirm: true, items: c.proposals })).updated, 1);
    assert.equal(await date("L4"), "2026-09-01");
    // עכשיו הביטול האחרון כולל רק את L4. נערוך ידנית ונבטל
    const l4 = (await q("select * from leads where id = 'L4'"))[0];
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { id: "L4", name: l4.name, status: "won", event_type: "חתונה", source: "x", created_at: "2026-01-01T00:00:00Z", phone: l4.phone, event_date: "2026-12-12" }, base: { ...l4, event_date: "2026-09-01" } })).ok);
    assert.match((await gpost({ action: "closed_dates_undo", token: gal })).error, /אישור מפורש/);
    const u = await gpost({ action: "closed_dates_undo", token: gal, confirm: true });
    assert.deepEqual([u.restored, u.kept], [0, 1]);
    assert.equal(await date("L4"), "2026-12-12", "עריכה ידנית לא נדרסה");
    assert.match((await gpost({ action: "closed_dates_undo", token: gal, confirm: true })).error, /אין מה לבטל/);
    // ביטול רגיל: L4 חוזר לקודם
    const c3 = await gpost({ action: "closed_dates_check", token: gal, link: LINK });
    assert.equal((await gpost({ action: "closed_dates_confirm", token: gal, confirm: true, items: c3.proposals })).updated, 1);
    assert.equal(await date("L4"), "2026-09-01");
    const u2 = await gpost({ action: "closed_dates_undo", token: gal, confirm: true });
    assert.deepEqual([u2.restored, u2.kept], [1, 0]);
    assert.equal(await date("L4"), "2026-12-12");
    assert.ok((await q("select text from activities where lead_id = 'L4'")).some((a) => /↺ ביטול עדכון תאריך מהגיליון/.test(a.text)));
    assert.equal((await gpost({ action: "gcal_status", token: gal })).closed_dates.link, LINK);
    assert.deepEqual(errors.filter((e) => !/ReadOnly/.test(String(e))), []);
  });

  console.log(`\n${n} בדיקות תאריכים מאירועים סגורים עברו ✓`);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
