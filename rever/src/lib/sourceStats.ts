/**
 * מקורות: לכל מקור כמה לידים, כמה הגיעו לפגישה, כמה נסגרו (ואחוזים). מדגם של פחות מ-30 מסומן "מדגם קטן".
 * "הגיעו לפגישה" = השלב פגישה / תיק אירוע / נסגר, או שהסטאטוס מזכיר פגישה שבוצעה.
 */
import type { Lead } from "./types";
import { handlingOf } from "./leadSheet";
import { isWon } from "./leadList";

export const SMALL_SAMPLE = 30;
export interface SourceRow { source: string; n: number; meeting: number; won: number; meetingPct: number; wonPct: number; small: boolean }

const reachedMeeting = (l: Lead) => isWon(l) || l.status === "meeting" || l.status === "quote" || /בוצעה פגישה|נשלח תיק אירוע/.test(handlingOf(l));

export function sourceStats(leads: Lead[]): SourceRow[] {
  const by = new Map<string, Lead[]>();
  for (const l of leads) {
    const s = (l.source || "").trim() || "לא ידוע";
    by.set(s, [...(by.get(s) ?? []), l]);
  }
  return [...by.entries()]
    .map(([source, ls]) => {
      const n = ls.length, meeting = ls.filter(reachedMeeting).length, won = ls.filter(isWon).length;
      const pct = (x: number) => (n ? Math.round((x / n) * 1000) / 10 : 0);
      return { source, n, meeting, won, meetingPct: pct(meeting), wonPct: pct(won), small: n < SMALL_SAMPLE };
    })
    .sort((a, b) => b.n - a.n || a.source.localeCompare(b.source, "he"));
}
