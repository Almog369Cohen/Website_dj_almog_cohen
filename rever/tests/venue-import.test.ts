/**
 * אולמות (סעיף 56) מהלשונית "אולמות" בקובץ "פורמט קבוע - טבלת אולמות וספקים - REVER": פענוח לפי שמות הכותרות,
 * בדיקה בלבד ואז ייבוא אחרי אישור (venues_import_auto), אולם קיים לא משתנה, ושדות פנימיים (מחיר לראש / עמלה / מפיק בקליק)
 * רק למי שיש לו הרשאת מחירים. Postgres אמיתי + Google מדומה, נתונים סינתטיים. הגיליון נקרא בלבד.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal } from "../supabase/functions/rever-gcal/gcal.ts";
import { parseVenueSheet } from "../supabase/functions/_shared/supplierSheet.ts";
import { parseVenueInfo } from "../src/lib/suppliersCatalog";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | void) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const FILE = "1SyntheticVenuesSheetSynthetic00000001";
const HEAD = ["שם הלוקיישן", "איזור", "מיקום", "כמויות אנשים", "איש קשר אולם", "לינק לוואטסאפ\\טלפון", "לינק לתמונות", "מחיר לראש", "הגברה תאורה", "בר מזיגה", "מה כלול בנוסף", "מפיק בקליק", "עמלה", "הערות", "תאריכים פנויים", "לינק למנהל מכירות", "סוג לוקיישן", "Column 18"];
const ROWS = [
  HEAD,
  ["גן לדוגמה", "השרון", "כפר דוגמה", "200–600", "דנה", "050-1112233", "https://www.instagram.com/gan_example", "320", "כלול", "בתוספת", "חופה מעוצבת", "כן", "10%", "שבת סגור", "יוני 2027", "https://example.com/sales", "אולם וגן", ""],
  ["אולם לדוגמה", "מרכז (רחובות עד הרצליה)", "ראשון לציון", "300–900", "", "", "https://example.com/photos", "לפי עונה", "", "", "", "", "", "", "", "", "אולם", ""],
  ["", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", ""],
  ["אולם קיים", "צפון", "חיפה", "150", "", "", "", "250", "", "", "", "", "", "", "", "", "אולם", ""],
];

(async () => {
  await ok("פענוח: כותרות לפי השם; טלפון, אינסטגרם / לינק; מחיר לראש מספר, ואם טקסט — בהערות; שורה ריקה מדולגת", () => {
    const { items, header, unknown } = parseVenueSheet(ROWS.map((r) => r.map((t) => ({ text: t }))));
    assert.equal(header, 0);
    assert.deepEqual(unknown, [], "Column 18 לא נספרת כעמודה לא מוכרת");
    assert.equal(items.length, 3);
    const g = items[0];
    assert.deepEqual([g.region, g.location, g.capacity, g.contact_name, g.phone, g.instagram, g.price_per_head, g.commission, g.click_producer, g.location_type], ["השרון", "כפר דוגמה", "200–600", "דנה", "050-1112233", "gan_example", 320, "10%", "כן", "אולם וגן"]);
    assert.deepEqual([g.sound_light, g.bar, g.extras, g.free_dates, g.sales_link], ["כלול", "בתוספת", "חופה מעוצבת", "יוני 2027", "https://example.com/sales"]);
    assert.equal(items[1].price_per_head, undefined);
    assert.match(items[1].notes ?? "", /מחיר לראש: לפי עונה/);
    assert.equal(items[1].social_url, "https://example.com/photos");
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
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
  assert.ok((await post({ action: "upsert", token: gal, table: "suppliers", row: { id: "v-old", name: "אולם קיים", category: "venue", active: true, notes: "של הצוות" } })).ok);
  const st = new URL((await gpost({ action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
  await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: st }), { method: "GET" }));
  G.setSheet(FILE, { "ספקים": [["סוג שירות", "שם ספק"]], "אולמות": ROWS });

  await ok("בלי בקשה: לא קורה כלום. בלי קישור לקובץ: שגיאה ברורה ולא נכתב כלום", async () => {
    await cron();
    assert.equal(await cfg("venues_import_preview"), undefined);
    await setCfg("venues_import_auto", "check");
    await cron();
    assert.match(JSON.parse(await cfg("venues_import_preview")).error, /חסר קישור/);
  });

  await ok("בדיקה: ספירות ושמות, לא נכתב כלום; אולם קיים (אותו שם) לא נכנס שוב", async () => {
    await setCfg("venues_sheet", `https://docs.google.com/spreadsheets/d/${FILE}/edit`);
    await setCfg("venues_import_auto", "check");
    await cron();
    assert.equal(await cfg("venues_import_auto"), "checked");
    const p = JSON.parse(await cfg("venues_import_preview"));
    assert.deepEqual([p.tab, p.rows, p.add, p.skipped], ["אולמות", 3, 2, 1], JSON.stringify(p));
    assert.deepEqual(p.list, ["גן לדוגמה", "אולם לדוגמה"]);
    assert.equal((await q(`select count(*)::int c from suppliers`))[0].c, 1);
  });

  await ok("ייבוא אחרי אישור: אולמות עם כל השדות; הקיים לא השתנה; ריצה חוזרת לא מכפילה", async () => {
    await setCfg("venues_import_auto", "apply");
    await cron();
    assert.equal(await cfg("venues_import_auto"), "done");
    const g = (await q(`select * from suppliers where name = 'גן לדוגמה'`))[0];
    assert.deepEqual([g.category, g.region, g.location, g.capacity, g.location_type, g.phone, g.instagram, Number(g.price_per_head), g.commission, g.click_producer], ["venue", "השרון", "כפר דוגמה", "200–600", "אולם וגן", "050-1112233", "gan_example", 320, "10%", "כן"]);
    assert.deepEqual(parseVenueInfo(g.venue_info), { sound_light: "כלול", bar: "בתוספת", extras: "חופה מעוצבת", free_dates: "יוני 2027", sales_link: "https://example.com/sales" });
    assert.equal((await q(`select notes from suppliers where id = 'v-old'`))[0].notes, "של הצוות");
    await setCfg("venues_import_auto", "apply");
    await cron();
    assert.equal((await q(`select count(*)::int c from suppliers where category = 'venue'`))[0].c, 3);
  });

  await ok("פרטיות: עובד בלי הרשאת מחירים לא מקבל מחיר לראש / עמלה / מפיק בקליק, ולא דורס אותם; מנהל כן", async () => {
    const team = (await post({ action: "load", token: arad })).db.suppliers as R[];
    const g = team.find((x) => x.name === "גן לדוגמה")!;
    assert.ok(g && !("price_per_head" in g) && !("commission" in g) && !("click_producer" in g), JSON.stringify(g));
    assert.equal(g.capacity, "200–600", "שדות לא פנימיים כן מגיעים לעובד");
    const w = await post({ action: "upsert", token: arad, table: "suppliers", row: { ...g, commission: "0%", capacity: "250–600" } });
    assert.ok(w.ok, JSON.stringify(w));
    const row = (await q(`select commission, capacity from suppliers where name = 'גן לדוגמה'`))[0];
    assert.deepEqual([row.commission, row.capacity], ["10%", "250–600"]);
    const mine = (await post({ action: "load", token: gal })).db.suppliers as R[];
    assert.equal(mine.find((x) => x.name === "גן לדוגמה")!.commission, "10%");
  });

  await ok("הגיליון נקרא בלבד", () => {
    assert.ok(G.sheetLog.length > 0 && G.sheetLog.every((x: R) => x.method === "GET"));
  });
  console.log(`\n✓ ${n} בדיקות ייבוא אולמות`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
