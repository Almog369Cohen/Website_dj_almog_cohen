// כתיבה ליומן Google (שלב 1: יצירה ועריכה, בלי מחיקה). כבוי כברירת מחדל, ומאחורי שלושה מנעולים:
//  1. gcal_write_mode = "create_edit" (רק מנהל, מ"הגדרות > חיבורים > Google > מתקדם", עם הקלדת אישור). אין מצב שמוחק.
//  2. הטוקן השמור אושר בגוגל עם הרשאת כתיבה (חיבור "שדרוג" נפרד: gcal_connect_write). חיבור רגיל = קריאה בלבד.
//  3. מצב ניסיון (gcal_write_dry, דלוק מההפעלה): הכתיבות נרשמות ביומן תצוגה ("היה נכתב ליומן: …") ולא נשלחות,
//     עד שמנהל מאשר "להתחיל לכתוב באמת".
// writeGate הוא השער היחיד: gcall ב-gcal.ts קורא לו לכל קריאה שאינה GET שמגיעה מנתיב הכתיבה, ומסרב לכל השאר.
// DELETE: אף פעם, בשום מצב.
// טהור (בלי מסד ובלי רשת): נבדק ב-tests/gcal-write.test.ts

type Cfg = Record<string, string | undefined>;
const TZ = "Asia/Jerusalem";
const AUTH = "https://www.googleapis.com/auth/";

/** מה שמבקשים בחיבור השדרוג, בנוסף להרשאות הקריאה: אירועים (יצירה / עריכה) + פנוי/תפוס (שאילתה בלבד) */
export const WRITE_SCOPE = `${AUTH}calendar.events ${AUTH}calendar.freebusy`;
/** הרשאות שמאפשרות events.insert / events.patch */
const WRITE_OK = [`${AUTH}calendar.events`, `${AUTH}calendar.events.owned`, `${AUTH}calendar`];
/** הרשאות שמאפשרות freeBusy.query */
const FREEBUSY_OK = [`${AUTH}calendar.freebusy`, `${AUTH}calendar.events.freebusy`, `${AUTH}calendar.readonly`, `${AUTH}calendar`];

export type WriteMode = "off" | "create_edit";
/** off: כבוי · no_scope: הופעל, אבל החיבור בלי הרשאת כתיבה · dry: מצב ניסיון · live: כותב באמת */
export type WriteState = "off" | "no_scope" | "dry" | "live";

/** רק "create_edit" מפעיל. כל ערך אחר (כולל "delete") = כבוי */
export const writeModeOf = (cfg: Cfg): WriteMode => (cfg.gcal_write_mode === "create_edit" ? "create_edit" : "off");
const scopes = (granted: string | undefined | null) => String(granted ?? "").split(/\s+/).filter(Boolean);
export const hasWriteScope = (granted: string | undefined | null) => scopes(granted).some((s) => WRITE_OK.includes(s));
export const hasFreeBusyScope = (granted: string | undefined | null) => scopes(granted).some((s) => FREEBUSY_OK.includes(s));
/** מצב ניסיון: דלוק כל עוד לא אושר במפורש ("0") */
export const writeDry = (cfg: Cfg) => cfg.gcal_write_dry !== "0";
export function writeState(cfg: Cfg): WriteState {
  if (writeModeOf(cfg) !== "create_edit") return "off";
  if (!hasWriteScope(cfg.gcal_scope)) return "no_scope";
  return writeDry(cfg) ? "dry" : "live";
}

/** הקלדה להפעלה / למעבר לכתיבה אמיתית */
export const WRITE_CONFIRM = "כתיבה ליומן";
export const LIVE_CONFIRM = "להתחיל לכתוב באמת";
/** מכסות: לכל עובד בשעה, ולכל המשרד ביום (גם בניסיון) */
export const MAX_WRITES_PER_HOUR = 20;
export const MAX_WRITES_PER_DAY = 100;
/** כמה שורות נשמרות ביומן הכתיבות / התצוגה */
export const WRITE_LOG_KEEP = 300;

/**
 * השער: "" = מותר, אחרת הסיבה. רק:
 *  POST  /calendars/{cal}/events        (יצירה)  — מצב create_edit + הרשאת כתיבה + לא במצב ניסיון
 *  PATCH /calendars/{cal}/events/{id}   (עריכה)  — אותו דבר
 *  POST  /freeBusy                      (שאילתת פנוי/תפוס, לא כותבת) — מצב create_edit + הרשאה מתאימה
 * כל השאר (DELETE, PUT, move, import, calendarList, ACL, גיליונות…) = נחסם
 */
