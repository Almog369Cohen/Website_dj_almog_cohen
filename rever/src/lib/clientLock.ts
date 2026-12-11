/** נעילה מדורגת של כניסת הזוג (חייב להתאים ל-CLIENT_LOCK_STEPS_MIN / clientWait_ ב-Code.gs): כל 5 טעויות ברצף */
export const CLIENT_LOCK_STEPS_MIN = [15, 60, 24 * 60];
/** כמה לחכות, בעברית */
export function clientWait(ms: number) {
  const m = Math.ceil(ms / 60000);
  if (m <= 60) return m === 60 ? "שעה" : `${m} דקות`;
  return `${Math.ceil(m / 60)} שעות`;
}
