"use client";
import { useState } from "react";
import { askConfirm } from "@/lib/confirm";
import { useStore } from "@/lib/store";
import type { Lead } from "@/lib/types";
import { H_LOST, H_WON, leadStatuses } from "@/lib/leadSheet";
import type { BulkItem } from "@/lib/leadBulk";
import type { UndoState } from "./FollowPlanner";

/** פולואפ בעוד n ימים, 10:00 מקומי */
const inDays = (n: number) => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 10, 0, 0).toISOString();
};

/**
 * פס פעולות לבחירה ברשימת הלידים (דביק בתחתית): שייך ל… · מצב טיפול… · פולואפ +1/+3/+7 · לא רלוונטי · ארכיון.
 * כל פעולה: אישור עם המספר → בקשה אחת לשרת (leads_bulk) → שורה בהיסטוריה לכל ליד → "↺ ביטול"
 */
export function LeadBulkBar({ selected, total, onAll, onClear, onDone }: { selected: Lead[]; total: number; onAll(): void; onClear(): void; onDone(u: UndoState): void }) {
  const { db, leadsBulk, can, settings, toast } = useStore();
  const [busy, setBusy] = useState(false);
  const n = selected.length;
  if (!n || !leadsBulk) return null;
  const run = async (what: string, set: BulkItem["set"] | ((l: Lead) => BulkItem["set"]), note: string) => {
    if (!(await askConfirm({ title: `${what} ל-${n} לידים?`, body: "שורה בהיסטוריה לכל ליד. אפשר לבטל מיד אחרי.", verb: what.replace(/^"|"$/g, "") }))) return;
    setBusy(true);
    try {
      const r = await leadsBulk(selected.map((l) => ({ id: l.id, set: typeof set === "function" ? set(l) : set })), note);
      onDone({ label: `${what}: ${r.changed} לידים`, prev: r.prev });
      onClear();
    } catch (e) {
      toast((e as Error).message);
    }
    setBusy(false);
  };
  const statuses = leadStatuses(settings).filter((s) => s !== H_WON && s !== H_LOST);
  return (
    <div className="bulk-bar" role="toolbar" aria-label="פעולות על הלידים שנבחרו">
      <b>
        <bdi>{n.toLocaleString("he-IL")}</bdi> נבחרו
      </b>
      {n < total && (
        <button className="link" onClick={onAll}>
          לבחור את כל <bdi>{total.toLocaleString("he-IL")}</bdi>
        </button>
      )}
      <select
        className="fl"
        aria-label="שייך ל…"
        disabled={busy}
        value=""
        onChange={(e) => {
          const id = e.target.value;
          const name = db.members.find((m) => m.id === id)?.name ?? "בלי מטפל";
          if (e.target.value) run(`שיוך ל${name}`, { assigned_to: id === "-" ? "" : id }, `👥 שויך ל${name} (פעולה על כמה לידים)`);
        }}
      >
        <option value="">שייך ל…</option>
        {db.members
          .filter((m) => m.active !== false)
          .map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        <option value="-">בלי מטפל</option>
      </select>
      <select
        className="fl"
        aria-label="מצב טיפול…"
        disabled={busy}
        value=""
        onChange={(e) => {
          const v = e.target.value;
          if (v) run(`מצב טיפול "${v === "-" ? "בלי מצב טיפול" : v}"`, { handling_status: v === "-" ? "" : v }, `מצב טיפול → "${v === "-" ? "בלי מצב טיפול" : v}" (פעולה על כמה לידים)`);
        }}
      >
        <option value="">מצב טיפול…</option>
        <option value="-">בלי מצב טיפול</option>
        {statuses.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
      <span className="seg" role="group" aria-label="פולואפ">
        {[1, 3, 7].map((d) => (
          <button key={d} disabled={busy} onClick={() => run(`פולואפ בעוד ${d === 1 ? "יום" : d + " ימים"}`, { next_followup: inDays(d) }, `⏰ פולואפ בעוד ${d === 1 ? "יום" : d + " ימים"} (פעולה על כמה לידים)`)}>
            פולואפ +{d}
          </button>
        ))}
      </span>
      <button
        className="btn sm"
        disabled={busy}
        onClick={() => {
          const reason = prompt(`למה ${n} הלידים לא רלוונטיים? (לא חובה)`, "");
          if (reason === null) return;
          run(`"לא רלוונטי"`, (l) => ({ handling_status: H_LOST, lost_reason: reason.trim() || l.lost_reason || "" }), `סומן "לא רלוונטי"${reason.trim() ? `: ${reason.trim()}` : ""} (פעולה על כמה לידים)`);
        }}
      >
        לא רלוונטי
      </button>
      {can("delete") && (
        <button className="btn sm" disabled={busy} onClick={() => run("העברה לארכיון", { archived_at: new Date().toISOString() }, "הועבר לארכיון")}>
          🗄️ ארכיון
        </button>
      )}
      <button className="ib" aria-label="ביטול הבחירה" onClick={onClear}>
        ✕
      </button>
    </div>
  );
}
