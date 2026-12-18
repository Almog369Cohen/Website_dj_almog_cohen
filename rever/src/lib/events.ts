import { addDays, eventRows, rowsProgress } from "../../supabase/functions/_shared/ganttRows";
import type { DB, EventPlan, Lead, Supplier, TimelineItem } from "./types";
import { shortDate, todayYmd, uid } from "./format";
import { lateTasks, parseTasks } from "./tasks";
import { duePays, moneyOf, moneyPlan } from "./money";
import { checkKey, parseTaskTemplate } from "./taskTemplate";
import { parseCheckTemplate, type CheckTemplate } from "./eventTemplates";

/** צ'קליסט הכנה לאירוע (חברת הפקות) */
export const CHECKS: { id: string; label: string }[] = [
  { id: "contract", label: "חוזה נחתם" },
  { id: "deposit", label: "מקדמה התקבלה" },
  { id: "meeting", label: "פגישת תיאום עם הלקוח" },
  { id: "suppliers", label: "ספקים סגורים ואישרו" },
  { id: "timeline", label: "לו״ז סופי, אושר מול הלקוח ונשלח לספקים" },
  { id: "venue", label: "תיאום עם האולם / המקום" },
  { id: "invoice", label: "חשבונית הופקה" },
  { id: "final_payment", label: "תשלום אחרון התקבל" },
];

export const AFTER_STEPS: { id: string; label: string }[] = [
  { id: "review_asked", label: "ביקשתי המלצה" },
  { id: "review_got", label: "קיבלתי המלצה" },
  { id: "footage_got", label: "קיבלתי צילומים" },
  { id: "skip", label: "לא צריך" },
];

// שורות צוות (הקמה / פירוק) נוצרות "לא ללקוח": הזוג רואה רק את ערב האירוע עצמו (מועצה 11.12)
const INTERNAL_ROW = /הגעת ספקים|פירוק/;
const T = (time: string, title: string, who = ""): TimelineItem => ({ id: uid(), time, title, who, ...(INTERNAL_ROW.test(title) ? { show_client: false } : {}) });

/** תבניות לו״ז לפי סוג אירוע */
export function timelineTemplate(eventType: string): TimelineItem[] {
  if (/מצווה/.test(eventType))
    return [T("17:30", "הגעת ספקים והקמה"), T("19:00", "צילומי משפחה"), T("19:30", "קבלת פנים"), T("20:30", "כניסה לאולם וברכות"), T("21:00", "מצגת / סרטון"), T("21:15", "הדלקת נרות"), T("21:45", "סט ריקודים"), T("23:30", "סיום ופירוק")];
  if (/חברה|כנס/.test(eventType))
    return [T("16:30", "הגעת ספקים והקמה"), T("18:30", "התכנסות וקבלת פנים"), T("19:30", "דברי פתיחה"), T("20:00", "ארוחה"), T("21:00", "מופע / מסיבה"), T("23:00", "סיום ופירוק")];
  if (/חינה/.test(eventType))
    return [T("17:30", "הגעת ספקים והקמה"), T("19:30", "קבלת פנים"), T("20:30", "כניסת החתן והכלה"), T("21:00", "טקס החינה"), T("21:45", "ריקודים"), T("23:30", "סיום")];
  return [T("16:00", "הגעת ספקים והקמה"), T("18:30", "צילומי זוג"), T("19:30", "קבלת פנים"), T("21:00", "חופה"), T("21:30", "כניסה לאולם וריקוד ראשון"), T("22:00", "מנה ראשונה"), T("22:45", "סט ריקודים"), T("00:30", "סיום ופירוק")];
}

const parse = <X>(json: string | undefined, fallback: X): X => {
  if (!json) return fallback;
  try {
    return JSON.parse(json) as X;
  } catch {
    return fallback;
  }
};

export interface PlanView {
  plan: EventPlan;
  timeline: TimelineItem[];
  suppliers: Supplier[];
  checklist: Record<string, boolean>;
  extra: string[];
  after: Record<string, boolean>;
  meta: CheckMetaAll;
  /** פריטים שמתמלאים לבד מהנתונים (ספקים, מקדמה, תשלום אחרון, חוזה). סימון ידני (checklist) גובר */
  auto: Record<string, AutoInfo>;
  /** יש כבר תיק לאירוע במערכת (לא רק מזהה) — בלי תיק המוכנות היא "—", לא 0% */
  exists: boolean;
}

