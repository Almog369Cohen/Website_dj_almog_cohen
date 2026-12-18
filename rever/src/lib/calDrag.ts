/**
 * גרירה ביומן: רק פריטים של רבר. פולואפ (next_followup של הליד) ומשימת צוות (due).
 * פריט מגוגל / מטבלת היומן / יום אירוע: לא נגרר (🔒). אף פעם לא כותבים לגוגל: השינוי נשמר רק בליד / במשימה.
 * טהור; נבדק ב-tests/cal-drag.test.ts
 */
import type { AgendaItem } from "./agenda";

export type DragKind = "followup" | "task";
/** מה אפשר לגרור: פולואפ של ליד (לא מקושר לפריט ביומן) או משימת צוות. כל השאר = null */
export function dragKind(a: Pick<AgendaItem, "kind" | "src" | "item_id" | "task_id" | "lead_id" | "key" | "status" | "locked">): DragKind | null {
  if (a.src === "google" || a.item_id || a.locked) return null;
  if (a.task_id && a.status !== "done") return "task";
  if (a.kind === "followup" && a.lead_id && !a.task_id && a.key.startsWith("f")) return "followup";
  return null;
}
/** הצמדה ל-15 דקות, בתוך היום (0 עד 23:45) */
export const snap15 = (min: number) => Math.max(0, Math.min(23 * 60 + 45, Math.round(min / 15) * 15));
const pad = (n: number) => String(n).padStart(2, "0");

export interface DropTarget {
  /** היום (YYYY-MM-DD, שעון מקומי) */
  day: string;
  /** דקות מתחילת היום (בגריד של שעות). בלי = רק היום משתנה, השעה נשארת */
  min?: number;
}
/**
 * מה נשמר בשחרור. followup: next_followup חדש (ISO), אותה שעה אם הגרירה הייתה רק ליום. task: due = היום, ו-time = השעה במשבצת (רבעי שעה), או השעה הקודמת אם נגרר רק ליום.
 * null = לא השתנה כלום
 */
export function dropPatch(
  kind: DragKind,
  cur: { start: string; due?: string; due_time?: string },
  t: DropTarget,
): { field: "next_followup" | "due"; value: string; old: string | undefined; time?: string; oldTime?: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t.day)) return null;
  if (kind === "task") {
    // ארד 18.12: גרירת משימה לשעה (גם חצאי שעות) שומרת גם את השעה (tasks.due_time, מיגרציה 049). בלי שעה בגרירה = השעה נשארת
    const old = cur.due;
    const min = t.min !== undefined ? snap15(t.min) : undefined;
    const time = min !== undefined ? `${pad(Math.floor(min / 60))}:${pad(min % 60)}` : cur.due_time || undefined;
    if (old?.slice(0, 10) === t.day && (time ?? "") === (cur.due_time ?? "")) return null;
    return { field: "due", value: t.day, old, ...(time ? { time } : {}), ...(cur.due_time ? { oldTime: cur.due_time } : {}) };
  }
  const s = new Date(cur.start);
  const min = t.min === undefined ? s.getHours() * 60 + s.getMinutes() : snap15(t.min);
  const [y, m, d] = t.day.split("-").map(Number);
  const next = new Date(y, m - 1, d, Math.floor(min / 60), min % 60);
  if (+next === +s) return null;
  return { field: "next_followup", value: next.toISOString(), old: cur.start };
}
/** "יום ד׳ 17.12 · 10:30" לתווית בזמן הגרירה ולהודעה */
export function dropText(t: DropTarget, keepTime?: string) {
  const [y, m, d] = t.day.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const L = ["א", "ב", "ג", "ד", "ה", "ו", "ש"][dt.getDay()];
  const day = dt.getDay() === 6 ? `שבת ${d}.${m}` : `יום ${L}׳ ${d}.${m}`;
  const min = t.min !== undefined ? snap15(t.min) : undefined;
  const tm = min !== undefined ? `${pad(Math.floor(min / 60))}:${pad(min % 60)}` : keepTime;
  return tm ? `${day} · ${tm}` : day;
}
