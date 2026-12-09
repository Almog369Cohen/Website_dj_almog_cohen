/**
 * "מצב המערכת" (הגדרות, מנהלים): שורה לכל חלק, ירוק / כתום / אדום, טקסט פשוט ופעולה אחת.
 * טהור: מקבל את מה שכבר ידוע (health מהשרת, gcal_status, הנתונים במסך) ומחזיר שורות. נבדק ב-tests/system-health.test.ts
 */
import type { Lead, Member } from "./types";
import { dupList } from "./dupes";

export type HealthState = "green" | "amber" | "red";
export interface HealthRow { id: string; label: string; state: HealthState; text: string; action?: { label: string; href: string } }

export interface HealthServer {
  backup_last?: { at?: string | null; day?: string | null; rows?: number | null } | null;
  backup_age_hours?: number | null;
  backup_error?: { at?: string | null; error?: string | null } | null;
  gcal_error?: string | null;
  gcal_last_sync?: string | null;
  errors_7d?: number;
}
export interface HealthGcal {
  connected?: boolean;
  read_only?: boolean;
  /** ההרשאה שאושרה בגוגל (gcal_scope) */
  granted_scope?: string | null;
  /** כתיבה ליומן (rever-gcal/write.ts): off | no_scope | dry | live */
  write?: { state?: string } | null;
  last_sync?: string | null;
  error?: string | null;
  intake?: { sheet_id: string | null; last_run: string | null; error: string | null } | null;
  events_import?: { last: { done?: boolean; at?: string; leads?: number; undone?: string } | null; running: unknown } | null;
}
export interface HealthInput {
  server: HealthServer | null;
  gcal: HealthGcal | null;
  leads: Pick<Lead, "id" | "dup_suspect">[];
  members: Pick<Member, "id" | "active" | "google_email">[];
  now?: Date;
}

const minsSince = (iso: string | null | undefined, now: Date) => {
  const t = Date.parse(String(iso ?? ""));
  return Number.isFinite(t) ? Math.max(0, Math.round((now.getTime() - t) / 60000)) : null;
};
const ago = (m: number) => (m < 1 ? "עכשיו" : m < 60 ? `לפני ${m} דק׳` : m < 48 * 60 ? `לפני ${Math.round(m / 60)} שעות` : `לפני ${Math.round(m / 1440)} ימים`);

/** זוגות "אולי כפול" (פעם אחת לכל זוג, רק כשהשני עדיין קיים) */
export function dupPairs(leads: Pick<Lead, "id" | "dup_suspect">[]): number {
  const ids = new Set(leads.map((l) => l.id));
  const seen = new Set<string>();
  for (const l of leads) for (const d of dupList(l.dup_suspect)) if (ids.has(d.id)) seen.add([l.id, d.id].sort().join("|"));
  return seen.size;
}

