import type { DB, Lead, TeamTask } from "./types";
import type { PlanView } from "./events";
import { byTime, daysUntil, eventProgress } from "./events";
import { guestSummary } from "./guests";
import { moneyOf } from "./money";
import { parseTasks } from "./tasks";
import { sectionsOf } from "./portal";
import { nis } from "./format";

/**
 * כרטיס אירוע / ליד: "מה הלאה" ושורות הסיכום של האקורדיונים. רק לוגיקה (נבדק ביחידה).
 * כסף: רק למי שרואה מחירים (prices). משימות הזוג (who = couple) לא נחשבות "הפעולה הבאה" של הצוות.
 */

export type NextUp =
  | { kind: "task"; task: TeamTask; late: number; more: number }
  | { kind: "followup"; at: string; note?: string; late: boolean }
  | null;

const dayDiff = (a: string, b: string) => Math.round((Date.parse(a + "T00:00:00Z") - Date.parse(b + "T00:00:00Z")) / 864e5);

/** הפעולה הבאה: המשימה הפתוחה הכי מוקדמת של הצוות לאירוע (עם תאריך קודם, אחר כך בלי), ואם אין: הפולואפ של הליד */
export function nextUp(tasks: TeamTask[], lead: Pick<Lead, "id" | "next_followup" | "followup_note">, today: string): NextUp {
  const open = tasks
    .filter((t) => t.lead_id === lead.id && t.status !== "done" && t.who !== "couple")
    .sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.title.localeCompare(b.title, "he"));
  if (open.length) {
    const t = open[0];
    return { kind: "task", task: t, late: t.due && t.due < today ? dayDiff(today, t.due) : 0, more: open.length - 1 };
  }
  if (lead.next_followup) return { kind: "followup", at: lead.next_followup, note: lead.followup_note, late: lead.next_followup.slice(0, 10) < today };
  return null;
}

export const lateText = (days: number) => (days === 1 ? "באיחור יום" : days === 2 ? "באיחור יומיים" : `באיחור ${days} ימים`);

/** שורת הסיכום לכל חלק בכרטיס האירוע (לפי מזהה הלשונית הישנה) */
export function eventSummaries(db: Pick<DB, "tasks" | "guests" | "files">, l: Lead, v: PlanView, o: { prices: boolean; today: string }) {
  const out: Record<string, string> = {};
  const rows = v.timeline.filter((t) => t.title || t.time);
  const first = [...rows].filter((t) => t.time).sort(byTime)[0]?.time; // לפי סדר הערב (אחרי חצות = בסוף), כמו בלו״ז
  out.timeline = rows.length ? `${rows.length} שורות${first ? ` · מ-${first}` : ""}` : "עוד אין לו״ז";
  const closed = v.suppliers.filter((s) => s.confirmed).length;
  out.suppliers = v.suppliers.length ? `${v.suppliers.length} · ${closed} סגורים` : "עוד אין ספקים";
  const openTeam = db.tasks.filter((t) => t.lead_id === l.id && t.status !== "done" && t.who !== "couple");
  const lateTeam = openTeam.filter((t) => t.due && t.due < o.today).length;
  // מספר מוכנות אחד (כמו ברשימה ובראש הכרטיס): eventProgress
  out.prep = `${eventProgress(v, daysUntil(l.event_date), db.tasks.filter((t) => t.lead_id === l.id)).label} · ${openTeam.length} משימות פתוחות${lateTeam ? ` (${lateTeam} באיחור)` : ""}`;
  const ct = parseTasks(v.plan.client_tasks);
  out.tasks = ct.length ? `${ct.length} · ${ct.filter((t) => t.done).length} הושלמו` : "עוד אין משימות לזוג";
  const g = guestSummary((db.guests ?? []).filter((x) => x.lead_id === l.id));
  out.guests = g.rows ? `${g.people} · ${g.yes} אישרו` : "עוד אין מוזמנים";
  const files = (db.files ?? []).filter((f) => f.lead_id === l.id).length;
  out.docs = files ? `${files} מסמכים` : "אין מסמכים";
  if (o.prices) out.payments = moneyLine(l);
  const sec = sectionsOf(v.plan.portal_sections);
  const shown = Object.values(sec).filter(Boolean).length;
  const active = !!(v.plan.portal_enabled && v.plan.portal_token);
  out.portal = active && !shown ? "⚠ פעיל · הזוג יראה דף ריק" : `${active ? "פעיל" : "כבוי"} · ${shown} חלקים מוצגים`;
  return out;
}

/** "שולם 60% · נותר ₪24,000" (רק למי שרואה מחירים) */
export function moneyLine(l: Lead) {
  const m = moneyOf(l);
  if (!m.total) return "אין סכומים";
  const pct = Math.round((m.paid / m.total) * 100);
  return `שולם ${pct}% · נותר ${nis(m.remaining)}${m.late ? ` · ${m.late} באיחור` : ""}`;
}
