/**
 * עדכון לידים קיימים מהגיליון ("כל התוכן על כל לקוח צריך להופיע במערכת", אלמוג 14.12).
 * הגיליון נקרא בלבד. לכל ליד שכבר נקלט: מה שכתוב בשורות שלו בגיליון מול מה שבמערכת.
 *
 * כלל לכל שדה (מיזוג "שלושה כיוונים", כמו הפולואפ מהגיליון):
 *   - בגיליון ריק: לא נוגעים (לא מוחקים במערכת).
 *   - יש "פעם קודמת" (sheet_seen) לשדה: היא הקובעת (אות אמין, לא תלוי במי שמר אחרון):
 *       במערכת עדיין הערך שלקחנו מהגיליון בפעם הקודמת = אף אחד לא שינה במערכת: לוקחים את הערך החדש מהגיליון.
 *       במערכת ערך אחר, או ריק (= מישהו מהצוות מחק): המערכת נשארת. לא מחזירים ערך שנמחק.
 *       בהערות: מוסיפים רק שורות שחדשות בגיליון מאז הפעם הקודמת (שורה שהצוות מחק לא חוזרת).
 *   - אין "פעם קודמת" לשדה: במערכת ריק = ממלאים. ליד שאף אחד מהצוות לא נגע בו (updated_by = "📥 גיליון"
 *     וגם אין לו היסטוריה מעובד, untouchedOk): הגיליון הוא המקור. אחרת המערכת נשארת, ובהערות מוסיפים רק שורות חסרות.
 *   - לפני שמחליפים ערך שלא ריק: הערך הקודם נכתב בהיסטוריה (replaced), אפשר לשחזר.
 *   - תאריך חתונה: רק כשריק במערכת (לא משנים תאריך שקבעו).
 * sheet_seen (jsonb, מיגרציה 043): מה שלקחנו מהגיליון בפעם האחרונה, לכל שדה. לא נשלח למסכים.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { planLeads, toDb, type ParsedRow } from "./leadIntake.ts";
import { INTAKE_BY } from "./leadSheet.ts";

type Row = Record<string, any>;

/** השדות שמתעדכנים מהגיליון. לא: שם, טלפון, תאריך פניה, מקור, סטטוס, סוג אירוע, אנשי קשר (זהות / לוגיקה של הליד) */
export const SYNC_FIELDS = [
  "handling_status", "assigned_to", "call_notes", "notes", "khalif_notes", "event_file_url", "email", "preferred_date", "guests_text",
  "regions", "location_types", "guest_list_status", "liked_locations", "attractions", "venue_closed", "venue", "venue_min",
  "fb_status", "questionnaire_status", "event_date",
] as const;
/** טקסט חופשי: כשיש שני ערכים שונים, מוסיפים את השורות מהגיליון שחסרות במערכת (לא מחליפים) */
const TEXT_FIELDS = new Set(["call_notes", "notes", "khalif_notes"]);
/** רק מילוי של ריק */
const FILL_ONLY = new Set(["event_date"]);

export const SYNC_LABELS: Record<string, string> = {
  handling_status: "מצב טיפול", assigned_to: "בטיפול של", call_notes: "הערות שיחה", notes: "הערות", khalif_notes: "הערות כליף",
  event_file_url: "לינק לתיק אירוע", email: "מייל", preferred_date: "תאריך מועדף", guests_text: "כמות מוזמנים", regions: "אזורים",
  location_types: "סוג לוקיישן", guest_list_status: "רשימת מוזמנים", liked_locations: "לוקיישנים שאהבו", attractions: "אטרקציות",
  venue_closed: "סגרו אולם?", venue: "שם האולם", venue_min: "מינימום אולם", fb_status: "סטטוס פייסבוק", questionnaire_status: "שאלון",
  event_date: "תאריך חתונה",
};

const blank = (v: unknown) => v === undefined || v === null || String(v).trim() === "" || String(v).trim() === "[]";
/** להשוואה: רווחים, סוגי שורה ורשימות JSON בסדר קבוע */
export function norm(v: unknown): string {
  if (blank(v)) return "";
  const s = String(v).replace(/\r\n?/g, "\n").trim();
  if (s.startsWith("[")) {
    try {
      const a = JSON.parse(s);
      if (Array.isArray(a)) return JSON.stringify(a.map((x) => String(x).trim()).filter(Boolean).sort());
    } catch {
      /* טקסט רגיל */
    }
  }
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) return s.slice(0, 10); // תאריך מהמסד
  return s.replace(/[ \t]+/g, " ");
}
const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
/**
 * הטקסט במערכת + השורות מהגיליון שעוד לא מופיעות בו (שורה שכבר כתובה איפשהו בטקסט = קיימת).
 * prev (מה שראינו בגיליון בפעם הקודמת): רק שורות שחדשות בגיליון מאז. שורה שהייתה בגיליון כבר אז ואינה במערכת = הצוות מחק אותה: לא חוזרת
 */
