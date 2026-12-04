import type { Change, Row } from "./runtime.ts";

/**
 * שמירת השינויים של בקשה אחת ב-Postgres, לפי הסדר:
 * 1. עדכונים עם "השווה והחלף" (גרסת משימות הזוג, מוני ניסיונות כניסה). אם מישהו אחר שינה בינתיים: עוצרים לפני כל כתיבה אחרת.
 * 2. שורות חדשות (לפי סדר הטבלאות, כדי שליד קיים לפני ההיסטוריה שלו).
 * 3. שאר העדכונים: רק העמודות שהשתנו.
 * 4. מחיקות (בסדר הפוך).
 */
export class CasConflict extends Error {
  constructor(public table: string, public fields: string[]) {
    super("conflict");
  }
}
export const CONFLICT_TASKS = "הרשימה עודכנה בינתיים. טוענים מחדש";
export const CONFLICT_OTHER = "מישהו אחר עדכן בדיוק עכשיו. נסו שוב";
export const conflictBody = (e: CasConflict) => JSON.stringify({ error: e.fields.includes("client_tasks_rev") ? CONFLICT_TASKS : CONFLICT_OTHER, code: "conflict" });

/** הממשק המינימלי של supabase-js שבו משתמשים (כדי שאפשר יהיה לבדוק בלי רשת) */
// deno-lint-ignore no-explicit-any
type Q = any;
export interface DbLike {
  from(table: string): Q;
}

export async function persist(db: DbLike, changes: Change[], tableOrder: string[]) {
  const rank = (t: string) => tableOrder.indexOf(t);
  const fail = (t: string, error: { message: string } | null) => {
    if (error) throw new Error(`${t}: ${error.message}`);
  };
  for (const c of changes.filter((c) => c.op === "update" && c.expect)) {
    let q = db.from(c.table).update(c.values).eq("id", c.id);
    for (const [k, v] of Object.entries(c.expect as Row)) q = v === null ? q.is(k, null) : q.eq(k, v);
    const { data, error } = await q.select("id");
    fail(c.table, error);
    if (!(data ?? []).length) throw new CasConflict(c.table, Object.keys(c.expect as Row));
  }
  for (const c of changes.filter((c) => c.op === "insert").sort((a, b) => rank(a.table) - rank(b.table))) {
    const { error } = await db.from(c.table).insert(c.values);
    fail(c.table, error);
  }
  for (const c of changes.filter((c) => c.op === "update" && !c.expect)) {
    const { error } = await db.from(c.table).update(c.values).eq("id", c.id);
    fail(c.table, error);
  }
  for (const c of changes.filter((c) => c.op === "delete").sort((a, b) => rank(b.table) - rank(a.table))) {
    const { error } = await db.from(c.table).delete().eq("id", c.id);
    fail(c.table, error);
  }
}