/* ───────── פריטים אוטומטיים ─────────
 * מחושבים מהנתונים בכל טעינה (לא נשמרים). checklist[id] שנשמר (true / false) = סימון ידני, והוא גובר.
 * חייב להתאים ל-autoChecks_ ב-Code.gs (דף הלקוח מחשב מוכנות בשרת).
 */
export interface AutoInfo { done: boolean; note: string }
const TIMED = /^\d{1,2}:\d{2}$/;
export function autoChecks(lead: Lead | undefined, v: Pick<PlanView, "plan" | "suppliers" | "timeline">, vatRate = 18): Record<string, AutoInfo> {
  const out: Record<string, AutoInfo> = {};
  if (v.plan.contract_status === "signed") out.contract = { done: true, note: "אוטומטי · החוזה סומן כנחתם" };
  const sup = v.suppliers.filter((x) => (x.name ?? "").trim() || x.role);
  if (sup.length) {
    const ok = sup.filter((x) => x.confirmed).length;
    out.suppliers = { done: ok === sup.length, note: `אוטומטי · ${ok}/${sup.length} אישרו` };
  }
  if (lead) {
    const first = moneyPlan(lead)[0];
    if (first) out.deposit = { done: !!first.paid, note: first.paid ? "אוטומטי · התשלום הראשון שולם" : "אוטומטי · התשלום הראשון עוד לא שולם" };
    const m = moneyOf(lead, undefined, vatRate);
    if (m.total > 0) out.final_payment = { done: m.remaining === 0, note: m.remaining === 0 ? "אוטומטי · שולם הכל" : "אוטומטי · נשאר לתשלום" };
  }
  // לו"ז: לא מסומן לבד (צריך אישור ושליחה); רק רמז כשיש לו"ז אמיתי. "💬 שליחה לספקים" מסמנת
  const timed = v.timeline.filter((t) => TIMED.test(t.time ?? "") && (t.title ?? "").trim()).length;
  if (timed >= 5) out.timeline = { done: false, note: `לו״ז קיים · ${timed} שורות` };
  return out;
}
/** בוצע בפועל: סימון ידני אם יש, אחרת האוטומטי */
export const isDone = (v: Pick<PlanView, "checklist" | "auto">, id: string) => (id in v.checklist ? !!v.checklist[id] : !!v.auto?.[id]?.done);

/* ───────── צ'קליסט שאפשר לערוך ─────────
 * checklist (מזהה → בוצע) ו-extra_checks (פריטים שהוסיפו) נשארים כמו שהם, כי דף הלקוח מחשב מהם מוכנות.
 * כל השאר (שם, תאריך יעד, הערה, לפני/אחרי, סדר) נשמר בנפרד ב-check_meta, שלא נשלח ללקוח.
 */
export type CheckSection = "before" | "after";
export interface CheckMeta { label?: string; due?: string; note?: string; section?: CheckSection }
export interface CheckMetaAll { order?: string[]; items?: Record<string, CheckMeta> }
export interface CheckItem {
  id: string;
  label: string;
  done: boolean;
  due?: string;
  note?: string;
  section: CheckSection;
  builtin: boolean;
  /** מצב אוטומטי (כשאין סימון ידני): "אוטומטי · 5/5 אישרו" / רמז "לו״ז קיים" */
  auto?: string;
  /** סימון ידני שונה מהאוטומטי */
  manual?: boolean;
}
export const CHECK_LIMITS = { label: 120, note: 500, items: 100 };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** מנקה את check_meta: רק שדות מוכרים, אורך מוגבל, תאריך תקין */
export function sanitizeCheckMeta(x: unknown): CheckMetaAll {
  const o = (x && typeof x === "object" ? x : {}) as CheckMetaAll;
  const items: Record<string, CheckMeta> = {};
  const src = o.items && typeof o.items === "object" ? o.items : {};
  for (const [id, raw] of Object.entries(src).slice(0, CHECK_LIMITS.items * 2)) {
    if (!raw || typeof raw !== "object" || id.length > 140) continue;
    const m: CheckMeta = {};
    const label = String(raw.label ?? "").trim().slice(0, CHECK_LIMITS.label);
    const note = String(raw.note ?? "").trim().slice(0, CHECK_LIMITS.note);
    if (label) m.label = label;
    if (note) m.note = note;
    if (typeof raw.due === "string" && DATE.test(raw.due)) m.due = raw.due;
    if (raw.section === "after") m.section = "after";
    if (Object.keys(m).length) items[id] = m;
  }
  const order = Array.isArray(o.order) ? [...new Set(o.order.filter((i) => typeof i === "string" && i.length <= 140))].slice(0, CHECK_LIMITS.items * 2) : [];
  return { ...(order.length ? { order } : {}), ...(Object.keys(items).length ? { items } : {}) };
}

