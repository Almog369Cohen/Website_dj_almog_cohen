/**
 * 🤖 חוקים אוטומטיים ללידים: "כש<תנאים> → <פעולות>". פונקציה טהורה אחת (evaluate) משמשת את התצוגה המקדימה בדפדפן
 * ואת הריצה בשרת (rever-gcal, cron). בלי תלות ובלי כתיבה: מחזירה רק את השינויים המתוכננים, עם הערכים הקודמים (לביטול).
 *
 * כללים קבועים: לא נוגעים בליד שנסגר (אירוע נסגר), בליד שנמחק, ולא כותבים לגוגל.
 * כל חוק פועל על ליד פעם אחת (done), עד שמבטלים את הריצה. תקרה: 300 שינויים לחוק בריצה, ותקציב יומי למשרד (מהשרת).
 */
import { H_LOST, H_WON, normHandling, statusFromHandling, stageOf } from "./leadSheet.ts";
import { parsePreferred } from "./preferredDate.ts";
import { importantNow, looseDate, manualStars, watchSetAt } from "./leadWatch.ts";

export type Cond =
  | { k: "handling"; in: string[] } // מצב טיפול באחד מהערכים ("" = בלי מצב טיפול)
  | { k: "stage"; in: string[] } // שלב (new / talk / meeting / quote / lost)
  | { k: "inquiry_days"; gte: number } // ימים מאז הפניה
  | { k: "quiet_days"; gte: number } // ימים מאז הקשר האחרון (או מאז שנקבע מצב הטיפול, המאוחר מביניהם)
  | { k: "no_followup" }
  | { k: "followup_overdue"; gte: number } // פולואפ באיחור של N ימים לפחות
  | { k: "source"; in: string[] }
  | { k: "owner"; in: string[] } // מזהי עובדים
  | { k: "unassigned" }
  | { k: "preferred_past" } // התאריך המועדף כבר עבר
  | { k: "not_watch" } // לא "⭐ חשוב"
  | { k: "not_archived" };
export type Action =
  | { k: "handling"; value: string; reason?: string } // מצב טיפול (לא רלוונטי + סיבה)
  | { k: "assign"; to: string } // מזהה עובד, או "rr" = בתורות
  | { k: "followup"; days: number } // פולואפ בעוד N ימים, 10:00 שעון ישראל
  | { k: "archive" } // לארכיון (רק מי שמותר לו למחוק)
  | { k: "note"; text: string }; // הערה "⭐ ..." בהיסטוריה
export interface Rule {
  id: string;
  name: string;
  enabled: boolean;
  mode: "preview" | "live";
  when: Cond[];
  then: Action[];
  /** כל ריצה (5 דקות) או פעם בשעה */
  every?: "5m" | "hour";
  /** תור השיוך (בתורות) */
  pool?: string[];
  created_by?: string;
  updated_at?: string;
  /** לידים שהחוק כבר חל עליהם (ביטול ריצה מוציא אותם) */
  done?: string[];
  rr?: number;
  last_run?: string | null;
}
export interface RLead {
  id: string;
  name?: string;
  status?: string;
  handling_status?: string | null;
  inquiry_at?: string | null;
  created_at?: string | null;
  last_contact?: string | null;
  next_followup?: string | null;
  source?: string | null;
  assigned_to?: string | null;
  preferred_date?: string | null;
  archived_at?: string | null;
  deleted_at?: string | null;
  lost_reason?: string | null;
  row_rev?: number | string | null;
}
export interface RMember {
  id: string;
  name: string;
  active?: boolean | string;
  role?: string;
}
export interface RActivity {
  lead_id: string;
  kind: string;
  text: string;
  at: string;
}
/** שינוי מתוכנן לליד אחד. set / prev: עמודות → ערך ("" = ריק) */
export interface Planned {
  id: string;
  name: string;
  set: Record<string, string>;
  prev: Record<string, string>;
  note?: string;
}
export interface RulePlan {
  rule: Rule;
  /** כמה לידים עומדים בתנאים עכשיו (לפני התקרה, בלי מה שכבר טופל) */
  matched: number;
  items: Planned[];
  capped: boolean;
  rr: number;
}

export const RULE_CAP = 300;
export const DAILY_CAP = 1000;
export const BULK_COLS = ["handling_status", "status", "lost_reason", "assigned_to", "next_followup", "archived_at"] as const;
const DAY = 86400000;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const ms = (v: unknown) => {
  const x = s(v).trim();
  if (!x) return NaN;
  const n = Date.parse(x);
  return Number.isFinite(n) ? n : looseDate(x);
};
const days = (now: number, t: number) => Math.floor((now - t) / DAY);
const isWon = (l: RLead) => l.status === "won" || normHandling(l.handling_status) === H_WON;
const active = (m: RMember) => m.active !== false && m.active !== "false";

