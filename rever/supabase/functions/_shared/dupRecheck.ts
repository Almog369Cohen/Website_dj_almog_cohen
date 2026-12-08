/**
 * בדיקה מחדש של "⚠️ אולי כפול" לפי הכלל החדש (maybeSameWedding ב-leadSheet.ts), על כל הלידים במערכת.
 * רק מוריד סימונים שכבר לא עומדים בכלל. לא מוסיף, לא נוגע ב-dup_ok (מה שהצוות כבר הכריע), לא מאחד ולא מוחק.
 * חשד נשאר: אותו טלפון (גם עם שם אחר), או טלפונים שונים שעומדים בכלל. סימון לליד שכבר לא קיים (נמחק / אוחד) יורד.
 * ספירות בלבד (בלי שמות) לבדיקה; "fresh" = זוגות שהכלל החדש היה מסמן ועוד לא מסומנים (לא נוספים, רק נספרים).
 */
import { dupList, okList, phoneKey, sameWeddingReason } from "./leadSheet.ts";
import { similarPairs } from "./leadIntake.ts";

export interface DupLead { id: string; name?: string; phone?: string; email?: string; event_date?: string; venue?: string; guests_text?: string; regions?: string; dup_suspect?: string | null; dup_ok?: string | null }
export interface DupChange { id: string; before: string | null; after: string | null; removed: number }

const pk = (p?: string) => {
  const k = phoneKey(p);
  return k.length >= 9 ? k : "";
};

export function recheckDups(leads: DupLead[]) {
  const byId = new Map(leads.map((l) => [l.id, l]));
  const pairKey = (a: string, b: string) => [a, b].sort().join("|");
  const okPairs = new Set<string>();
  for (const l of leads) for (const x of okList(l.dup_ok ?? undefined)) if (!x.startsWith("=")) okPairs.add(pairKey(l.id, x));
  const keepPair = (a: DupLead, b: DupLead) => {
    if (okPairs.has(pairKey(a.id, b.id))) return false; // הצוות כבר אמר "חתונות שונות"
    const pa = pk(a.phone), pb = pk(b.phone);
    if (pa && pa === pb) return true; // אותו טלפון (הורה של שני אחים / אותו זוג): נשאר
    return sameWeddingReason(a, b) !== null;
  };
  const changes: DupChange[] = [];
  const flaggedBefore = new Set<string>();
  let kept = 0, removed = 0, flaggedLeads = 0;
  for (const l of leads) {
    const list = dupList(l.dup_suspect ?? undefined);
    if (!list.length) continue;
    flaggedLeads++;
    const next = list.filter((d) => {
      const o = byId.get(d.id);
      flaggedBefore.add(pairKey(l.id, d.id));
      const keep = !!o && keepPair(l, o);
      if (keep) kept++;
      else removed++;
      return keep;
    });
    if (next.length !== list.length) changes.push({ id: l.id, before: l.dup_suspect ?? null, after: next.length ? JSON.stringify(next) : null, removed: list.length - next.length });
  }
  // לספירה בלבד: מה הכלל החדש היה מסמן ועוד לא מסומן (וכמה עוד אם "תאריך לבד" היה מספיק)
  const countFresh = (dateAlone: boolean) => {
    const seen = new Set<string>();
    let n = 0;
    for (const [a, b] of similarPairs(leads, null, { dateAlone }) as [DupLead, DupLead, string][]) {
      const k = pairKey(a.id, b.id);
      if (seen.has(k) || flaggedBefore.has(k) || okPairs.has(k)) continue;
      seen.add(k);
      n++;
    }
    return n;
  };
  const fresh = countFresh(false);
  return {
    stats: {
      leads: leads.length,
      flagged_leads: flaggedLeads,
      flagged_after: flaggedLeads - changes.filter((c) => !c.after).length,
      kept, // סימונים (חד-כיווני: לכל ליד ברשימה שלו) שנשארים
      removed, // סימונים שיורדים
      fresh, // זוגות שהכלל היה מסמן ועוד לא מסומנים (לא נוספים)
      fresh_if_date_alone: countFresh(true) - fresh, // כמה זוגות נוספים אילו "אותו תאריך" לבד היה מספיק
      leads_changed: changes.length,
    },
    changes,
  };
}
