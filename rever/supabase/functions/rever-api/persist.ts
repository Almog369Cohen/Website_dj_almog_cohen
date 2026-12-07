import type { Change, Row } from "./runtime.ts";

/**
 * שמירת השינויים של בקשה אחת ב-Postgres, לפי הסדר:
 * 1. עדכונים עם "השווה והחלף" (גרסת משימות הזוג, מוני ניסיונות כניסה). אם מישהו אחר שינה בינתיים: עוצרים לפני כל כתיבה אחרת.
 * 2. שורות חדשות (לפי סדר הטבלאות, כדי שליד קיים לפני ההיסטוריה שלו).
 * 3. שאר העדכונים: רק העמודות שהשתנו.
 * 4. מחיקות (בסדר הפוך).
 */
/** חייב להתאים ל-src/lib/pgError.ts (הבדיקות משוות) */
export const PG_MESSAGES: Record<string, string> = {
  "23502": "חסר שדה חובה. השלימו ונסו שוב",
  "23514": "אחד הערכים לא תקין. בדקו ונסו שוב",
  "23505": "הפריט כבר קיים",
  "23503": "הפריט שזה שייך אליו לא קיים (אולי נמחק). רעננו ונסו שוב",
  "22P02": "אחד המספרים לא תקין. בדקו ונסו שוב",
};
export class DbUserError extends Error {}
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
  rpc?(fn: string, args: Record<string, unknown>): Promise<{ data: unknown; error: { message: string; code?: string } | null }>;
}

/** הפונקציה rever_apply (מיגרציה 017) עוד לא במסד: שומרים בדרך הישנה, שינוי אחרי שינוי */
const missingFn = (e: { message: string; code?: string }) => e.code === "PGRST202" || e.code === "42883" || /unknown rpc|could not find the function/i.test(e.message);

/**
 * שמירה בטרנזקציה אחת (rever_apply): הכל או כלום, בקריאה אחת. אותו סדר ואותן שגיאות כמו persistSteps
 */
export async function persist(db: DbLike, changes: Change[], tableOrder: string[]) {
  if (!changes.length) return;
  if (db.rpc) {
    const { error } = await db.rpc("rever_apply", { p_changes: changes.map(({ table, op, id, values, expect }) => ({ table, op, id, ...(values ? { values } : {}), ...(expect ? { expect } : {}) })), p_order: tableOrder });
    if (!error) return;
    if (!missingFn(error)) {
      if (error.code === "RV409") {
        const [, t = "", fields = ""] = /^cas:([^:]*):(.*)$/.exec(error.message) ?? [];
        throw new CasConflict(t, fields.split(",").filter(Boolean));
      }
      if (error.code && PG_MESSAGES[error.code]) throw new DbUserError(PG_MESSAGES[error.code]); // המשתמש יכול לתקן: הודעה בעברית
      throw new Error(`rever_apply: ${error.message}`);
    }
  }
  await persistSteps(db, changes, tableOrder);
}

export const INSERT_CHUNK = 500;
/** הדרך הישנה (בלי 017 / בלי rpc): שינוי אחרי שינוי. נפילה באמצע משאירה חצי */
export async function persistSteps(db: DbLike, changes: Change[], tableOrder: string[]) {
  const rank = (t: string) => tableOrder.indexOf(t);
  const fail = (t: string, error: { message: string; code?: string } | null) => {
    if (!error) return;
    if (error.code && PG_MESSAGES[error.code]) throw new DbUserError(PG_MESSAGES[error.code]); // המשתמש יכול לתקן: הודעה בעברית
    throw new Error(`${t}: ${error.message}`);
  };
  for (const c of changes.filter((c) => c.op === "update" && c.expect)) {
    let q = db.from(c.table).update(c.values).eq("id", c.id);
    for (const [k, v] of Object.entries(c.expect as Row)) q = v === null ? q.is(k, null) : q.eq(k, v);
    const { data, error } = await q.select("id");
    fail(c.table, error);
    if (!(data ?? []).length) throw new CasConflict(c.table, Object.keys(c.expect as Row));
  }
  // שורות חדשות: בקשה אחת לכל טבלה (ייבוא של 1500 מוזמנים = 3 בקשות, לא 1500), בחלקים של 500
  const inserts = changes.filter((c) => c.op === "insert");
  for (const t of [...new Set(inserts.map((c) => c.table))].sort((a, b) => rank(a) - rank(b))) {
    const rows = inserts.filter((c) => c.table === t).map((c) => c.values);
    for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
      const { error } = await db.from(t).insert(rows.slice(i, i + INSERT_CHUNK));
      // שורה שמישהו אחר יצר בדיוק עכשיו (למשל כרטיס אירוע): התנגשות, המסך שולח שוב וזה הופך לעדכון
      if (error && (error as { code?: string }).code === "23505") throw new CasConflict(t, ["id"]);
      fail(t, error);
    }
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
