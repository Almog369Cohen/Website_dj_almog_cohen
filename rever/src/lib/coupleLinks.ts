import type { DB, EventPlan, Lead, PortalSection } from "./types";
import { PORTAL_SECTIONS } from "./types";
import { clientPath, producerShown, sectionsOf } from "./portal";

/**
 * "🔗 לינקים לזוגות": כל האירועים הסגורים, הקישור והקוד של כל זוג, במקום אחד. לצוות בלבד (הרשאת "קישור ללקוח").
 * קריאה בלבד: לא מנפיקים קוד, לא מדליקים ולא מכבים מכאן. הכל נעשה בכרטיס האירוע.
 * ההודעה לזוג נבנית כאן, ואותה פונקציה משמשת גם את כרטיס האירוע (לשונית "קישור ללקוח"): הודעה אחת, בלי שתי גרסאות.
 */

/** מה ההודעה מתארת: רק מה שבאמת דלוק (מועצה 11.12: לא להבטיח לזוג מה שלא יראה) */
const SHOWN_WORDS: [PortalSection, string][] = [
  ["timeline", "הלו״ז"],
  ["tasks", "המשימות שלכם"],
  ["guests", "רשימת המוזמנים"],
  ["payments", "התשלומים"],
  ["suppliers", "הספקים"],
  ["details", "פרטי האירוע"],
  ["status", "סטטוס ההכנה"],
];

/** הודעה אחת לזוג: קישור + קוד, להעתקה או לשליחה בוואטסאפ (החלטת אלמוג: פשוט לזוג) */
export function coupleMessage(name: string, clientUrl: string, code: string | undefined, sections: Record<PortalSection, boolean>): string {
  const words = SHOWN_WORDS.filter(([k]) => sections[k]).map(([, w]) => w);
  const shownText = words.length > 1 ? words.slice(0, -1).join(", ") + " ו" + words[words.length - 1] : words[0] ?? "";
  return `היי ${name} 🥂\nזה הדף של האירוע שלכם${shownText ? ", כל מה שחשוב במקום אחד: " + shownText : ""}.\n\n🔗 ${clientUrl}\n🔑 קוד כניסה: ${code}\n\nהקוד אישי לכם, אל תעבירו אותו הלאה.`;
}

/** תוויות קצרות לחלקים שהזוג רואה (צ'יפים ברשימה) */
export function sectionChips(raw: unknown): string[] {
  const s = sectionsOf(raw);
  return [
    ...PORTAL_SECTIONS.filter((x) => s[x.id]).map((x) => x.label.replace(/^\S+\s/, "")),
    ...(producerShown(raw) ? ["המפיק/ה"] : []),
  ];
}

export interface CoupleLinkRow {
  lead: Lead;
  plan?: EventPlan;
  /** הדף פעיל = מודלק וגם יש קישור (כמו בכרטיס) */
  enabled: boolean;
  /** הקישור המלא (ריק אם עוד לא הונפק) */
  url: string;
  code: string;
  chips: string[];
  /** אף חלק לא דלוק: הזוג יראה דף ריק, ולכן לא שולחים (כמו בכרטיס) */
  nothingShown: boolean;
  seenAt?: string;
  message: string;
  /** אפשר להעתיק / לשלוח: פעיל, יש קוד, ויש מה לראות. אחרת: הסיבה */
  blocked?: string;
}

export type LinkFilter = "active" | "inactive" | "all";

/** שורה לכל אירוע סגור (לא בארכיון): קרובים לפי תאריך, אחר כך שעברו (האחרון קודם), ובסוף בלי תאריך */
export function coupleLinkRows(db: Pick<DB, "leads" | "event_plans">, base: string, today: string): CoupleLinkRow[] {
  const plans = new Map(db.event_plans.map((p) => [p.id, p]));
  const rows = db.leads
    .filter((l) => l.status === "won" && !l.archived_at)
    .map((lead): CoupleLinkRow => {
      const plan = plans.get(lead.id);
      const token = plan?.portal_token ?? "";
      const code = plan?.portal_code ? String(plan.portal_code) : "";
      const enabled = !!plan?.portal_enabled && !!token;
      const sections = sectionsOf(plan?.portal_sections);
      const nothingShown = !Object.values(sections).some(Boolean);
      const url = token ? base + clientPath(token) : "";
      const blocked = !token || !code ? "עוד לא הונפקו קישור וקוד (בכרטיס האירוע)" : !enabled ? "הדף כבוי" : nothingShown ? "קודם לבחור בכרטיס מה הזוג רואה" : undefined;
      return {
        lead,
        plan,
        enabled,
        url,
        code,
        chips: sectionChips(plan?.portal_sections),
        nothingShown,
        seenAt: plan?.portal_seen_at || undefined,
        message: coupleMessage(lead.name, url, code, sections),
        blocked,
      };
    });
  const rank = (d?: string) => (!d ? 2 : d.slice(0, 10) >= today ? 0 : 1);
  return rows.sort((a, b) => {
    const da = a.lead.event_date?.slice(0, 10), dbb = b.lead.event_date?.slice(0, 10);
    const ra = rank(da), rb = rank(dbb);
    if (ra !== rb) return ra - rb;
    if (ra === 0) return da! < dbb! ? -1 : da! > dbb! ? 1 : 0;
    if (ra === 1) return da! > dbb! ? -1 : da! < dbb! ? 1 : 0;
    return a.lead.name.localeCompare(b.lead.name, "he");
  });
}

/** סינון: פעיל / כבוי / הכל + חיפוש בשם, מקום, טלפון או קוד */
export function filterLinkRows(rows: CoupleLinkRow[], f: LinkFilter, q: string): CoupleLinkRow[] {
  const s = q.trim().toLowerCase();
  const digits = s.replace(/\D/g, "");
  return rows.filter((r) => {
    if (f === "active" && !r.enabled) return false;
    if (f === "inactive" && r.enabled) return false;
    if (!s) return true;
    const hay = [r.lead.name, r.lead.venue ?? "", r.lead.event_type ?? ""].join(" ").toLowerCase();
    if (hay.includes(s)) return true;
    return !!digits && (String(r.lead.phone ?? "").replace(/\D/g, "").includes(digits) || r.code.includes(digits));
  });
}
