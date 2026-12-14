/**
 * קטלוג הספקים מגיליון "ספקים להעתקה לתוכנה" (אפיון ב20): פענוח (שורות קבוצה, קישורים מוטמעים לוואטסאפ, קטגוריות),
 * בדיקה בלבד ואז ייבוא אחרי אישור (suppliers_import_auto). Postgres אמיתי + Google מדומה, נתונים סינתטיים.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal } from "../supabase/functions/rever-gcal/gcal.ts";
import { parseSupplierSheet, phoneOf, serviceCategory } from "../supabase/functions/_shared/supplierSheet.ts";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | void) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const FILE = "1SyntheticSuppliersSheetSynthetic0000001";
const TAB = "ספקים";
const ROWS = [
  ["", "רשימת ספקים Dream. Plan. Rever"],
  ["סוג שירות", "שם ספק", "פירוט", "לינק לתמונות\\אתר", "לינק לוואטסאפ\\מספר ליצירת קשר"],
  ["די ג'יי", "", "", "", ""],
  ["די ג'יי", "דיג'יי לדוגמה", "די גי מרכזי לכל אורך האירוע", "https://www.instagram.com/dj_example?igsh=x", "דוגמה - לינק לוואסטאפ"],
  ["עמדת די ג'יי מעוצבת", "עמדה לדוגמה", "עמדת פרימיום", "https://drive.google.com/file/d/xyz/view", "ניב- לינק לוואסטאפ"],
  ["צילום", "צלם לדוגמה", "סטילס + וידאו", "https://www.example.com", ""],
  ["נגן LIVE ON DJ - סקסופון", "סקסופוניסט", "מופע סקסופון", "", ""],
  ["בר קוקטיילים", "בר לדוגמה", "עמדת בר", "", "050-1234567"],
  ["צילום", "ספק קיים", "", "", ""],
];

(async () => {
  await ok("פענוח: שורת קבוצה מדולגת; קישור מוטמע לוואטסאפ = טלפון; אינסטגרם / אתר; קטגוריות של רבר", () => {
    const rows = ROWS.map((r, i) => r.map((t, j) => ({ text: t, link: i === 3 && j === 4 ? "https://wa.me/972520000001?text=hi" : undefined })));
    const { items } = parseSupplierSheet(rows);
    assert.equal(items.length, 6);
    const dj = items[0];
    assert.deepEqual([dj.category, dj.instagram, dj.phone, dj.contact_name], ["dj", "dj_example", "052-0000001", "דוגמה"]);
    assert.equal(items[1].social_url, "https://drive.google.com/file/d/xyz/view");
    assert.equal(serviceCategory("נגן LIVE ON DJ - סקסופון"), "attraction");
    assert.equal(items.find((x) => x.name === "בר לדוגמה")!.phone, "050-1234567");
    assert.equal(phoneOf({ text: "", link: "https://api.whatsapp.com/send?phone=972541112233" }), "054-1112233");
  });

  const pg = await freshPg();
  const G = makeGoogleMock();
  const api = makeHandler(pgSupabase(pg), CODE, () => {});
  const gcal = makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "c", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, log: (e: unknown) => process.env.DBG && console.error("LOG", e) } as never);
  const post = async (body: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const cron = async () => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/cron", { method: "POST", headers: { "x-cron-secret": "c" } }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const cfg = async (k: string) => (await q(`select value from app_config where key = $1`, [k]))[0]?.value;
  const setCfg = (k: string, v: string) => pg.query(`insert into app_config (key, value) values ($1, $2) on conflict (key) do update set value = $2`, [k, v]);
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  assert.ok((await post({ action: "upsert", token: gal, table: "suppliers", row: { id: "s-old", name: "ספק קיים", category: "photo", active: true, notes: "הערה של הצוות" } })).ok);
  const st = new URL((await gpost({ action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
  await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: st }), { method: "GET" }));
  G.setSheet(FILE, { [TAB]: ROWS });
  G.setLinks(FILE, { [`${TAB}!3,4`]: "https://wa.me/972520000001?text=hi", [`${TAB}!4,4`]: "https://wa.me/972549182131" });
  await setCfg("suppliers_sheet", `https://docs.google.com/spreadsheets/d/${FILE}/edit`);
  const count = async () => (await q(`select count(*)::int c from suppliers`))[0].c;

  await ok("כבוי (ברירת מחדל): לא נוגעים בגיליון ובקטלוג", async () => {
    await cron();
    assert.equal(await cfg("suppliers_import_preview"), undefined);
    assert.equal(await count(), 1);
  });

  await ok("check: רק ספירה ורשימה לאישור (5 חדשים, 1 קיים), בלי לכתוב", async () => {
    await setCfg("suppliers_import_auto", "check");
    await cron();
    assert.equal(await cfg("suppliers_import_auto"), "checked");
    const p = JSON.parse(await cfg("suppliers_import_preview"));
    assert.deepEqual([p.rows, p.add, p.skipped, p.with_phone], [6, 5, 1, 3]);
    assert.equal(await count(), 1);
  });

  await ok("apply: 5 ספקים חדשים בקטלוג עם טלפון מהקישור, אינסטגרם / אתר ומה כולל; הקיים לא השתנה; ריצה חוזרת לא מכפילה", async () => {
    await setCfg("suppliers_import_auto", "apply");
    await cron();
    assert.equal(await cfg("suppliers_import_auto"), "done");
    assert.equal(await count(), 6);
    const dj = (await q(`select * from suppliers where name = $1`, ["דיג'יי לדוגמה"]))[0];
    assert.deepEqual([dj.category, dj.instagram, dj.phone, dj.includes, dj.active], ["dj", "dj_example", "052-0000001", "די גי מרכזי לכל אורך האירוע", true]);
    assert.equal((await q(`select social_url from suppliers where name = 'עמדה לדוגמה'`))[0].social_url, "https://drive.google.com/file/d/xyz/view");
    assert.equal((await q(`select notes from suppliers where id = 's-old'`))[0].notes, "הערה של הצוות");
    await setCfg("suppliers_import_auto", "apply");
    await cron();
    assert.equal(await count(), 6);
  });

  await ok("sync (14.12): ריצה ראשונה רק זוכרת; ספק חדש בגיליון נכנס; ספק שנמחק במערכת לא חוזר; פעם בשעה", async () => {
    await setCfg("suppliers_import_auto", "sync");
    await cron();
    assert.equal(await cfg("suppliers_import_auto"), "sync");
    assert.ok(await cfg("suppliers_seen"));
    const before = await count();
    G.setSheet(FILE, { [TAB]: [...ROWS, ["צילום", "ספק חדש מהגיליון", "", "", "050-7777777"]] });
    await cron(); // בתוך השעה: לא רץ
    assert.equal(await count(), before);
    await setCfg("suppliers_sync_at", "2000-01-01T00:00:00Z");
    await cron();
    assert.equal(await count(), before + 1);
    await q(`delete from suppliers where name = 'ספק חדש מהגיליון'`);
    await q(`delete from suppliers where id = (select id from suppliers where name = $1 limit 1)`, ["דיג'יי לדוגמה"]);
    await setCfg("suppliers_sync_at", "2000-01-01T00:00:00Z");
    await cron();
    assert.equal(await count(), before - 1);
  });

  await ok("הגיליון נקרא בלבד", () => {
    assert.ok(G.sheetLog.every((x: R) => x.method === "GET"));
  });
  console.log(`\n✓ ${n} בדיקות ייבוא ספקים`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
