/**
 * הסינונים של רשימת הלידים (FilterBar + "🎚 סינון מתקדם"), ותצוגות שמורות.
 * סטאטוס, מטפל, מקור, תאריך פניה, תאריך מועדף, אזור, כמות מוזמנים, פולואפ (באיחור / היום / השבוע / אין), תיק אירוע, אולי כפול.
 * הארכיון: מסך נפרד (שחזור / מחיקה), וגם בסוף "הכל" ברשימה (אלמוג 16.12).
 */
import type { Lead, Member } from "./types";
import { STATUSES } from "./types";
import { GUEST_RANGES, LEAD_SOURCES, REGIONS, handlingOf, listOf, stageOf, statusFromHandling } from "./leadSheet";
import { looseDate } from "./leadsGrid";
import { parsePreferred, preferredPast, rangeMs } from "./preferredDate";
import { LEAD_TABS, isOpenLead, leadTabs } from "./leadList";
import { ageDays, isDormant, needsFollow } from "./followPlan";
import type { FilterDef, FilterState } from "./filters";
import { sanitizeFilters } from "./filters";

export const NONE = "-";
export type FollowBucket = "late" | "today" | "week" | "later" | "none";
export const FOLLOW_LABELS: Record<FollowBucket, string> = { late: "באיחור", today: "היום", week: "ב-7 הימים הקרובים", later: "מאוחר יותר", none: "בלי פולואפ" };
/** נגזרים (תצוגה בלבד): פתוח בלי פולואפ, ורדום (חדש / שיחה, מעל 120 יום) */
export const FOLLOW_DERIVED = { need: "צריך פולואפ", dormant: "רדומים (מעל 120 יום)" } as const;

/** איפה הפולואפ של הליד ביחס לעכשיו. ליד שנסגר / לא רלוונטי = בלי פולואפ */
export function followBucket(l: Pick<Lead, "status" | "next_followup">, now = new Date()): FollowBucket {
  if (!l.next_followup || l.status === "won" || l.status === "lost") return "none";
  const t = +new Date(l.next_followup);
  if (!Number.isFinite(t)) return "none";
  const sod = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const eod = sod + 86400000 - 1;
  if (t < sod) return "late";
  if (t <= eod) return "today";
  if (t <= eod + 7 * 86400000) return "week";
  return "later";
}

/** אפשרויות "מצב טיפול": לפי סדר השלבים, כל אחת עם השלב שלה ככותרת קבוצה. ריק = "בלי מצב טיפול" (בשלב הראשון) */
export function handlingOptions(statuses: string[], stageLabel?: (id: string) => string) {
  const lab = (id: string) => stageLabel?.(id) ?? STATUSES.find((s) => s.id === id)?.label ?? id;
  const order = (id: string) => STATUSES.findIndex((s) => s.id === id);
  const all = [{ value: NONE, label: "בלי מצב טיפול", stage: "new" }, ...statuses.map((s) => ({ value: s, label: s, stage: statusFromHandling(s) as string }))];
  return all
    .map((o, i) => ({ ...o, i }))
    .sort((a, b) => order(a.stage) - order(b.stage) || a.i - b.i)
    .map((o) => ({ value: o.value, label: o.label, group: lab(o.stage) }));
}

export const LEAD_FILTER_KEYS = ["pipe", "status", "fresh", "owner", "source", "inquiry", "preferred", "pref_past", "region", "guests", "followup", "file", "dup", "imp", "tab", "fb", "quest"] as const;

