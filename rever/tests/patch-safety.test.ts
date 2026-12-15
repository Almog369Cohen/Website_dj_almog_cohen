/**
 * P0-2 + P1-2: שמירה במקביל לא מאבדת מידע בשקט (rever_patch, מיגרציה 046 + patchOps.ts).
 * - replace (תבנית / רשימה חדשה לגמרי) עם base_ids: פריט שעמית הוסיף בינתיים נשאר, overwrote + הערה בהיסטוריה
 * - דריסה של שדה כספים נרשמת בהיסטוריה כ-payment: גלויה רק עם הרשאת מחירים, ובלי עלויות
 * Postgres אמיתי (pglite), אותו handler של ה-Edge. נתונים סינתטיים.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { applyOp, diffOps, type Row } from "../supabase/functions/rever-api/patchOps";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | void) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

(async () => {
  const pg = await freshPg();
  const sql = async (q: string, p: unknown[] = []) => (await pg.query<R>(q, p)).rows;
  const rpc = async (ops: object[], who = "gal", name = "גל", table = "event_plans", id = "L1") => (await sql(`select rever_patch($1, $2, $3::jsonb, $4, $5) as r`, [table, id, JSON.stringify(ops), who, name]))[0].r as R;
  await pg.exec(`insert into leads(id, name, phone, status, event_type, source) values ('L1', 'דנה', '050', 'won', 'חתונה', 'אתר')`);
  const tl = async () => JSON.parse(String((await sql(`select timeline from event_plans where id = 'L1'`))[0]?.timeline ?? "[]")) as R[];

  await ok("diffOps: רשימה חדשה לגמרי (תבנית) = replace עם base_ids (מה שהמשתמש ראה)", () => {
    const { ops } = diffOps("event_plans", { id: "L1", timeline: JSON.stringify([{ id: "a" }, { id: "b" }]) }, { id: "L1", timeline: JSON.stringify([{ id: "t1", title: "תבנית" }]) });
    assert.deepEqual(ops, [{ op: "replace", col: "timeline", value: [{ id: "t1", title: "תבנית" }], base_ids: ["a", "b"] }]);
  });

  await ok("replace עם base_ids: שורה שעמית הוסיף בינתיים נשארת; overwrote + הרשימה הקודמת + הערה בהיסטוריה; המסך (applyOp) = השרת", async () => {
    await rpc([{ op: "add", col: "timeline", item: { id: "a", title: "חופה" } }, { op: "add", col: "timeline", item: { id: "b", title: "ריקודים" } }]);
    // ארד מוסיף שורה בזמן שגל בוחר תבנית
    await rpc([{ op: "add", col: "timeline", item: { id: "c", title: "של ארד" } }], "arad", "ארד");
    const before = { id: "L1", timeline: JSON.stringify(await tl()) } as Row;
    const op = { op: "replace" as const, col: "timeline", value: [{ id: "t1", title: "תבנית" }], base_ids: ["a", "b"] };
    const r = await rpc([op]);
    assert.equal(r.results[0].status, "overwrote");
    assert.equal(r.results[0].by, "ארד");
    assert.equal(r.results[0].kept, 1);
    assert.deepEqual(r.results[0].prev.timeline.map((x: R) => x.id), ["a", "b", "c"]);
    assert.deepEqual((await tl()).map((x) => [x.id, x.title]), [["t1", "תבנית"], ["c", "של ארד"]]);
    const local = applyOp(before, op);
    assert.deepEqual(JSON.parse(String(local.row.timeline)).map((x: R) => x.id), ["t1", "c"]);
    assert.deepEqual([local.result.status, local.result.kept], ["overwrote", 1]);
    const h = await sql(`select kind, text, by from activities where lead_id = 'L1' and text like 'שינוי במקביל%'`);
    assert.equal(h.length, 1, JSON.stringify(h));
    assert.equal(h[0].kind, "note");
    assert.match(h[0].text, /גל שמר על שינוי של ארד\. נשמרו 1 פריטים שנוספו בינתיים\. הערך הקודם: .*של ארד/);
  });

  await ok("replace עם base_ids כשאף אחד לא שינה בינתיים: ok, בלי הערה; בלי base_ids (מסך ישן): כמו קודם", async () => {
    const r = await rpc([{ op: "replace", col: "timeline", value: [{ id: "t2" }], base_ids: ["t1", "c"] }]);
    assert.equal(r.results[0].status, "ok");
    assert.deepEqual((await tl()).map((x) => x.id), ["t2"]);
    await rpc([{ op: "add", col: "timeline", item: { id: "z" } }], "arad", "ארד");
    await rpc([{ op: "replace", col: "timeline", value: [{ id: "t3" }] }]);
    assert.deepEqual((await tl()).map((x) => x.id), ["t3"]);
    assert.equal((await sql(`select count(*)::int c from activities where lead_id = 'L1' and text like 'שינוי במקביל%'`))[0].c, 1);
  });

  // ── דרך ה-Edge: הרשאות והיסטוריה גלויה לפי הרשאה ──
  const handle = makeHandler(pgSupabase(pg), CODE, () => {});
  const post = async (body: object): Promise<R> => (await handle(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
  for (const [id, name, pin, extra] of [["arad", "ארד", "333333", {}], ["sapir", "ספיר", "444444", { can_prices: true }], ["liel", "ליאל", "222222", { can_prices: true, can_finance: true, can_admin_mode: true }]] as const) {
    assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id, name, role: "team", active: true, ...extra } })).ok);
    assert.ok((await post({ action: "set_pin", token: gal, staff_id: id, pin })).ok);
  }
  const tok = async (id: string, pin: string) => (await post({ action: "login", staff_id: id, pin })).token as string;
  const T = { arad: await tok("arad", "333333"), sapir: await tok("sapir", "444444"), liel: await tok("liel", "222222") };
  const am = (await post({ action: "admin_mode_unlock", token: T.liel, pin: "222222" })).am as string;
  const patch = (token: string, ops: object[], a?: string) => post({ action: "patch", token, table: "leads", id: "L1", ops, am: a });
  const payActs = async (token: string) => ((await post({ action: "load_card", token, id: "L1" })).activities as R[]).filter((x) => /שינוי במקביל \(כספים\)/.test(String(x.text)));

  await ok("דריסה של מחיר / שורת סכום: נרשמת בהיסטוריה כ-payment עם הערך הקודם (בלי עלות), גלויה רק למי שיש לו מחירים", async () => {
    assert.equal((await patch(T.liel, [{ op: "add", col: "money_items", item: { id: "m1", service: "די ג'יי", price: 5000, cost: 3100 } }], am)).results[0].status, "ok");
    assert.equal((await patch(T.sapir, [{ op: "set", col: "money_items", id: "m1", fields: { price: 6000 }, was: { price: 5000 } }])).results[0].status, "ok");
    const r = await patch(T.liel, [{ op: "set", col: "money_items", id: "m1", fields: { price: 7000 }, was: { price: 5000 } }], am);
    assert.equal(r.results[0].status, "overwrote");
    await patch(T.sapir, [{ op: "field", col: "price", value: 10000, was: null }]);
    assert.equal((await patch(T.liel, [{ op: "field", col: "price", value: 12000, was: null }], am)).results[0].status, "overwrote");
    const rows = await sql(`select kind, text from activities where lead_id = 'L1' and text like 'שינוי במקביל (כספים)%' order by at`);
    assert.equal(rows.length, 2, JSON.stringify(rows));
    assert.ok(rows.every((x) => x.kind === "payment"));
    assert.match(rows[0].text, /6000/);
    assert.match(rows[1].text, /10000/);
    assert.ok(!rows.some((x) => /3100|cost/.test(x.text)), "עלות דלפה להיסטוריה");
    assert.equal((await payActs(T.arad)).length, 0, "עובד בלי מחירים רואה היסטוריית כספים");
    assert.equal((await payActs(T.sapir)).length, 2);
  });

  await ok("replace של שורות הסכומים מחזיר את הרשימה הקודמת בלי עלויות למי שלא במצב מנהל; ההיסטוריה בלי עלויות", async () => {
    await patch(T.liel, [{ op: "add", col: "money_items", item: { id: "m2", service: "תאורה", price: 2000, cost: 1500 } }], am);
    const r = await patch(T.sapir, [{ op: "replace", col: "money_items", value: [{ id: "n1", service: "חבילה", price: 9000 }], base_ids: ["m1"] }]);
    assert.equal(r.results[0].status, "overwrote", JSON.stringify(r));
    assert.ok(!JSON.stringify(r).includes("1500") && !JSON.stringify(r).includes('"cost"'), JSON.stringify(r));
    const items = JSON.parse(String((await sql(`select money_items from leads where id = 'L1'`))[0].money_items));
    assert.deepEqual(items.map((x: R) => x.id), ["n1", "m2"]);
    assert.equal(items[1].cost, 1500, "העלות של הפריט שנשאר לא נמחקה");
    const last = (await sql(`select kind, text from activities where lead_id = 'L1' and text like 'שינוי במקביל (כספים)%' order by at desc limit 1`))[0];
    assert.equal(last.kind, "payment");
    assert.ok(!/1500|3100|"cost/.test(last.text), last.text);
  });

  await ok("שמירה רגילה (upsert, Code.gs merge3_) שהתנגשה: הערך שנדרס נכתב בהיסטוריה של הליד; כספים = payment; משימה של אירוע = לאותו ליד", async () => {
    const load = async (token: string) => (await post({ action: "load", token })).db as R;
    const L = (await load(T.sapir)).leads.find((x: R) => x.id === "L1");
    const base = { ...L };
    assert.ok((await post({ action: "upsert", token: T.sapir, table: "leads", row: { ...L, notes: "הערה של ספיר" }, base })).ok);
    const r = await post({ action: "upsert", token: T.arad, table: "leads", row: { ...base, notes: "הערה של ארד" }, base });
    assert.ok(r.ok && /ספיר עדכן/.test(r.notice), JSON.stringify(r));
    const h = await sql(`select kind, text from activities where lead_id = 'L1' and text like 'שינוי במקביל: ארד%'`);
    assert.equal(h.length, 1, JSON.stringify(h));
    assert.deepEqual([h[0].kind, /notes: הערה של ספיר/.test(h[0].text)], ["note", true]);
    // מחיר בשמירה רגילה: payment
    const L2 = (await load(T.sapir)).leads.find((x: R) => x.id === "L1");
    const b2 = { ...L2 };
    assert.ok((await post({ action: "upsert", token: T.liel, table: "leads", row: { ...L2, price: 15000 }, base: b2 })).ok);
    assert.ok((await post({ action: "upsert", token: T.sapir, table: "leads", row: { ...b2, price: 16000 }, base: b2 })).ok);
    const m = await sql(`select kind, text from activities where lead_id = 'L1' and text like 'שינוי במקביל (כספים): ספיר%price: 15000%'`);
    assert.equal(m.length, 1, JSON.stringify(m));
    assert.equal(m[0].kind, "payment");
    assert.match(m[0].text, /price: 15000/);
    // משימה של האירוע
    assert.ok((await post({ action: "upsert", token: T.arad, table: "tasks", row: { id: "K1", title: "להזמין אולם", status: "open", lead_id: "L1" } })).ok);
    const K = (await load(T.arad)).tasks.find((x: R) => x.id === "K1");
    assert.ok((await post({ action: "upsert", token: T.sapir, table: "tasks", row: { ...K, title: "להזמין אולם גדול" }, base: K })).ok);
    assert.ok((await post({ action: "upsert", token: T.arad, table: "tasks", row: { ...K, title: "להזמין אולם קטן" }, base: K })).ok);
    assert.equal((await sql(`select count(*)::int c from activities where lead_id = 'L1' and text like 'שינוי במקביל: ארד%' and text like '%להזמין אולם גדול%'`))[0].c, 1);
  });

  console.log(`\n✓ ${n} בדיקות שמירה במקביל (replace / כספים / upsert)`);
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
