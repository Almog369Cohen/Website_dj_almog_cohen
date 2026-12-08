/**
 * דיווח שגיאות מהדפדפן (window.onerror + unhandledrejection) → rever-api, פעולה client_error.
 * בלי מידע אישי: הודעה, stack (עד 2KB), נתיב בלי פרמטרים, גרסה ודפדפן. השרת מנקה שוב (טלפון / מייל / אסימון).
 * מוגבל: עד 5 לכל טעינה, אותה שגיאה פעם אחת. רק במערכת האמיתית (לא בדמו). דיווח שנכשל נבלע בשקט.
 */
import { onServer, sheetsUrl } from "./repo";

export const APP_VERSION = process.env.NEXT_PUBLIC_REVER_VERSION || "dev";
const MAX = 5;
let sent = 0;
const seen = new Set<string>();

export function errorPayload(message: string, stack: string | undefined, path: string, ua: string) {
  return {
    message: String(message || "(בלי הודעה)").slice(0, 500),
    stack: stack ? String(stack).slice(0, 2048) : undefined,
    route: path.split(/[?#]/)[0].slice(0, 200),
    version: APP_VERSION,
    ua: ua.slice(0, 300),
  };
}

export function reportClientError(message: string, stack?: string) {
  if (!onServer() || sent >= MAX) return;
  const key = message + "|" + (stack ?? "").slice(0, 200);
  if (seen.has(key)) return;
  seen.add(key);
  sent++;
  const url = sheetsUrl();
  if (!url) return;
  // בלי אסימון: שגיאה יכולה לקרות גם במסך הכניסה, והדיווח לא מקושר לעובד
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ action: "client_error", ...errorPayload(message, stack, location.pathname, navigator.userAgent) }),
    keepalive: true,
  }).catch(() => {});
}

let installed = false;
export function installErrorReporting() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (e) => {
    if (!e.error && !e.message) return; // משאב שלא נטען (תמונה וכו') — לא שגיאת קוד
    reportClientError(e.message || String(e.error), (e.error as Error | undefined)?.stack);
  });
  window.addEventListener("unhandledrejection", (e) => {
    const r = e.reason as { message?: string; stack?: string; code?: string } | undefined;
    if (r && (r.code === "net" || r.code === "auth")) return; // בלי רשת / יצא מהחשבון: לא באג
    reportClientError(r?.message ?? String(r), r?.stack);
  });
}
