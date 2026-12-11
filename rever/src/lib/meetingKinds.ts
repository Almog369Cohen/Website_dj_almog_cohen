/**
 * ארבעת הסוגים של רבר ביומן (מקרא קבוע, וגם לספירה במסך "היום"). הצבע: מהקטגוריה בהגדרות (מנהל יכול לשנות),
 * ברירת המחדל מ-DEFAULT_EXTRA_CATS (supabase/functions/_shared/calCats.ts) ו-BUILTIN_CATS (src/lib/agenda.ts)
 */
import type { CalendarCat } from "./agenda";
import { calendarCats } from "./agenda";
import type { Settings } from "./types";

export const MEETING_KINDS = [
  { id: "tasks", cat: "tasks", label: "משימות" },
  { id: "new_client", cat: "new_client", label: "פגישה עם לקוח חדש" },
  { id: "supplier_client", cat: "supplier_client", label: "לקוח & ספק" },
  { id: "existing_client", cat: "existing_client", label: "לקוח קיים / סבב לוקיישנים" },
] as const;
export type MeetingKind = (typeof MEETING_KINDS)[number]["id"];
const FALLBACK: Record<MeetingKind, CalendarCat["color"]> = { tasks: "teal", new_client: "violet", supplier_client: "blue", existing_client: "gold" };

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
  const out = { tasks: 0, new_client: 0, supplier_client: 0, existing_client: 0 } as Record<MeetingKind, number>;
  for (const a of items) {
    const k = kindOf(a);
    if (k) out[k]++;
  }
  return out;
}
