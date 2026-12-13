import type { DB, Lead } from "./types";
import { H_WON, normHandling } from "./leadSheet";
import { watchMap } from "../../supabase/functions/_shared/leadWatch";
/** ⭐ חשוב (פולו אפ / לא זמין, 14 יום): הקוד ב-_shared/leadWatch.ts (משותף לחוקים האוטומטיים בשרת) */
export { WATCH_DAYS, isWatchHandling, watchSetAt, followupWatch, watchMap, type Watch } from "../../supabase/functions/_shared/leadWatch";
const DAY = 86400000;

/**
 * "נסגר" = אירוע: אותו patch ל-WonModal (ליד קיים → אירוע) ול-"➕ אירוע חדש" (ליד חדש שנולד כאירוע).
 * הפולואפ של הליד (והודעה שממתינה) כבר לא רלוונטיים, אחרת כרטיס האירוע מציג "הבא: ליד חדש: …".
 * שכר הפקה רק במצב מנהל (השרת מתעלם בלעדיו).
 */
export function wonPatch(i: { date?: string; owner?: string; guests?: string | number; fee?: Pick<Lead, "fee_type" | "fee_value" | "fee_vat">; adminOn?: boolean }): Partial<Lead> {
  const patch: Partial<Lead> = { status: "won", handling_status: H_WON, event_date: i.date || undefined, assigned_to: i.owner || undefined, next_followup: undefined, followup_note: undefined, pending_message: undefined };
  if (i.guests !== undefined && i.guests !== "" && Number(i.guests) > 0) patch.guests = Number(i.guests);
  if (i.adminOn && i.fee?.fee_value) Object.assign(patch, i.fee);
  return patch;
}

export type StuckReason = "watch" | "new_untouched" | "quote_silent" | "no_followup";

const daysSince = (iso: string | undefined, now: number) => (iso ? Math.floor((now - +new Date(iso)) / DAY) : Infinity);

export function stuckLeads(db: Pick<DB, "leads"> & Partial<Pick<DB, "activities">>, now = Date.now()) {
  const out: { lead: Lead; reason: StuckReason; text: string; left?: number }[] = [];
  const watch = watchMap(db, now);
  for (const l of db.leads) {
    // חשוב (פולו אפ / לא זמין): תמיד כאן, גם עם פולואפ עתידי
    const w = watch.get(l.id);
    if (w) {
      out.push({ lead: l, reason: "watch", text: `מצב טיפול: ${normHandling(l.handling_status)}`, left: w.left });
      continue;
    }
    if (["won", "lost"].includes(l.status) || l.next_followup) continue;
    const touched = daysSince(l.last_contact, now);
    if (l.status === "new" && touched === Infinity && now - +new Date(l.created_at) >= DAY) {
      out.push({ lead: l, reason: "new_untouched", text: `ליד חדש שלא טופל ${Math.max(1, daysSince(l.created_at, now))} ימים` });
      continue;
    }
    if (l.status === "quote") {
      const quiet = touched;
      if (quiet >= 3 && quiet !== Infinity) {
        out.push({ lead: l, reason: "quote_silent", text: `הצעת מחיר בלי תגובה ${quiet} ימים` });
        continue;
      }
    }
    out.push({ lead: l, reason: "no_followup", text: "אין פולואפ קבוע" });
  }
  const rank: Record<StuckReason, number> = { watch: -1, new_untouched: 0, quote_silent: 1, no_followup: 2 };
  return out.sort((a, b) => rank[a.reason] - rank[b.reason] || (a.left ?? 0) - (b.left ?? 0) || +new Date(a.lead.created_at) - +new Date(b.lead.created_at));
}

/** ערך הצנרת: כמה כסף יושב בהצעות מחיר פתוחות, וכמה מהן לאירועים בחודשיים הקרובים */
export function pipeline(leads: Lead[], now = new Date()) {
  const open = leads.filter((l) => l.status === "quote" && (l.price ?? 0) > 0);
  const soon = new Date(now);
  soon.setMonth(soon.getMonth() + 2);
  const near = open.filter((l) => l.event_date && new Date(l.event_date) <= soon);
  const sum = (ls: Lead[]) => ls.reduce((s, l) => s + (l.price ?? 0), 0);
  return { count: open.length, total: sum(open), nearCount: near.length, near: sum(near) };
}
