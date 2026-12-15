/**
 * מי ברשימת הלידים, ובאיזה סדר. פונקציה אחת לכותרת ("N לידים פתוחים") ולרשימה, כדי שהמספרים תמיד יתאימו.
 * - ברירת מחדל: רק פתוחים (לא "לא רלוונטי" ולא "אירוע נסגר")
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
 * סדר: פתוחים קודם (בחיפוש), אחר כך מי שצריך לחזור אליו (לפי זמן הפולואפ), אחר כך לפי הפנייה, החדשה למעלה.
 * ליד מיובא בלי תאריך פנייה: בסוף (ליאל וארד 15.12: תיקי האירוע "קפצו" לראש, כי זמן הייבוא נחשב כזמן הפנייה).
 */
export function sortLeads<T extends Lead>(rows: T[]): T[] {
  const fu = (l: T) => (l.next_followup && isOpenLead(l) ? +new Date(l.next_followup) : Infinity);
  const inq = (l: T) => {
    const ms = inquiryMs(l).ms;
    return Number.isFinite(ms) ? ms : -Infinity;
  };
  return [...rows].sort((a, b) => {
    const ca = isOpenLead(a) ? 0 : 1, cb = isOpenLead(b) ? 0 : 1;
    if (ca !== cb) return ca - cb;
    const fa = fu(a), fb = fu(b);
    if (fa !== fb) return fa - fb;
    const ia = inq(a), ib = inq(b);
    if (ia !== ib) return ib > ia ? 1 : -1;
    return (+new Date(b.created_at) || 0) - (+new Date(a.created_at) || 0);
  });
}

/** מה מחזירים ליד "לא רלוונטי" לטיפול (סטאטוס טיפול + השלב) */
export const REOPEN = { handling_status: "פולו אפ", status: "talk" as const };