export function appendMissing(cur: string, sheet: string, prev?: unknown): string | null {
  const have = norm(cur);
  const old = prev === undefined || prev === null ? null : new Set(lines(norm(prev)));
  const add = lines(norm(sheet)).filter((l) => !have.includes(l) && !(old && old.has(l)));
  if (!add.length) return null;
  const base = String(cur ?? "").trim();
  return base ? `${base}\n${add.join("\n")}` : add.join("\n");
}

export interface SyncUpdate {
  id: string;
  set: Row;
  seen: Row;
  fields: string[];
  /** שדות שהוחלפו (לא היו ריקים): הערך הקודם, לפני ההחלפה. נכתב בהיסטוריה */
  replaced: Row;
}

/**
 * rowsByLead: ליד במערכת → השורות שלו בגיליון (לפי הסדר). leads: הלידים במערכת (SYNC_FIELDS + sheet_seen + row_rev).
 * מחזיר מה לעדכן, ומה נשאר כמו במערכת כי שינו שם (kept: כמה שדות)
 */
export function planSheetSync(rowsByLead: Map<string, ParsedRow[]>, leads: Map<string, Row>, members: Row[], tabs: Row[] = [], staffTouched: Set<string> = new Set()) {
  const updates: SyncUpdate[] = [];
  let kept = 0;
  // דוח פערים (תוכנית המועצה 17.12, שלב 2): שדה שהצוות שינה במערכת והגיליון אומר אחרת. רק דיווח, לא משנה את הליד
  const drift: { id: string; f: string; sheet: string; system: string }[] = [];
  for (const [id, rows] of rowsByLead) {
    const e = leads.get(id);
    if (!e || e.deleted_at || !rows.length) continue;
    // אותו ניקוי ואיחוד כמו בקליטה (מיפוי, מטפל לפי שם, קישורים, הערות מכל השורות)
    const plan = planLeads({ rows, tabs, exceptions: [] } as never, members as never);
    const l = plan.leads?.[0];
    if (!l) continue;
    let prevSeen: Row = {};
    try {
      prevSeen = typeof e.sheet_seen === "string" ? JSON.parse(e.sheet_seen || "{}") : (e.sheet_seen ?? {});
    } catch {
      prevSeen = {};
    }
    // אף אחד מהצוות לא שמר את הליד במערכת: גם updated_by של הקליטה וגם אין היסטוריה מעובד (ליד שערך קודם
    // נשאר "נגע בו" גם אם כתיבה ישנה של הקליטה החזירה את updated_by). משמש רק לשדות בלי "פעם קודמת"
    const untouched = e.updated_by === INTAKE_BY && !staffTouched.has(id);
    const set: Row = {};
    const seen: Row = { ...prevSeen };
    const fields: string[] = [];
    const replaced: Row = {};
    for (const f of SYNC_FIELDS) {
      const sv = toDb(f, l[f]);
      if (blank(sv)) continue; // בגיליון ריק: לא מוחקים במערכת
      const cur = e[f] instanceof Date ? (e[f] as Date).toISOString() : e[f];
      const S = norm(sv), C = norm(cur);
      const last = f in prevSeen ? norm(prevSeen[f]) : null;
      seen[f] = sv;
      if (S === C) continue;
      // "פעם קודמת" קובעת: במערכת עדיין מה שלקחנו אז = אף אחד לא שינה. אחרת (גם ריק = נמחק במערכת) המערכת קובעת
      const unchanged = last !== null ? last === C : !C || untouched;
      if (!C && unchanged) {
        set[f] = sv; // ריק במערכת ואף פעם לא היה בו ערך מהגיליון: ממלאים
        fields.push(f);
      } else if (FILL_ONLY.has(f)) {
        kept++;
        drift.push({ id, f, sheet: String(sv), system: String(cur ?? "") });
      } else if (unchanged) {
        set[f] = sv; // אף אחד לא שינה במערכת מאז הפעם הקודמת: מה שבגיליון עכשיו
        replaced[f] = cur; // הערך הקודם נשמר בהיסטוריה
        fields.push(f);
      } else if (TEXT_FIELDS.has(f)) {
        const merged = appendMissing(String(cur ?? ""), String(sv), last !== null ? prevSeen[f] : undefined);
        if (merged) {
          set[f] = merged;
          fields.push(f);
        }
      } else {
        kept++; // שינו / מחקו במערכת: המערכת קובעת
        drift.push({ id, f, sheet: String(sv), system: String(cur ?? "") });
      }
    }
    const seenChanged = JSON.stringify(seen) !== JSON.stringify(prevSeen);
    if (fields.length || seenChanged) updates.push({ id, set, seen, fields, replaced });
  }
  return { updates, kept, drift };
}
