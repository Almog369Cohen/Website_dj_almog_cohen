import type { MoneyItem } from "./types";
import type { CatalogSupplier, DB, EventPlan, Lead, PlanPayment, PortalSection, Supplier, TimelineItem } from "./types";
import { PAY_METHODS, SUPPLIER_CATEGORIES } from "./types";
import { byTime, isDone, planView, type PlanView } from "./events";
import { isVisibleItem, moneyItems, moneyOf, planRevealsHidden } from "./money";
import { instagramHandle, suggestedIds } from "./catalog";
import { clientLabels } from "./labels";
import { hhmm, resolveLayout, type SupplierLayout } from "./supplierView";
import { TASKS_LOG_PREFIX, describeChange, parseTasks, sanitizeDismissed, sanitizeTasks, type ClientTask } from "./tasks";

/**
 * הקישור ללקוח: מה הלקוח מקבל.
 * הכל נבנה כאן מרשימה סגורה של שדות. שדה חדש שיתווסף למערכת לא ייחשף ללקוח בלי לגעת בקובץ הזה.
 * אותה לוגיקה ממומשת גם ב-apps-script/Code.gs (clientView_), והבדיקות משוות בין השתיים.
 */

/** איך הלקוח רואה כל שלב בצ'קליסט */
export const CLIENT_STEP_LABELS: Record<string, string> = {
  contract: "החוזה נחתם",
  deposit: "מקדמה התקבלה",
  meeting: "פגישת תיאום",
  suppliers: "הספקים נסגרו",
  timeline: "לו״ז סופי",
  venue: "תיאום עם המקום",
  invoice: "חשבונית",
  final_payment: "תשלום אחרון",
};
// הכל כבוי עד שהצוות מדליק במפורש: שום דבר פנימי לא יוצא לזוג "בברירת מחדל" (חייב להתאים ל-clientView_ ב-Code.gs)
export const DEFAULT_CLIENT_STEPS: string[] = [];
export const DEFAULT_SECTIONS: Record<PortalSection, boolean> = { status: false, tasks: false, guests: false, timeline: false, payments: false, suppliers: false, details: false };
/** מה הלקוח רואה: רק מה שנשמר במפורש כ-true. חסר / ריק / כל ערך אחר = מוסתר */
/** המפיק/ה (שם ותפקיד של המטפל בליד): רק אם הצוות הדליק (portal_sections.producer === true). חייב להתאים ל-Code.gs */
export function producerShown(raw: unknown): boolean {
  return rawSections(raw).producer === true; // פרטיות קודם (אלמוג 11.12): כבוי עד שמדליקים
}
/** הטלפון האישי של המפיק/ה: רק אם סומן במפורש (אחרת הזוג מקבל את טלפון העסק ב-contact) */
export const producerPhoneShown = (raw: unknown) => rawSections(raw).producer_phone === true;
/** שם איש הקשר ביום האירוע: רק אם סומן במפורש (גם כש"פרטי האירוע" דלוק) */
export const dayContactShown = (raw: unknown) => rawSections(raw).day_contact === true;
/** תוכנית התשלומים (סכומים, שולם, נותר): מתג נפרד, כבוי */
export const payPlanShown = (raw: unknown) => rawSections(raw).payment_plan === true;
/** כל המתגים השמורים (כולל producer), כדי ששמירה של מתג אחד לא תמחק אחר */
export function rawSections(raw: unknown): Record<string, unknown> {
  return parse<Record<string, unknown> | null>(typeof raw === "string" ? raw : JSON.stringify(raw ?? {}), {}) ?? {};
}
export function sectionsOf(raw: unknown): Record<PortalSection, boolean> {
  const s = parse<Record<string, unknown> | null>(typeof raw === "string" ? raw : JSON.stringify(raw ?? {}), {}) ?? {};
  return Object.fromEntries((Object.keys(DEFAULT_SECTIONS) as PortalSection[]).map((k) => [k, s[k] === true])) as Record<PortalSection, boolean>;
}

/**
 * תפקיד המפיק בדף הזוג: רק תפקיד שמיועד ללקוח (מפיק/ה, מנהל/ת אירוע, רכז/ת, מלווה). תפקיד פנימי ("בעלים", "מזכירה", "תפעול") = בלי תפקיד.
 * חייב להתאים ל-clientTitle_ ב-Code.gs
 */
