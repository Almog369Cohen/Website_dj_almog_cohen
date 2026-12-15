/**
 * תאריך בלחיצה: "היום / מחר / בעוד שבוע" ליד שדות תאריך (משימה, פגישה, פולואפ). טהור (tests/date-chips.test.ts).
 * date = "YYYY-MM-DD" (input type=date). datetime = "YYYY-MM-DDTHH:MM" (datetime-local): היום מתחלף, השעה נשארת (ריק = 10:00).
 */
import { ymd } from "./format";

export const QUICK_DAYS = [
  { id: "today", label: "היום", days: 0 },
  { id: "tomorrow", label: "מחר", days: 1 },
  { id: "week", label: "בעוד שבוע", days: 7 },
] as const;
export const DEFAULT_TIME = "10:00";

export const quickYmd = (days: number, now = new Date()) => ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));

/** הערך החדש לשדה אחרי לחיצה על צ'יפ */
export function applyQuick(value: string, days: number, kind: "date" | "datetime", now = new Date()): string {
  const d = quickYmd(days, now);
  if (kind === "date") return d;
  const t = /T(\d{2}:\d{2})/.exec(value ?? "")?.[1] ?? DEFAULT_TIME;
  return `${d}T${t}`;
}

/** הצ'יפ שמסומן (התאריך בשדה = היום / מחר / שבוע) */
export const quickOn = (value: string, days: number, now = new Date()) => !!value && String(value).slice(0, 10) === quickYmd(days, now);
