/**
 * "יש שינויים שלא נשמרו": אזהרה לפני שיוצאים מטופס באמצע עריכה (סגירת חלון / גיליון, מעבר מסך, סגירת הלשונית).
 *
 * בלי לגעת בכל טופס: עוקבים אחרי שדות בטפסים עם כפתור שמירה (form / data-enter-scope / חלון role=dialog).
 * הערך נרשם כשנכנסים לשדה; "לא נשמר" = השדה עדיין בדף והערך שונה ממה שהיה. שליחת הטופס / לחיצה על הכפתור הראשי
 * = נשמר (מתאפס). לא עוקבים אחרי שדות שנשמרים לבד ביציאה (CommitInput / CommitArea: data-autosave), חיפוש
 * (type=search), שדות לקריאה בלבד, ו-data-unsaved="off" (שדה / אזור).
 *
 * שומרים: Layer (✕ / רקע / Esc / "אחורה") ו-QuickAdd שואלים לפני סגירה (confirmLeave), קישורים בתוך המערכת
 * נעצרים כשיש שינויים בדף, ו-beforeunload לסגירה / רענון. "ביטול" מפורש בטופס = יציאה בלי שאלה.
 */
import { askConfirm } from "./confirm";
import { isTextEntry } from "./enterSubmit";

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const initial = new Map<Field, string>();
const SCOPE = "form,[data-enter-scope],[role=dialog]";

const valueOf = (f: Field) => (f instanceof HTMLInputElement && (f.type === "checkbox" || f.type === "radio") ? String(f.checked) : f.value);
const trackable = (t: EventTarget | null): t is Field => {
  if (!(isTextEntry(t) || (typeof HTMLSelectElement !== "undefined" && t instanceof HTMLSelectElement))) return false;
  const f = t as Field;
  if ((f as HTMLInputElement).type === "search" || (f as HTMLInputElement).readOnly || f.disabled) return false;
  if (f.closest("[data-autosave],[data-unsaved='off']")) return false;
  return !!f.closest(SCOPE);
};

function onFocus(e: FocusEvent) {
  const t = e.target;
  if (trackable(t) && !initial.has(t)) initial.set(t, valueOf(t));
}
/** שמירה: כל השדות באזור מתאפסים לערך הנוכחי */
export function markSaved(root: Element) {
  for (const f of [...initial.keys()]) if (root.contains(f)) initial.set(f, valueOf(f));
}
function onSubmit(e: Event) {
  if (e.target instanceof Element) markSaved(e.target);
}
function onClick(e: MouseEvent) {
  const b = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-enter-primary],.btn.pri") : null;
  const scope = b?.closest(SCOPE);
  if (b && scope && !(b as HTMLButtonElement).disabled && !(scope instanceof HTMLFormElement)) markSaved(scope);
}

/** השדות שהשתנו ולא נשמרו (בתוך root, ברירת מחדל: כל הדף) */
export function dirtyFields(root?: Node | null): Field[] {
  const out: Field[] = [];
  for (const [f, v] of initial) {
    if (!f.isConnected) {
      initial.delete(f);
      continue;
    }
    if ((!root || root.contains(f)) && valueOf(f) !== v) out.push(f);
  }
  return out;
}
export const hasUnsaved = (root?: Node | null) => dirtyFields(root).length > 0;
/** יוצאים בלי לשמור: שוכחים את השינויים (כדי שלא נשאל שוב) */
export function forget(root?: Node | null) {
  for (const f of [...initial.keys()]) if (!root || root.contains(f)) initial.delete(f);
}

export const LEAVE = { title: "יש שינויים שלא נשמרו", body: "לצאת בלי לשמור? מה שהקלדתם יימחק.", verb: "יציאה בלי שמירה" };
let asking: Promise<boolean> | null = null;
/** true = אפשר לצאת (אין שינויים, או שאישרו יציאה בלי שמירה) */
export async function confirmLeave(root?: Node | null): Promise<boolean> {
  if (!hasUnsaved(root)) return true;
  asking ??= askConfirm({ ...LEAVE, danger: true }).finally(() => (asking = null));
  const ok = await asking;
  if (ok) forget(root);
  return ok;
}

function onBeforeUnload(e: BeforeUnloadEvent) {
  if (!hasUnsaved()) return;
  e.preventDefault();
  e.returnValue = ""; // דפדפנים ישנים
}

/** קישור בתוך המערכת (Link של Next / <a>) כשיש שינויים בדף: קודם שואלים */
let bypass = false;
function onLinkClick(e: MouseEvent) {
  if (bypass || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
  if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
  let url: URL;
  try {
    url = new URL(a.href, location.href);
  } catch {
    return;
  }
  if (url.origin !== location.origin || (url.pathname === location.pathname && url.search === location.search)) return;
  // שינויים שלא נשמרו בדף (לא בחלון שפתוח מעליו: הדף מאחוריו לא לחיץ)
  if (!hasUnsaved()) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  void confirmLeave().then((ok) => {
    if (!ok) return;
    bypass = true;
    try {
      a.click();
    } finally {
      bypass = false;
    }
  });
}

let installed = 0;
export function installUnsavedGuard(): () => void {
  if (typeof window === "undefined") return () => {};
  if (installed++ === 0) {
    document.addEventListener("focusin", onFocus, true);
    document.addEventListener("submit", onSubmit, true);
    document.addEventListener("click", onClick, true);
    window.addEventListener("click", onLinkClick, true); // window (capture): לפני ה-onClick של Link
    window.addEventListener("beforeunload", onBeforeUnload);
  }
  return () => {
    if (--installed > 0) return;
    document.removeEventListener("focusin", onFocus, true);
    document.removeEventListener("submit", onSubmit, true);
    document.removeEventListener("click", onClick, true);
    window.removeEventListener("click", onLinkClick, true);
    window.removeEventListener("beforeunload", onBeforeUnload);
  };
}