/**
 * תבנית הצ'קליסט של העסק (settings.check_template, src/lib/eventTemplates.ts): שמות, הסתרה וסדר של הפריטים הקבועים.
 * נטענת פעם אחת מההגדרות (store), כך שכל מקום שמחשב צ'קליסט / מוכנות רואה אותה. ריקה = בדיוק כמו היום
 */
let ACTIVE_TPL: CheckTemplate = { items: [] };
let ACTIVE_RAW: string | undefined = "";
export function setCheckTemplate(raw?: string | null) {
  if ((raw ?? "") === ACTIVE_RAW) return;
  ACTIVE_RAW = raw ?? "";
  ACTIVE_TPL = parseCheckTemplate(raw);
}
export const activeCheckTemplate = () => ACTIVE_TPL;

/** כל פריטי הצ'קליסט לפי הסדר שנשמר (פריט שלא בסדר נכנס בסוף, לפי סדר התבנית ואז ברירת המחדל) */
export function checkItems(v: Pick<PlanView, "checklist" | "extra" | "meta"> & { auto?: Record<string, AutoInfo> }, tpl: CheckTemplate = ACTIVE_TPL): CheckItem[] {
  const meta = v.meta.items ?? {};
  const t = new Map(tpl.items.map((i) => [i.id, i]));
  const tplPos = new Map(tpl.items.map((i, k) => [i.id.startsWith("t_") ? "x:" + i.id : i.id, k]));
  const all: CheckItem[] = [
    ...CHECKS.filter((c) => !t.get(c.id)?.hidden).map((c) => ({ id: c.id, def: t.get(c.id)?.label || c.label, builtin: true })),
    ...v.extra.map((x) => ({ id: "x:" + x, def: /^(c|t)_/.test(x) ? t.get(x)?.label || "פריט" : x, builtin: false })),
  ].map(({ id, def, builtin }) => {
    const m = meta[id] ?? {};
    const a = v.auto?.[id];
    const manual = id in v.checklist;
    const done = manual ? !!v.checklist[id] : !!a?.done;
    return {
      id, label: m.label || def, done, due: m.due, note: m.note, section: m.section === "after" ? "after" : "before", builtin,
      ...(a && (!manual || !a.done || !!v.checklist[id] === a.done) ? { auto: a.note } : {}),
      ...(a && manual && !!v.checklist[id] !== a.done ? { manual: true } : {}),
    } as CheckItem;
  });
  const pos = new Map((v.meta.order ?? []).map((id, i) => [id, i]));
  return all
    .map((it, i) => ({ it, k: pos.has(it.id) ? pos.get(it.id)! : 1e6 + (tplPos.has(it.id) ? tplPos.get(it.id)! : 1e3 + i) }))
    .sort((a, b) => a.k - b.k)
    .map((x) => x.it);
}

