"use client";
import { useEffect, useState } from "react";
import { onServer } from "@/lib/repo";
import { calStaleText, type Freshness } from "@/lib/calStale";
import { gcalCall } from "./Gcal";

/** פס "היומן לא סונכרן מאז HH:MM" בראש היומן, לכל הצוות (רק במערכת האמיתית). בודק בכניסה ופעם ב-5 דקות */
export function CalStaleBanner() {
  const [f, setF] = useState<Freshness | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!onServer()) return;
    let on = true;
    const get = () => gcalCall<Freshness>("gcal_freshness").then((x) => on && setF(x), () => {});
    get();
    const id = setInterval(() => (get(), tick((n) => n + 1)), 5 * 60_000);
    return () => ((on = false), clearInterval(id));
  }, []);
  const text = calStaleText(f);
  if (!text) return null;
  return (
    <div className="cal-stale" role="status" style={{ background: "var(--card, #fff)", border: "1px solid var(--orange)", borderInlineStart: "4px solid var(--orange)", borderRadius: 8, padding: "6px 10px", margin: "0 0 8px", fontSize: 14 }}>
      ⚠️ {text}
    </div>
  );
}
