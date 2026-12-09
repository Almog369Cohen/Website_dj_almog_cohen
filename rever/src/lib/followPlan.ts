/**
 * פולואפ נגזר (תצוגה בלבד) ו"🗓 לתכנן פולואפים" (מנהל: תצוגה מקדימה, אישור, ביטול). שום דבר לא נכתב לגוגל.
 *
 * - צריך פולואפ: פתוח, בלי פולואפ, ולא "רדום"
 * - רדום: פתוח, בלי פולואפ, עדיין בשלב חדש / שיחה, ופנו לפני יותר מ-120 יום. לא בתורים היומיים (הצעה: "לא רלוונטי" בבת אחת)
 * - המתכנן: פנו לפני ≤30 יום → מחר 10:00; נקבעה פגישה → בעוד יומיים 10:00;
 *   31–120 יום (ושאר השלבים) → מפוזר על 10 ימי העבודה הבאים, עד 10 לכל מטפל ביום. ימי עבודה: א׳–ה׳
 */
import type { Lead } from "./types";
import { isOpenLead } from "./leadList";
import { looseDate } from "./leadsGrid";

export const DORMANT_DAYS = 120;
export const FRESH_DAYS = 30;
export const SPREAD_DAYS = 10;
export const PER_OWNER_DAY = 10;
const DAY = 86400000;

/** כמה ימים מאז הפניה (תאריך פניה, אחרת נוצר) */
export function ageDays(l: Pick<Lead, "inquiry_at" | "created_at">, now = new Date()): number {
  let t = looseDate(l.inquiry_at);
  if (Number.isNaN(t)) t = Date.parse(String(l.created_at ?? ""));
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, Math.floor((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - t) / DAY));
}
const earlyStage = (l: Pick<Lead, "status">) => l.status === "new" || l.status === "talk" || !l.status;

export function isDormant(l: Lead, now = new Date()): boolean {
  return isOpenLead(l) && !l.next_followup && earlyStage(l) && ageDays(l, now) > DORMANT_DAYS;
}
export function needsFollow(l: Lead, now = new Date()): boolean {
  return isOpenLead(l) && !l.next_followup && !isDormant(l, now);
}

/** 10:00 ביום המקומי d */
const at10 = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 10, 0, 0);
const isWorkday = (d: Date) => d.getDay() !== 5 && d.getDay() !== 6; // שישי / שבת
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** יום העבודה הראשון מ-d (כולל) */
const workdayFrom = (d: Date) => {
  let x = d;
  while (!isWorkday(x)) x = addDays(x, 1);
  return x;
};
/** ימי העבודה הבאים (מחר והלאה) */
export function nextWorkdays(now: Date, n: number): Date[] {
  const out: Date[] = [];
  for (let d = addDays(now, 1); out.length < n; d = addDays(d, 1)) if (isWorkday(d)) out.push(d);
  return out;
}
export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export interface PlanItem { id: string; owner: string; at: string; rule: "fresh" | "meeting" | "spread" }
export interface FollowPlan {
  items: PlanItem[];
  /** ספירה למטפל ליום: owner ("" = בלי מטפל) → YYYY-MM-DD → כמה */
  byOwnerDay: Record<string, Record<string, number>>;
  /** לא נכנסו (נגמר המקום ב-10 הימים) */
  overflow: number;
  dormant: number;
}

/** מה המתכנן יקבע. טהור: אותו קלט = אותה תוכנית (סדר: הוותיקים יותר בתוך כל מטפל מקבלים את הימים הראשונים) */
export function planFollowups(leads: Lead[], now = new Date()): FollowPlan {
  const items: PlanItem[] = [];
  const byOwnerDay: FollowPlan["byOwnerDay"] = {};
  const put = (owner: string, d: Date, id: string, rule: PlanItem["rule"]) => {
    const k = dayKey(d);
    (byOwnerDay[owner] ??= {})[k] = (byOwnerDay[owner][k] ?? 0) + 1;
    items.push({ id, owner, at: at10(d).toISOString(), rule });
  };
  const days = nextWorkdays(now, SPREAD_DAYS);
  const tomorrow = workdayFrom(addDays(now, 1));
  const spread: Lead[] = [];
  let dormant = 0;
  for (const l of leads) {
    if (isDormant(l, now)) dormant++;
    if (!needsFollow(l, now)) continue;
    const owner = l.assigned_to || "";
    if (l.status === "meeting") put(owner, workdayFrom(addDays(now, 2)), l.id, "meeting");
    else if (ageDays(l, now) <= FRESH_DAYS) put(owner, tomorrow, l.id, "fresh");
    else spread.push(l);
  }
  // פיזור שווה לכל מטפל על 10 ימי העבודה (הוותיקים קודם), עד PER_OWNER_DAY ביום (כולל מה שכבר נקבע לו לאותו יום)
  const byOwner = new Map<string, Lead[]>();
  for (const l of spread) byOwner.set(l.assigned_to || "", [...(byOwner.get(l.assigned_to || "") ?? []), l]);
  let overflow = 0;
  for (const [owner, list] of [...byOwner.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    list.sort((a, b) => ageDays(b, now) - ageDays(a, now) || a.id.localeCompare(b.id));
    list.forEach((l, i) => {
      const target = Math.floor((i * days.length) / list.length);
      const order = [...days.slice(target), ...days.slice(0, target)];
      const d = order.find((x) => (byOwnerDay[owner]?.[dayKey(x)] ?? 0) < PER_OWNER_DAY);
      if (!d) return void overflow++;
      put(owner, d, l.id, "spread");
    });
  }
  return { items, byOwnerDay, overflow, dormant };
}
