// תוכן מיומן Google בפריט ביומן: מי יצר (שם עובד לפי "מייל Google"), אירוע חוזר, קישורים בתיאור
import type { CalendarItem, Member } from "./types";
export { linkParts } from "../../supabase/functions/_shared/gcalText";

const norm = (e?: string) => String(e ?? "").trim().toLowerCase();

/** "נוצר ע״י": שם העובד אם המייל שלו ב-"מייל Google" שלו, אחרת המייל עצמו. יוצר = מארגן אם אין יוצר */
export function createdBy(item: Pick<CalendarItem, "creator_email" | "organizer_email">, members: Member[]): string {
  const e = norm(item.creator_email) || norm(item.organizer_email);
  if (!e) return "";
  return members.find((m) => norm(m.google_email) === e)?.name || e;
}

/** כמה מופעים של אותו אירוע חוזר נטענו (בטווח שבמערכת: 90 יום אחורה עד שנה קדימה) */
export function recurringCount(item: Pick<CalendarItem, "recurring_event_id">, items: CalendarItem[]): number {
  if (!item.recurring_event_id) return 0;
  return items.filter((x) => x.recurring_event_id === item.recurring_event_id).length;
}

/** שורה אחת מהתיאור (לרשימה) */
export const firstLine = (s?: string) => String(s ?? "").split("\n").map((x) => x.trim()).find(Boolean) ?? "";
