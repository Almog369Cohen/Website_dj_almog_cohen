// קישור פגישה ביומן לליד (רק במערכת: לא נכתב לגוגל).
// - טלפון בכותרת / בתיאור שמתאים לליד אחד בדיוק = קישור אוטומטי (בסנכרון).
// - שם = רק הצעה ("לקשר ל-X?"), וגם זה רק כשכל המילים בשם הזוג מופיעות בכותרת. אף פעם לא שם פרטי לבד.
import { phoneKey } from "./leadSheet.ts";

/** קטגוריות של פגישות שמקשרים לזוג (כולל "פגישה עם לקוח חדש") */
export const LINK_CATS = ["meeting", "existing_client", "new_client"];

type ItemLike = { title?: unknown; description?: unknown; cat?: unknown; lead_id?: unknown };
type LeadLike = { id: unknown; name?: unknown; phone?: unknown; deleted_at?: unknown; archived_at?: unknown };

/** טלפונים ישראליים בטקסט (050-1234567, 0501234567, +972 50 123 4567, 03-1234567) → 9 הספרות האחרונות */
export function phonesIn(text: unknown): string[] {
  const s = String(text ?? "");
  const out = new Set<string>();
  for (const m of s.matchAll(/(?:\+?972[\s-]?|0)(?:5\d|[2-4]|[7-9]\d?)(?:[\s-]?\d){7}/g)) {
    const k = phoneKey(m[0]);
    if (k.length === 9) out.add(k);
  }
  return [...out];
}

/** אינדקס טלפון → לידים (בלי שנמחקו) */
export function phoneIndex(leads: LeadLike[]): Map<string, string[]> {
  const idx = new Map<string, string[]>();
  for (const l of leads) {
    if (l.deleted_at) continue;
    const k = phoneKey(String(l.phone ?? ""));
    if (k.length !== 9) continue;
    const a = idx.get(k) ?? [];
    a.push(String(l.id));
    idx.set(k, a);
  }
  return idx;
}

/** קישור לפי טלפון: רק כשכל הטלפונים בפריט מובילים לליד אחד בדיוק */
export function linkByPhone(it: ItemLike, idx: Map<string, string[]>): string | null {
  if (it.lead_id || !LINK_CATS.includes(String(it.cat ?? ""))) return null;
  const ids = new Set<string>();
  for (const k of phonesIn(`${it.title ?? ""}\n${it.description ?? ""}`)) for (const id of idx.get(k) ?? []) ids.add(id);
  return ids.size === 1 ? [...ids][0] : null;
}

const norm = (s: string) => s.replace(/[״"׳'`.,:;!?()[\]{}\-–—_/\\|+&]/g, " ").replace(/\s+/g, " ").trim();
const STOP = new Set(["ו", "עם", "של", "זוג", "הזוג", "חתונה", "פגישה", "פגישת", "את"]);
/** המילים בשם הזוג ("דנה ויובל" → דנה, יובל). ו' החיבור יורדת (חוץ מהמילה הראשונה) */
export function nameTokens(name: unknown): string[] {
  const words = norm(String(name ?? "")).split(" ").filter(Boolean);
  return words
    .map((w, i) => (i > 0 && w.length > 2 && w.startsWith("ו") ? w.slice(1) : w))
    .filter((w) => w.length >= 2 && !STOP.has(w));
}
/** המילים בכותרת, עם ובלי ו' החיבור */
function titleWords(title: unknown): Set<string> {
  const out = new Set<string>();
  for (const w of norm(String(title ?? "")).split(" ").filter(Boolean)) {
    out.add(w);
    if (w.length > 2 && w.startsWith("ו")) out.add(w.slice(1));
  }
  return out;
}

/**
 * הצעות לפי שם: לידים פתוחים שכל המילים בשם שלהם (לפחות 2) מופיעות בכותרת. שם פרטי לבד = לא מציעים.
 * יותר משלוש התאמות = לא מציעים (לא ברור למי).
 */
export function nameSuggestions<L extends LeadLike>(it: ItemLike, leads: L[]): L[] {
  if (it.lead_id || !LINK_CATS.includes(String(it.cat ?? ""))) return [];
  const words = titleWords(it.title);
  const hits = leads.filter((l) => {
    if (l.deleted_at || l.archived_at) return false;
    const t = nameTokens(l.name);
    return t.length >= 2 && t.every((x) => words.has(x));
  });
  return hits.length <= 3 ? hits : [];
}