/** בעוד n ימים, 10:00 שעון ישראל (גם בשעון קיץ), כ-ISO */
export function israel10(now: Date, n: number): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now).map((x) => [x.type, x.value]));
  const d = new Date(Date.UTC(+p.year, +p.month - 1, +p.day + n));
  for (const h of [7, 8]) {
    const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h));
    if (new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Jerusalem", hour: "2-digit", hourCycle: "h23" }).format(t) === "10") return t.toISOString();
  }
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 8)).toISOString();
}

/** מתי נקבע לאחרונה מצב הטיפול (לפי יומן הפעולות): ליד → זמן */
export function statusSetAt(acts: RActivity[] = []): Map<string, number> {
  const out = new Map<string, number>();
  for (const a of acts) {
    if (a.kind !== "status" || !/^מצב טיפול: |^שלב שונה ל/.test(a.text ?? "")) continue;
    const t = ms(a.at);
    if (Number.isFinite(t) && t > (out.get(a.lead_id) ?? -Infinity)) out.set(a.lead_id, t);
  }
  return out;
}

export interface Ctx {
  now: Date;
  members?: RMember[];
  activities?: RActivity[];
  /** תקרה לחוק בריצה (ברירת מחדל 300) */
  cap?: number;
  /** כמה שינויים עוד מותר היום (כל החוקים יחד) */
  budget?: number;
}

/** האם הליד עומד בתנאי */
export function matches(c: Cond, l: RLead, x: { now: number; setAt: Map<string, number>; watchAt: Map<string, number>; stars?: Map<string, { on: boolean; at: number }> }): boolean {
  switch (c.k) {
    case "handling":
      return c.in.map(normHandling).includes(normHandling(l.handling_status));
    case "stage":
      return c.in.includes(stageOf({ handling_status: l.handling_status ?? undefined, status: l.status }));
    case "inquiry_days": {
      let t = ms(l.inquiry_at);
      if (!Number.isFinite(t)) t = ms(l.created_at);
      return Number.isFinite(t) && days(x.now, t) >= c.gte;
    }
    case "quiet_days": {
      const cand = [ms(l.last_contact), x.setAt.get(l.id) ?? NaN].filter(Number.isFinite);
      let t = cand.length ? Math.max(...cand) : ms(l.inquiry_at);
      if (!Number.isFinite(t)) t = ms(l.created_at);
      return Number.isFinite(t) && days(x.now, t) >= c.gte;
    }
    case "no_followup":
      return !s(l.next_followup).trim();
    case "followup_overdue": {
      const t = ms(l.next_followup);
      return Number.isFinite(t) && t < x.now && days(x.now, t) >= c.gte;
    }
    case "source":
      return c.in.includes(s(l.source).trim());
    case "owner":
      return c.in.includes(s(l.assigned_to));
    case "unassigned":
      return !s(l.assigned_to).trim();
    case "preferred_past": {
      const p = parsePreferred(l.preferred_date, l.inquiry_at, new Date(x.now));
      if (!p.to) return false;
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date(x.now));
      return p.to < today;
    }
    case "not_watch":
      return !importantNow(l as Parameters<typeof importantNow>[0], x.watchAt, x.stars ?? new Map(), x.now); // כולל ⭐ ידני (ב8)
    case "not_archived":
      return !s(l.archived_at).trim();
  }
  return false;
}

/** תקינות חוק לפני שמירה. canDelete: מי ששומר רשאי להעביר לארכיון */
export function validateRule(r: Partial<Rule>, o: { canDelete?: boolean; members?: RMember[] } = {}): string | null {
  if (!s(r.name).trim()) return "צריך שם לחוק";
  if (s(r.name).length > 80) return "שם ארוך מדי";
  if (!Array.isArray(r.when) || !r.when.length) return "צריך לפחות תנאי אחד";
  if (!Array.isArray(r.then) || !r.then.length) return "צריך לפחות פעולה אחת";
  if (r.when.length > 8 || r.then.length > 4) return "יותר מדי תנאים / פעולות";
  for (const c of r.when) {
    if ("gte" in c && (!Number.isFinite(+c.gte) || +c.gte < 0 || +c.gte > 3650)) return "מספר ימים לא תקין";
    if ("in" in c && (!Array.isArray(c.in) || !c.in.length)) return "צריך לבחור לפחות ערך אחד בכל תנאי";
  }
  for (const a of r.then) {
    if (a.k === "handling" && (!s(a.value).trim() || normHandling(a.value) === H_WON)) return "סגירת אירוע: רק מהכרטיס של כל ליד";
    if (a.k === "followup" && (!Number.isFinite(+a.days) || +a.days < 0 || +a.days > 365)) return "פולואפ: מספר ימים לא תקין";
    if (a.k === "assign" && a.to !== "rr" && o.members && !o.members.some((m) => m.id === a.to)) return "עובד לא מוכר";
    if (a.k === "archive" && !o.canDelete) return "העברה לארכיון: רק מי שמותר לו למחוק";
    if (a.k === "note" && !s(a.text).trim()) return "הערה ריקה";
  }
  return null;
}

