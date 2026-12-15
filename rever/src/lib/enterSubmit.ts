import { useEffect, useRef } from "react";

/**
 * Enter = אישור (בקשה של ארד: "כשאני כותב ומסיים, Enter צריך לאשר"). מדיניות אחת לכל אפליקציית הצוות:
 *
 * - שדה שורה אחת: Enter = הפעולה הראשית של הטופס (כמו לחיצה על הכפתור הראשי: אותו disabled, אותה בדיקה).
 *   טופס עם כמה שדות: Enter בשדה שאינו האחרון = מעבר לשדה הבא (מקלדת הטלפון: "הבא"); בשדה האחרון = אישור.
 *   שדות תאריך / שעה, data-enter-skip, ושדות לקריאה בלבד לא בתור. data-enter-next="off" (שדה / טופס) = Enter מאשר מיד.
 * - שדה כמה שורות (הערות, הערות שיחה): Enter = שמירה, Shift+Enter = שורה חדשה.
 * - חריג: עורך שהטקסט הרב-שורתי הוא התוכן (הודעת וואטסאפ, תבנית הודעה, "אחד בכל שורה") מסומן data-enter="newline":
 *   Enter = שורה חדשה, Ctrl/⌘+Enter = שמירה / שליחה.
 * - data-enter="off" על שדה / אזור: לא נוגעים (יש לו Enter משלו).
 *
 * איפה "הטופס": ה-<form> הקרוב, או אזור עם data-enter-scope, או חלון (role=dialog) — הקרוב מביניהם.
 * הכפתור הראשי: [data-enter-primary] באזור; ב-<form> = כפתור ה-submit הראשון (כמו שהדפדפן עושה); בחלון / אזור בלי
 * form = ה-.btn.pri היחיד (שניים ומעלה = לא מנחשים, לא עושים כלום).
 * כפתור ראשי מושבת (חסר שדה חובה): לא שולחים. הדפדפן מראה את הודעת השדה החסר (reportValidity), הכפתור "מנודנד",
 * ונשלח אירוע "rever:enterblocked" לטופס כדי שיציג את אותה הודעה שמוצגת ליד הכפתור.
 *
 * לא שוברים: הקלדה בשפות עם הרכבה (IME: isComposing / keyCode 229), Enter שמוחזק (repeat), שליחה כפולה
 * (אותו אזור פעם אחת ב-600ms; ובנוסף הכפתורים עצמם מושבתים בזמן שמירה).
 * Esc: חלונות (Layer ב-ui.tsx) והשדות שנשמרים ביציאה (CommitInput / CommitArea) מטפלים בעצמם.
 *
 * הותקן פעם אחת ב-AuthProvider (installEnterConfirm): מאזין אחד ל-keydown על המסמך (אחרי ה-handlers של React,
 * כך שקומפוננטה עם Enter משלה שעושה preventDefault קודמת), ומאזין focusin שמשלים enterkeyhint למקלדת בטלפון.
 */

export const ENTER_BLOCKED = "rever:enterblocked";
const GUARD_MS = 600;

type KeyLike = Pick<KeyboardEvent, "key" | "shiftKey" | "altKey" | "ctrlKey" | "metaKey" | "isComposing" | "keyCode" | "repeat" | "defaultPrevented">;

/** הקלדה בהרכבה (IME): ה-Enter שמסיים מילה לא נחשב שליחה */
export const composing = (e: Pick<KeyboardEvent, "isComposing" | "keyCode">) => !!e.isComposing || e.keyCode === 229;

const NON_TEXT = new Set(["checkbox", "radio", "button", "submit", "reset", "range", "color", "file", "image", "hidden"]);
export const isTextEntry = (el: EventTarget | null): el is HTMLInputElement | HTMLTextAreaElement =>
  (typeof HTMLTextAreaElement !== "undefined" && el instanceof HTMLTextAreaElement) || (typeof HTMLInputElement !== "undefined" && el instanceof HTMLInputElement && !NON_TEXT.has(el.type));

/** שדה כמה שורות שהטקסט בו הוא התוכן (הודעה / תבנית / "אחד בכל שורה") */
const isNewlineField = (el: HTMLElement) => !!el.closest("[data-enter='newline']");

