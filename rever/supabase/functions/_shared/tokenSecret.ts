/**
 * מפתח החתימה של כל האסימונים (עובד, זוג, מכשיר מוכר, מצב מנהל, state של גוגל, שמות ערוצי Realtime).
 *
 * ברירת מחדל (כמו קודם): app_config.SECRET במסד, נוצר אוטומטית בפעם הראשונה.
 * עם REVER_TOKEN_SECRET ב-Edge secrets: המפתח מגיע משם בלבד. לא נקרא מהמסד ולא נכתב אליו, כך שמי שמחזיק עותק של המסד
 * (או של גיבוי) לא יכול לזייף אסימונים. הערך הישן במסד (אם נשאר) מוחזר בנפרד, רק כדי לפתוח את טוקן הגוגל שהוצפן בו (v1)
 * ולהצפין אותו מחדש. משותף ל-rever-api / rever-gcal / rever-backup / rever-mcp.
 */
export const TOKEN_SECRET_ENV = "REVER_TOKEN_SECRET";

/** שורות app_config → הגדרות. envSecret ריק = בדיוק כמו קודם */
export function applyTokenSecret(cfg: Record<string, string>, envSecret?: string | null): { cfg: Record<string, string>; legacy?: string } {
  if (!envSecret) return { cfg };
  const legacy = cfg.SECRET;
  return { cfg: { ...cfg, SECRET: envSecret }, legacy: legacy && legacy !== envSecret ? legacy : undefined };
}
