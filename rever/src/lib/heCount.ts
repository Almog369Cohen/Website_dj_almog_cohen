/**
 * מספר + שם עצם בעברית: 1 = יחיד ("ליד אחד", "משימה אחת"), אחרת "N לידים".
 * "הצג 1 לידים" → "הצג ליד אחד".
 */
const SINGULAR: Record<string, [string, "m" | "f"]> = {
  לידים: ["ליד", "m"],
  ספקים: ["ספק", "m"],
  אירועים: ["אירוע", "m"],
  זוגות: ["זוג", "m"],
  מוזמנים: ["מוזמן", "m"],
  משימות: ["משימה", "f"],
  פגישות: ["פגישה", "f"],
  שורות: ["שורה", "f"],
  תוצאות: ["תוצאה", "f"],
};
export function heCount(n: number, plural: string): string {
  const one = SINGULAR[plural];
  if (n === 1 && one) return `${one[0]} ${one[1] === "f" ? "אחת" : "אחד"}`;
  return `${n.toLocaleString("he-IL")} ${plural}`;
}
