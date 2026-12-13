// תבנית המשימות לכל אירוע: הקוד המשותף נמצא ב-supabase/functions/_shared/taskTemplate.ts (גם ייבוא תיקי האירוע בשרת משתמש בו).
export * from "../../supabase/functions/_shared/taskTemplate";

import { TEMPLATE_BY, parseTaskTemplate as parseTpl } from "../../supabase/functions/_shared/taskTemplate";
import type { Lead, TeamTask } from "./types";

const addDaysYmd = (ymd: string, d: number) => new Date(Date.parse(ymd + "T00:00:00Z") + d * 864e5).toISOString().slice(0, 10);
/**
 * מה שהטריגר בשרת (מיגרציה 023: rever_event_tasks, גם ב-insert וגם ב-update) יוצר כשליד נהיה "won" לראשונה.
 * לדמו (LocalRepo) ולבדיקות. בלי צ'קליסט (לאירוע חדש עוד אין): הכל "open". אירוע שתאריכו עבר = כלום.
 */
export function eventTemplateTasks(lead: Pick<Lead, "id" | "event_date">, rawTemplate: string | undefined, today: string, existing: Set<string> = new Set()): TeamTask[] {
  if (lead.event_date && lead.event_date < today) return [];
  const nd = "אין תאריך חתונה";
  return parseTpl(rawTemplate)
    .filter((it) => !existing.has(`tpl:${lead.id}:${it.id}`))
    .map((it) => {
      const closing = it.anchor === "close";
      const days = Math.round(Number(closing ? it.days : it.days_before)) || 0;
      const due = closing ? addDaysYmd(today, days) : lead.event_date ? addDaysYmd(lead.event_date, -days) : undefined;
      const note = it.note?.trim() || undefined;
      const t: TeamTask = { id: `tpl:${lead.id}:${it.id}`, title: it.label.trim().slice(0, 200), status: "open", lead_id: lead.id, created_by: TEMPLATE_BY, template_id: it.id, due_manual: false, who: it.who === "couple" ? "couple" : "production" };
      if (it.owner) t.assignee = it.owner;
      if (due) t.due = due;
      const notes = due ? note : [nd, note].filter(Boolean).join(" · ");
      if (notes) t.notes = notes;
      return t;
    });
}
