/**
 * הודעת שגיאה למסך: אף פעם לא טקסט טכני גולמי.
 * - אין רשת → "אין חיבור לאינטרנט…"
 * - הודעה בעברית (מהשרת שלנו, כבר מנוסחת) → כמו שהיא
 * - כל השאר → הודעה כללית שאומרת מה לעשות
 */
export const NET_ERROR = "אין חיבור לאינטרנט. בדקו את החיבור ונסו שוב";
export const GENERIC_ERROR = "משהו השתבש. רעננו את הדף ונסו שוב";

export function friendlyError(e: unknown): string {
  const msg = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  if (typeof navigator !== "undefined" && navigator.onLine === false) return NET_ERROR;
  if (/failed to fetch|networkerror|load failed|network request failed|fetch failed|ERR_INTERNET|ECONN|ETIMEDOUT|timeout/i.test(msg)) return NET_ERROR;
  if (/[֐-׿]/.test(msg) && !/__need:|PGRST|SQL|undefined|null|\bat\s+\w+\s*\(/.test(msg)) return msg;
  return GENERIC_ERROR;
}
