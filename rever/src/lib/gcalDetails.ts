// תוכן מיומן גוגל בפריט ביומן: מי יצר (שם עובד לפי "מייל גוגל"), אירוע חוזר, קישורים בתיאור
import type { CalendarItem, Member } from "./types";
export { linkParts } from "../../supabase/functions/_shared/gcalText";

const norm = (e?: string) => String(e ?? "").trim().toLowerCase();

/** "נוצר ע״י": שם העובד אם המייל שלו ב-"מייל גוגל" שלו, אחרת המייל עצמו. יוצר = מארגן אם אין יוצר */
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

/** "נוצר ע״י": רק שם, אף פעם לא מייל. עובד לפי "מייל גוגל"; אחרת החלק שלפני ה-@ */
export function creatorName(item: Pick<CalendarItem, "creator_email" | "organizer_email">, members: Member[]): string {
  const e = norm(item.creator_email) || norm(item.organizer_email);
  if (!e) return "";
  const m = members.find((x) => norm(x.google_email) === e);
  if (m) return m.name;
  const local = e.split("@")[0] ?? "";
  return /group\.calendar|^[a-z0-9]{20,}$/.test(e) ? "" : local;
}

/** הכלל של אירוע חוזר, מהמופעים שנטענו: "כל יום" / "בימי חול" / "כל שבוע" / "כל שבועיים" / "כל חודש" */
export function recurrenceText(item: Pick<CalendarItem, "recurring_event_id">, items: Pick<CalendarItem, "recurring_event_id" | "start">[]): string {
  if (!item.recurring_event_id) return "";
  const days = [...new Set(items.filter((x) => x.recurring_event_id === item.recurring_event_id).map((x) => Math.round(+new Date(new Date(x.start).toDateString()) / 86400000)))].sort((a, b) => a - b);
  if (days.length < 2) return "חוזר";
  const gaps = days.slice(1).map((d, i) => d - days[i]);
  const all = (n: number) => gaps.every((g) => g === n);
  if (all(1)) return "כל יום";
  if (gaps.every((g) => g === 1 || g === 3) && days.every((d) => { const w = new Date(d * 86400000).getUTCDay(); return w !== 5 && w !== 6; })) return "בימי חול";
  if (gaps.every((g) => g === 1 || g === 2 || g === 3) && days.every((d) => new Date(d * 86400000).getUTCDay() !== 6)) return "בימי חול";
  if (all(7)) return "כל שבוע";
  if (all(14)) return "כל שבועיים";
  if (gaps.every((g) => g >= 28 && g <= 31)) return "כל חודש";
  return "חוזר";
}

/**
 * "פתח בגוגל ↗" לפריט מגוגל: הקישור ששמרנו מגוגל (html_link), ואם אין, נבנה מ-gcal_id + היומן של הקטגוריה (eid כמו של גוגל).
 * בלי יומן ידוע: היום ביומן גוגל. רק קישור לפתיחה, בלי שום כתיבה. "" = פריט לא מגוגל
 */
export function googleOpenLink(item: Pick<CalendarItem, "source" | "html_link" | "gcal_id" | "start">, calId?: string): string {
  if (item.source !== "google") return "";
  if (item.html_link && /^https:\/\/(www\.google\.com|calendar\.google\.com)\//.test(item.html_link)) return item.html_link;
  if (!item.gcal_id && !item.html_link) return "";
  if (item.gcal_id && calId) {
    const raw = new TextEncoder().encode(`${item.gcal_id} ${calId}`);
    const eid = btoa(String.fromCharCode(...raw)).replace(/=+$/, "");
    return `https://www.google.com/calendar/event?eid=${encodeURIComponent(eid)}`;
  }
  const d = new Date(item.start);
  return isNaN(+d) ? "https://calendar.google.com/calendar/r" : `https://calendar.google.com/calendar/r/day/${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}
