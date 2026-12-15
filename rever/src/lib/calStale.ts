/**
 * פס בראש היומן לכל הצוות: "היומן לא סונכרן מאז HH:MM" כשהסנכרון עם Google תקוע / נכשל.
 * הנתונים: gcal_freshness (rever-gcal, כל עובד). הסנכרון רץ כל 5 דקות; מעל STALE_MIN בלי סנכרון = תקוע.
 * טהור (נבדק ב-tests/cal-stale.test.ts).
 */
export const STALE_MIN = 30;
export interface Freshness {
  connected?: boolean;
  last_sync?: string | null;
  error?: boolean;
}
const hm = (d: Date) => new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
const dayKey = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(d);
/** הטקסט לפס, או null (מסונכרן / לא מחובר בכלל: אין מה להתריע לצוות) */
export function calStaleText(f: Freshness | null | undefined, now: Date = new Date()): string | null {
  if (!f || !f.connected) return null;
  const t = Date.parse(String(f.last_sync ?? ""));
  if (!Number.isFinite(t)) return "היומן עוד לא סונכרן עם Google. מה שמוצג כאן עלול להיות חסר";
  const mins = (now.getTime() - t) / 60000;
  if (!f.error && mins <= STALE_MIN) return null;
  const at = new Date(t);
  const when = dayKey(at) === dayKey(now) ? hm(at) : `${at.toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric" })} ${hm(at)}`;
  return `היומן לא סונכרן מאז ${when}. שינויים מגוגל מאז לא מופיעים כאן`;
}
