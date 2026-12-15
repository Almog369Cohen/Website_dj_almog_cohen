"use client";
/**
 * ניווט אחורה בתוך האפליקציה (גל 1 של ה-UX: "חץ אחורה והנגשה למובייל").
 *
 * 1. מחסנית ניווט ב-sessionStorage: כל מסך שנפתח באפליקציה נרשם. "→ חזרה" עושה router.back() רק כשהמסך הקודם
 *    הוא מסך שלנו; אחרת (קישור ישיר, רענון) router.replace להורה הקבוע של המסך.
 * 2. חלונות / גיליונות נרשמים בהיסטוריה (pushState): "אחורה" של הדפדפן או החלקה סוגרים קודם את החלון, ולא יוצאים מהדף.
 *    סגירה ב-✕ / Esc / לחיצה ברקע: history.back() (רק כשהרשומה שלנו למעלה). סגירה אחרת (שמירה, מעבר מסך) משאירה
 *    רשומה "מתה" שמדלגים עליה כשלוחצים אחורה, כדי ש"אחורה" אף פעם לא ייראה כאילו לא קרה כלום.
 * 3. רשימות: גלילה + השורה שנפתחה נשמרות לכל נתיב, ומשוחזרות כשחוזרים אחורה (אחרי שהנתונים נטענו).
 */
import { useCallback, useEffect, useRef } from "react";

const isBrowser = () => typeof window !== "undefined";
const ss = {
  get(k: string): string | null {
    try {
      return sessionStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      sessionStorage.setItem(k, v);
    } catch {
      /* חסום: נשאר בזיכרון בלבד */
    }
  },
};

