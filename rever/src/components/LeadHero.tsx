"use client";
import { useState } from "react";
import { useStore } from "@/lib/store";
import type { Lead } from "@/lib/types";
import { handlingOf, listOf } from "@/lib/leadSheet";
import { isOverdue, relDay } from "@/lib/format";
import { ageDays } from "@/lib/followPlan";
import { isLost, isOpenLead } from "@/lib/leadList";
import { PreferredChip, useReopen } from "./LeadActions";
import { LeadMeetings } from "./LeadMeetings";
import "./leadsGrid.css";
import { ImportantBadge, ImportantRule, StarToggle } from "./Important";
import { LeadContactButtons } from "./LeadContact";

/** פולואפ בעוד n ימים, 10:00 מקומי */
const inDays = (n: number) => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 10, 0, 0).toISOString();
};
const agoText = (n: number) => (n === 0 ? "היום" : n === 1 ? "אתמול" : `לפני ${n} ימים`);

/** "לא רלוונטי" בראש הכרטיס: סיבה + להחזיר לטיפול */
export function LostBanner({ l }: { l: Lead }) {
  const reopen = useReopen();
  if (!isLost(l) || l.archived_at) return null;
  return (
    <div className="banner lost-banner" role="status">
      <b>לא רלוונטי</b>
      {l.lost_reason ? ` · ${l.lost_reason}` : ""}
      <button className="btn sm" onClick={() => reopen(l)}>
        להחזיר לטיפול
      </button>
    </div>
  );
}

/**
 * 3 השניות הראשונות של כרטיס ליד: מי, מה, מתי, ומה הלאה. מתחת לשם, לפני כל השאר.
 * שורה 1: סטאטוס · מטפל · פנו לפני X · מקור. שורה 2: תאריך / מוזמנים / אזור / לוקיישן / אולם / תיק אירוע.
 * שורה 3: פולואפ (או מחר / 3 ימים / שבוע בלחיצה). שורה 4: 2 השורות האחרונות מהערות השיחה.
 */
export function LeadHero({ l, onFollowup }: { l: Lead; onFollowup(): void }) {
  const { db, updateLead, log, toast } = useStore();
  const [more, setMore] = useState(false);
  const owner = db.members.find((m) => m.id === l.assigned_to)?.name;
  const age = ageDays(l);
  const regions = listOf(l.regions);
  const locs = listOf(l.location_types);
  const guests = l.guests ? `${l.guests}` : (l.guests_text || "").trim();
  const notes = String(l.call_notes || "").trim().split(/\n+/).map((x) => x.trim()).filter(Boolean);
  const open = isOpenLead(l);
  const done = async () => {
    const prev = { next_followup: l.next_followup, followup_note: l.followup_note };
    const patch = { next_followup: undefined, followup_note: undefined };
    const ok = await updateLead(l, patch);
    if (ok === false) return;
    await log(l.id, "note", `✓ פולואפ בוצע${l.followup_note ? `: ${l.followup_note}` : ""}`);
    toast("✓ הפולואפ בוצע", { undo: () => void updateLead({ ...l, ...patch }, prev) });
  };
  const setFu = async (n: number, label: string) => {
    const ok = await updateLead(l, { next_followup: inDays(n) });
    if (ok === false) return;
    await log(l.id, "note", `⏰ פולואפ ${label}`);
    toast(`פולואפ ${label} ✓`);
  };
  return (
    <section className="lead-hero" aria-label="סיכום הליד">
      <div className="lh-row">
        <span className={"tag s-" + l.status}>{handlingOf(l) || "חדש"}</span>
        <ImportantBadge l={l} left />
        {/* ב7: 📞 חיוג + 💬 וואטסאפ (חלון כתיבה → wa.me) */}
        <LeadContactButtons l={l} />
        {/* ב8: ⭐ ידני, גובר על החוק */}
        <StarToggle l={l} />
        <span>{owner ? `👤 ${owner}` : <span className="muted">בלי מטפל</span>}</span>
        <span className="muted">
          פנו {agoText(age)}
          {l.source ? ` · ${l.source}` : ""}
        </span>
      </div>
      {open && <ImportantRule />}
      <div className="lh-row lh-chips">
        {(l.event_date || l.preferred_date) && <span className="chip"><PreferredChip l={l} /></span>}
        {guests && <span className="chip">👥 {guests}</span>}
        {regions.length > 0 && (
          <span className="chip" title={regions.join(" · ")}>
            📍 {regions[0]}
            {regions.length > 1 ? ` +${regions.length - 1}` : ""}
          </span>
        )}
        {locs.length > 0 && <span className="chip" title={locs.join(" · ")}>🏛 {locs[0]}</span>}
        {l.venue_closed && <span className="chip">אולם: {/^כן/.test(l.venue_closed) ? "כבר סגרו" : /^לא/.test(l.venue_closed) ? "לא סגרו" : l.venue_closed}</span>}
        {l.event_file_url && (
          <a className="btn sm" href={l.event_file_url} target="_blank" rel="noopener noreferrer">
            🔗 תיק אירוע
          </a>
        )}
      </div>
      {/* פגישות מהיומן: הבאה, "הפגישה עברה?", והצעות קישור */}
      <LeadMeetings l={l} />
      {open && (
        <div className="lh-row">
          {l.next_followup ? (
            <>
              <button className={"chip fu" + (isOverdue(l.next_followup) ? " late" : "")} onClick={onFollowup} data-testid="hero-fu">
                ⏰ פולואפ {relDay(l.next_followup)}
                {l.followup_note ? ` · ${l.followup_note}` : ""}
              </button>
              {/* בוצע: הפולואפ יורד (עם ביטול). דחה: חלון הפולואפ (מחר / יומיים / שבוע / אחר) */}
              <button className="chip" data-testid="hero-fu-done" onClick={done}>
                ✓ בוצע
              </button>
              <button className="chip" data-testid="hero-fu-snooze" onClick={onFollowup}>
                ↻ דחה
              </button>
            </>
          ) : (
            <>
              <span className="muted">פולואפ:</span>
              <button className="chip" onClick={() => setFu(1, "מחר")}>מחר</button>
              <button className="chip" onClick={() => setFu(3, "בעוד 3 ימים")}>3 ימים</button>
              <button className="chip" onClick={() => setFu(7, "בעוד שבוע")}>שבוע</button>
              <button className="link" onClick={onFollowup}>אחר…</button>
            </>
          )}
        </div>
      )}
      {notes.length > 0 && (
        <div className="lh-notes">
          {(more ? notes : notes.slice(-2)).map((t, i) => (
            <div key={i}>{t}</div>
          ))}
          {notes.length > 2 && (
            <button className="link" onClick={() => setMore(!more)}>
              {more ? "פחות" : `עוד (${notes.length - 2})`}
            </button>
          )}
        </div>
      )}
      {l.sheet_notes?.trim() && (
        <div className="lh-notes" data-testid="lh-sheet-notes" title="מגיליון האירועים הסגורים. פנימי, לא מוצג לזוג">
          <div>
            <span className="muted">📥 מהגיליון:</span> {l.sheet_notes.trim()}
          </div>
        </div>
      )}
    </section>
  );
}
