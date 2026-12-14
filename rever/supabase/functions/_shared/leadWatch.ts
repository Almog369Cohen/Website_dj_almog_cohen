/**
 * משותף ללקוח ולשרת (בלי תלות): תאריך חופשי מהגיליון, ו"⭐ חשוב" (פולו אפ / לא זמין, 14 יום).
 * src/lib/leadsGrid.ts ו-src/lib/leads.ts מייצאים מכאן.
 */
import { normHandling } from "./leadSheet.ts";

type Lead = { id: string; status?: string; handling_status?: string; archived_at?: string | null; next_followup?: string | null; last_contact?: string | null; inquiry_at?: string | null };
type Activity = { lead_id: string; kind: string; text: string; at: string };
type DB = { leads: Lead[]; activities?: Activity[] };
const DAY = 86400000;

/* ───── תאריכים: בגיליון יש "1/5/2026", "1.5.26", "2026-05-01", "05/2026", "מאי 2026" ───── */
const HE_MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
/** תאריך חופשי → מילישניות (UTC), או NaN */
export function looseDate(raw: unknown): number {
  const s = String(raw ?? "").trim();
  if (!s) return NaN;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const yr = (y: string) => (y.length === 2 ? 2000 + +y : +y);
  m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})\b/);
  if (m) return Date.UTC(yr(m[3]), +m[2] - 1, +m[1]);
  m = s.match(/^(\d{1,2})[./-](\d{4})$/);
  if (m) return Date.UTC(+m[2], +m[1] - 1, 1);
  const mi = HE_MONTHS.findIndex((x) => s.includes(x));
  m = s.match(/(\d{4})/);
  if (mi >= 0 && m) return Date.UTC(+m[1], mi, 1);
  return NaN;
}

/**
 * חוק של Rever: ליד במצב טיפול "פולו אפ" או "לא זמין" הוא נקודה חשובה. הוא נשאר ב"נופלים בין הכיסאות"
 * (גם אם יש לו פולואפ עתידי) 14 יום מ-since, מסומן "⭐ חשוב". אחרי 14 יום חוזר ללוגיקה הרגילה (רדום וכו').
 * since = המאוחר מבין: הפעולה שקבעה את מצב הטיפול הזה, הקשר האחרון, והפולואפ אם הוא כבר עבר.
 * אין אף אחד מהם (ליד מיובא) → תאריך הפניה.
 */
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
export function watchSetAt(activities: Activity[] = []): Map<string, number> {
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
  /** ⭐ סומן ידנית (ב8): בלי ספירה לאחור, נשאר עד שמורידים */
  manual?: boolean;
}

/* ───── ב8: ⭐ ידני. נשמר בהיסטוריה (activities, kind "status"), בלי עמודה חדשה. הרישום האחרון קובע ───── */
export const STAR_ON_TEXT = "⭐ סומן חשוב ידנית";
export const STAR_OFF_TEXT = "⭐ הסימון חשוב הוסר ידנית";
/** הסבר החוק (מוצג על המסך) */
export const IMPORTANT_RULE_TEXT = `⭐ חשוב אוטומטית: ליד פתוח שמצב הטיפול שלו "פולואפ" או "לא זמין", ל-${WATCH_DAYS} יום מהשינוי / הקשר האחרון. אפשר לסמן או להוריד ⭐ ידנית, והסימון הידני גובר על החוק.`;
/** לכל ליד: הסימון הידני האחרון (on/off) ומתי */
export function manualStars(activities: Activity[] = []): Map<string, { on: boolean; at: number }> {
  const out = new Map<string, { on: boolean; at: number }>();
  for (const a of activities) {
    if (a.kind !== "status") continue;
    const on = a.text === STAR_ON_TEXT ? true : a.text === STAR_OFF_TEXT ? false : null;
    if (on === null) continue;
    const at = t(a.at);
    const prev = out.get(a.lead_id);
    if (!Number.isFinite(at) || (prev && prev.at > at)) continue;
    out.set(a.lead_id, { on, at });
  }
  return out;
}
/**
 * חשוב עכשיו, עם הסימון הידני: ⭐ ידני = חשוב (ליד פתוח שלא בארכיון) עד שמורידים; הוסר ידנית = לא חשוב גם כשהחוק אומר כן.
 * הורדה ידנית מפסיקה לחול כשמצב הטיפול נקבע שוב ל"פולו אפ" / "לא זמין" אחריה (נקודה חשובה חדשה).
 */
export function importantNow(l: Lead, setAt: Map<string, number>, stars: Map<string, { on: boolean; at: number }>, now = Date.now()): Watch | null {
  const m = stars.get(l.id);
  if (m?.on) return l.archived_at || l.status === "won" || l.status === "lost" ? null : { since: m.at, left: WATCH_DAYS, manual: true };
  if (m && !m.on && !((setAt.get(l.id) ?? -Infinity) > m.at)) return null;
  return followupWatch(l, setAt, now);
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
export function watchMap(db: { leads: Lead[]; activities?: Activity[] }, now = Date.now()): Map<string, Watch> {
  const setAt = watchSetAt(db.activities);
  const stars = manualStars(db.activities);
  const out = new Map<string, Watch>();
  for (const l of db.leads) {
    const w = importantNow(l, setAt, stars, now);
    if (w) out.set(l.id, w);
  }
  return out;
}

/**
 * לידים שנופלים בין הכיסאות: ליד פתוח שאין לו פולואפ קבוע.
 * (ליד עם פולואפ, גם באיחור, כבר מופיע ב"פולואפים להיום", אז לא מכפילים.)
 */
