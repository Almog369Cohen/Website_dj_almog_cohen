import type { FileDoc } from "./types";

/**
 * כללי שורת מסמך, זהים בשרת Next (access.ts) ובגיליון/Edge (Code.gs, checkFileRow_).
 * מחזיר הודעת שגיאה, או null אם תקין.
 */
export const FILE_PATH = /^(events|suppliers)\/(?:[A-Za-z0-9_-]{1,64}|x\.[0-9a-f]{2,256})\/[A-Za-z0-9._-]{1,200}$/;
/** שם התיקייה של אירוע / ספק בדלי. מזהה עם ":" וכד' (ייבוא) → "x." + הקסה של UTF-8. חייב להתאים ל-fileOwnerKey_ ב-Code.gs */
export function fileOwnerKey(id: unknown): string {
  const s = String(id ?? "");
  if (/^[A-Za-z0-9_-]{1,64}$/.test(s)) return s;
  return "x." + Array.from(new TextEncoder().encode(s), (b) => b.toString(16).padStart(2, "0")).join("");
}
export const MAX_FILE_MB = 20;
/** קישור שנשמר במערכת: רק https:// (חייב להתאים ל-HTTPS_URL ב-Code.gs) */
export const HTTPS_URL = /^https:\/\/\S+$/i;
export function checkFileRow(r: Partial<Record<keyof FileDoc, unknown>>, prev?: { url?: unknown } | null): string | null {
  if (!String(r.name ?? "").trim() || String(r.name).length > 120) return "חסר שם למסמך";
  if (!["contract", "quote", "receipt", "other"].includes(String(r.kind))) return "סוג מסמך לא תקין";
  if (!!r.lead_id === !!r.supplier_id) return "מסמך שייך לאירוע או לספק";
  const path = r.path ? String(r.path) : "", url = r.url ? String(r.url) : "";
  if (!path && !url) return "חסר קובץ או קישור";
  if (path && !FILE_PATH.test(path)) return "נתיב קובץ לא תקין";
  // הקובץ חייב להיות תחת התיקייה של אותו אירוע / ספק (לא קובץ של מישהו אחר)
  if (path && !path.startsWith(r.lead_id ? `events/${fileOwnerKey(r.lead_id)}/` : `suppliers/${fileOwnerKey(r.supplier_id)}/`)) return "נתיב קובץ לא תקין";
  if (url && !HTTPS_URL.test(url) && !(prev && String(prev.url ?? "") === url)) return "קישור לא תקין (צריך להתחיל ב-https://)"; // קישור ישן שלא השתנה: נשאר
  return null;
}

/** חוזה / הצעת מחיר / קבלה: רק עם הרשאת מחירים (או מנהל). חייב להתאים ל-fileAllowed_ ב-Code.gs */
export const SENSITIVE_FILES = ["contract", "quote", "receipt"];
export const fileAllowed = (me: { role?: string } | null | undefined, prices: boolean, kind: unknown) => !!me && (!SENSITIVE_FILES.includes(String(kind || "other")) || me.role === "admin" || prices);
