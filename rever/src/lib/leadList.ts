/**
 * מי ברשימת הלידים, ובאיזה סדר. פונקציה אחת לכותרת ("N לידים פתוחים") ולרשימה, כדי שהמספרים תמיד יתאימו.
 * - מספר "N לידים פתוחים" בכותרת: רק פתוחים (לא "לא רלוונטי" ולא "אירוע נסגר")
 * - הרשימה עצמה (16.12): ברירת מחדל "הכל", גם סגורים והארכיון (בסוף); ראו LEAD_TABS
 * - חיפוש: כל הלידים, כולל לא רלוונטי / נסגרו (זוג שמתקשר שוב חייב להימצא). הסגורים בסוף, מסומנים
 * - סינון סטאטוס / שלב: כל הלידים (הסינון עצמו מחליט)
 */
import type { Lead } from "./types";
import { H_LOST, H_WON, handlingOf } from "./leadSheet";
import { inquiryMs } from "./leadsGrid";

/**
 * ליד מלשונית הפייסבוק שסומן שם "לא רלוונטי" בעמודת "שאלון" (49 לידים, 16.12): לא פתוח.
 * רק כשאין לו "סטאטוס טיפול" במערכת (מה שהצוות קבע במערכת קודם לגיליון)
 */
const fbIrrelevant = (l: Pick<Lead, "handling_status"> & { questionnaire_status?: string }) =>
  !String(l.handling_status ?? "").trim() && String(l.questionnaire_status ?? "").trim() === "לא רלוונטי";
export const isLost = (l: Pick<Lead, "status" | "handling_status"> & { questionnaire_status?: string }) => l.status === "lost" || handlingOf(l) === H_LOST || fbIrrelevant(l);
export const isWon = (l: Pick<Lead, "status" | "handling_status">) => l.status === "won" || handlingOf(l) === H_WON;
export const isOpenLead = (l: Pick<Lead, "status" | "handling_status"> & { questionnaire_status?: string }) => !isLost(l) && !isWon(l);

export function baseLeads<T extends Lead>(leads: T[], o: { searching?: boolean; picked?: boolean } = {}): T[] {
  return o.searching || o.picked ? leads : leads.filter(isOpenLead);
}

/**
 * סדר (אלמוג 16.12): הפנייה החדשה למעלה, בלי קפיצה בגלל פולואפ (הפולואפ מסומן בשורה ב-📅).
 * קבוצות: פתוחים, אחריהם סגורים (לא רלוונטי / נסגרו), ובסוף הארכיון.
 * ליד מיובא בלי תאריך פנייה: בסוף הקבוצה שלו (ליאל וארד 15.12: תיקי האירוע "קפצו" לראש, כי זמן הייבוא נחשב כזמן הפנייה).
 */
export function sortLeads<T extends Lead>(rows: T[]): T[] {
  const grp = (l: T) => (l.archived_at ? 2 : isOpenLead(l) ? 0 : 1);
  const inq = (l: T) => {
    const ms = inquiryMs(l).ms;
    return Number.isFinite(ms) ? ms : -Infinity;
  };
  return [...rows].sort((a, b) => {
    const ca = grp(a), cb = grp(b);
    if (ca !== cb) return ca - cb;
    const ia = inq(a), ib = inq(b);
    if (ia !== ib) return ib > ia ? 1 : -1;
    return (+new Date(b.created_at) || 0) - (+new Date(a.created_at) || 0);
  });
}

/**
 * כפתורי הסינון של ספיר (16.12), בסדר שלה: שלי (מטפל, נפרד), הכל, חדש, פולו-אפ, נקבעה פגישה,
 * נקבעה פגישה ולא נסגר, נקבעה פגישה ולא הגיע, אולי כפול, אירוע סגור, לא רלוונטי.
 * "הכל" = בלי לשונית: כל הלידים, כולל לא רלוונטי, נסגרו והארכיון (בסוף; אלמוג 16.12).
 * מצבי טיפול אחרים (לא זמין, בוצעה פגישה, נשלח תיק) מופיעים רק ב"הכל" ובסינון המתקדם.
 */
export const LEAD_TABS = [
  { id: "new", label: "חדש", hint: "עוד לא נקבע מצב טיפול" },
  { id: "fu", label: "פולו-אפ", hint: "מצב טיפול: פולו אפ" },
  { id: "meet", label: "נקבעה פגישה", hint: "מצב טיפול: נקבעה פגישה" },
  { id: "meetx", label: "נקבעה פגישה ולא נסגר", hint: "מצב טיפול: בוצעה פגישה ולא נסגור" },
  { id: "noshow", label: "נקבעה פגישה ולא הגיע", hint: "מצב טיפול: נקבע פגישה ולא הגיע" },
  { id: "dup", label: "⚠️ אולי כפול", hint: "ייתכן שאותה חתונה הגיעה מכמה אנשי קשר" },
  { id: "won", label: "אירוע סגור", hint: "לידים שסגרנו איתם (גם אם האירוע עוד לא היה)" },
  { id: "lost", label: "לא רלוונטי", hint: "לידים שסומנו לא רלוונטי" },
] as const;
const TAB_OF: Record<string, string> = { "פולו אפ": "fu", "נקבעה פגישה": "meet", "בוצעה פגישה ולא נסגור": "meetx", "נקבע פגישה ולא הגיע": "noshow" };

/** לאיזו לשונית הליד שייך (יכול לשתיים: אולי כפול + המצב שלו). בארכיון: רק "arch" (מופיע רק ב"הכל") */
export function leadTabs(l: Lead, isDup?: (l: Lead) => boolean): string[] {
  if (l.archived_at) return ["arch"];
  const h = handlingOf(l);
  const t = isWon(l) ? "won" : isLost(l) ? "lost" : !h ? "new" : (TAB_OF[h] ?? "other");
  return isDup?.(l) ? [t, "dup"] : [t];
}

/** מה מחזירים ליד "לא רלוונטי" לטיפול (סטאטוס טיפול + השלב) */
export const REOPEN = { handling_status: "פולו אפ", status: "talk" as const };
