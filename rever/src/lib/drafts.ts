/**
 * טיוטות של שדות שעוד לא נשמרו (CommitInput / CommitArea ב-ui.tsx): מה שמקלידים נשמר ב-sessionStorage תוך כדי,
 * כדי שלא ילך לאיבוד בסגירת טאב, ניתוק רשת או פקיעת הכניסה (אחרי כניסה מחדש הטיוטה חוזרת לשדה).
 * לכל טיוטה: מי הקליד (העובד המחובר). עובד אחר באותו טאב לא מקבל אותה. "התנתקות" מוחקת את כולן.
 * טהור מול Storage מוזרק (נבדק ב-tests/drafts.test.ts).
 */
export const DRAFT_PREFIX = "rever-draft:";
const MAX_AGE_MS = 24 * 3600_000;

export interface Draft {
  /** מה שהוקלד */
  v: string;
  /** הערך בשדה כשהתחילו להקליד (כדי לדעת אם מישהו שינה בינתיים) */
  base: string;
  who: string;
  at: number;
}
type S = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

let owner = "";
/** העובד המחובר (auth.tsx). ריק = אין כניסה: לא שומרים ולא משחזרים */
export function setDraftOwner(id: string | null | undefined) {
  owner = id ? String(id) : "";
}
export const draftOwner = () => owner;

const store = (): S | null => {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
};
/** מפתח השדה: הדף (כולל ?id=) + מזהה השדה */
export function draftKey(field: string | undefined, page?: string): string | null {
  if (!field) return null;
  const p = page ?? (typeof location === "undefined" ? "" : location.pathname + location.search);
  return DRAFT_PREFIX + p + "#" + field;
}
export function saveDraft(key: string | null, v: string, base: string, s: S | null = store()) {
  if (!key || !s || !owner) return;
  try {
    if (v === base) s.removeItem(key);
    else s.setItem(key, JSON.stringify({ v, base, who: owner, at: Date.now() } satisfies Draft));
  } catch {
    /* מלא / חסום */
  }
}
export function readDraft(key: string | null, s: S | null = store(), now = Date.now()): Draft | null {
  if (!key || !s || !owner) return null;
  try {
    const d = JSON.parse(s.getItem(key) || "null") as Draft | null;
    if (!d || typeof d.v !== "string" || d.who !== owner || now - Number(d.at) > MAX_AGE_MS) return null;
    return d;
  } catch {
    return null;
  }
}
export function clearDraft(key: string | null, s: S | null = store()) {
  if (!key || !s) return;
  try {
    s.removeItem(key);
  } catch {
    /* */
  }
}
const keys = (s: S) => {
  const out: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i);
    if (k && k.startsWith(DRAFT_PREFIX)) out.push(k);
  }
  return out;
};
/** כמה טיוטות של העובד המחובר עוד לא נשמרו (לאזהרה לפני סגירת החלון) */
export function draftCount(s: S | null = store(), now = Date.now()): number {
  if (!s || !owner) return 0;
  try {
    return keys(s).filter((k) => readDraft(k, s, now)).length;
  } catch {
    return 0;
  }
}
/** "התנתקות" מכוונת: אין טיוטות שנשארות לעובד הבא */
export function clearAllDrafts(s: S | null = store()) {
  if (!s) return;
  try {
    for (const k of keys(s)) s.removeItem(k);
  } catch {
    /* */
  }
}
