/**
 * P2: גאנט מהשיטס מעלה את גרסת כרטיס האירוע בהשווה והחלף (rever_apply + expect), לא "ישן + 1".
 * שמירה של הצוות שנכנסה בין הקריאה לכתיבה לא מקבלת את אותה גרסה (ואז המסך לא היה יודע שיש שינוי).
 * Postgres אמיתי (pglite). נתונים סינתטיים.
 */
import assert from "node:assert/strict";
import { makeGanttSync } from "../supabase/functions/rever-gcal/ganttSync.ts";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

(async () => {
  const pg = await freshPg();
  await pg.exec(`insert into leads (id, name, phone, status, event_type, source, event_file_url) values ('E1', 'דנה', '050', 'won', 'חתונה', 'אתר', 'https://docs.google.com/spreadsheets/d/1SyntheticGanttFileIdForTests_abcdefg/edit');
    insert into event_plans (id, row_rev) values ('E1', 4);`);
  const db = pgSupabase(pg);
  let race = true;
  // שמירה של עובד (גרסה 5) נכנסת בדיוק בין הקריאה לכתיבה של הגאנט
  const raced = { ...db, rpc: async (fn: string, args: Record<string, unknown>) => {
    if (fn === "rever_apply" && race) (race = false), await pg.query(`update event_plans set row_rev = 5, internal_notes = 'של הצוות' where id = 'E1'`);
    return db.rpc(fn, args);
  } };
  const sheet = [["משימה", "סטטוס"], ["טעימות", "בוצע"]];
  const g = makeGanttSync({
    db: raced,
    sheetsGet: async (_c, path) => (path.includes("/values/") ? { status: 200, json: { values: sheet } } : { status: 200, json: { sheets: [{ properties: { title: "גאנט" } }] } }),
    now: () => new Date("2026-12-14T10:00:00Z"),
    log: () => {},
    ping: () => {},
  });
  const r = await g.refresh({}, "E1");
  assert.ok(r.ok && !("error" in r.gantt && r.gantt.error), JSON.stringify(r));
  const p = (await pg.query<Record<string, unknown>>(`select row_rev, internal_notes, gantt from event_plans where id = 'E1'`)).rows[0];
  assert.equal(p.row_rev, 6, "הגרסה עלתה מעל השמירה של הצוות (לא 5 שוב)");
  assert.equal(p.internal_notes, "של הצוות");
  assert.ok(String(p.gantt).includes("טעימות"));
  console.log("✓ 1. גאנט: גרסת הכרטיס עולה בהשווה והחלף, גם כששמירה של הצוות נכנסה באמצע");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
