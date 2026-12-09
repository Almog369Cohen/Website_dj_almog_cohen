import type { Activity, DB, Lead } from "./types";
import { normHandling } from "./leadSheet";
import { looseDate } from "./leadsGrid";

/**
 * חוק של Rever: ליד במצב טיפול "פולו אפ" או "לא זמין" הוא נקודה חשובה. הוא נשאר ב"נופלים בין הכיסאות"
 * (גם אם יש לו פולואפ עתידי) 14 יום מ-since, מסומן "⭐ חשוב". אחרי 14 יום חוזר ללוגיקה הרגילה (רדום וכו').
 * since = המאוחר מבין: הפעולה שקבעה את מצב הטיפול הזה, הקשר האחרון, והפולואפ אם הוא כבר עבר.
 * אין אף אחד מהם (ליד מיובא) → תאריך הפניה.
 */
const DAY = 86400000;
export const WATCH_DAYS = 14;
const WATCH = new Set(["פולואפ", "לאזמין"]);
const squash = (h?: string | null) => normHandling(h).replace(/ /g, "");
export const isWatchHandling = (h?: string | null) => WATCH.has(squash(h));

const t = (iso?: string | null) => {
  if (!iso) return NaN;
  const n = Date.parse(iso);
  return Number.isFinite(n) ? n : looseDate(iso);
};

/** לכל ליד: מתי נקבע לאחרונה מצב טיפול "פולו אפ" / "לא זמין" (לפי יומן הפעולות) */
export function watchSetAt(activities: Pick<Activity, "lead_id" | "kind" | "text" | "at">[] = []): Map<string, number> {
  const out = new Map<string, number>();
  for (const a of activities) {
    if (a.kind !== "status") continue;
    const m = /^מצב טיפול: "(.*)"/.exec(a.text ?? "");
    if (!m || !isWatchHandling(m[1])) continue;
    const at = t(a.at);
    if (Number.isFinite(at) && at > (out.get(a.lead_id) ?? -Infinity)) out.set(a.lead_id, at);
  }
  return out;
}

export interface Watch {
  since: number;
  /** ימים שנשארו בקבוצה (1–14) */
  left: number;
}
/** הליד "חשוב" עכשיו? (מצב טיפול פולו אפ / לא זמין, פתוח, לא בארכיון, ופחות מ-14 יום מ-since) */
export function followupWatch(l: Lead, setAt: Map<string, number>, now = Date.now()): Watch | null {
  if (!isWatchHandling(l.handling_status) || l.archived_at || l.status === "won" || l.status === "lost") return null;
  const fu = t(l.next_followup);
  const cands = [setAt.get(l.id), t(l.last_contact), fu < now ? fu : NaN].filter((x): x is number => x !== undefined && Number.isFinite(x));
  const since = cands.length ? Math.max(...cands) : t(l.inquiry_at);
  if (!Number.isFinite(since)) return null;
  const days = Math.max(0, Math.floor((now - since) / DAY));
  if (days >= WATCH_DAYS) return null;
  return { since, left: WATCH_DAYS - days };
}
/** כל הלידים החשובים עכשיו: id → Watch */
export function watchMap(db: Pick<DB, "leads"> & Partial<Pick<DB, "activities">>, now = Date.now()): Map<string, Watch> {
  const setAt = watchSetAt(db.activities);
  const out = new Map<string, Watch>();
  for (const l of db.leads) {
    const w = followupWatch(l, setAt, now);
    if (w) out.set(l.id, w);
  }
  return out;
}

/**
 * לידים שנופלים בין הכיסאות: ליד פתוח שאין לו פולואפ קבוע.
 * (ליד עם פולואפ, גם באיחור, כבר מופיע ב"פולואפים להיום", אז לא מכפילים.)
 */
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
