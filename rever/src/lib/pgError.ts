/**
 * שגיאות Postgres שהמשתמש יכול לתקן → הודעה ברורה בעברית (במקום "null value in column ..." באנגלית).
 * אותה טבלה בדיוק ב-supabase/functions/rever-api/persist.ts (PG_MESSAGES). הבדיקות משוות.
 */
export const PG_MESSAGES: Record<string, string> = {
  "23502": "חסר שדה חובה. השלימו ונסו שוב",
  "23514": "אחד הערכים לא תקין. בדקו ונסו שוב",
  "23505": "הפריט כבר קיים",
  "23503": "הפריט שזה שייך אליו לא קיים (אולי נמחק). רעננו ונסו שוב",
  "22P02": "אחד המספרים לא תקין. בדקו ונסו שוב",
};
export class DbUserError extends Error {}
/** שגיאת supabase-js → Error. קוד מוכר = הודעה בעברית (DbUserError), אחרת ההודעה המקורית */
export function dbError(e: { message?: string; code?: string } | null | undefined): Error {
  const m = e?.code && PG_MESSAGES[e.code];
  return m ? new DbUserError(m) : new Error(e?.message ?? "שגיאה במסד");
}
