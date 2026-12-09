"use client";
import { useStore } from "@/lib/store";
import type { CalendarItem, Lead } from "@/lib/types";
import { handlingOf, statusFromHandling } from "@/lib/leadSheet";
import { endOf } from "@/lib/agenda";
import { DAYS, time } from "@/lib/format";
import { LINK_CATS, nameSuggestions } from "../../supabase/functions/_shared/meetingLink";

const LETTERS = ["א", "ב", "ג", "ד", "ה", "ו", "ש"];
/** "יום ג׳ 18:00" (שבת: "שבת 18:00"); לא השבוע: עם תאריך */
export function meetingWhen(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const day = d.getDay() === 6 ? "שבת" : `יום ${LETTERS[d.getDay()]}׳`;
  const days = Math.round((new Date(d.toDateString()).getTime() - new Date(now.toDateString()).getTime()) / 86400000);
  const date = days === 0 ? "היום" : days === 1 ? "מחר" : days > 1 && days < 7 ? day : `${day} ${d.getDate()}.${d.getMonth() + 1}`;
  return `${date} ${time(iso)}`;
}

const isMeeting = (c: CalendarItem) => !c.all_day && (c.kind === "meeting" || LINK_CATS.includes(String(c.cat ?? "")));
/** הפגישה הבאה שמקושרת לליד */
export function nextMeeting(l: Pick<Lead, "id">, items: CalendarItem[], now = new Date()) {
  return items.filter((c) => c.lead_id === l.id && isMeeting(c) && +endOf({ start: c.start, end: c.ends_at }) > +now).sort((a, b) => +new Date(a.start) - +new Date(b.start))[0];
}
/** הפגישה האחרונה שעברה (ב-14 הימים האחרונים) */
export function lastPassedMeeting(l: Pick<Lead, "id">, items: CalendarItem[], now = new Date()) {
  return items
    .filter((c) => c.lead_id === l.id && isMeeting(c) && +endOf({ start: c.start, end: c.ends_at }) <= +now && +now - +new Date(c.start) < 14 * 86400000)
    .sort((a, b) => +new Date(b.start) - +new Date(a.start))[0];
}

/**
 * פגישות של הליד בכרטיס (רק במערכת, לא נכתב לגוגל):
 * - הפגישה הבאה: "📅 פגישה: יום ג׳ 18:00"
 * - פגישה שעברה ומצב הטיפול עדיין "נקבעה פגישה": "הפגישה עברה: בוצעה / לא הגיעו?" (לחיצה אחת, עם ביטול)
 * - פגישות מהיומן שכל המילים בשם הזוג בכותרת שלהן: "לקשר ל-…?" (הצעה; טלפון מקשר לבד בסנכרון)
 */
export function LeadMeetings({ l }: { l: Lead }) {
  const { db, updateLead, log, toast, calLink } = useStore();
  const now = new Date();
  const next = nextMeeting(l, db.calendar_items, now);
  const passed = handlingOf(l) === "נקבעה פגישה" && !next ? lastPassedMeeting(l, db.calendar_items, now) : undefined;
  const from = +now - 30 * 86400000,
    to = +now + 120 * 86400000;
  const sugg = calLink
    ? db.calendar_items.filter((c) => !c.lead_id && +new Date(c.start) >= from && +new Date(c.start) <= to && nameSuggestions(c, [l]).length === 1).slice(0, 3)
    : [];
  if (!next && !passed && !sugg.length) return null;
  const setHandling = async (h: string) => {
    const prev = { handling_status: l.handling_status, status: l.status };
    const patch = { handling_status: h, status: statusFromHandling(h) };
    const ok = await updateLead(l, patch);
    if (ok === false) return;
    await log(l.id, "status", `מצב טיפול: "${h}"`);
    toast(`נשמר: ${h}`, { undo: () => void updateLead({ ...l, ...patch }, prev) });
  };
  return (
    <div className="lh-row lh-meet" data-testid="lead-meetings">
      {next && (
        <span className="chip" data-testid="next-meeting">
          📅 פגישה: {meetingWhen(next.start, now)}
        </span>
      )}
      {passed && (
        <span className="lh-passed" data-testid="meeting-passed">
          <span>הפגישה עברה:</span>
          <button className="chip" onClick={() => setHandling("בוצעה פגישה")}>
            ✓ בוצעה
          </button>
          <button className="chip" onClick={() => setHandling("נקבע פגישה ולא הגיע")}>
            לא הגיעו?
          </button>
        </span>
      )}
      {sugg.map((c) => (
        <button
          key={c.id}
          className="chip"
          data-testid="link-suggest"
          onClick={async () => {
            await calLink!(c.id, l.id);
            toast(`הפגישה קושרה ✓`, { undo: () => void calLink!(c.id, null, l.id) });
          }}
        >
          🔗 לקשר את &quot;{c.title}&quot; ({meetingWhen(c.start, now)})?
        </button>
      ))}
    </div>
  );
}