/**
 * מה Enter עושה בשדה הזה: "submit" (לאשר), "newline" (שורה חדשה / ברירת מחדל של הדפדפן) או null (לא Enter / לא שלנו).
 * טהור: לבדיקות ולשימוש בקומפוננטות (CommitArea, בוחר ליד).
 */
export function enterIntent(e: KeyLike, el: { tagName: string; closest?: (s: string) => Element | null }): "submit" | "newline" | null {
  if (e.key !== "Enter" || composing(e)) return null;
  const multi = el.tagName === "TEXTAREA";
  const newline = multi && !!el.closest?.("[data-enter='newline']");
  if (newline) return e.ctrlKey || e.metaKey ? "submit" : "newline";
  if (multi && (e.shiftKey || e.altKey)) return "newline";
  if (e.altKey) return null;
  return "submit";
}

const visible = (b: HTMLElement) => b.offsetParent !== null || b.getClientRects().length > 0;
const isSubmitBtn = (b: Element): b is HTMLButtonElement | HTMLInputElement =>
  (b instanceof HTMLButtonElement && (b.getAttribute("type") ?? "submit").toLowerCase() === "submit") || (b instanceof HTMLInputElement && (b.type === "submit" || b.type === "image"));

/** האזור והכפתור הראשי שלו. null = אין כאן פעולה ראשית ברורה */
export function findPrimary(el: HTMLElement): { scope: HTMLElement; btn: HTMLElement | null; form: HTMLFormElement | null } | null {
  const scope = el.closest<HTMLElement>("form,[data-enter-scope],[role=dialog]");
  if (!scope) return null;
  const form = scope instanceof HTMLFormElement ? scope : null;
  const own = (b: Element) => b.closest("form,[data-enter-scope],[role=dialog]") === scope; // לא כפתור של טופס פנימי
  const marked = [...scope.querySelectorAll<HTMLElement>("[data-enter-primary]")].find(own);
  if (marked) return { scope, btn: marked, form };
  if (form) {
    const sub = [...form.elements].find(isSubmitBtn) as HTMLElement | undefined;
    return { scope, btn: sub ?? null, form };
  }
  const pri = [...scope.querySelectorAll<HTMLElement>(".btn.pri")].filter((b) => own(b) && visible(b));
  return pri.length === 1 ? { scope, btn: pri[0], form } : null;
}

const disabled = (b: HTMLElement) => (b as HTMLButtonElement).disabled || b.getAttribute("aria-disabled") === "true";
const stamps = new WeakMap<HTMLElement, number>();

function nudge(b: HTMLElement | null) {
  if (!b) return;
  b.classList.remove("enter-nudge");
  void b.offsetWidth; // מתחילים את האנימציה מחדש
  b.classList.add("enter-nudge");
  setTimeout(() => b.classList.remove("enter-nudge"), 700);
}

const SKIP_TYPES = new Set(["date", "time", "datetime-local", "month", "week", "search"]);
/** השדה הבא בטופס (שורה אחת → הבא / כמה שורות), או null = זה האחרון / לא עוברים */
export function nextField(t: HTMLElement, scope: HTMLElement): HTMLElement | null {
  if (t.tagName === "TEXTAREA" || t.closest("[data-enter-next='off']")) return null;
  const own = (el: Element) => el.closest("form,[data-enter-scope],[role=dialog]") === scope;
  const all = [...scope.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea")].filter(
    (el) => el === t || (isTextEntry(el) && own(el) && !el.disabled && !el.readOnly && visible(el) && !SKIP_TYPES.has((el as HTMLInputElement).type) && !el.closest("[data-enter='off'],[data-enter-skip]")),
  );
  const i = all.indexOf(t as HTMLInputElement);
  return i >= 0 && i < all.length - 1 ? all[i + 1] : null;
}