export function leadFilterDefs(ctx: { members: Pick<Member, "id" | "name" | "active">[]; statuses: string[]; isDup: (l: Lead) => boolean; isImportant?: (l: Lead) => boolean; now?: Date; stageLabel?: (id: string) => string }): FilterDef<Lead>[] {
  const now = ctx.now ?? new Date();
  return [
    // השלב בצנרת (הסטאטוס הפנימי, נגזר ממצב הטיפול): כרטיסי הצנרת במסך הבית מקשרים לכאן (?pipe=new)
    // נסתר מהסינון המתקדם (כפול ל"מצב טיפול"); נשאר לקישורים ?pipe= ולצ'יפ "פגישות שלא נסגרו"
    { key: "pipe", label: "שלב", kind: "multi", hidden: true, get: (l) => stageOf(l), options: STATUSES.map((s) => ({ value: s.id, label: ctx.stageLabel?.(s.id) ?? s.label })) },
    // מצב הטיפול (ערכי הגיליון), מקובץ לפי השלב שהוא שייך אליו
    { key: "status", label: "מצב טיפול", kind: "multi", get: (l) => handlingOf(l) || NONE, options: handlingOptions(ctx.statuses, ctx.stageLabel) },
    { key: "fresh", label: "חדשים (פנו ב-30 הימים האחרונים)", kind: "bool", get: (l) => isOpenLead(l) && ageDays(l, now) <= 30 },
    { key: "owner", label: "בטיפול של", kind: "multi", get: (l) => l.assigned_to || NONE, options: [{ value: NONE, label: "בלי מטפל" }, ...ctx.members.filter((m) => m.active !== false).map((m) => ({ value: m.id, label: m.name }))] },
    // האפשרויות מהנתונים עצמם (שאלון / פייסבוק / אינסטגרם / המלצה…), לא רשימה קבועה
    { key: "source", label: "מקור", kind: "multi", get: (l) => (l.source || "").trim() || NONE },
    { key: "inquiry", label: "תאריך פניה", kind: "date", get: (l) => { const t = looseDate(l.inquiry_at); return Number.isNaN(t) ? looseDate(l.created_at) : t; } },
    // טקסט חופשי ("אוגוסט 27", "קיץ") → טווח משוער; הסינון לפי חפיפה
    { key: "preferred", label: "תאריך מועדף", kind: "date", get: (l) => rangeMs(parsePreferred(l.preferred_date, l.inquiry_at || l.created_at)) },
    { key: "pref_past", label: "התאריך המועדף עבר (ועדיין פתוח)", kind: "bool", get: (l) => isOpenLead(l) && preferredPast(parsePreferred(l.preferred_date, l.inquiry_at || l.created_at), now) },
    { key: "region", label: "אזור", kind: "multi", get: (l) => listOf(l.regions), options: REGIONS.map((s) => ({ value: s, label: s })) },
    { key: "guests", label: "כמות מוזמנים", kind: "multi", get: (l) => (l.guests_text || "").trim() || NONE, options: GUEST_RANGES.map((s) => ({ value: s, label: s })) },
    {
      key: "followup",
      label: "פולואפ",
      kind: "multi",
      get: (l) => [followBucket(l, now), ...(needsFollow(l, now) ? ["need"] : []), ...(isDormant(l, now) ? ["dormant"] : [])],
      options: [...(["late", "today", "week", "none"] as FollowBucket[]).map((b) => ({ value: b, label: FOLLOW_LABELS[b] })), ...Object.entries(FOLLOW_DERIVED).map(([value, label]) => ({ value, label }))],
    },
    { key: "file", label: "יש תיק אירוע", kind: "bool", get: (l) => !!l.event_file_url },
    // עמודות הפייסבוק (גיליון 2, 16.12): האפשרויות מהנתונים עצמם
    { key: "fb", label: "סטטוס פייסבוק", kind: "multi", get: (l) => String((l as Lead & { fb_status?: string }).fb_status ?? "").trim() || NONE },
    { key: "quest", label: "שאלון", kind: "multi", get: (l) => String((l as Lead & { questionnaire_status?: string }).questionnaire_status ?? "").trim() || NONE },
    { key: "dup", label: "⚠️ אולי כפול", kind: "bool", get: (l) => ctx.isDup(l) },
    // ⭐ חשוב: פולו אפ / לא זמין ב-14 הימים (lib/leads.ts → followupWatch)
    { key: "imp", label: "⭐ חשובים", kind: "bool", get: (l) => !!ctx.isImportant?.(l) },
    // הכפתורים של ספיר (16.12): לשונית אחת בכל פעם; בלי לשונית = "הכל" (נסתר מהסינון המתקדם)
    { key: "tab", label: "לשונית", kind: "multi", hidden: true, get: (l) => leadTabs(l, ctx.isDup), options: LEAD_TABS.map((t) => ({ value: t.id, label: t.label })) },
  ];
}

/** הגדרות בלי הקשר (לניקוי מצב שמור) */
export const LEAD_FILTER_SHAPE = [
  { key: "pipe", kind: "multi" }, { key: "status", kind: "multi" }, { key: "fresh", kind: "bool" }, { key: "owner", kind: "multi" }, { key: "source", kind: "multi" }, { key: "inquiry", kind: "date" }, { key: "preferred", kind: "date" }, { key: "pref_past", kind: "bool" },
  { key: "region", kind: "multi" }, { key: "guests", kind: "multi" }, { key: "followup", kind: "multi" }, { key: "file", kind: "bool" }, { key: "dup", kind: "bool" }, { key: "imp", kind: "bool" },
] as const;
export const sanitizeLeadFilters = (raw: unknown): FilterState => sanitizeFilters(raw, LEAD_FILTER_SHAPE as unknown as { key: string; kind: "multi" | "date" | "bool" }[]);

/* ───── תצוגות שמורות: שם + סינון + מיון + עמודות. אישיות (במכשיר) או משותפות לצוות (settings.lead_views) ───── */
export interface LeadView {
  id: string;
  name: string;
  filters: FilterState;
  sort?: { key: string; dir: 1 | -1 } | null;
  columns?: { order: string[]; hidden: string[] };
  /** משותפת: נשמרה בהגדרות ע"י מנהל */
  shared?: boolean;
  by?: string;
}
export const MAX_VIEWS = 40;
const clean = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const keyList = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((k): k is string => typeof k === "string" && /^[a-z_]{1,40}$/.test(k)))].slice(0, 60) : []);

/** חייב להתאים ל-sanitizeLeadViews_ ב-apps-script/Code.gs (נבדק ב-tests/lead-filters.test.ts) */
export function sanitizeLeadViews(raw: unknown): LeadView[] {
  let arr = raw;
  if (typeof raw === "string") {
    try {
      arr = JSON.parse(raw || "[]");
    } catch {
      arr = [];
    }
  }
  if (!Array.isArray(arr)) return [];
  const seen = new Set<string>();
  const out: LeadView[] = [];
  for (const o of arr) {
    if (!o || typeof o !== "object" || out.length >= MAX_VIEWS) continue;
    const r = o as Record<string, unknown>;
    const id = String(r.id ?? "");
    const name = clean(r.name, 60);
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || !name || seen.has(id)) continue;
    seen.add(id);
    const v: LeadView = { id, name, filters: sanitizeLeadFilters(r.filters) };
    const s = r.sort as Record<string, unknown> | null | undefined;
    if (s && typeof s.key === "string" && /^[a-z_]{1,40}$/.test(s.key) && (s.dir === 1 || s.dir === -1)) v.sort = { key: s.key, dir: s.dir };
    const c = r.columns as Record<string, unknown> | undefined;
    if (c && typeof c === "object") v.columns = { order: keyList(c.order), hidden: keyList(c.hidden) };
    const by = clean(r.by, 60);
    if (by) v.by = by;
    out.push(v);
  }
  return out;
}
