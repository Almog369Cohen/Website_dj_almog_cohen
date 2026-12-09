/** הצעת תוכנית תשלומים (מקדמה / ביניים / סופי) לפי אחוזים. רק הצעה: מוחלת בלחיצה על "להחיל", אף פעם לא אוטומטית */
import type { PlanPayment } from "./types";

export const DEFAULT_PLAN_PCTS = [30, 40, 30];
const NAMES = ["מקדמה", "תשלום ביניים", "תשלום סופי"];

const addDays = (ymd: string, n: number) => {
  const d = new Date(ymd + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * total: הסכום הכולל. pcts: אחוזים (סכום 100). מעוגל ל-100 ₪, והאחרון סוגר את ההפרש.
 * מועדים: מקדמה היום, ביניים 30 יום לפני האירוע (אם זה אחרי היום), סופי ביום האירוע.
 */
export function suggestPlan(total: number, today: string, eventDate?: string, pcts: number[] = DEFAULT_PLAN_PCTS): Omit<PlanPayment, "id">[] {
  if (!(total > 0)) return [];
  const sum = pcts.reduce((a, b) => a + b, 0);
  if (!pcts.length || pcts.some((p) => !(p > 0)) || Math.abs(sum - 100) > 0.01) pcts = DEFAULT_PLAN_PCTS;
  let left = total;
  return pcts.map((p, i) => {
    const last = i === pcts.length - 1;
    const amount = last ? left : Math.round((total * p) / 100 / 100) * 100;
    left -= amount;
    const mid = eventDate ? addDays(eventDate, -30) : undefined;
    const due = i === 0 ? today : last ? eventDate : mid && mid > today ? mid : undefined;
    return { name: pcts.length === 3 ? NAMES[i] : i === 0 ? "מקדמה" : last ? "תשלום סופי" : `תשלום ${i + 1}`, amount, ...(due ? { due } : {}) };
  });
}
