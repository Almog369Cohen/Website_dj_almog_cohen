/**
 * פעולה על כמה לידים בבת אחת. בשרת: leads_bulk ב-Code.gs (אותם כללים). כאן: הגרסה המקומית (דמו / בדיקות) והטיפוסים.
 * prev = הערכים הקודמים של מה שהשתנה, כך שביטול = אותה פעולה עם prev.
 */
import type { DB, Lead } from "./types";
import { H_WON, statusFromHandling } from "./leadSheet";

export const BULK_FIELDS = ["next_followup", "followup_note", "assigned_to", "handling_status", "lost_reason", "archived_at", "last_contact"] as const;
export type BulkField = (typeof BULK_FIELDS)[number];
export interface BulkItem {
  id: string;
  set: Partial<Record<BulkField | "status", string>>;
}
export interface BulkResult {
  changed: number;
  prev: BulkItem[];
}
export const BULK_MAX = 600;
/** "לבחור את כל N המסוננים": עד 1,000 בבת אחת, נשלח בקבוצות של 200 (התקדמות + ביטול אחד) */
export const BULK_ALL_MAX = 1000;
export const BULK_BATCH = 200;

export function applyBulkLocal(db: DB, items: BulkItem[], note: string, me: { id: string; canDelete: boolean }, newId: () => string): BulkResult {
  if (items.length > BULK_MAX) throw new Error(`יותר מדי לידים בבת אחת (עד ${BULK_MAX})`);
  const now = new Date().toISOString();
  const prev: BulkItem[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    if (!it?.id || seen.has(it.id)) continue;
    seen.add(it.id);
    const l = db.leads.find((x) => x.id === it.id) as (Lead & Record<string, unknown>) | undefined;
    if (!l || l.deleted_at) continue;
    const before: BulkItem["set"] = {};
    let any = false;
    for (const k of BULK_FIELDS) {
      if (!(k in it.set)) continue;
      const v = String(it.set[k] ?? "").trim().slice(0, 500);
      if (k === "archived_at" && !me.canDelete) throw new Error("אין הרשאה להעביר לארכיון");
      if (k === "handling_status" && v === H_WON) throw new Error("סגירת אירוע: מהכרטיס של כל ליד");
      if (k === "assigned_to" && v && !db.members.some((m) => m.id === v)) throw new Error("עובד לא מוכר");
      if (String(l[k] ?? "") === v) continue;
      before[k] = String(l[k] ?? "");
      (l as Record<string, unknown>)[k] = v || undefined;
      any = true;
    }
    if (!any) continue;
    if ("handling_status" in before) {
      const st = it.set.status && "handling_status" in it.set ? (it.set.status as Lead["status"]) : statusFromHandling(String(l.handling_status ?? ""));
      if (l.status !== st) (before.status = l.status), (l.status = st);
    }
    l.row_rev = (Number(l.row_rev) || 0) + 1;
    if (note) db.activities.push({ id: newId(), lead_id: l.id, kind: "note", text: note, at: now, by: me.id });
    prev.push({ id: l.id, set: before });
  }
  return { changed: prev.length, prev };
}

/** חלוקה לבקשות של עד 300 (בקשה אחת קטנה מספיק, וגם לא נתקעת) */
export const chunks = <T,>(a: T[], n = 300): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
