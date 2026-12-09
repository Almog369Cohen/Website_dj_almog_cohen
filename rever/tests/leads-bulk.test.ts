/**
 * leads_bulk בשרת (Code.gs על Postgres, pglite): כמה לידים בבת אחת. ערכים קודמים לביטול, שורה בהיסטוריה לכל ליד,
 * הרשאות (ארכיון רק עם מחיקה, "אירוע נסגר" לא), שדות מהרשימה בלבד, עד 600. נתונים סינתטיים.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown>) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

(async () => {
  const pg = await freshPg();
  const api = makeHandler(pgSupabase(pg), CODE, () => {});
  const post = async (body: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
  await pg.exec(`insert into leads (id, name, phone, status, event_type, source, handling_status, row_rev, created_at)
    select 'B' || lpad(i::text, 3, '0'), 'זוג ' || i, '05' || lpad(i::text, 8, '0'), 'talk', 'חתונה', 'שאלון', 'פולו אפ', 1, now() from generate_series(1, 320) i`);

  let prev: R[] = [];
  await ok("עובד: פולואפ + מטפל ל-320 לידים (שתי בקשות), שורה בהיסטוריה לכל ליד, ערכים קודמים מוחזרים", async () => {
    const at = "2026-12-13T08:00:00.000Z";
    const items = Array.from({ length: 320 }, (_, i) => ({ id: "B" + String(i + 1).padStart(3, "0"), set: { next_followup: at, assigned_to: "arad" } }));
    let changed = 0;
    for (const part of [items.slice(0, 300), items.slice(300)]) {
      const r = await post({ action: "leads_bulk", token: arad, items: part, note: "🗓 פולואפ תוכנן" });
      assert.ok(r.ok, JSON.stringify(r));
      changed += r.changed;
      prev.push(...r.prev);
    }
    assert.equal(changed, 320);
    assert.equal((await q("select count(*)::int c from leads where next_followup is not null and assigned_to = 'arad'"))[0].c, 320);
    assert.equal((await q("select count(*)::int c from activities where text = '🗓 פולואפ תוכנן' and by = 'arad'"))[0].c, 320);
    assert.deepEqual(prev[0], { id: "B001", set: { next_followup: "", assigned_to: "" } });
    assert.equal((await q("select row_rev from leads where id = 'B001'"))[0].row_rev, 2);
  });

  await ok("ביטול = אותה פעולה עם הערכים הקודמים: חוזר בדיוק", async () => {
    const r = await post({ action: "leads_bulk", token: arad, items: prev.slice(0, 300), note: "↺ בוטל" });
    await post({ action: "leads_bulk", token: arad, items: prev.slice(300), note: "↺ בוטל" });
    assert.equal(r.changed, 300);
    assert.equal((await q("select count(*)::int c from leads where next_followup is not null or assigned_to is not null and assigned_to <> ''"))[0].c, 0);
  });

  await ok("לא רלוונטי בבת אחת: גם הסטאטוס הפנימי, וביטול מחזיר אותו; ליד שלא קיים / נמחק מדלגים", async () => {
    await q("update leads set deleted_at = now() where id = 'B005'");
    const r = await post({ action: "leads_bulk", token: arad, items: [{ id: "B001", set: { handling_status: "לא רלוונטי", lost_reason: "רדום" } }, { id: "NOPE", set: { handling_status: "לא רלוונטי" } }, { id: "B005", set: { handling_status: "לא רלוונטי" } }], note: "💤" });
    assert.equal(r.changed, 1);
    assert.deepEqual((await q("select status, handling_status, lost_reason from leads where id = 'B001'"))[0], { status: "lost", handling_status: "לא רלוונטי", lost_reason: "רדום" });
    await post({ action: "leads_bulk", token: arad, items: r.prev, note: "↺" });
    assert.deepEqual((await q("select status, handling_status from leads where id = 'B001'"))[0], { status: "talk", handling_status: "פולו אפ" });
  });

  await ok("חסום: 'אירוע נסגר', ארכיון בלי הרשאת מחיקה, עובד לא מוכר, יותר מ-600, שדות שלא ברשימה לא נכתבים", async () => {
    assert.match((await post({ action: "leads_bulk", token: arad, items: [{ id: "B002", set: { handling_status: "אירוע נסגר" } }] })).error, /סגירת אירוע/);
    assert.match((await post({ action: "leads_bulk", token: arad, items: [{ id: "B002", set: { archived_at: "2026-12-09T00:00:00Z" } }] })).error, /ארכיון/);
    assert.match((await post({ action: "leads_bulk", token: arad, items: [{ id: "B002", set: { assigned_to: "ghost" } }] })).error, /עובד לא מוכר/);
    assert.match((await post({ action: "leads_bulk", token: arad, items: Array.from({ length: 601 }, (_, i) => ({ id: "x" + i, set: {} })) })).error, /עד 600/);
    const r = await post({ action: "leads_bulk", token: arad, items: [{ id: "B002", set: { price: 999, name: "שונה", next_followup: "2026-12-20T08:00:00Z" } }] });
    assert.equal(r.changed, 1);
    assert.deepEqual((await q("select name, price from leads where id = 'B002'"))[0], { name: "זוג 2", price: null });
    // מנהל: ארכיון מותר
    const g = await post({ action: "leads_bulk", token: gal, items: [{ id: "B003", set: { archived_at: "2026-12-09T00:00:00Z" } }], note: "🗄️" });
    assert.equal(g.changed, 1);
  });

  console.log(`\n${n} בדיקות פעולה על כמה לידים (שרת) עברו`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