export function writeGate(cfg: Cfg, method: string, path: string, api: "calendar" | "sheets"): string {
  const m = method.toUpperCase();
  if (m === "GET") return "";
  if (m === "DELETE") return "delete"; // אף פעם
  if (api !== "calendar") return "sheets";
  if (writeModeOf(cfg) !== "create_edit") return "off";
  if (/[?#]/.test(path) || path.includes("..")) return "path";
  if (m === "POST" && path === "/freeBusy") return hasFreeBusyScope(cfg.gcal_scope) ? "" : "scope";
  const create = m === "POST" && /^\/calendars\/[^/]+\/events$/.test(path);
  const edit = m === "PATCH" && /^\/calendars\/[^/]+\/events\/[^/]+$/.test(path);
  if (!create && !edit) return "path";
  if (/\/events\/(import|quickAdd|watch)$/.test(path) || /\/events\/[^/]+\/move$/.test(path)) return "path";
  if (!hasWriteScope(cfg.gcal_scope)) return "scope";
  if (writeDry(cfg)) return "dry";
  return "";
}

/* ───────── זמנים (ישראל) ───────── */
const offsetMin = (at: Date) => {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "shortOffset" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "GMT+2";
  const mm = name.match(/GMT([+-]\d+)(?::(\d+))?/);
  return mm ? Number(mm[1]) * 60 + Math.sign(Number(mm[1])) * Number(mm[2] ?? 0) : 120;
};
/** "2026-12-20" + "10:30" בשעון ישראל → ISO UTC. "" אם לא תקין */
export function israelTime(day: string, hhmm: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm)) return "";
  const guess = new Date(`${day}T${hhmm}:00Z`);
  if (isNaN(+guess)) return "";
  const first = new Date(+guess - offsetMin(guess) * 60000);
  return new Date(+guess - offsetMin(first) * 60000).toISOString();
}
const fmt = (v: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("he-IL", { timeZone: TZ, ...o }).format(new Date(v));
/** "יום ראשון 20.12 · 10:30–11:30" */
export function whenText(start: string, end?: string | null, allDay = false) {
  if (!start || isNaN(Date.parse(start))) return "";
  const d = `${fmt(start, { weekday: "long" })} ${fmt(start, { day: "numeric", month: "numeric" })}`;
  if (allDay) return `${d} · כל היום`;
  const t = fmt(start, { hour: "2-digit", minute: "2-digit", hour12: false });
  return end && !isNaN(Date.parse(end)) ? `${d} · ${t}–${fmt(end, { hour: "2-digit", minute: "2-digit", hour12: false })}` : `${d} · ${t}`;
}

/* ───────── גופי אירועים ───────── */
export interface MeetingIn {
  title: string;
  start: string; // ISO
  end: string; // ISO
  phone?: string | null;
  cardUrl?: string | null;
  notes?: string | null;
  location?: string | null;
}
/** פגישה מכרטיס ליד: הכותרת, הטלפון של הזוג וקישור לכרטיס בתיאור. בלי משתתפים (לא נשלחות הזמנות) */
export function meetingBody(x: MeetingIn): Record<string, unknown> {
  const lines = [x.notes?.trim() || "", x.phone ? `טלפון: ${x.phone}` : "", x.cardUrl ? `כרטיס במערכת: ${x.cardUrl}` : ""].filter(Boolean);
  return {
    summary: x.title.trim().slice(0, 300),
    ...(x.location ? { location: String(x.location).slice(0, 300) } : {}),
    description: lines.join("\n").slice(0, 4000),
    start: { dateTime: x.start, timeZone: TZ },
    end: { dateTime: x.end, timeZone: TZ },
  };
}
/** עריכה מהמסך: רק כותרת / זמנים / הערות (תיאור). שדה שלא נשלח = לא נוגעים בו בגוגל */
export function patchBody(x: { title?: string; start?: string; end?: string; notes?: string }): Record<string, unknown> {
  const b: Record<string, unknown> = {};
  if (typeof x.title === "string") b.summary = x.title.trim().slice(0, 300);
  if (typeof x.notes === "string") b.description = x.notes.slice(0, 4000);
  if (x.start) b.start = { dateTime: x.start, timeZone: TZ };
  if (x.end) b.end = { dateTime: x.end, timeZone: TZ };
  return b;
}

/* ───────── יומן הכתיבות / התצוגה ───────── */
export interface WriteLogEntry {
  at: string;
  by: string;
  by_id: string;
  op: "create" | "edit";
  dry: boolean;
  cal: string;
  cal_name: string;
  title: string;
  start: string;
  end: string;
  lead_id?: string | null;
  item_id?: string | null;
  gcal_id?: string | null;
}
export function parseLog(raw: string | undefined): WriteLogEntry[] {
  try {
    const x = JSON.parse(raw || "[]");
    return Array.isArray(x) ? (x as WriteLogEntry[]) : [];
  } catch {
    return [];
  }
}
/** "היה נכתב ליומן "פגישה עם לקוח חדש": פגישה: דנה ויוסי · יום ראשון 20.12 · 10:30–11:30" */
export function previewLine(e: Pick<WriteLogEntry, "op" | "dry" | "cal_name" | "cal" | "title" | "start" | "end">) {
  const verb = e.dry ? (e.op === "create" ? "היה נכתב ליומן" : "היה מתעדכן ביומן") : e.op === "create" ? "נכתב ליומן" : "עודכן ביומן";
  return `${verb} "${e.cal_name || e.cal}": ${e.title} · ${whenText(e.start, e.end)}`;
}
/** המכסות: כמה כתיבות (כולל ניסיון) לעובד בשעה האחרונה ולמשרד היום (בישראל) */
export function overCap(log: WriteLogEntry[], memberId: string, now: Date): string {
  const hourAgo = now.getTime() - 3600_000;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(now);
  const mine = log.filter((e) => e.by_id === memberId && Date.parse(e.at) > hourAgo).length;
  if (mine >= MAX_WRITES_PER_HOUR) return `יותר מדי שינויים ביומן בשעה האחרונה (${MAX_WRITES_PER_HOUR}). נסו שוב מאוחר יותר`;
  const day = log.filter((e) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(e.at)) === today).length;
  if (day >= MAX_WRITES_PER_DAY) return `הגעתם למכסת השינויים ביומן להיום (${MAX_WRITES_PER_DAY})`;
  return "";
}