/* ───────────── מחסנית הניווט ───────────── */
export type NavEntry = { u: string; t?: string };
const STACK = "rv-nav";
let memStack: NavEntry[] = [];
function readStack(): NavEntry[] {
  try {
    const s = JSON.parse(ss.get(STACK) || "null");
    if (Array.isArray(s)) return s.filter((e) => e && typeof e.u === "string");
  } catch {
    /* פגום */
  }
  return memStack;
}
function writeStack(s: NavEntry[]) {
  memStack = s.slice(-40);
  ss.set(STACK, JSON.stringify(memStack));
}
const pathOf = (u: string) => u.split(/[?#]/)[0];
const idOf = (u: string) => new URLSearchParams(u.split("?")[1]?.split("#")[0] ?? "").get("id") ?? "";
/** מפתח המסך: נתיב + מזהה (כרטיס). מסננים / חיפוש ברשימה לא יוצרים מסך חדש */
export const navKey = (path: string, search: string) => {
  const id = new URLSearchParams(search).get("id");
  return path + (id ? "?id=" + id : "");
};

/** אחרון ש"אחורה" (דפדפן / החלקה / router.back) הביא אליו: לשחזור גלילה ברשימה */
let popAt = 0;
let popKey = "";
let forcedBack = ""; // "→ חזרה" שהלך להורה ב-replace (קישור ישיר): גם זה "חזרה"

/** נקרא בכל שינוי מסך (Shell). אחורה = חיתוך המחסנית עד המסך; אותו נתיב בלי מזהה אחר = החלפה; אחרת דחיפה */
let fresh = true;
export function recordNav(key: string) {
  if (fresh) {
    fresh = false;
    // מסמך חדש (קישור ישיר / רענון): אין "מסך קודם באפליקציה". רק "אחורה" של הדפדפן ששחזר את הדף שומר על המחסנית
    const t = (performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined)?.type;
    if (t !== "back_forward") writeStack([]);
  }
  const s = readStack();
  const top = s[s.length - 1];
  if (top?.u === key) return;
  const popping = Date.now() - popAt < 2000 && popKey === key;
  if (popping || forcedBack === key) {
    const i = s.map((e) => e.u).lastIndexOf(key);
    if (i >= 0) return writeStack(s.slice(0, i + 1));
    if (forcedBack === key) return writeStack([{ u: key }]); // הגענו להורה מקישור ישיר: הוא תחילת המחסנית
  }
  if (top && pathOf(top.u) === pathOf(key) && idOf(top.u) === idOf(key)) s[s.length - 1] = { u: key };
  else s.push({ u: key });
  writeStack(s);
}
/** שם המסך הנוכחי (שם הזוג / הספק), כדי ש"→ חזרה ל…" במסך הבא יגיד את השם */
export function setNavTitle(key: string, t: string) {
  const s = readStack();
  const top = s[s.length - 1];
  if (!top || top.u !== key || top.t === t) return;
  top.t = t;
  writeStack(s);
}
/** המסך הקודם באפליקציה (אם יש) */
export function prevEntry(key: string): NavEntry | null {
  const s = readStack();
  const i = s.map((e) => e.u).lastIndexOf(key);
  return i > 0 ? s[i - 1] : null;
}
export function markForcedBack(key: string) {
  forcedBack = key;
  setTimeout(() => forcedBack === key && (forcedBack = ""), 3000);
}
/** הגענו למסך הזה ב"אחורה"? (לשחזור גלילה ופוקוס) */
export function arrivedBack(key: string) {
  return (Date.now() - popAt < 4000 && popKey === key) || forcedBack === key;
}

const LABELS: [RegExp, string][] = [
  [/^\/today/, "היום"],
  [/^\/tasks/, "משימות"],
  [/^\/leads\/view/, "כרטיס הליד"],
  [/^\/leads/, "לידים"],
  [/^\/calendar/, "יומן"],
  [/^\/events\/view/, "כרטיס האירוע"],
  [/^\/events\/links/, "לינקים לזוגות"],
  [/^\/events\/print/, "הדפסה"],
  [/^\/events/, "אירועים"],
  [/^\/suppliers\/view/, "כרטיס הספק"],
  [/^\/suppliers/, "ספקים"],
  [/^\/messages/, "תבניות הודעה"],
  [/^\/settings/, "הגדרות"],
  [/^\/finance/, "כספים"],
  [/^\/balance/, "מאזן"],
];
export const labelOf = (u: string) => LABELS.find(([r]) => r.test(pathOf(u)))?.[1] ?? "המסך הקודם";
export const entryLabel = (e: NavEntry) => e.t || labelOf(e.u);

/* ───────────── חלונות בהיסטוריה ───────────── */
type Sheet = { id: string; close(): void; popped: boolean; dismissed: boolean };
const open: Sheet[] = [];
let lastHref = "";
let lastSid: string | undefined; // רשומת החלון שעליה עומדים (לפני popstate: זו שעוזבים)
let ignoreNext = false;
let skipOnce = false;
let installed = false;
const stateId = (): string | undefined => {
  const s = isBrowser() ? (history.state as { rvSheet?: string } | null) : null;
  return s && typeof s.rvSheet === "string" ? s.rvSheet : undefined;
};

export function installNav() {
  install();
}
/** אחרי כל מעבר מסך (Shell): הכתובת הנוכחית, כדי לזהות ב-popstate אם הכתובת השתנתה */
export function syncHref() {
  if (!isBrowser()) return;
  lastHref = location.href;
  lastSid = stateId();
}
function install() {
  if (installed || !isBrowser()) return;
  installed = true;
  lastHref = location.href;
  // כל pushState / replaceState (גם של Next): הכתובת "הנוכחית" לפני popstate הבא
  for (const m of ["pushState", "replaceState"] as const) {
    const orig = history[m];
    history[m] = function (this: History, ...a: Parameters<History["pushState"]>) {
      const r = orig.apply(this, a);
      lastHref = location.href;
      return r;
    } as History["pushState"];
  }
  window.addEventListener("hashchange", syncHref);
  window.addEventListener("popstate", () => {
    const href = location.href;
    const changed = href !== lastHref;
    lastHref = href;
    const sid = stateId();
    const fromSid = lastSid;
    lastSid = sid;
    if (changed) {
      popAt = Date.now();
      popKey = navKey(location.pathname.replace(BASE_RE(), "") || "/", location.search);
    }
    if (ignoreNext) return void (ignoreNext = false); // סגירה ב-✕ / Esc שלנו
    if (skipOnce) {
      skipOnce = false;
      if (sid && !open.some((x) => x.id === sid)) (skipOnce = true), history.back();
      return;
    }
    const openIdx = sid ? open.findIndex((x) => x.id === sid) : -1;
    if (open.length && !changed) {
      // "אחורה" עם חלון פתוח: סוגרים את מה שמעל הרשומה הנוכחית
      for (const x of open.slice(openIdx + 1).reverse()) (x.popped = true), x.close();
      return;
    }
    if (sid && openIdx < 0) {
      // רשומה של חלון שכבר נסגר: מדלגים
      if (changed) skipOnce = true;
      history.back();
      return;
    }
    // יצאנו מרשומה של חלון שכבר נסגר (שמירה / בחירה) ולא השתנה כלום על המסך: ממשיכים אחורה
    if (!changed && !open.length && fromSid && !open.some((x) => x.id === fromSid)) history.back();
  }, { capture: true }); // לפני Next (שמרנדר מיד ומעדכן את הכתובת "הנוכחית")
}
let BASE = process.env.NEXT_PUBLIC_REVER_BASE || "";
const BASE_RE = () => new RegExp("^" + BASE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
/** נתיב הבסיס (דמו: /demo/rever), כדי להשוות כתובות */
export function setNavBase(b: string) {
  BASE = b;
}

// מאזינים כבר בטעינת הקוד (לפני ש-Next רושם את שלו בהידרציה): popstate שלנו רץ ראשון, לפני הרינדור של המסך הקודם
install();

let seq = 0;
function openSheet(close: () => void): Sheet {
  install();
  const s: Sheet = { id: `${Date.now().toString(36)}-${++seq}`, close, popped: false, dismissed: false };
  open.push(s);
  try {
    history.pushState({ ...(history.state ?? {}), rvSheet: s.id }, "");
    lastHref = location.href;
    lastSid = s.id;
  } catch {
    /* בלי היסטוריה: החלון עובד כרגיל */
  }
  return s;
}
/** "אחורה" בוטל (יש שינויים): החלון נשאר פתוח, והרשומה שלו חוזרת להיסטוריה */
function rearmSheet(s: Sheet) {
  s.popped = false;
  if (!open.includes(s)) open.push(s);
  try {
    history.pushState({ ...(history.state ?? {}), rvSheet: s.id }, "");
    lastHref = location.href;
    lastSid = s.id;
  } catch {
    /* בלי היסטוריה */
  }
}
function releaseSheet(s: Sheet) {
  const i = open.indexOf(s);
  if (i >= 0) open.splice(i, 1);
  if (s.popped) return;
  // ✕ / Esc / רקע: מוציאים את הרשומה שלנו (רק כשהיא למעלה). שמירה / מעבר מסך: נשארת "מתה" ומדלגים עליה
  if (s.dismissed && stateId() === s.id) {
    ignoreNext = true;
    history.back();
  }
}

/**
 * חלון / גיליון בהיסטוריה. active = פתוח. מחזיר dismiss: לסגירה ב-✕ / Esc / רקע (מוציא את הרשומה מההיסטוריה).
 * "אחורה" בדפדפן / החלקה קורא ל-onClose.
 */
export function useSheetHistory(onClose: () => void, active = true, guard?: { dirty(): boolean; ask(): Promise<boolean> }): () => void {
  const close = useRef(onClose);
  close.current = onClose;
  const g = useRef(guard);
  g.current = guard;
  const h = useRef<Sheet | null>(null);
  useEffect(() => {
    if (!active) return;
    const s = openSheet(() => {
      // "אחורה" באמצע עריכה (src/lib/unsaved.ts): הרשומה חוזרת להיסטוריה, ושואלים. "יציאה בלי שמירה" = סוגרים
      const gd = g.current;
      if (gd?.dirty()) {
        rearmSheet(s);
        void gd.ask().then((ok) => {
          if (!ok) return;
          s.dismissed = true;
          close.current();
        });
        return;
      }
      close.current();
    });
    h.current = s;
    return () => {
      releaseSheet(s);
      if (h.current === s) h.current = null;
    };
  }, [active]);
  return useCallback(() => {
    if (h.current) h.current.dismissed = true;
    close.current();
  }, []);
}

/* ───────────── רשימות: גלילה + השורה שנפתחה ───────────── */
type ListPos = { y: number; row?: string; inner?: Record<string, number> };
const LIST = (k: string) => "rv-list:" + k;
function saveList(k: string, p: ListPos) {
  ss.set(LIST(k), JSON.stringify(p));
}
function loadList(k: string): ListPos | null {
  try {
    const p = JSON.parse(ss.get(LIST(k)) || "null");
    return p && Number.isFinite(p.y) ? p : null;
  } catch {
    return null;
  }
}
const rowOf = (t: EventTarget | null) => (t instanceof Element ? t.closest("[data-row-id]")?.getAttribute("data-row-id") ?? undefined : undefined);

/**
 * רשימה: שומרת את הגלילה (של הדף, ושל קופסה עם data-scroll-key כמו טבלת הלידים) ואת השורה שנפתחה (data-row-id)
 * לכל נתיב, ומשחזרת כשחוזרים אחורה, אחרי שהנתונים נטענו (ready). אחרי השחזור: פוקוס לשורה שנפתחה.
 */
export function useListRestore(key: string, ready: boolean) {
  const done = useRef(false);
  useEffect(() => {
    const pos: ListPos = { y: window.scrollY, row: loadList(key)?.row, inner: {} };
    let pickedAt = 0;
    const onScroll = (e: Event) => {
      const t = e.target;
      if (t instanceof Element && t.hasAttribute("data-scroll-key")) pos.inner![t.getAttribute("data-scroll-key")!] = t.scrollTop;
      else if (t === document || t === window) pos.y = window.scrollY;
    };
    const onPick = (e: Event) => {
      const r = rowOf(e.target);
      if (!r) return;
      pos.row = r;
      pos.y = window.scrollY;
      if (e.type === "click") pickedAt = Date.now();
      saveList(key, pos);
    };
    document.addEventListener("scroll", onScroll, { passive: true, capture: true });
    document.addEventListener("click", onPick, true);
    document.addEventListener("focusin", onPick, true);
    return () => {
      document.removeEventListener("scroll", onScroll, { capture: true });
      document.removeEventListener("click", onPick, true);
      document.removeEventListener("focusin", onPick, true);
      // נפתחה שורה: המיקום כבר נשמר ברגע הלחיצה (גלילה לראש הדף של המסך הבא לא דורסת אותו)
      if (Date.now() - pickedAt > 1500) saveList(key, pos);
    };
  }, [key]);
  useEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    if (!arrivedBack(key)) return;
    const p = loadList(key);
    if (!p) return;
    let n = 0;
    const focusRow = () => {
      if (!p.row) return;
      const el = document.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(p.row)}"]`);
      if (!el) return;
      const t = el.matches("a[href],button,[tabindex]") ? el : (el.querySelector<HTMLElement>("a[href],button") ?? el);
      if (!t.matches("a[href],button,[tabindex]")) t.tabIndex = -1;
      t.focus({ preventScroll: true });
    };
    const tick = () => {
      window.scrollTo(0, p.y);
      let off = Math.abs(window.scrollY - p.y) > 2;
      for (const [k, v] of Object.entries(p.inner ?? {})) {
        const el = document.querySelector<HTMLElement>(`[data-scroll-key="${CSS.escape(k)}"]`);
        if (!el) off = true;
        else if (Math.abs(el.scrollTop - v) > 2) (el.scrollTop = v), (off = off || Math.abs(el.scrollTop - v) > 2);
      }
      if (off && n++ < 25) return void setTimeout(tick, 60);
      setTimeout(focusRow, 80);
    };
    requestAnimationFrame(tick);
  }, [ready, key]);
}

/* ───────────── מצב הרשימה בכתובת ───────────── */
/** כותב פרמטרים לכתובת (router.replace, בלי גלילה). ערך ריק = מוחקים. debounce לחיפוש */
export function useUrlWriter(replace: (href: string) => void, delay = 0) {
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (t.current && clearTimeout(t.current)), []);
  return useCallback(
    (patch: Record<string, string | null | undefined>, now = false) => {
      const run = () => {
        const u = new URLSearchParams(location.search);
        for (const [k, v] of Object.entries(patch)) v ? u.set(k, v) : u.delete(k);
        const path = location.pathname.replace(BASE_RE(), "") || "/";
        const next = path + (u.size ? "?" + u : "");
        if (next !== path + location.search) replace(next);
      };
      if (t.current) clearTimeout(t.current);
      if (now || !delay) run();
      else t.current = setTimeout(run, delay);
    },
    [replace, delay],
  );
}
/** פרמטר מהכתובת הנוכחית (בדפדפן בלבד) */
export const urlParam = (k: string): string | null => (isBrowser() ? new URLSearchParams(location.search).get(k) : null);
