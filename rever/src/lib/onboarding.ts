/**
 * היכרות לצוות (במכשיר בלבד, בלי שרת ובלי מסד נתונים):
 * - מסך פתיחה פעם אחת לכל עובד
 * - "צעדים ראשונים": 5 פעולות אמיתיות, מסומנות מתוך המסכים עצמם (markStep)
 * הכל נשמר ב-localStorage לפי מזהה העובד: rever-onboarding:<staffId>.
 * rever-onboarding-off = "1" מכבה את מסך הפתיחה ואת הכרטיס (בדיקות אוטומטיות / מי שלא רוצה).
 * כל גישה ל-localStorage עטופה ב-try/catch: חסימה של האחסון לא מפילה מסך.
 */
export type StepId = "lead" | "wa" | "event" | "task" | "meeting";

export const STEPS: { id: StepId; label: string }[] = [
  { id: "lead", label: "פתיחת ליד" },
  { id: "wa", label: "שליחת וואטסאפ מליד" },
  { id: "event", label: "פתיחת דף אירוע" },
  { id: "task", label: "סימון משימה \"הושלם\"" },
  { id: "meeting", label: "הוספת פגישה ביומן" },
];

export type OnbState = { seen: boolean; steps: StepId[]; hidden: boolean };

export const OFF_KEY = "rever-onboarding-off";
export const keyFor = (staffId: string) => `rever-onboarding:${staffId}`;
export const EVENT = "rever-onboarding";

const EMPTY: OnbState = { seen: false, steps: [], hidden: false };
const VALID = new Set<string>(STEPS.map((s) => s.id));

let current = ""; // העובד המחובר (נקבע ב-Shell)
export function setOnboardingStaff(id: string | undefined) {
  current = id ?? "";
}

export function onboardingOff(): boolean {
  try {
    return localStorage.getItem(OFF_KEY) === "1";
  } catch {
    return false;
  }
}

export function readOnb(staffId = current): OnbState {
  if (!staffId) return { ...EMPTY };
  try {
    const raw = localStorage.getItem(keyFor(staffId));
    if (!raw) return { ...EMPTY };
    const j = JSON.parse(raw) as Partial<OnbState>;
    return {
      seen: !!j.seen,
      hidden: !!j.hidden,
      steps: Array.isArray(j.steps) ? (j.steps.filter((s) => VALID.has(String(s))) as StepId[]) : [],
    };
  } catch {
    return { ...EMPTY };
  }
}

function write(staffId: string, s: OnbState) {
  if (!staffId) return;
  try {
    localStorage.setItem(keyFor(staffId), JSON.stringify(s));
  } catch {}
  try {
    window.dispatchEvent(new Event(EVENT));
  } catch {}
}

export function patchOnb(p: Partial<OnbState>, staffId = current) {
  write(staffId, { ...readOnb(staffId), ...p });
}

/** נקרא מתוך הפעולה עצמה (פתיחת ליד, "שלח", ...). לא משנה כלום בפעולה, ולא זורק */
export function markStep(id: StepId, staffId = current) {
  if (!staffId) return;
  const s = readOnb(staffId);
  if (s.steps.includes(id)) return;
  write(staffId, { ...s, steps: [...s.steps, id] });
}

/** "הצגת ההיכרות מחדש": מסך הפתיחה והכרטיס חוזרים מאפס */
export function resetOnb(staffId = current) {
  try {
    localStorage.removeItem(OFF_KEY);
  } catch {}
  write(staffId, { ...EMPTY });
}