/** תור השיוך: מי שנבחר (פעילים), אחרת עובדים פעילים שאינם מנהלים, אחרת כל הפעילים */
export function rrPool(members: RMember[] = [], picked: string[] = []): RMember[] {
  const act = members.filter(active);
  const p = act.filter((m) => picked.includes(m.id));
  if (p.length) return p;
  const team = act.filter((m) => m.role !== "admin");
  return team.length ? team : act;
}

/**
 * החוקים הפעילים מול הלידים → מה ישתנה. rules: רק enabled (התצוגה המקדימה מעבירה טיוטה עם enabled).
 * חוקים בסדר הרשימה: ליד שחוק קודם שינה בריצה הזו לא נוגעים בו שוב באותה ריצה.
 */
export function evaluate(rules: Rule[], leads: RLead[], ctx: Ctx): RulePlan[] {
  const now = +ctx.now;
  const x = { now, setAt: statusSetAt(ctx.activities), watchAt: watchSetAt(ctx.activities as never), stars: manualStars(ctx.activities as never) };
  const cap = ctx.cap ?? RULE_CAP;
  let budget = ctx.budget ?? Infinity;
  const touched = new Set<string>();
  const out: RulePlan[] = [];
  for (const rule of rules) {
    if (!rule.enabled) continue;
    const done = new Set(rule.done ?? []);
    const pool = rule.then.some((a) => a.k === "assign" && a.to === "rr") ? rrPool(ctx.members, rule.pool) : [];
    let rr = rule.rr ?? 0;
    const plan: RulePlan = { rule, matched: 0, items: [], capped: false, rr };
    for (const l of leads) {
      if (s(l.deleted_at) || isWon(l) || done.has(l.id) || touched.has(l.id)) continue;
      if (!rule.when.every((c) => matches(c, l, x))) continue;
      const set: Record<string, string> = {};
      let note: string | undefined;
      for (const a of rule.then) {
        if (a.k === "handling") {
          const v = normHandling(a.value);
          set.handling_status = v;
          set.status = statusFromHandling(v);
          if (v === H_LOST && a.reason) set.lost_reason = a.reason;
        } else if (a.k === "assign") {
          if (a.to === "rr") {
            if (!pool.length) continue;
            set.assigned_to = pool[rr % pool.length].id;
          } else set.assigned_to = a.to;
        } else if (a.k === "followup") set.next_followup = israel10(ctx.now, +a.days);
        else if (a.k === "archive") set.archived_at = ctx.now.toISOString();
        else if (a.k === "note") note = `⭐ ${s(a.text).trim()}`;
      }
      // רק מה שבאמת משתנה
      const prev: Record<string, string> = {};
      for (const k of Object.keys(set)) {
        const cur = k === "handling_status" ? normHandling(l.handling_status) : s((l as unknown as Record<string, unknown>)[k]);
        if (cur === set[k] || (k === "next_followup" && Number.isFinite(ms(cur)) && ms(cur) === ms(set[k]))) delete set[k];
        else prev[k] = s((l as unknown as Record<string, unknown>)[k]);
      }
      if (!Object.keys(set).length && !note) continue;
      plan.matched++;
      if (plan.items.length >= cap || budget <= 0) {
        plan.capped = true;
        continue;
      }
      if (set.assigned_to && pool.some((m) => m.id === set.assigned_to)) rr = (rr + 1) % Math.max(1, pool.length);
      plan.items.push({ id: l.id, name: s(l.name), set, prev, ...(note ? { note } : {}) });
      touched.add(l.id);
      budget--;
    }
    plan.rr = rr;
    out.push(plan);
  }
  return out;
}

