/**
 * תיאור של אירוע מיומן Google → טקסט נקי. גוגל שומר HTML (<br>, <a>, <b>, <ul>…), לפעמים עם ישויות (&amp;).
 * יוצא: טקסט בלבד (בלי תגיות, בלי סקריפטים / סגנונות), שורות נשמרות, קישור = הכתובת שלו (רק http/https/mailto/tel).
 * המסך מציג אותו כטקסט, ורק כתובות http(s) הופכות ללחיצות (linkParts).
 */
export const DESC_MAX = 5000;

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    const k = e.toLowerCase();
    if (k in ENT) return ENT[k];
    const n = k.startsWith("#x") ? parseInt(k.slice(2), 16) : k.startsWith("#") ? parseInt(k.slice(1), 10) : NaN;
    return Number.isFinite(n) && n > 31 && n < 0x110000 && n !== 0x7f ? String.fromCodePoint(n) : m;
  });
}
const SAFE_HREF = /^(https?:\/\/|mailto:|tel:)/i;

export function cleanDescription(v: unknown): string {
  let s = String(v ?? "");
  if (!s.trim()) return "";
  if (/<[a-z!/][^>]*>/i.test(s)) {
    s = s
      .replace(/<(script|style|head|title|iframe|object|embed|noscript|template|svg|math)\b[\s\S]*?<\/\1\s*>/gi, "") // עם התוכן
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<a\b[^>]*?\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi, (_m, _q, h1, h2, h3, inner: string) => {
        const href = decode(String(h1 ?? h2 ?? h3 ?? "")).trim();
        const text = decode(inner.replace(/<[^>]*>/g, "")).trim();
        if (!SAFE_HREF.test(href)) return text;
        const plain = href.replace(/^(mailto:|tel:)/i, "");
        return !text || text === href || text === plain ? plain : `${text} (${plain})`;
      })
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<li\b[^>]*>/gi, "\n• ")
      .replace(/<\/(p|div|ul|ol|h[1-6]|tr|blockquote)\s*>/gi, "\n")
      .replace(/<[^>]*>/g, "");
    s = decode(s);
  }
  return s
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/[ \t ]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, DESC_MAX);
}

/** טקסט → חלקים, כתובות http(s) בנפרד (להצגה כקישור; כל השאר טקסט) */
export function linkParts(s: string): { text: string; href?: string }[] {
  const out: { text: string; href?: string }[] = [];
  const re = /https?:\/\/[^\s<>"')\]]+/gi;
  let at = 0;
  for (const m of s.matchAll(re)) {
    let url = m[0];
    const trail = url.match(/[.,;:!?]+$/)?.[0] ?? "";
    if (trail) url = url.slice(0, -trail.length);
    if (m.index! > at) out.push({ text: s.slice(at, m.index) });
    out.push({ text: url, href: url });
    at = m.index! + url.length;
  }
  if (at < s.length) out.push({ text: s.slice(at) });
  return out;
}

/** מייל מגוגל (יוצר / מארגן). יומן ציבורי / קבוצה = "@group.calendar.google.com": לא אדם, לא מוצג */
export const personEmail = (o: unknown): string => {
  const e = String((o as { email?: unknown } | null)?.email ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && !/@(group\.)?calendar\.google\.com$|@group\.v\.calendar\.google\.com$|@resource\.calendar\.google\.com$/.test(e) ? e.slice(0, 200) : "";
};
/** קישור "פתח בגוגל": רק https://www.google.com/calendar… / calendar.google.com */
export const safeHtmlLink = (v: unknown): string => {
  const s = String(v ?? "").trim();
  return /^https:\/\/(www\.google\.com\/calendar|calendar\.google\.com)\//.test(s) ? s.slice(0, 500) : "";
};
