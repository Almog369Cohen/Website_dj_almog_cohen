/**
 * askConfirm: חלון אישור של המערכת (ConfirmDialog ב-ui.tsx, מוצג ע"י ConfirmHost בתוך Shell) במקום confirm של הדפדפן.
 * מחזיר true / false. בלי Host (מסך בלי מעטפת): confirm של הדפדפן.
 */
import type { ReactNode } from "react";

export interface ConfirmOpts {
  /** הפעולה, כשאלה: "למחוק את התבנית?" */
  title: string;
  /** מה יקרה (עם מספרים): "3 לידים יעברו לארכיון. אפשר לשחזר." */
  body?: ReactNode;
  /** הפועל על הכפתור: "מחיקה" */
  verb: string;
  /** פעולה הורסת (ברירת מחדל): כפתור אדום מלא. false = כפתור ראשי */
  danger?: boolean;
  /** Enter = אישור (הפוקוס על הפעולה). רק לאישור קל והפיך שבא מיד אחרי Enter בטופס ("ליצור בכל זאת?").
   *  ברירת מחדל: הפוקוס על "ביטול", כך ש-Enter לא מאשר בטעות מחיקה / שינוי גורף */
  enterConfirms?: boolean;
}
export type PendingConfirm = ConfirmOpts & { resolve(ok: boolean): void };
let show: ((p: PendingConfirm) => void) | null = null;
export const registerConfirmHost = (fn: ((p: PendingConfirm) => void) | null) => void (show = fn);
export function askConfirm(o: ConfirmOpts): Promise<boolean> {
  if (!show) return Promise.resolve(typeof window !== "undefined" && window.confirm([o.title, typeof o.body === "string" ? o.body : ""].filter(Boolean).join("\n\n")));
  return new Promise((resolve) => show!({ ...o, resolve }));
}
