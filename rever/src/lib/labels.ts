/**
 * טקסטים שגל וליאל יכולים לערוך (שלב 1).
 *
 * README קצר:
 * - לכל טקסט יש מפתח קבוע (למשל "nav.leads"). הרשימה כאן היא מקור האמת למפתחות, עם ברירת המחדל.
 * - מה שנערך נשמר ב-settings.labels (JSON: מפתח → טקסט). רק מנהל עורך, טקסט רגיל בלבד (בלי HTML), עד 120 תווים.
 *   השרתים (access.ts / Code.gs) מנקים את הערך בשמירה (sanitizeLabels / sanitizeLabels_), זהה בשניהם.
 * - "החזר לברירת מחדל" = מוחקים את המפתח מ-settings.labels.
 * - דף הזוג מקבל רק מפתחות שמתחילים ב-"client." (clientView), כלום מעבר לזה.
 * - הכלל: קוד, קריאות לשרת, הרשאות והחלטות לעולם לא תלויים בטקסט, רק במפתח (ובמזהים כמו status id).
 *   טקסט ערוך משנה רק את מה שמוצג.
 */

export const DEFAULT_LABELS = {
  // תפריט
  "nav.today": "היום",
  "nav.tasks": "משימות",
  "nav.leads": "לידים",
  "nav.calendar": "יומן",
  "nav.events": "אירועים",
  "nav.suppliers": "ספקים",
  "nav.messages": "תבניות הודעה",
  "nav.finance": "כספת",
  "nav.settings": "הגדרות",
  // לשוניות כרטיס האירוע
  "tab.timeline": "🕒 לו״ז",
  "tab.suppliers": "🤝 ספקים",
  "tab.prep": "📊 גאנט ומשימות",
  "tab.tasks": "📝 משימות הזוג",
  "tab.guests": "👥 מוזמנים",
  "tab.docs": "📎 מסמכים",
  "tab.payments": "💳 כספים",
  "tab.portal": "🔗 קישור ללקוח",
  // כותרות מקטעים
  "section.suppliers": "🤝 ספקים",
  "section.event_suppliers": "📋 ספקי האירוע",
  "section.supplier_costs": "💸 עלויות ספקים",
  "section.guests": "👥 מוזמנים",
  "section.docs": "📎 מסמכים",
  // סטטוסים של ליד
  "status.new": "חדש",
  "status.talk": "בשיחה",
  "status.meeting": "פגישה נקבעה",
  "status.quote": "הצעת מחיר",
  "status.won": "נסגר",
  "status.lost": "לא רלוונטי",
  // כפתורים מרכזיים
  "btn.client_link": "🔗 קישור ללקוח",
  "btn.client_card": "👤 כרטיס לקוח",
  "btn.add_guest": "+ מוזמן",
  "btn.import_guests": "📥 ייבוא מאקסל",
  "btn.export_guests": "📤 ייצוא לאקסל",
  // דף הזוג (נשלחים לזוג דרך clientView)
  "client.brandline": "הדף של האירוע שלכם",
  "client.status": "איפה אנחנו עומדים",
  "client.ready_done": "הכל מוכן לאירוע ✓",
  "client.ready_progress": "הכל מתקדם לפי התוכנית",
  "client.ready_sub": "אנחנו מטפלים בכל הפרטים. כאן תמיד תראו את המצב העדכני.",
  "client.tasks": "המשימות שלנו",
  "client.guests": "המוזמנים שלנו",
  "client.timeline": "הלו״ז של הערב",
  "client.timeline_soon": "הלו״ז יופיע כאן כשנסגור אותו יחד.",
  "client.timeline_note": "ייתכנו שינויים קלים",
  "client.payments": "ההוצאות והתשלומים",
  "client.payments_pending": "פרטי התשלום יעודכנו בקרוב.",
  "client.suppliers": "הספקים שלכם",
  "client.details": "פרטי האירוע",
  "client.contact": "מי מלווה אתכם",
} as const;

export type LabelKey = keyof typeof DEFAULT_LABELS;
export const LABEL_MAX = 120;
const KEY = /^[a-z_]{1,20}(\.[a-z_]{1,40}){1,2}$/;

/** קבוצות לרשימה במסך ההגדרות */
export const LABEL_GROUPS: { prefix: string; title: string }[] = [
  { prefix: "nav.", title: "תפריט" },
  { prefix: "tab.", title: "לשוניות כרטיס האירוע" },
  { prefix: "section.", title: "כותרות" },
  { prefix: "status.", title: "שלבים (לידים)" },
  { prefix: "btn.", title: "כפתורים" },
  { prefix: "client.", title: "דף הזוג" },
];

/** טקסט רגיל: בלי תגיות ותווי בקרה, רווחים מאוחדים, עד 120. (חייב להתאים ל-cleanLabel_ ב-Code.gs) */
export function cleanLabel(v: unknown): string {
  return String(v ?? "")
    .replace(/[<>]/g, "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, LABEL_MAX);
}

/**
 * מה שנשמר ב-settings.labels: רק מפתחות בפורמט מפתח, ערכים כטקסט נקי, בלי ריקים, עד 300 מפתחות.
 * (חייב להתאים ל-sanitizeLabels_ ב-Code.gs. מפתח לא מוכר נשמר, אבל לא מוצג: אין לו מקום במסך)
 */
export function sanitizeLabels(raw: unknown): string {
  let o: unknown = raw;
  if (typeof raw === "string") {
    try {
      o = JSON.parse(raw || "{}");
    } catch {
      o = {};
    }
  }
  const out: Record<string, string> = {};
  if (o && typeof o === "object" && !Array.isArray(o)) {
    for (const k of Object.keys(o).slice(0, 300)) {
      if (!KEY.test(k)) continue;
      const v = cleanLabel((o as Record<string, unknown>)[k]);
      if (v) out[k] = v;
    }
  }
  return JSON.stringify(out);
}

export function parseLabels(json: unknown): Record<string, string> {
  try {
    const o = JSON.parse(typeof json === "string" && json ? json : "{}");
    return o && typeof o === "object" && !Array.isArray(o) ? (o as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** לדף הזוג: רק client.* (ואחרי ניקוי) */
export function clientLabels(json: unknown): Record<string, string> {
  const all = JSON.parse(sanitizeLabels(json)) as Record<string, string>;
  return Object.fromEntries(Object.entries(all).filter(([k]) => k.startsWith("client.")));
}

/** בדף הזוג: הטקסט מ-view.labels (שהשרת כבר סינן ל-client.*), אחרת ברירת המחדל */
export const clientText = (labels: Record<string, string> | undefined, k: LabelKey & `client.${string}`) => labels?.[k] || DEFAULT_LABELS[k];

/* ───── בדפדפן: הטקסטים הערוכים של העסק (נטענים עם ההגדרות) ───── */
let overrides: Record<string, string> = {};
export function setLabelOverrides(json: unknown) {
  overrides = parseLabels(json);
}
/** הטקסט להצגה: ערוך אם יש, אחרת ברירת המחדל */
export const L = (k: LabelKey): string => overrides[k] || DEFAULT_LABELS[k];
export const isEdited = (k: LabelKey) => !!overrides[k];
