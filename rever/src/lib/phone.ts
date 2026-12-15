/**
 * טלפון שמקלידים / מדביקים: ניקוי אחיד בכל השדות (הדבקה ויציאה מהשדה). פונקציות טהורות (tests/phone-normalize.test.ts).
 * - רווחים, מקפים, סוגריים, נקודות: יורדים.  ‎+972 / 972 / 00972 → 0.
 * - ישראלי: נייד / 07x (10 ספרות) = 050-1234567, קווי (9 ספרות) = 03-1234567. כמו בנתונים הקיימים ("050-0000000").
 * - מספר חו"ל (+ עם קידומת אחרת): נשאר עם + וספרות בלבד. משהו שאינו טלפון אחד (כמה מספרים, אותיות): לא נוגעים.
 * ההשוואה לכפילויות (phoneKey: 9 הספרות האחרונות) לא משתנה: אותן ספרות.
 */
export function normalizePhone(raw: string): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (!/^[\d\s+()\-./‎‏‪-‮]+$/.test(s)) return raw; // אותיות / פסיק: לא טלפון אחד
  let d = s.replace(/\D/g, "");
  const plus = /^[\s‎‏‪-‮]*(\+|00)/.test(s);
  if (plus && d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("972") && d.length >= 11 && d.length <= 13) d = "0" + d.slice(3).replace(/^0/, "");
  else if (plus && !d.startsWith("972")) return d.length >= 7 && d.length <= 15 ? "+" + d : raw;
  if (/^0[57]\d{8}$/.test(d)) return `${d.slice(0, 3)}-${d.slice(3)}`;
  if (/^0[2-489]\d{7}$/.test(d)) return `${d.slice(0, 2)}-${d.slice(2)}`;
  if (/^[57]\d{8}$/.test(d) && /^5/.test(d)) return `0${d.slice(0, 2)}-${d.slice(2)}`; // 501234567 (בלי 0)
  return d.length >= 7 && d.length <= 15 ? d : raw;
}

/** האם הטקסט נראה כמו טלפון אחד (להדבקה: רק אז מחליפים את מה שהודבק) */
export const looksLikePhone = (raw: string) => /^[\d\s+()\-./‎‏‪-‮]+$/.test(String(raw ?? "").trim()) && String(raw).replace(/\D/g, "").length >= 7;