const CONN = "/settings#connections";
/** ההרשאה שאושרה בגוגל, במילים */
export function scopeLabel(granted: string): string {
  const has = (x: string) => granted.split(/\s+/).includes("https://www.googleapis.com/auth/" + x);
  if (has("calendar")) return "מלאה (קריאה, כתיבה ומחיקה)";
  if (has("calendar.events") || has("calendar.events.owned")) return "קריאה + יצירה ועריכה של אירועים";
  return "קריאה בלבד";
}
export function healthRows(x: HealthInput): HealthRow[] {
  const now = x.now ?? new Date();
  const rows: HealthRow[] = [];
  const g = x.gcal;
  // יומן Google: עד 15 דק׳ ירוק, עד שעה כתום, מעבר / תקלה / לא מחובר אדום
  const sync = g?.last_sync ?? x.server?.gcal_last_sync ?? null;
  const gerr = g?.error ?? x.server?.gcal_error ?? null;
  const m = minsSince(sync, now);
  if (!g?.connected) rows.push({ id: "gcal", label: "יומן Google", state: "red", text: "לא מחובר", action: { label: "לחיבור", href: CONN } });
  else if (gerr) rows.push({ id: "gcal", label: "יומן Google", state: "red", text: gerr, action: { label: "לפרטים", href: CONN } });
  else if (m === null) rows.push({ id: "gcal", label: "יומן Google", state: "red", text: "עוד לא סונכרן", action: { label: "לסנכרון", href: CONN } });
  else rows.push({ id: "gcal", label: "יומן Google", state: m < 15 ? "green" : m <= 60 ? "amber" : "red", text: `סונכרן ${ago(m)}`, action: { label: "לפרטים", href: CONN } });
  // קריאה בלבד: המערכת לא כותבת ליומן Google
  // + כתיבה ליומן (יצירה / עריכה, אף פעם לא מחיקה) כשהופעלה ב"מתקדם", וההרשאה שאושרה בגוגל
  const ws = g?.write?.state;
  const scope = g?.granted_scope ? ` · הרשאה בגוגל: ${scopeLabel(g.granted_scope)}` : "";
  if (g && g.read_only === false) rows.push({ id: "readonly", label: "קריאה בלבד", state: "amber", text: "המערכת כותבת ליומן Google" + scope });
  else if (ws === "live") rows.push({ id: "readonly", label: "קריאה בלבד", state: "amber", text: "המערכת יוצרת ועורכת פגישות ביומן Google (בלי מחיקה)" + scope, action: { label: "לפרטים", href: CONN } });
  else if (ws === "dry" || ws === "no_scope") rows.push({ id: "readonly", label: "קריאה בלבד", state: "green", text: `קריאה בלבד · כתיבה ליומן ${ws === "dry" ? "במצב ניסיון" : "ממתינה להרשאה"}` + scope, action: { label: "לפרטים", href: CONN } });
  else rows.push({ id: "readonly", label: "קריאה בלבד", state: "green", text: "המערכת רק קוראת מיומן Google, לא כותבת אליו" + scope });
  // לידים מהגיליון
  const it = g?.intake;
  const im = minsSince(it?.last_run, now);
  if (!it?.sheet_id) rows.push({ id: "intake", label: "לידים מהגיליון", state: "amber", text: "לא מוגדר", action: { label: "להגדרה", href: CONN } });
  else if (it.error) rows.push({ id: "intake", label: "לידים מהגיליון", state: "red", text: it.error, action: { label: "לפרטים", href: CONN } });
  else if (im === null) rows.push({ id: "intake", label: "לידים מהגיליון", state: "amber", text: "עוד לא נקרא", action: { label: "לבדיקה", href: CONN } });
  else rows.push({ id: "intake", label: "לידים מהגיליון", state: im <= 60 ? "green" : "amber", text: `נקרא ${ago(im)}`, action: { label: "לפרטים", href: CONN } });
  // תיקי אירוע
  const ev = g?.events_import;
  if (ev?.running) rows.push({ id: "events", label: "תיקי אירוע", state: "amber", text: "ייבוא באמצע", action: { label: "להמשך", href: CONN } });
  else if (!ev?.last) rows.push({ id: "events", label: "תיקי אירוע", state: "amber", text: "לא הורץ", action: { label: "בדיקה", href: CONN } });
  else if (ev.last.undone) rows.push({ id: "events", label: "תיקי אירוע", state: "amber", text: "הייבוא האחרון בוטל", action: { label: "בדיקה", href: CONN } });
  else rows.push({ id: "events", label: "תיקי אירוע", state: ev.last.done ? "green" : "amber", text: ev.last.done ? `יובאו${ev.last.leads ? ` ${ev.last.leads} אירועים` : ""}` : "בדיקה בלבד (לא נכתב)", action: { label: "לפרטים", href: CONN } });
  // גיבוי: אף פעם = אדום (חסר מפתח בשרת)
  const s = x.server;
  const bage = s?.backup_age_hours;
  if (s?.backup_error && (!s.backup_last?.at || String(s.backup_error.at) > String(s.backup_last.at))) rows.push({ id: "backup", label: "גיבוי", state: "red", text: s.backup_error.error || "הגיבוי נכשל", action: { label: "לפרטים", href: CONN } });
  else if (!s?.backup_last?.at) rows.push({ id: "backup", label: "גיבוי", state: "red", text: "הגיבוי הלילי לא רץ – חסר מפתח בשרת", action: { label: "לפרטים", href: CONN } });
  else if (bage != null && bage > 26) rows.push({ id: "backup", label: "גיבוי", state: "red", text: `הגיבוי האחרון לפני ${Math.round(bage)} שעות`, action: { label: "גיבוי עכשיו", href: CONN } });
  else rows.push({ id: "backup", label: "גיבוי", state: "green", text: `גיבוי אחרון ${ago(Math.round((bage ?? 0) * 60))}${s.backup_last.rows ? ` · ${Number(s.backup_last.rows).toLocaleString("he-IL")} שורות` : ""}`, action: { label: "לפרטים", href: CONN } });
  // כפולים
  const pairs = dupPairs(x.leads);
  rows.push({ id: "dups", label: "כפולים", state: pairs ? "amber" : "green", text: pairs ? `${pairs.toLocaleString("he-IL")} זוגות "אולי כפול"` : "אין", ...(pairs ? { action: { label: "לרשימה", href: "/leads?status=dup" } } : {}) });
  // צוות: מייל Google (ל"נוצר ע״י" ביומן)
  const active = x.members.filter((mm) => mm.active !== false);
  const noMail = active.filter((mm) => !mm.google_email).length;
  rows.push({ id: "team", label: "צוות", state: noMail ? "amber" : "green", text: noMail ? `${noMail} מתוך ${active.length} בלי מייל Google` : "לכולם יש מייל Google", ...(noMail ? { action: { label: "לצוות", href: "/settings#team" } } : {}) });
  // שגיאות במסך ב-7 ימים
  const e = s?.errors_7d ?? 0;
  rows.push({ id: "errors", label: "שגיאות", state: e === 0 ? "green" : e < 20 ? "amber" : "red", text: e ? `${e >= 1000 ? "1,000+" : e} שגיאות ב-7 הימים האחרונים` : "אין שגיאות ב-7 הימים האחרונים", ...(e ? { action: { label: "לפירוט", href: "/settings#maintenance" } } : {}) });
  return rows;
}

export const anyRed = (rows: HealthRow[]) => rows.some((r) => r.state === "red");