/* ───── המשפט בעברית (בונה החוקים, היסטוריה) ───── */
export const STAGE_NAMES: Record<string, string> = { new: "חדש", talk: "בשיחה", meeting: "פגישה", quote: "הצעת מחיר", lost: "לא רלוונטי" };
const list = (v: string[]) => (v.length > 1 ? `${v.slice(0, -1).join(", ")} או ${v[v.length - 1]}` : v[0] ?? "");
export function condText(c: Cond, nameOf: (id: string) => string = (x) => x): string {
  switch (c.k) {
    case "handling":
      return `מצב הטיפול ${list(c.in.map((h) => (h ? h : "ריק")))}`;
    case "stage":
      return `השלב ${list(c.in.map((x) => STAGE_NAMES[x] ?? x))}`;
    case "inquiry_days":
      return `עברו ${c.gte} ימים מהפניה`;
    case "quiet_days":
      return `עברו ${c.gte} ימים מהקשר האחרון`;
    case "no_followup":
      return "אין פולואפ";
    case "followup_overdue":
      return c.gte ? `הפולואפ באיחור של ${c.gte} ימים` : "הפולואפ באיחור";
    case "source":
      return `המקור ${list(c.in)}`;
    case "owner":
      return `המטפל ${list(c.in.map(nameOf))}`;
    case "unassigned":
      return "אין מטפל";
    case "preferred_past":
      return "התאריך המועדף עבר";
    case "not_watch":
      return "הליד לא ⭐ חשוב";
    case "not_archived":
      return "לא בארכיון";
  }
}
export function actionText(a: Action, nameOf: (id: string) => string = (x) => x): string {
  switch (a.k) {
    case "handling":
      return normHandling(a.value) === H_LOST ? `סמן ${H_LOST}${a.reason ? ` · סיבה: ${a.reason}` : ""}` : `מצב טיפול: ${a.value}`;
    case "assign":
      return a.to === "rr" ? "שיוך בתורות" : `שיוך ל${nameOf(a.to)}`;
    case "followup":
      return a.days === 0 ? "פולואפ היום 10:00" : a.days === 1 ? "פולואפ מחר 10:00" : `פולואפ בעוד ${a.days} ימים 10:00`;
    case "archive":
      return "לארכיון";
    case "note":
      return `הערה "⭐ ${a.text}"`;
  }
}
export const ruleSentence = (r: Pick<Rule, "when" | "then">, nameOf?: (id: string) => string) =>
  `כש${r.when.map((c) => condText(c, nameOf)).join(" ו")} → ${r.then.map((a) => actionText(a, nameOf)).join(" + ")}`;

/** 3 תבניות מוכנות (כבויות). "לא חזרו" = סיבה ברשימת הסיבות */
export const NOT_BACK = "לא חזרו";
export const RULE_TEMPLATES: Omit<Rule, "id" | "enabled" | "mode">[] = [
  {
    name: "רדום 120 יום → לא רלוונטי",
    when: [{ k: "stage", in: ["new", "talk"] }, { k: "inquiry_days", gte: 120 }, { k: "no_followup" }, { k: "not_watch" }, { k: "not_archived" }],
    then: [{ k: "handling", value: H_LOST, reason: NOT_BACK }],
    every: "hour",
  },
  {
    name: "פולואפ / לא זמין שבועיים בלי קשר → לא רלוונטי",
    when: [{ k: "handling", in: ["פולו אפ", "לא זמין"] }, { k: "quiet_days", gte: 14 }, { k: "not_watch" }, { k: "not_archived" }],
    then: [{ k: "handling", value: H_LOST, reason: NOT_BACK }],
    every: "hour",
  },
  {
    name: "ליד חדש בלי מטפל → שיוך בתורות + פולואפ מחר",
    when: [{ k: "stage", in: ["new"] }, { k: "unassigned" }, { k: "not_archived" }],
    then: [{ k: "assign", to: "rr" }, { k: "followup", days: 1 }],
    every: "5m",
  },
];

/** ביטול ריצה: לכל ליד, להחזיר את הערכים הקודמים, רק אם לא השתנה מאז (rev = גרסת השורה אחרי הריצה) */
export interface RunEntry {
  id: string;
  prev: Record<string, string>;
  rev?: number;
}
export function undoPlan(entries: RunEntry[], current: Map<string, RLead>): { restore: { id: string; set: Record<string, string> }[]; skipped: string[] } {
  const restore: { id: string; set: Record<string, string> }[] = [];
  const skipped: string[] = [];
  for (const e of entries) {
    const l = current.get(e.id);
    if (!l || s(l.deleted_at) || (e.rev !== undefined && Number(l.row_rev) !== e.rev)) {
      skipped.push(e.id);
      continue;
    }
    if (Object.keys(e.prev).length) restore.push({ id: e.id, set: { ...e.prev } });
  }
  return { restore, skipped };
}
