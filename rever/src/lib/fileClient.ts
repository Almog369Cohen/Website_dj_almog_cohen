"use client";
import { sheetsCall, sheetsUrl } from "./repo";
import type { FileDoc } from "./types";

/** העלאת קבצים זמינה רק מול שרת Supabase (rever-api). בדמו ובגוגל שיטס: קישורים בלבד */
export const uploadsAvailable = () => /\/functions\/v1\/rever-api/.test(sheetsUrl() ?? "");

const MIME: Record<string, string> = { heic: "image/heic", heif: "image/heif", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", pdf: "application/pdf", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
export const mimeByName = (name: string) => MIME[name.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";

/** מעלה קובץ ל-Storage דרך כתובת חתומה מ-rever-api, ומחזיר את הנתיב לשמירה בשורת המסמך */
export async function uploadFile(file: File, owner: { lead_id?: string; supplier_id?: string }): Promise<string> {
  const r = await sheetsCall<{ upload_url?: string; path?: string; error?: string }>("file_upload_url", { ...owner, name: file.name, size: file.size });
  if (!r.upload_url || !r.path) throw new Error(r.error || "לא הצלחתי להתחיל העלאה");
  const body = new FormData();
  body.append("cacheControl", "3600");
  // אייפון שולח לפעמים HEIC בלי סוג קובץ: קובעים לפי הסיומת (אחרת ה-Storage דוחה)
  body.append("", file.type ? file : new File([file], file.name, { type: mimeByName(file.name) }));
  const res = await fetch(r.upload_url, { method: "PUT", body, headers: { "x-upsert": "false" } });
  if (!res.ok) throw new Error("ההעלאה נכשלה. נסו שוב");
  return r.path;
}

/** פתיחת מסמך: קישור נפתח ישירות; קובץ דרך כתובת חתומה ל-5 דקות */
export async function openFile(f: FileDoc) {
  const w = window.open("", "_blank"); // נפתח מיד, כדי שחוסם החלונות לא יחסום אחרי ההמתנה לשרת
  try {
    const url = f.url || (await sheetsCall<{ url?: string; error?: string }>("file_download_url", { file_id: f.id })).url;
    if (!url) throw new Error("הקובץ לא נמצא");
    if (w) w.location.href = url;
    else window.location.href = url;
  } catch (e) {
    w?.close();
    throw e;
  }
}

export const fileSize = (n?: number) => (!n ? "" : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))}KB` : `${(n / 1024 / 1024).toFixed(1)}MB`);