/** ה-handler של המסמך. מחזיר true כשטיפל ב-Enter (לבדיקות) */
export function handleEnter(e: KeyboardEvent): boolean {
  if (e.defaultPrevented) return false;
  const t = e.target as HTMLElement | null;
  if (!t || !isTextEntry(t) || t.closest("[data-enter='off']")) return false;
  if (enterIntent(e, t) !== "submit") return false;
  const p = findPrimary(t);
  if (!p) return false;
  // לא השדה האחרון: עוברים לבא (ולא שולחים)
  const nx = nextField(t, p.scope);
  if (nx) {
    e.preventDefault();
    nx.focus();
    if (nx instanceof HTMLInputElement && typeof nx.select === "function" && !SKIP_TYPES.has(nx.type)) try { nx.select(); } catch { /* type בלי בחירה */ }
    return true;
  }
  // טופס בלי כפתור submit: שדה שורה אחת = מה שהדפדפן עושה ממילא; שדה כמה שורות = שולחים את הטופס
  if (!p.btn) {
    if (!p.form || t.tagName !== "TEXTAREA") return false;
    e.preventDefault();
    if (e.repeat) return true;
    p.form.requestSubmit();
    return true;
  }
  e.preventDefault();
  if (e.repeat) return true;
  if (disabled(p.btn)) {
    p.form?.reportValidity();
    nudge(p.btn);
    p.scope.dispatchEvent(new CustomEvent(ENTER_BLOCKED, { bubbles: true }));
    return true;
  }
  const now = Date.now();
  if (now - (stamps.get(p.scope) ?? 0) < GUARD_MS) return true; // לא שולחים פעמיים
  stamps.set(p.scope, now);
  p.btn.click();
  return true;
}

/** מקלדת בטלפון: כפתור ה-Enter אומר מה יקרה ("סיום" / "שליחה" / "חיפוש"), אם השדה לא קבע בעצמו */
export function hintFor(el: HTMLInputElement | HTMLTextAreaElement): string | null {
  if (el.hasAttribute("enterkeyhint")) return null;
  if (el.tagName === "TEXTAREA" && isNewlineField(el)) return "enter";
  if ((el as HTMLInputElement).type === "search") return "search";
  if (el.closest("[data-enter='off']")) return null;
  const p = findPrimary(el);
  if (p && nextField(el, p.scope)) return "next";
  if (p?.btn) return p.btn.getAttribute("data-enter-hint") || "done";
  return null;
}

function onFocus(e: FocusEvent) {
  const t = e.target;
  if (!isTextEntry(t)) return;
  const h = hintFor(t);
  if (h) t.setAttribute("enterkeyhint", h);
}

let installed = 0;
/** מתקין פעם אחת (גם אם נקרא מכמה מקומות). מחזיר ניקוי ל-useEffect */
export function installEnterConfirm(): () => void {
  if (typeof document === "undefined") return () => {};
  if (installed++ === 0) {
    document.addEventListener("keydown", handleEnter);
    document.addEventListener("focusin", onFocus);
  }
  return () => {
    if (--installed > 0) return;
    document.removeEventListener("keydown", handleEnter);
    document.removeEventListener("focusin", onFocus);
  };
}

/**
 * React: onKeyDown ל-Enter בשדה בודד שאינו בטופס (למשל שדה הוספה שורה עם כפתור "הוספה" לידו).
 * עדיף data-enter-scope על האזור; זה למקרים שהפעולה היא פונקציה ולא כפתור.
 */
export function onEnter(fn: () => void, opts: { onEscape?: () => void; disabled?: boolean } = {}) {
  return (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape" && opts.onEscape) {
      e.preventDefault();
      e.stopPropagation();
      return opts.onEscape();
    }
    if (enterIntent(e.nativeEvent, e.currentTarget) !== "submit") return;
    e.preventDefault();
    if (e.repeat || opts.disabled) return;
    fn();
  };
}

/**
 * Enter נחסם (הכפתור הראשי מושבת): להציג את אותה הודעה שליד הכפתור. מחזיר ref לטופס / לאזור
 * שימוש: const ref = useEnterBlocked<HTMLFormElement>(() => setTried(true)); <form ref={ref} …>
 */
export function useEnterBlocked<T extends HTMLElement>(cb: () => void) {
  const ref = useRef<T>(null);
  const fn = useRef(cb);
  fn.current = cb;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const h = (e: Event) => e.target === el && fn.current();
    el.addEventListener(ENTER_BLOCKED, h);
    return () => el.removeEventListener(ENTER_BLOCKED, h);
  }, []);
  return ref;
}

/** Esc באזור עריכה שאינו חלון (שורת הוספה / עורך במקום): ביטול. onKeyDown={escapeTo(() => setEdit(null))} */
export function escapeTo(fn: () => void) {
  return (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Escape" || e.defaultPrevented || composing(e.nativeEvent)) return;
    e.preventDefault();
    fn();
  };
}
