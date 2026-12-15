/**
 * כל שדה טלפון (input type=tel) במערכת: הדבקה ויציאה מהשדה מנקות את המספר (normalizePhone, src/lib/phone.ts).
 * מאזין אחד למסמך (installPhoneInputs ב-AuthProvider), בלי לגעת בכל טופס. data-phone="raw" על שדה / אזור = לא נוגעים.
 * הערך מוחלף דרך ה-setter של הדפדפן + אירוע input, כך ש-onChange של React מקבל אותו כרגיל.
 */
import { looksLikePhone, normalizePhone } from "./phone";

const isPhone = (t: EventTarget | null): t is HTMLInputElement => typeof HTMLInputElement !== "undefined" && t instanceof HTMLInputElement && t.type === "tel" && !t.readOnly && !t.disabled && !t.closest("[data-phone='raw']");

export function setFieldValue(el: HTMLInputElement | HTMLTextAreaElement, v: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function onPaste(e: ClipboardEvent) {
  const el = e.target;
  if (!isPhone(el)) return;
  const text = e.clipboardData?.getData("text") ?? "";
  if (!looksLikePhone(text)) return;
  const n = normalizePhone(text);
  if (n === text) return;
  e.preventDefault();
  const whole = !el.value || (el.selectionStart === 0 && el.selectionEnd === el.value.length);
  if (whole) return setFieldValue(el, n);
  // הדבקה באמצע: מכניסים במקום הסמן (אירוע input רגיל), ואז מנקים את הכל
  if (!document.execCommand?.("insertText", false, n)) setFieldValue(el, el.value + n);
}

function onBlur(e: FocusEvent) {
  const el = e.target;
  if (!isPhone(el)) return;
  const n = normalizePhone(el.value);
  if (n !== el.value) setFieldValue(el, n);
}

let installed = 0;
export function installPhoneInputs(): () => void {
  if (typeof document === "undefined") return () => {};
  if (installed++ === 0) {
    document.addEventListener("paste", onPaste, true);
    document.addEventListener("focusout", onBlur, true); // לפני ה-onBlur של React (שמירה ביציאה)
  }
  return () => {
    if (--installed > 0) return;
    document.removeEventListener("paste", onPaste, true);
    document.removeEventListener("focusout", onBlur, true);
  };
}