/** פריט שלא בוצע ותאריך היעד שלו עבר */
export const checkLate = (it: CheckItem, today: string) => !it.done && !!it.due && it.due < today;
export const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** פעולות עריכה: כל אחת מחזירה את השדות לשמירה בכרטיס האירוע */
export const checkOps = {
  update(v: PlanView, id: string, patch: CheckMeta): Partial<EventPlan> {
    const items = { ...(v.meta.items ?? {}) };
    items[id] = { ...items[id], ...patch };
    return { check_meta: JSON.stringify(sanitizeCheckMeta({ ...v.meta, items })) };
  },
  /** סדר חדש של מקטע אחד (לפני/אחרי). המקטע השני נשאר במקומו */
  reorder(v: PlanView, section: CheckSection, ids: string[]): Partial<EventPlan> {
    const cur = checkItems(v);
    const other = cur.filter((i) => i.section !== section).map((i) => i.id);
    const order = section === "before" ? [...ids, ...other] : [...other, ...ids];
    return { check_meta: JSON.stringify(sanitizeCheckMeta({ ...v.meta, order })) };
  },
  /** מעביר בין "לפני" ל"אחרי": הפריט נכנס לסוף המקטע החדש */
  move(v: PlanView, id: string, section: CheckSection): Partial<EventPlan> {
    const items = { ...(v.meta.items ?? {}), [id]: { ...(v.meta.items ?? {})[id], section } };
    const order = [...checkItems(v).map((i) => i.id).filter((x) => x !== id), id];
    return { check_meta: JSON.stringify(sanitizeCheckMeta({ order, items })) };
  },
  add(v: PlanView, label: string, section: CheckSection, newId = "c_" + uid()): Partial<EventPlan> {
    const id = "x:" + newId;
    const items = { ...(v.meta.items ?? {}), [id]: { label: label.trim().slice(0, CHECK_LIMITS.label), ...(section === "after" ? { section } : {}) } };
    const order = [...checkItems(v).map((i) => i.id), id];
    return { extra_checks: JSON.stringify([...v.extra, newId]), check_meta: JSON.stringify(sanitizeCheckMeta({ order, items })) };
  },
  /**
   * כמה פריטים בבת אחת (תבנית / מקבץ): key = "t_…" מהתבנית (מזהה קבוע), אחרת חדש. רק מה שחסר (missingChecks מסנן לפני)
   */
  addMany(v: PlanView, entries: { key?: string; label: string; section?: CheckSection }[]): Partial<EventPlan> {
    if (!entries.length) return {};
    const items = { ...(v.meta.items ?? {}) };
    const order = checkItems(v).map((i) => i.id);
    const extra = [...v.extra];
    for (const e of entries) {
      const nid = e.key || "c_" + uid();
      if (extra.includes(nid)) continue;
      extra.push(nid);
      items["x:" + nid] = { label: e.label.trim().slice(0, CHECK_LIMITS.label), ...(e.section === "after" ? { section: "after" as const } : {}) };
      order.push("x:" + nid);
    }
    return { extra_checks: JSON.stringify(extra), check_meta: JSON.stringify(sanitizeCheckMeta({ order, items })) };
  },
  /** רק פריט שהוסיפו. הפריטים הקבועים נשארים (דף הלקוח סופר אותם במוכנות) */
  remove(v: PlanView, id: string): Partial<EventPlan> {
    if (!id.startsWith("x:")) return {};
    const { [id]: _m, ...items } = v.meta.items ?? {};
    const { [id]: _c, ...checklist } = v.checklist;
    return {
      extra_checks: JSON.stringify(v.extra.filter((x) => "x:" + x !== id)),
      checklist: JSON.stringify(checklist),
      check_meta: JSON.stringify(sanitizeCheckMeta({ order: (v.meta.order ?? []).filter((x) => x !== id), items })),
    };
  },
};

export function planOf(db: Pick<DB, "event_plans"> & Partial<Pick<DB, "settings">>, lead: Lead): PlanView {
  const p = db.event_plans.find((x) => x.id === lead.id);
  return planView(p ?? { id: lead.id }, lead, Number(db.settings?.[0]?.vat_rate) || 18, !!p);
}
/** lead: לפריטים האוטומטיים של הכסף (בלי ליד: רק חוזה / ספקים / לו"ז) */
export function planView(plan: EventPlan, lead?: Lead, vatRate = 18, exists = Object.keys(plan).some((k) => k !== "id")): PlanView {
  const base = {
    plan,
    timeline: parse<TimelineItem[]>(plan.timeline, []),
    suppliers: parse<Supplier[]>(plan.suppliers, []),
    checklist: parse<Record<string, boolean>>(plan.checklist, {}),
    extra: parse<string[]>(plan.extra_checks, []),
    after: parse<Record<string, boolean>>(plan.after, {}),
    meta: sanitizeCheckMeta(parse<unknown>(plan.check_meta, {})),
  };
  return { ...base, auto: autoChecks(lead, base, vatRate), exists };
}



