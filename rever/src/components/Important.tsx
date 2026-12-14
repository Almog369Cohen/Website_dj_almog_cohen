"use client";
/**
 * "⭐ חשוב": ליד במצב טיפול "פולו אפ" / "לא זמין" ב-14 הימים מאז (חוק של Rever, lib/leads.ts → followupWatch),
 * או ⭐ ידני (ב8: StarToggle, נשמר בהיסטוריה; גובר על החוק לשני הכיוונים)
 */
import { useStore } from "@/lib/store";
import { IMPORTANT_RULE_TEXT, STAR_OFF_TEXT, STAR_ON_TEXT, watchMap, type Watch } from "@/lib/leads";
import type { DB, Lead } from "@/lib/types";

// חישוב אחד לכל גרסה של הלידים + הפעולות (לא לכל שורה ברשימה)
let memo: { leads: unknown; acts: unknown; day: number; map: Map<string, Watch> } | null = null;
export function watchOf(db: Pick<DB, "leads" | "activities">): Map<string, Watch> {
  const day = Math.floor(Date.now() / 3600000); // רענון לפחות פעם בשעה (הספירה לאחור)
  if (!memo || memo.leads !== db.leads || memo.acts !== db.activities || memo.day !== day) memo = { leads: db.leads, acts: db.activities, day, map: watchMap(db) };
  return memo.map;
}
export function useWatch(): Map<string, Watch> {
  const { db } = useStore();
  return watchOf(db);
}

export function ImportantBadge({ l, left, icon }: { l: Lead; left?: boolean; icon?: boolean }) {
  const w = useWatch().get(l.id);
  if (!w) return null;
  // ברשימה: אייקון קטן בלבד (לא שובר את השורה)
  if (icon)
    return (
      <span className="imp-ico" role="img" aria-label={w.manual ? "⭐ חשוב (סומן ידנית)" : `⭐ חשוב · נשארו ${w.left} ימים`} title={w.manual ? "⭐ חשוב: סומן ידנית" : `⭐ חשוב: פולואפ / לא זמין · נשארו ${w.left} ימים`}>
        ⭐
      </span>
    );
  return (
    <>
      <span className="tag imp-tag" title={w.manual ? "סומן ידנית. נשאר עד שמורידים את הסימון" : `מצב טיפול פולואפ / לא זמין: נקודה חשובה ל-14 יום (נשארו ${w.left})`}>
        ⭐ חשוב{w.manual ? " · ידני" : ""}
      </span>
      {left && !w.manual && <span className="tag imp-left">נשאר {w.left === 1 ? "יום אחד" : `${w.left} ימים`}</span>}
    </>
  );
}

/** ב8: סימון / הורדה ידנית של ⭐. נרשם בהיסטוריה (activities, "status"): בלי עמודה חדשה, ואפשר לראות מי ומתי */
export function StarToggle({ l }: { l: Lead }) {
  const { log, toast } = useStore();
  const w = useWatch().get(l.id);
  if (l.archived_at || l.status === "won" || l.status === "lost") return null;
  const on = !!w;
  return (
    <button
      type="button"
      className={"chip star-tgl" + (on ? " on" : "")}
      aria-pressed={on}
      data-testid="star-toggle"
      title={IMPORTANT_RULE_TEXT}
      onClick={async () => {
        await log(l.id, "status", on ? STAR_OFF_TEXT : STAR_ON_TEXT);
        toast(on ? "הסימון ⭐ חשוב הוסר" : "⭐ סומן כחשוב");
      }}
    >
      {on ? "⭐ להוריד חשוב" : "☆ לסמן חשוב"}
    </button>
  );
}

/** ב8: הסבר על המסך: לפי מה ליד מסומן ⭐ חשוב */
export function ImportantRule({ className = "" }: { className?: string }) {
  return (
    <p className={"muted imp-rule " + className} data-testid="imp-rule">
      {IMPORTANT_RULE_TEXT}
    </p>
  );
}