/* ───────── שלב 2 (עזרים, עוד לא מחוברים למסך) ───────── */
export interface Busy { start: string; end: string }
/**
 * הצעות לשעות פנויות לכל היומנים שנבחרו יחד (מתוצאת freeBusy.query). ימים בישראל, שעות עבודה, צעד, משך.
 * לא מציע בעבר, לא בשישי/שבת (אלא אם ביקשו), ולא חופף לאף "תפוס" של אף אחד
 */
export function freeSlots(
  busy: Busy[],
  o: { days: string[]; from?: string; to?: string; minutes?: number; step?: number; max?: number; now?: Date; weekend?: boolean },
): Busy[] {
  const minutes = Math.max(15, Math.min(480, o.minutes ?? 60));
  const step = Math.max(15, o.step ?? 30);
  const now = o.now ?? new Date();
  const b = busy.map((x) => [Date.parse(x.start), Date.parse(x.end)] as const).filter(([s, e]) => s < e);
  const out: Busy[] = [];
  for (const day of o.days) {
    const wd = new Date(day + "T12:00:00Z").getUTCDay(); // 5 = שישי, 6 = שבת
    if (!o.weekend && (wd === 5 || wd === 6)) continue;
    const s0 = Date.parse(israelTime(day, o.from ?? "10:00")), e0 = Date.parse(israelTime(day, o.to ?? "20:00"));
    if (!Number.isFinite(s0) || !Number.isFinite(e0)) continue;
    for (let s = s0; s + minutes * 60000 <= e0; s += step * 60000) {
      const e = s + minutes * 60000;
      if (s < now.getTime()) continue;
      if (b.some(([bs, be]) => bs < e && be > s)) continue;
      out.push({ start: new Date(s).toISOString(), end: new Date(e).toISOString() });
      if (out.length >= (o.max ?? 10)) return out;
    }
  }
  return out;
}

/** ליד שנסגר (won) עם תאריך → איך היה נראה יום החתונה ביומן (תצוגה בלבד: לא נכתב) */
export function weddingPreview(l: { id: string; name?: string | null; status?: string | null; event_type?: string | null; event_date?: string | null; venue?: string | null; deleted_at?: string | null }, siteUrl: string) {
  const day = String(l.event_date ?? "").slice(0, 10);
  if (l.status !== "won" || l.deleted_at || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const next = new Date(Date.parse(day + "T12:00:00Z") + 86400000).toISOString().slice(0, 10);
  return {
    summary: `${l.event_type || "אירוע"}: ${l.name ?? ""}`.trim(),
    location: l.venue ? String(l.venue) : "",
    description: `כרטיס האירוע במערכת: ${siteUrl.replace(/\/$/, "")}/events/view?id=${encodeURIComponent(l.id)}`,
    start: { date: day },
    end: { date: next },
  };
}