export const CLIENT_TITLE_RE = /מפיק|מפיקה|הפקה|מנהל(?:ת)? אירוע|רכז|מלווה|producer|planner|coordinator/i;
export function clientTitle(t: unknown): string {
  const s = String(t ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
  return s && CLIENT_TITLE_RE.test(s) ? s : "";
}

/** ספק בדף הזוג: שם, עמוד לרשתות, תג מחיר ללקוח (רק אם הוזן לאירוע) ו"מה השירות כולל" */
/**
 * ספק בדף הזוג: שם, סוג (קטגוריה), עמוד לרשתות, תג מחיר ללקוח (רק אם הוזן לאירוע), "מה השירות כולל",
 * ושעת הגעה + מיקום / הערה ליום האירוע (לתצוגת "ציר זמן"). בלי טלפון: אין לזוג פרטי קשר של ספקים
 */
export interface ClientSupplier { name: string; cat: string; instagram?: string; closed: boolean; price?: string; includes?: string; time?: string; place?: string }

/** משימת זוג מהגאנט: רשימה סגורה של שדות (חייב להתאים ל-clientGantt_ ב-apps-script/Code.gs) */
export interface ClientGanttItem {
  title: string;
  /** "none": גאנט ישן בלי עמודת סטטוס (בדף הזוג: בלי תווית סטטוס) */
  status: "done" | "doing" | "todo" | "none";
  due?: string;
  /** מועד שאינו תאריך ("שבוע לפני"), כמו בשיטס. רק כשאין due */
  dueText?: string;
}
export const CLIENT_GANTT_FIELDS = ["title", "status", "due", "dueText"] as const;
const CLIENT_GANTT_STATUS = ["done", "doing", "todo", "none"];
/**
 * event_plans.gantt (JSON מהשיטס) → מה שהזוג רואה: רק פריט עם couple === true, בלי "לא רלוונטי",
 * ורק שם (עד 200 תווים), סטטוס מוכר ("none" = גאנט בלי סטטוס), תאריך YYYY-MM-DD או מועד כטקסט (עד 60). כל השאר (הערות, שורות של הצוות, tab, at, error) לא יוצא.
 * חייב להתאים ל-clientGantt_ ב-Code.gs
 */
export function clientGantt(raw: unknown): ClientGanttItem[] {
  const g = parse<unknown>(typeof raw === "string" ? raw : undefined, null);
  const items = g && typeof g === "object" && Array.isArray((g as { items?: unknown }).items) ? ((g as { items: unknown[] }).items) : [];
  const out: ClientGanttItem[] = [];
  for (const x of items) {
    if (!x || typeof x !== "object") continue;
    const it = x as Record<string, unknown>;
    if (it.couple !== true || !CLIENT_GANTT_STATUS.includes(String(it.status))) continue;
    const title = String(it.title ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
    if (!title) continue;
    const due = typeof it.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(it.due) ? it.due : undefined;
    const dueText = !due && typeof it.dueText === "string" ? it.dueText.replace(/\s+/g, " ").trim().slice(0, 60) : "";
    out.push({ title, status: it.status as ClientGanttItem["status"], ...(due ? { due } : {}), ...(dueText ? { dueText } : {}) });
    if (out.length >= 300) break;
  }
  return out;
}
/** "הצעד הבא שלכם": המשימה הפתוחה עם תאריך היעד הקרוב (בלי תאריך = בסוף, לפי הסדר בגאנט). חייב להתאים ל-Code.gs */
export function ganttNextStep(list: ClientGanttItem[]) {
  const open = list.filter((t) => t.status !== "done");
  const next = open.filter((t) => t.due).sort((a, b) => (a.due! < b.due! ? -1 : a.due! > b.due! ? 1 : 0))[0] ?? open[0];
  return next ? { title: next.title, ...(next.due ? { start: next.due } : {}) } : undefined;
}

export interface ClientView {
  business: string;
  event: { name: string; type: string; date?: string; venue?: string; guests?: number };
  sections: Record<PortalSection, boolean>;
  // בלי readiness / steps: צ'קליסט ההכנה ירד מדף הזוג (ג3, 14.12)
  timeline?: { time: string; title: string }[];
  payments?: {
    total: number;
    /** הסכומים כוללים מע"מ (מוצג "כולל מע״מ" ליד הסה"כ) */
    vat_included?: true;
    /** בלי paid / balance / סכומי תוכנית כש-pending: התוכנית חושפת שורה מוסתרת */
    paid?: number;
    balance?: number;
    /** deposit / remaining / due / method: רק כשבשורה מסומן "ללקוח: פרטי התשלום" (show_pay) */
    items: { service: string; supplier?: string; price: number; deposit?: number; remaining?: number; due?: string; method?: string }[];
    plan: { name: string; amount?: number; due?: string; paid?: boolean }[];
    /** "פרטי התשלום יעודכנו": הצוות עוד לא התאים את התוכנית לסכומים הגלויים */
    pending?: true;
  };
  /** לפי קטגוריה. לכל ספק: שם, אינסטגרם (handle בלבד) ו"סגור". בלי טלפון, בלי הערות ובלי מחיר */
  suppliers?: { category: string; icon: string; closed: boolean; items: ClientSupplier[] }[];
  /** איך הזוג רואה את הספקים (נבחר ע"י מנהל, src/lib/supplierView.ts). רק כשחלק הספקים פתוח */
  supplier_layout?: SupplierLayout;
  details?: { venue?: string; arrival?: string; guests?: number; day_contact?: string; requests?: string };
  contact: { name: string; phone?: string };
  /** המפיק שמלווה את האירוע (העובד המטפל בליד): שם, תפקיד, טלפון. בלי מטפל = אין */
  producer?: { name: string; title?: string; phone?: string };
  /** מתי הצוות עדכן את תיק האירוע לאחרונה (ISO) */
  updated_at?: string;
  /** "הצעד הבא שלכם": המשימה הפתוחה הראשונה של הזוג (רק כשחלק המשימות מוצג) */
  next_step?: { title: string; start?: string };
  /** טקסטים ערוכים לדף הזוג: רק client.* (src/lib/labels.ts) */
  labels?: Record<string, string>;
  /**
   * משימות הזוג (ב23 / ג7, החלטת אלמוג 14.12): רק שורות הגאנט שמסומנות "ע"י הזוג", לקריאה בלבד.
   * רק שם, סטטוס ותאריך יעד. בלי הערות, בלי שאר השורות, בלי קישור לשיטס ובלי שעת סנכרון
   */
  tasks?: { gantt: ClientGanttItem[] };
}

const parse = <X>(s: string | undefined, d: X): X => {
  if (!s) return d;
  try {
    return JSON.parse(s) as X;
  } catch {
    return d;
  }
};

/** מחלק את מה ששולם על פני שלבי התוכנית, לפי הסדר */
export function allocatePlan(plan: PlanPayment[], paid: number) {
  let left = paid;
  return plan.map((p) => {
    const ok = left >= p.amount - 0.5;
    left -= p.amount;
    return { name: p.name, amount: p.amount, due: p.due, paid: ok };
  });
}

/** פרטי התשלום של שורה (מקדמה, נותר, מועד, שיטה): רק כשמסומן show_pay. חייב להתאים ל-payOf_ ב-Code.gs */
function payOf(i: MoneyItem) {
  if (i.show_pay !== true) return {}; // פרטיות קודם: רק true מפורש
  const deposit = Number(i.deposit) || 0;
  // רשימה סגורה (חייב להתאים ל-payOf_ ב-Code.gs): תאריך רק YYYY-MM-DD, שיטת תשלום רק מפתח ב-PAY_METHODS
  const due = /^\d{4}-\d{2}-\d{2}$/.test(String(i.due ?? "")) ? i.due : undefined;
  const method = Object.prototype.hasOwnProperty.call(PAY_METHODS, String(i.method ?? "")) ? i.method : undefined;
  return { deposit, remaining: Math.max(0, (Number(i.price) || 0) - deposit), ...(due ? { due } : {}), ...(method ? { method } : {}) };
}

/** מה שהזוג רואה ב"סטטוס הכנה": רק השלבים שנבחרו (client_steps), והאחוז רק מהם. מקור אחד ל-clientView ולמרכז השליטה. חייב להתאים ל-Code.gs */
export function clientReadiness(pv: Pick<PlanView, "checklist" | "auto">, clientSteps: string | undefined) {
  const steps = parse<string[]>(clientSteps, DEFAULT_CLIENT_STEPS)
    .filter((id) => CLIENT_STEP_LABELS[id])
    .map((id) => ({ id, label: CLIENT_STEP_LABELS[id], done: isDone(pv, id) }));
  return { steps: steps.map(({ label, done }) => ({ label, done })), ids: steps.map((x) => x.id), pct: steps.length ? Math.round((steps.filter((x) => x.done).length / steps.length) * 100) : undefined };
}

export function clientView(input: { lead: Lead; plan: EventPlan; db: Pick<DB, "payments" | "docs" | "settings" | "members"> & { suppliers?: Pick<CatalogSupplier, "id" | "category" | "name" | "instagram" | "includes">[] } }): ClientView {
  const { lead, plan, db } = input;
  const sections = sectionsOf(plan.portal_sections);
  // מוכנות: אותו מספר כמו אצל הצוות (פריטי "לפני", כולל אוטומטיים מהנתונים, ידני גובר). חייב להתאים ל-readiness_ ב-Code.gs
  const pv = planView(plan, lead, Number(db.settings[0]?.vat_rate) || 18, true);
  const owner = db.members.find((m) => m.id === lead.assigned_to);
  const settings = db.settings[0];

  const view: ClientView = {
    business: settings?.business_name || "",
    // המינימום: שם, סוג ותאריך. מקום וכמות מוזמנים רק כש"פרטי האירוע" דלוק
    event: { name: lead.name, type: lead.event_type, date: lead.event_date, ...(sections.details ? { venue: lead.venue, guests: lead.guests } : {}) },
    sections,
    // מי מלווה: המטפל בליד. אין מטפל = שם העסק (לא שם של עובד אחר)
    contact: { name: settings?.business_name || "", phone: settings?.contact_phone || undefined }, // העסק, לא העובד המטפל
    labels: clientLabels(settings?.labels),
    // אמון: מי המפיק (חייב להתאים ל-clientView_ ב-Code.gs)
    ...(owner?.name && producerShown(plan.portal_sections) ? { producer: { name: owner.name, ...(clientTitle(owner.title) ? { title: clientTitle(owner.title) } : {}), ...(owner.phone && producerPhoneShown(plan.portal_sections) ? { phone: owner.phone } : {}) } } : {}),
    // בלי updated_at: מטא-דאטה פנימית (מועצה 11.12)
  };

  // ג3 (14.12): צ'קליסט ההכנה ירד מדף הזוג: בלי steps / readiness גם כש-status נשמר true. חייב להתאים ל-Code.gs
  if (sections.tasks) {
    view.tasks = { gantt: clientGantt(plan.gantt) }; // מתעדכן מתיק האירוע בלבד. חייב להתאים ל-Code.gs
    const next = ganttNextStep(view.tasks.gantt);
    if (next) view.next_step = next;
  }
  if (sections.timeline) {
    view.timeline = parse<TimelineItem[]>(plan.timeline, [])
      .filter((t) => t.show_client === true && t.title) // רק שורה שסומנה "ללקוח" (פרטיות קודם)
      .sort(byTime)
      .map((t) => ({ time: t.time, title: t.title }));
  }
  if (sections.payments) {
    // מכרטיס הלקוח: הסכומים שרבר מציגים + תוכנית התשלומים. בלי "איך שולם" ובלי הערות.
    // הסה"כ והיתרה רק מהשורות הגלויות: אחרת ההפרש חושף את הסכום של שורה מוסתרת
    const vat = Number(settings?.vat_rate) || 18;
    const m = moneyOf(lead, undefined, vat);
    const items = m.items.filter(isVisibleItem).map((i) => ({ service: String(i.service ?? "").trim() || i.supplier || "שירות", supplier: i.supplier || undefined, price: Number(i.price) || 0, ...payOf(i) }));
    // בלי שורות בכלל: מחיר הליד (ושורת שכר ההפקה, אם גלויה, נוספת עליו)
    const total = (moneyItems(lead).length ? 0 : Number(lead.price) || 0) + items.reduce((s, i) => s + i.price, 0);
    // תוכנית שלא תואמת לסכום הגלוי כשיש שורה מוסתרת: ההפרש (או מה ששולם) חושף אותה. שולחים רק שמות ותאריכים
    view.payments = !payPlanShown(plan.portal_sections)
      ? { total, vat_included: true, items, plan: [] } // בלי תוכנית / שולם / נותר עד שמדליקים "תוכנית תשלומים"
      : planRevealsHidden(lead, vat)
      ? { total, vat_included: true, items, plan: m.plan.map((p) => ({ name: p.name, due: p.due || undefined, paid: !!p.paid })), pending: true } // "שולם" כ-true/false בלבד: בלי סכום
      : {
          total,
          vat_included: true,
          paid: m.paid,
          balance: Math.max(0, total - m.paid),
          items,
          plan: m.plan.map((p) => ({ name: p.name, amount: Number(p.amount) || 0, due: p.due || undefined, paid: !!p.paid })),
        };
  }
  if (sections.suppliers) {
    view.suppliers = clientSuppliers(plan, db.suppliers ?? []);
    view.supplier_layout = resolveLayout(plan.supplier_layout, settings?.supplier_layout);
  }
  if (sections.details) {
    const tl = view.timeline ?? [];
    view.details = {
      venue: lead.venue,
      arrival: tl.find((t) => /קבלת פנים|הגעת אורחים/.test(t.title))?.time,
      guests: lead.guests,
      day_contact: dayContactShown(plan.portal_sections) ? plan.contact_name || undefined : undefined,
      requests: plan.requests || undefined,
    };
  }
  return view;
}

/**
 * מה שיוצא לזוג על ספק: רשימה סגורה בלבד (חייב להתאים ל-CLIENT_SUPPLIER_FIELDS ב-apps-script/Code.gs).
 * חוזה (contract_url / contract_note), טלפון, עלות, פירוט פנימי ולינק: לעולם לא נשלחים, גם לספק שאישר
 */
export const CLIENT_SUPPLIER_FIELDS = ["name", "cat", "closed", "instagram", "price", "includes", "time"] as const; // בלי "place": הערת יום האירוע של ספק נשארת פנימית (מועצה 11.12)
const pickClientSupplier = (item: ClientSupplier): ClientSupplier => {
  const out: Record<string, unknown> = {};
  for (const k of CLIENT_SUPPLIER_FIELDS) if ((item as unknown as Record<string, unknown>)[k] !== undefined) out[k] = (item as unknown as Record<string, unknown>)[k];
  return out as unknown as ClientSupplier;
};

/**
 * הספקים שהזוג רואה, לפי קטגוריה:
 * - הספקים מהקטלוג שהוצעו לזוג (event_plans.suggested_suppliers), גם אם הושבתו בקטלוג.
 * - ספקי האירוע שסומנו "ללקוח" (event_plans.suppliers) ולא הופיעו כבר.
 * "סגור" = ספק האירוע באותו שם וקטגוריה סומן מאושר (כך "נסגר" בכרטיס האירוע שומר אותו).
 * רשימה סגורה של שדות: שם, אינסטגרם (רק handle תקין), סגור. חייב להתאים ל-clientSuppliers_ ב-apps-script/Code.gs.
 */
export function clientSuppliers(plan: Pick<EventPlan, "suppliers" | "suggested_suppliers">, catalog: Pick<CatalogSupplier, "id" | "category" | "name" | "instagram" | "includes">[]) {
  const key = (name: unknown, cat: unknown) => String(name ?? "").trim().toLowerCase() + "|" + (typeof cat === "string" && cat ? cat : "other");
  const known = (cat: unknown) => (SUPPLIER_CATEGORIES.some((c) => c.id === cat) ? (cat as string) : "other");
  const raw = parse<unknown>(plan.suppliers, []);
  const own = (Array.isArray(raw) ? raw : []).filter((x): x is Supplier => !!x && typeof x === "object");
  // "סגור" רק מספק שמסומן "הזוג רואה" (פרטיות קודם, 11.12). חייב להתאים ל-Code.gs
  const closedKeys = new Set(own.filter((x) => x.confirmed && x.name && x.show_client === true).map((x) => key(x.name, x.category)));
  const catOf = (x: Supplier) => catalog.find((c) => (x.supplier_id && c.id === x.supplier_id) || key(c.name, c.category) === key(x.name, known(x.category)));
  const txt = (v: unknown, n: number) => String(v ?? "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, n);
  const rows: { cat: string; k: string; item: ClientSupplier }[] = [];
  const push = (name: unknown, cat: unknown, ig: unknown, price?: unknown, includes?: unknown, time?: unknown, place?: unknown) => {
    const n = String(name ?? "").trim().slice(0, 80);
    if (!n) return;
    const c = known(cat), k = key(n, c);
    const have = rows.find((r) => r.k === k);
    const item: ClientSupplier = have ? have.item : { name: n, cat: c, closed: closedKeys.has(k) };
    const h = instagramHandle(ig);
    if (h && !item.instagram) item.instagram = h;
    const p = txt(price, 40), inc = txt(includes, 300), t = hhmm(time), pl = txt(place, 80);
    if (p) item.price = p;
    if (inc) item.includes = inc;
    if (t) item.time = t;
    if (pl) item.place = pl;
    if (!have) rows.push({ cat: c, k, item });
  };
  for (const id of suggestedIds(plan)) {
    const s = catalog.find((c) => c.id === id);
    if (s) push(s.name, s.category, s.instagram, "", s.includes);
  }
  // רק ספק שסומן במפורש "הזוג רואה" (show_client === true)
  for (const x of own) if (x.show_client === true && x.name) {
    const m = catOf(x);
    push(x.name, x.category, m?.instagram, x.client_price, x.includes || m?.includes, x.arrival_time);
  }
  return SUPPLIER_CATEGORIES.map((c) => {
    const items = rows.filter((r) => r.cat === c.id).map((r) => r.item);
    items.sort((a, b) => Number(b.closed) - Number(a.closed)); // יציב: סגורים קודם, אחר כך לפי הסדר
    return { category: c.label, icon: c.icon, closed: items.some((i) => i.closed), items: items.map(pickClientSupplier) };
  }).filter((g) => g.items.length);
}

/** 32 תווים אקראיים לקישור */
export function newPortalToken() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** תצוגה מקדימה לצוות (רק לעובד מחובר) */
export const portalPath = (token: string) => `/e?t=${encodeURIComponent(token)}`;
/** תצוגה מקדימה לצוות: הדף מקבל את התצוגה מהכרטיס שפתח אותו (postMessage מאותו אתר), בלי טוקן בכתובת */
export const PREVIEW_PATH = "/e?preview=1";
/** הקישור האישי של הזוג: פותח את מסך הקוד של האירוע שלהם */
export const clientPath = (token: string) => `/e?k=${encodeURIComponent(token)}`;

/* ───────── כניסת הזוג: קישור אישי + קוד ───────── */

/** "זכור אותי" בדף הזוג: 30 יום (מתחדש בשימוש). חייב להתאים ל-CLIENT_DAYS ב-Code.gs וב-src/lib/server/session.ts */
export const CLIENT_SESSION_DAYS = 30;
export const CLIENT_MAX_TRIES = 5;
export const CLIENT_LOCK_MIN = 15;
/** בלי אזהרת נעילה בטעות הראשונה: רק "לא נכון". את מספר הניסיונות שנשארו מוסיפה clientLoginFail */
export const CLIENT_LOGIN_ERROR = "הקוד לא נכון. בדקו את 6 הספרות ונסו שוב";
export const CLIENT_LOCKED_ERROR = "יותר מדי ניסיונות. אפשר לנסות שוב בעוד רבע שעה, או לבקש מאיתנו קוד חדש";
export const CLIENT_LINK_INACTIVE = "הקישור לא פעיל. בקשו מאיתנו קישור חדש";
/** ליד שסומן "לא רלוונטי": הקישור והקוד נכונים, אבל הדף לא פעיל */
export const CLIENT_PAGE_INACTIVE = "הדף אינו פעיל כרגע. פנו לאיש הקשר שלכם";

/**
 * קוד שגוי (אחרי שנרשם בתור הטעות ה-fails ברצף): ההודעה + כמה ניסיונות נשארו עד הנעילה הבאה.
 * remaining 0 = הטעות הזו נעלה (המסך מציג את הודעת הנעילה). אזהרת נעילה רק כשנשארו 2 או פחות.
 * חייב להתאים ל-clientLoginFail_ ב-Code.gs
 */
export function clientLoginFail(fails: number): { error: string; remaining: number } {
  const n = Math.max(1, Math.floor(Number(fails) || 1));
  const remaining = n % CLIENT_MAX_TRIES === 0 ? 0 : CLIENT_MAX_TRIES - (n % CLIENT_MAX_TRIES);
  if (remaining === 0) return { error: CLIENT_LOCKED_ERROR, remaining };
  const left = remaining === 1 ? "נשאר ניסיון אחד" : `נשארו ${remaining} ניסיונות`;
  return { error: `הקוד לא נכון. ${left}${remaining <= 2 ? " לפני נעילה זמנית" : ""}`, remaining };
}

/**
 * מה שמסך הכניסה מקבל לפני הקוד (ציבורי): שם העסק וטלפון העסק לפניות, ותו לא. בלי שום פרט על האירוע.
 * חייב להתאים ל-clientPublic_ ב-Code.gs
 */
export function clientPublic(settings: { business_name?: unknown; contact_phone?: unknown } | undefined): { business: string; phone?: string } {
  const business = String(settings?.business_name ?? "").replace(/[<>]/g, "").trim().slice(0, 80);
  const phone = String(settings?.contact_phone ?? "").replace(/[^\d+\- ]/g, "").trim().slice(0, 20);
  return { business, ...(phone ? { phone } : {}) };
}

/** 050-123-4567 / +972501234567 → 0501234567 */
export const normPhone = (p: unknown) => {
  const d = String(p ?? "").replace(/\D/g, "");
  return d.startsWith("972") ? "0" + d.slice(3) : d;
};

/** קוד כניסה בן 6 ספרות */
export function newPortalCode() {
  const b = new Uint32Array(1);
  crypto.getRandomValues(b);
  return String(100000 + (b[0] % 900000));
}

/** בדיקה ראשונית של מה שהזוג שלח (לפני שניגשים למסד) */
export function checkLoginInput(token: unknown, code: unknown): { token: string; code: string } {
  const t = String(token ?? "").trim(), c = String(code ?? "").trim();
  if (t.length < 20) throw new Error(CLIENT_LINK_INACTIVE);
  if (!/^\d{6}$/.test(c)) throw new Error(CLIENT_LOGIN_ERROR);
  return { token: t, code: c };
}

/** האירוע לפי הקישור האישי: רק כשהדף פעיל והליד נסגר */
export function findByToken(leads: Pick<Lead, "id" | "status" | "archived_at">[], plans: EventPlan[], token: string) {
  const plan = plans.find((p) => p.portal_token && p.portal_token === token);
  const lead = plan && leads.find((l) => l.id === plan.id);
  return plan && plan.portal_enabled && lead && lead.status === "won" && !lead.archived_at ? plan : null;
}

/* ───────── שמירת משימות מהלקוח (אותה לוגיקה בשרת ובדמו) ───────── */

export class TasksConflict extends Error {}

/**
 * מקבל את מה שהלקוח שלח ומחזיר רק את השדות שמותר לכתוב + שורת היסטוריה.
 * rev חייב להיות זהה לגרסה השמורה, אחרת זו התנגשות (מישהו אחר שמר בינתיים).
 */
export function applyClientTasks(plan: EventPlan, input: { tasks: unknown; dismissed?: unknown; rev: unknown }, opts: { client: boolean } = { client: true }) {
  const sections = sectionsOf(plan.portal_sections);
  if (opts.client && !sections.tasks) throw new Error("המשימות לא פתוחות לעריכה");
  const cur = Number(plan.client_tasks_rev) || 0;
  if (Number(input.rev) !== cur) throw new TasksConflict("הרשימה עודכנה בינתיים. טוענים מחדש");
  const tasks = sanitizeTasks(input.tasks);
  const prev = parseTasks(plan.client_tasks);
  return {
    patch: {
      client_tasks: JSON.stringify(tasks),
      client_tasks_rev: cur + 1,
      dismissed_suggestions: JSON.stringify(sanitizeDismissed(input.dismissed ?? parse<string[]>(plan.dismissed_suggestions, []))),
    },
    change: describeChange(prev, tasks),
    rev: cur + 1,
  };
}

/** רישום בהיסטוריה מקובץ: עדכון של אותה שעה מצטרף לשורה הקיימת */
export function mergeTasksLog(last: { text: string; at: string } | undefined, change: string, now: string) {
  const merged = last ? last.text + " · " + change : "";
  // מצטרף לשורה של השעה האחרונה, כל עוד היא לא ארוכה מדי (אחרת שורה חדשה, בלי לחתוך מידע)
  if (last && last.text.startsWith(TASKS_LOG_PREFIX) && +new Date(now) - +new Date(last.at) < 3600e3 && merged.length <= 400) {
    return { update: true as const, text: merged };
  }
  return { update: false as const, text: `${TASKS_LOG_PREFIX}: ${change}`.slice(0, 400) };
}

/** תצוגה מקדימה לעובד בלי מחירים+כספים: בלי חלק התשלומים */
export function forStaffPreview(view: ClientView, canSeeMoney: boolean): ClientView {
  if (canSeeMoney) return view;
  const { payments: _p, ...rest } = view;
  return { ...rest, sections: { ...view.sections, payments: false } };
}
