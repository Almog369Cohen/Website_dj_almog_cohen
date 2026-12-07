/**
 * שמירה בטרנזקציה אחת (rever_apply, מיגרציה 017) מול Postgres אמיתי (pglite):
 * נפילה באמצע איחוד לידים / מחיקת ליד / אצוות מוזמנים לא משאירה חצי. נתונים סינתטיים בלבד.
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
  const handle = makeHandler(pgSupabase(pg), CODE, () => {});
  const post = async (body: object): Promise<R> => (await handle(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  assert.ok(gal);
  const lead = (id: string, extra: R = {}) => post({ action: "upsert", token: gal, table: "leads", row: { id, name: "ליד " + id, phone: "05000000" + id.slice(-2), status: "new", event_type: "חתונה", source: "אתר", created_at: "2026-01-01T00:00:00Z", ...extra } });
  // "תקלה" שמופעלת לפי דרישה: טריגר שזורק על פעולה מסוימת, באמצע הטרנזקציה
  const boom = async (table: string, when: "insert" | "update" | "delete", on: boolean) => {
    await pg.exec(`create or replace function test_boom() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$;`);
    await pg.exec(`drop trigger if exists test_boom on ${table}`);
    if (on) await pg.exec(`create trigger test_boom before ${when} on ${table} for each row execute function test_boom()`);
  };

  await ok("rever_apply ישירות: השינוי האחרון נכשל = גם הראשונים לא נשמרו", async () => {
    assert.ok((await lead("A01")).ok);
    const changes = [
      { table: "leads", op: "update", id: "A01", values: { notes: "שונה" } },
      { table: "activities", op: "insert", id: "act-a", values: { id: "act-a", lead_id: "A01", kind: "note", text: "x", at: "2026-01-02T00:00:00Z" } },
      { table: "activities", op: "insert", id: "act-b", values: { id: "act-b", lead_id: "NO-SUCH-LEAD", kind: "note", text: "y", at: "2026-01-02T00:00:00Z" } },
    ];
    await assert.rejects(pg.query(`select rever_apply($1::jsonb, $2::text[])`, [JSON.stringify(changes), ["leads", "activities"]]));
    assert.equal((await q(`select notes from leads where id = 'A01'`))[0].notes, null);
    assert.equal((await q(`select 1 from activities where id = 'act-a'`)).length, 0);
  });

  await ok("איחוד לידים שנפל בסוף (רשומת ההיסטוריה האחרונה נכשלה): ההיסטוריה לא עברה, אף ליד לא השתנה", async () => {
    assert.ok((await lead("M01", { notes: "ראשון" })).ok);
    assert.ok((await lead("M02", { notes: "שני" })).ok);
    for (const i of [1, 2, 3]) assert.ok((await post({ action: "upsert", token: gal, table: "activities", row: { id: `ma${i}`, lead_id: "M02", kind: "note", text: "של השני " + i } })).ok);
    const before = await q(`select id, lead_id from activities where lead_id in ('M01','M02') order by id`);
    const keepBefore = (await q(`select * from leads where id = 'M01'`))[0];
    const otherBefore = (await q(`select * from leads where id = 'M02'`))[0];
    await boom("activities", "insert", true);
    const r = await post({ action: "lead_merge", token: gal, keep: "M01", other: "M02", role: "החתן" });
    await boom("activities", "insert", false);
    assert.ok(r.error, JSON.stringify(r));
    assert.deepEqual(await q(`select id, lead_id from activities where lead_id in ('M01','M02') order by id`), before);
    assert.deepEqual((await q(`select * from leads where id = 'M01'`))[0], keepBefore);
    assert.deepEqual((await q(`select * from leads where id = 'M02'`))[0], otherBefore); // לא עבר לסל
    // ובלי התקלה: האיחוד עובר במלואו
    const ok2 = await post({ action: "lead_merge", token: gal, keep: "M01", other: "M02", role: "החתן" });
    assert.ok(ok2.ok, JSON.stringify(ok2));
    assert.equal((await q(`select count(*)::int n from activities where lead_id = 'M02'`))[0].n, 0);
  });

  await ok("אצוות מוזמנים שנפלה באמצע (מחיקה נכשלה): אף מוזמן חדש לא נוסף", async () => {
    assert.ok((await lead("G01")).ok);
    assert.ok((await post({ action: "guests_save", token: gal, lead_id: "G01", upserts: [{ id: "gx1", lead_id: "G01", name: "ותיק" }], deletes: [] })).ok);
    await boom("guests", "delete", true);
    const ups = Array.from({ length: 300 }, (_, i) => ({ id: "gn" + i, lead_id: "G01", name: "חדש " + i }));
    const r = await post({ action: "guests_save", token: gal, lead_id: "G01", upserts: ups, deletes: ["gx1"] });
    await boom("guests", "delete", false);
    assert.ok(r.error, JSON.stringify(r));
    assert.deepEqual((await q(`select id from guests where lead_id = 'G01'`)).map((x) => x.id), ["gx1"]);
  });

  await ok("מחיקה לצמיתות שנפלה באמצע (ההיסטוריה לא נמחקה): הליד והכל נשארים בסל", async () => {
    assert.ok((await lead("D01", { archived_at: "2026-02-01T00:00:00Z" })).ok);
    assert.ok((await post({ action: "upsert", token: gal, table: "activities", row: { id: "da1", lead_id: "D01", kind: "note", text: "x" } })).ok);
    assert.ok((await post({ action: "remove", token: gal, table: "leads", id: "D01" })).ok); // לסל המחזור
    await boom("activities", "delete", true);
    const r = await post({ action: "lead_purge", token: gal, id: "D01" }); // מחיקה לצמיתות שנופלת באמצע
    await boom("activities", "delete", false);
    assert.ok(r.error, JSON.stringify(r));
    assert.equal((await q(`select 1 from leads where id = 'D01'`)).length, 1);
    assert.equal((await q(`select 1 from activities where id = 'da1'`)).length, 1);
  });

  await ok("התנגשות (מישהו שינה בינתיים) עדיין מזוהה: שמירת משימות הזוג עם גרסה ישנה = conflict", async () => {
    assert.ok((await lead("C01", { status: "won" })).ok);
    const plan = await post({ action: "tasks_save", token: gal, id: "C01", tasks: [], rev: 0 });
    assert.ok(!plan.error || plan.code === "conflict", JSON.stringify(plan));
    const stale = await post({ action: "tasks_save", token: gal, id: "C01", tasks: [{ id: "t1", title: "x" }], rev: -5 });
    assert.ok(stale.code === "conflict" || /עודכנה/.test(String(stale.error)), JSON.stringify(stale));
  });

  console.log(`כל ${n} בדיקות השמירה בטרנזקציה אחת עברו`);
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
