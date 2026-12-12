/**
 * הסוגים של רבר ביומן (מקרא קבוע): משימות + כל קטגוריות הפגישה. רשימת הפגישות: מקום אחד, calCats.MEETING_CATS
 * (גם הספירה במסך "היום"). השם והצבע: מהקטגוריה בהגדרות (calendar_cats), ברירת המחדל כאן
 */
import type { CalendarCat } from "./agenda";
import { calendarCats } from "./agenda";
import type { Settings } from "./types";
import { MEETING_CATS } from "../../supabase/functions/_shared/calCats";

const DEFAULT_LABEL: Record<string, string> = { tasks: "משימות", new_client: "פגישה עם לקוח חדש", existing_client: "לקוח קיים / סבב לוקיישנים", supplier_client: "לקוח & ספק", meeting: "פגישה" };
export const MEETING_KINDS = ["tasks", ...MEETING_CATS].map((id) => ({ id, cat: id, label: DEFAULT_LABEL[id] ?? id }));
export type MeetingKind = string;
const FALLBACK: Record<string, CalendarCat["color"]> = { tasks: "teal", new_client: "violet", supplier_client: "blue", existing_client: "gold", meeting: "violet" };

/** המקרא: ארבעת הסוגים עם הצבע הנוכחי שלהם */
export function legendItems(settings?: Pick<Settings, "calendar_cats">) {
  const cats = calendarCats(settings);
  // השם והצבע מהקטגוריה, בדיוק כמו ב"היומנים שלי" (calendar_cats). סוג שאין לו קטגוריה במשרד הזה: לא במקרא
  return MEETING_KINDS.flatMap((k) => {
    const c = cats.find((x) => x.id === k.cat);
    return c ? [{ ...k, label: c.label || k.label, color: c.color ?? FALLBACK[k.id] }] : [];
  });
}
/** לאיזה סוג שייך פריט ביומן (לפי הקטגוריה; משימת צוות = משימות). אחר = null */
export function kindOf(a: { cat?: string; task_id?: string }): MeetingKind | null {
  if (a.task_id) return "tasks";
  return MEETING_KINDS.find((k) => k.cat === a.cat)?.id ?? null;
}
/** ספירה לפי סוג (לא נספר מה שלא שייך לאף סוג) */
export function countByKind(items: { cat?: string; task_id?: string }[]): Record<MeetingKind, number> {
  const out = Object.fromEntries(MEETING_KINDS.map((k) => [k.id, 0])) as Record<MeetingKind, number>;
  for (const a of items) {
    const k = kindOf(a);
    if (k) out[k]++;
  }
  return out;
}