/** מה דורש טיפול באירועים (כמו במשרד): לא מוכן בשבועיים, תשלום לפי התוכנית, המלצה אחרי */
export function eventTodos(db: DB) {
  const out: { lead: Lead; kind: "not_ready" | "review" | "payment" | "couple_task" | "check_late"; text: string; sub: string }[] = [];
  const today = todayISO();
  const tplCheck = new Map(parseTaskTemplate(db.settings?.[0]?.task_template).map((t) => [t.id, checkKey(t)] as const));
  for (const l of db.leads) {
    if (l.status !== "won" || !l.event_date) continue;
    const d = daysUntil(l.event_date)!;
    const v = planOf(db, l);
    const r = readiness(v);
    if (d >= 0 && d <= 14 && r.pct < 100) out.push({ lead: l, kind: "not_ready", text: `${l.event_type}: ${l.name}`, sub: `בעוד ${d} ימים · ${v.exists ? eventProgress(v, d).label : "עוד לא התחלנו"}` });
    for (const p of duePayments(db, l)) out.push({ lead: l, kind: "payment", text: `תשלום: ${l.name} · ${p.name}`, sub: p.late ? `באיחור של ${-p.days} ימים · ₪${p.amount.toLocaleString("he-IL")}` : `בעוד ${p.days} ימים · ₪${p.amount.toLocaleString("he-IL")}` });
    // פריט צ'קליסט שיש לו משימה מהתבנית (פריט עם check / chk:<id>) מופיע כמשימה באיחור, לא פעמיים
    const asTask = new Set((db.tasks ?? []).filter((t) => t.lead_id === l.id && t.template_id).map((t) => tplCheck.get(t.template_id!)).filter(Boolean));
    const lateChecks = d >= -21 ? checkItems(v).filter((it) => !asTask.has(it.id) && checkLate(it, today)) : [];
    if (lateChecks.length) out.push({ lead: l, kind: "check_late", text: `הכנה באיחור: ${l.name}`, sub: lateChecks.length === 1 ? `"${lateChecks[0].label}" · היעד היה ${shortDate(lateChecks[0].due)}` : `${lateChecks.length} פריטים בצ'קליסט עברו את תאריך היעד` });
    const late = d >= 0 ? lateTasks(parseTasks(v.plan.client_tasks)) : [];
    if (late.length) out.push({ lead: l, kind: "couple_task", text: `הזוג תקוע: ${l.name}`, sub: `${late.length === 1 ? `"${late[0].title}"` : `${late.length} משימות`} באיחור של יותר משבוע · להציע עזרה` });
    if (d < 0 && d >= -21 && !v.after.review_asked && !v.after.skip) out.push({ lead: l, kind: "review", text: `לבקש המלצה: ${l.name}`, sub: `האירוע היה לפני ${-d} ימים` });
  }
  return out;
}

/**
 * מוכנות — מספר אחד בכל מקום (רשימת האירועים, ראש הכרטיס, "הכנה", הצ'קליסט, דף הלקוח):
 * בוצעו / סה"כ מפריטי "לפני האירוע" בצ'קליסט (כולל אוטומטיים, ידני גובר). חייב להתאים ל-Code.gs (readiness_)
 */
export function readiness(v: Pick<PlanView, "checklist" | "extra" | "meta"> & { auto?: Record<string, AutoInfo> }) {
  const items = checkItems(v).filter((i) => i.section === "before");
  const done = items.filter((i) => i.done).length;
  return { done, total: items.length, pct: items.length ? Math.round((done / items.length) * 100) : 0 };
}

export type Progress =
  | { phase: "empty"; label: string; short: string; pct: null; done: 0; total: 0 }
  | { phase: "before" | "after"; label: string; short: string; pct: number; done: number; total: number };
/**
 * מה מציגים: בלי תיק = "—" (לא 0%). אחרי האירוע = "אחרי האירוע x/y" (פריטי "אחרי"). אחרת: "40% · 4/10".
 * days: ימים עד האירוע (daysUntil), null = אין תאריך
 */
