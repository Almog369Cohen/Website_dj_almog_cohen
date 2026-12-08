/**
 * "⚠️ אולי כפול": הכלל החדש (maybeSameWedding) ובדיקה מחדש של מה שכבר מסומן (dup_recheck ב-rever-gcal). נתונים סינתטיים בלבד.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal } from "../supabase/functions/rever-gcal/gcal.ts";
import { maybeSameWedding, sameWeddingReason } from "../supabase/functions/_shared/leadSheet.ts";
import { recheckDups } from "../supabase/functions/_shared/dupRecheck.ts";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const D = "2027-06-10";

(async () => {
  await ok("הכלל: שתי 'נועה' שונות בהפרש שבוע = לא; שם פרטי לבד אף פעם לא סיבה; אין יותר 'עד 14 יום'", () => {
    assert.equal(maybeSameWedding({ name: "נועה", inquiry_at: "2026-11-01 10:00" }, { name: "נועה", inquiry_at: "2026-11-08 10:00" }), false);
    assert.equal(maybeSameWedding({ name: "נועה כהן" }, { name: "נועה לוי" }), false, "מילה אחת משותפת");
  });
  await ok("הכלל: רק שם פרטי של הכלה / החתן משותף = שני אירועים שונים (גם שני שמות פרטיים, גם באותו תאריך), אלא אם אותו מייל", () => {
    // אותו מבנה כמו הדוגמה של אלמוג: "X Y ו-Z W" מול "X Q ו-R S", טלפונים שונים, פניות קרובות
    const a = { name: "שחר ברקאי ועומר דגן", inquiry_at: "2026-11-01 10:00" };
    const b = { name: "שחר טל ואלון פרץ", inquiry_at: "2026-11-02 10:00" };
    assert.equal(sameWeddingReason(a, b), null);
    assert.equal(sameWeddingReason({ name: "שחר ברקאי ויובל דגן" }, { name: "שחר טל ויובל פרץ" }), null, "שני שמות פרטיים משותפים");
    assert.equal(sameWeddingReason({ name: "שחר וי-יובל" }, { name: "שחר & יובל" }), null, "לא ברור מי שם משפחה = לא סיבה");
    assert.equal(sameWeddingReason({ ...a, event_date: D }, { ...b, event_date: D }), null, "אותו תאריך + שם פרטי אחד = לא");
    assert.equal(sameWeddingReason({ name: "שחר ברקאי ועומר דגן", event_date: D }, { name: "שחר ועומר", event_date: D }), "אותו תאריך ואותם שמות, טלפון אחר");
    assert.equal(sameWeddingReason({ ...a, email: "x@example.com" }, { ...b, email: "x@example.com" }), "אותו מייל, טלפון אחר");
  });
  await ok("הכלל (אלמוג 08.12: שם אחד לא מעיד על כלום): אותו מייל / אדם שלם זהה / תאריך + שני השמות = חשד; שם משפחה לבד או מילה אחת + תאריך = לא", () => {
    assert.equal(sameWeddingReason({ name: "נועה ועידו", event_date: D }, { name: "עידו לוי", event_date: D }), null, "מילה אחת + תאריך = לא");
    assert.equal(sameWeddingReason({ name: "נועה ועידו", event_date: D }, { name: "עידו לוי ונועה", event_date: D }), "אותו תאריך ואותם שמות, טלפון אחר");
    assert.equal(sameWeddingReason({ name: "מאיה", email: "Couple@Example.com " }, { name: "רון", email: "couple@example.com" }), "אותו מייל, טלפון אחר");
    assert.equal(sameWeddingReason({ name: "נועה כהן" }, { name: "כהן נועה" }), "אותו שם מלא, טלפון אחר");
    assert.equal(sameWeddingReason({ name: "אופיר חדד ובר סויסה" }, { name: "אופיר ניסים ובר פרץ" }), null, "הדוגמה של אלמוג: שני שמות פרטיים זהים, משפחות שונות");
    assert.equal(sameWeddingReason({ name: "אופיר חדד ובר סויסה" }, { name: "בר סויסה" }), "אותו שם מלא, טלפון אחר");
    assert.equal(sameWeddingReason({ name: "נועה לוי ועידו כהן" }, { name: "עידו כהן" }), "אותו שם מלא, טלפון אחר");
    assert.equal(sameWeddingReason({ name: "נועה לוי ועידו כהן" }, { name: "דנה כהן ויוסי מזרחי" }), null, "שם משפחה משותף לבד = לא");
    assert.equal(sameWeddingReason({ name: "משפחת ברקאי" }, { name: "שחר ברקאי ועומר דגן" }), null, "שם משפחה לבד = לא");
    // הדוגמה השנייה של אלמוג: "דניאל" משותף, אבל חתן / כלה אחרים = לא
    assert.equal(sameWeddingReason({ name: "דניאל סדון ואמיר חוסרבי" }, { name: "שיר ודניאל אברהמוב" }), null);
    assert.equal(sameWeddingReason({ name: "בר סויסה ואופיר חדד" }, { name: "בר סויסה ויוסי לוי" }), null, "אותה כלה, חתן אחר = לא");
    assert.equal(sameWeddingReason({ name: "בר סויסה ואופיר חדד" }, { name: "בר סויסה ואופיר" }), "אותו שם מלא, טלפון אחר", "בן הזוג מתאים");
    // פרטים סותרים בליד = לא, גם עם אדם שלם זהה
    assert.equal(sameWeddingReason({ name: "נועה כהן", venue: "אחוזת שרונה" }, { name: "נועה כהן", venue: "גן אירועים הדקל" }), null, "אולם אחר");
    assert.equal(sameWeddingReason({ name: "נועה כהן", venue: "שרונה" }, { name: "נועה כהן", venue: "אחוזת שרונה" }), "אותו שם מלא, טלפון אחר", "אותו אולם בכתיב אחר");
    assert.equal(sameWeddingReason({ name: "נועה כהן", guests_text: "בין 100-200", regions: '["צפון"]' }, { name: "נועה כהן", guests_text: "בין 500-600", regions: '["דרום"]' }), null, "כמות ואזור שונים");
    assert.equal(sameWeddingReason({ name: "נועה כהן", guests_text: "בין 100-200", regions: '["צפון"]' }, { name: "נועה כהן", guests_text: "בין 300-400", regions: '["צפון","מרכז"]' }), "אותו שם מלא, טלפון אחר", "רק כמות שונה = עדיין חשד");
    // תאריכים סותרים = לא, גם עם אותו שם
    assert.equal(maybeSameWedding({ name: "נועה כהן", event_date: D }, { name: "נועה כהן", event_date: "2027-07-01" }), false);
    // אותו תאריך בלי שום מילה משותפת: רק עם dateAlone (לספירה)
    assert.equal(maybeSameWedding({ name: "נועה", event_date: D }, { name: "עידו", event_date: D }), false);
    assert.equal(maybeSameWedding({ name: "נועה", event_date: D }, { name: "עידו", event_date: D }, { dateAlone: true }), true);
  });

  // ── dup_recheck מול Postgres אמיתי ──
  const pg = await freshPg();
  const G = makeGoogleMock();
  const api = makeHandler(pgSupabase(pg), CODE, () => {});
  const gcal = makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "c", siteUrl: "https://s.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, log: () => {} });
  const post = async (body: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
  const sus = (...ids: [string, string][]) => JSON.stringify(ids.map(([id, reason]) => ({ id, reason })));
  const L = (id: string, name: string, phone: string, x: R = {}) =>
    pg.query("insert into leads (id, name, phone, status, event_type, source, event_date, email, dup_suspect, dup_ok, deleted_at, row_rev) values ($1,$2,$3,'talk','חתונה','פייסבוק',$4,$5,$6,$7,$8,1)", [id, name, phone, x.date ?? null, x.email ?? null, x.sus ?? null, x.ok ?? null, x.deleted ?? null]);
  // הסימונים הישנים (הכלל הרחב): מה צריך לרדת ומה להישאר
  await L("N1", "נועה", "0501111111", { sus: sus(["N2", "שם דומה, טלפון אחר"]) });
  await L("N2", "נועה", "0502222222", { sus: sus(["N1", "שם דומה, טלפון אחר"]) });
  await L("B1", "נועה ועידו", "0503333333", { date: D, sus: sus(["G1", "שם דומה, טלפון אחר"]) });
  await L("G1", "עידו לוי ונועה", "0504444444", { date: D, sus: sus(["B1", "שם דומה, טלפון אחר"]) });
  await L("P1", "רון", "0505555555", { sus: sus(["P2", "אותו טלפון, שם אחר"]) });
  await L("P2", "דנה", "050-5555555", { sus: sus(["P1", "אותו טלפון, שם אחר"]) });
  await L("K1", "שירה", "0506666666", { sus: sus(["K2", "שם דומה, טלפון אחר"]), ok: JSON.stringify(["K9"]) });
  await L("K2", "שירה", "0507777777", { sus: sus(["K1", "שם דומה, טלפון אחר"], ["GONE", "שם דומה, טלפון אחר"]) });
  await L("GONE", "שירה", "0508888888", { deleted: "2026-12-01T00:00:00Z" });
  // לספירה: זוג לא מסומן שהכלל החדש היה מסמן (אותו מייל)
  await L("E1", "מאיה", "0509999991", { email: "same@example.com" });
  await L("E2", "רון אחר", "0509999992", { email: "same@example.com" });
  const snap = async () => JSON.stringify(await q("select id, dup_suspect, dup_ok, row_rev from leads order by id"));

  await ok("dup_recheck: רק מנהל; בדיקה (ברירת מחדל) = ספירות בלבד, בלי שמות / מזהים, ולא נכתב כלום", async () => {
    assert.match((await gpost({ action: "dup_recheck", token: arad })).error, /רק מנהלים/);
    const before = await snap();
    const acts = (await q("select count(*)::int c from activities"))[0].c;
    const r = await gpost({ action: "dup_recheck", token: gal });
    assert.equal(r.dry, true);
    assert.equal(r.undo, null);
    assert.deepEqual([r.flagged_leads, r.removed, r.kept, r.leads_changed, r.fresh], [8, 5, 4, 4, 1], JSON.stringify(r));
    assert.ok(!/נועה|שירה|N1|K2/.test(JSON.stringify(r)), "בלי שמות ומזהים");
    assert.equal(await snap(), before);
    assert.equal((await q("select count(*)::int c from activities"))[0].c, acts);
  });

  await ok("dup_recheck עם confirm: יורד מה שלא עומד בכלל (שתי 'נועה', 'שירה' שאוחדה / נמחקה); נשאר: אותו טלפון, כלה + חתן באותו תאריך; dup_ok לא נגע; היסטוריה", async () => {
    const okBefore = JSON.stringify(await q("select id, dup_ok from leads order by id"));
    const r = await gpost({ action: "dup_recheck", token: gal, confirm: true });
    assert.equal(r.dry, false);
    const s = Object.fromEntries((await q("select id, dup_suspect from leads")).map((x) => [x.id, x.dup_suspect]));
    assert.deepEqual([s.N1, s.N2, s.K1, s.K2], [null, null, null, null]);
    assert.ok(s.B1.includes("G1") && s.G1.includes("B1") && s.P1.includes("P2") && s.P2.includes("P1"));
    assert.equal(JSON.stringify(await q("select id, dup_ok from leads order by id")), okBefore, "dup_ok לא השתנה");
    assert.equal((await q("select count(*)::int c from leads")).length, 1);
    const notes = await q("select lead_id, text from activities where text like '🧹%' order by lead_id");
    assert.deepEqual(notes.map((x) => x.lead_id), ["K1", "K2", "N1", "N2"]);
    assert.match(notes.find((x) => x.lead_id === "K2")!.text, /2 סימונים הוסרו/);
    assert.ok((await q("select value from app_config where key = 'dup_recheck_undo'"))[0]?.value);
    // הרצה חוזרת: אין מה לשנות
    const again = await gpost({ action: "dup_recheck", token: gal });
    assert.deepEqual([again.removed, again.leads_changed], [0, 0]);
    assert.equal(again.undo.n, 4, "הבדיקה מראה שיש מה לבטל");
    assert.equal(again.undo.by, "גל");
  });

  await ok("ביטול: מחזיר את הסימונים הקודמים בדיוק, עם היסטוריה; ביטול שני = 'אין מה לבטל'", async () => {
    const r = await gpost({ action: "dup_recheck", token: gal, undo: true });
    assert.equal(r.restored, 4);
    const s = Object.fromEntries((await q("select id, dup_suspect from leads")).map((x) => [x.id, x.dup_suspect]));
    assert.equal(s.N1, sus(["N2", "שם דומה, טלפון אחר"]));
    assert.equal(s.K2, sus(["K1", "שם דומה, טלפון אחר"], ["GONE", "שם דומה, טלפון אחר"]));
    assert.equal((await q("select count(*)::int c from activities where text like '↺%'"))[0].c, 4);
    assert.match((await gpost({ action: "dup_recheck", token: gal, undo: true })).error, /אין מה לבטל/);
  });

  await ok("recheckDups (טהור): 'תאריך לבד' נספר בנפרד, לא משנה כלום", () => {
    const r = recheckDups([
      { id: "a", name: "נועה", phone: "0500000001", event_date: D },
      { id: "b", name: "עידו", phone: "0500000002", event_date: D },
    ]);
    assert.deepEqual([r.stats.fresh, r.stats.fresh_if_date_alone, r.changes.length], [0, 1, 0]);
  });

  console.log(`\n${n} בדיקות 'אולי כפול' עברו`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
