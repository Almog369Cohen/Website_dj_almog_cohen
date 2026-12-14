/**
 * צבע לכל מצב טיפול: כמו בגיליון של רבר (אלמוג 14.12), כדי שהצוות יזהה במבט.
 * מצב שלא ברשימה (נוסף בהגדרות) = אפור. ריק ("חדש") = הצבע הכחול של ליד חדש.
 */
import { normHandling } from "./leadSheet";

export interface Tone {
  bg: string;
  fg: string;
}
const TONES: Record<string, Tone> = {
  "לא זמין": { bg: "#f6c9c4", fg: "#5b1d16" },
  "נקבעה פגישה": { bg: "#5fd9e8", fg: "#0b3a40" },
  "אירוע נסגר": { bg: "#3fbf5b", fg: "#06290f" },
  "לא רלוונטי": { bg: "#8c1c13", fg: "#ffffff" },
  "פולו אפ": { bg: "#11734b", fg: "#ffffff" },
  "נקבע פגישה ולא הגיע": { bg: "#753800", fg: "#ffffff" },
  "בוצעה פגישה ולא נסגור": { bg: "#c8261b", fg: "#ffffff" },
  "בוצעה פגישה": { bg: "#5a3286", fg: "#ffffff" },
  "נשלח תיק אירוע ללקוח": { bg: "#ffcf72", fg: "#4a3200" },
};
const OTHER: Tone = { bg: "#e7e9ee", fg: "#3a3f4b" };
const NEW: Tone = { bg: "#e6efff", fg: "#1d4fd8" };

export function handlingTone(h: string | null | undefined): Tone {
  const k = normHandling(String(h ?? "").trim());
  if (!k) return NEW;
  return TONES[k] ?? OTHER;
}
/** סגנון לשבב / בחירה של מצב טיפול */
export const toneStyle = (h: string | null | undefined): React.CSSProperties => {
  const t = handlingTone(h);
  return { background: t.bg, color: t.fg };
};