export function eventProgress(v: PlanView, days: number | null): Progress {
  // "📊 גאנט האירוע" (ganttRows.ts): המוכנות = "הושלמה" מתוך השורות הרלוונטיות (בלי "לא רלוונטי", בלי כותרות, בלי שנמחקו).
  // תאריך יעד יחסי (offset) נגזר מתאריך האירוע (today + days)
  const { rows } = eventRows(v.plan, v.plan?.id ?? "");
  const live = rows.filter((r) => !r.deleted_at && r.kind !== "section");
  if (live.length) {
    const today = todayYmd();
    const p = rowsProgress(live, days === null ? null : addDays(today, days), today);
    // גאנט ישן בלי עמודת סטטוס: אין מה לספור (לא 0%)
    if (!p.total) return { phase: "empty", label: `גאנט: ${live.length} משימות (בלי סטטוס)`, short: "—", pct: null, done: 0, total: 0 };
    return { phase: "before", label: `מוכנות ${p.pct}% · ${p.done}/${p.total}${p.late ? ` · ${p.late} באיחור` : ""}`, short: `${p.pct}%`, pct: p.pct, done: p.done, total: p.total };
  }
  if (!v.exists) return { phase: "empty", label: "עוד לא התחלנו", short: "—", pct: null, done: 0, total: 0 };
  if (days !== null && days < 0) {
    const after = checkItems(v).filter((i) => i.section === "after");
    if (after.length) {
      const done = after.filter((i) => i.done).length;
      return { phase: "after", label: `אחרי האירוע ${done}/${after.length}`, short: `${done}/${after.length}`, pct: Math.round((done / after.length) * 100), done, total: after.length };
    }
  }
  const r = readiness(v);
  return { phase: "before", label: `מוכנות ${r.pct}% · ${r.done}/${r.total}`, short: `${r.pct}%`, pct: r.pct, done: r.done, total: r.total };
}

export const daysUntil = (date?: string) =>
  date ? Math.ceil((new Date(date + "T00:00:00").getTime() - new Date(new Date().toDateString()).getTime()) / 86400000) : null;

/** טקסט לו״ז לשליחה בוואטסאפ לספקים / לאיש קשר */
/**
 * שלושה לו״זים מאותן שורות (ליאל 16.12, תוכנית שאלמוג אישר 18.12):
 * team = כל השורות + מי אחראי + הערות · suppliers = כל השורות, שעה ומה קורה ("כותרות") · couple = רק שורות "ללקוח", שעה ומה קורה
 */
export type TimelineAudience = "team" | "suppliers" | "couple";
export const TIMELINE_AUDIENCES: { id: TimelineAudience; label: string; hint: string }[] = [
  { id: "team", label: "👥 צוות", hint: "כל השורות, מי אחראי והערות" },
  { id: "suppliers", label: "🤝 ספקים", hint: "כל השורות, שעה ומה קורה" },
  { id: "couple", label: "💍 זוג", hint: "רק השורות שמסומנות \"ללקוח\", שעה ומה קורה" },
];
export function timelineRows(v: Pick<PlanView, "timeline">, aud: TimelineAudience): TimelineItem[] {
  const rows = [...v.timeline].filter((t) => t.title || t.time).sort(byTime);
  if (aud === "team") return rows;
  return rows.filter((t) => aud === "suppliers" || (t.show_client === true && t.title)).map((t) => ({ id: t.id, time: t.time, title: t.title }));
}
export function timelineText(lead: Lead, v: PlanView, aud: TimelineAudience = "suppliers") {
  const head = aud === "team" ? "לו״ז צוות" : "לו״ז";
  const lines = [
    `📋 ${head} ${lead.event_type}: ${lead.name}`,
    `📅 ${shortDate(lead.event_date)}${lead.venue ? " · 📍 " + lead.venue : ""}`,
    "",
    ...timelineRows(v, aud).flatMap((t) => [`${t.time}  ${t.title}${aud === "team" && t.who ? " (" + t.who + ")" : ""}`, ...(aud === "team" && t.note ? [`      ↳ ${t.note.replace(/\s*\n\s*/g, " · ")}`] : [])]),
  ];
  if (aud !== "couple" && v.plan.contact_name) lines.push("", `איש קשר ביום האירוע: ${v.plan.contact_name}${v.plan.contact_phone ? " " + v.plan.contact_phone : ""}`);
  return lines.join("\n");
}

/** מיון לו״ז: אחרי חצות (00:00-05:59) בסוף */
export const byTime = (a: TimelineItem, b: TimelineItem) => {
  const k = (t: string) => {
    const [h, m] = t.split(":").map(Number);
    return ((h ?? 0) < 6 ? (h ?? 0) + 24 : h ?? 0) * 60 + (m || 0);
  };
  return k(a.time) - k(b.time);
};

/** שלבי תוכנית התשלומים (מכרטיס הלקוח) שלא סומנו כשולמו, ומועדם עבר או בעוד 3 ימים לכל היותר */
export function duePayments(_db: DB, l: Lead, withinDays = 3) {
  return duePays([l], withinDays).map(({ pay, days, late }) => ({ name: pay.name, amount: Number(pay.amount) || 0, due: pay.due!, days, late }));
}
