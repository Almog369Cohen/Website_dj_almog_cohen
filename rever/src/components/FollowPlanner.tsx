"use client";
import { useMemo, useState } from "react";
import { askConfirm } from "@/lib/confirm";
import { useStore } from "@/lib/store";
import { Modal } from "./ui";
import { dayKey, isDormant, nextWorkdays, planFollowups, SPREAD_DAYS } from "@/lib/followPlan";
import { BULK_BATCH, chunks, type BulkItem } from "@/lib/leadBulk";
import { H_LOST } from "@/lib/leadSheet";

/** פעולה שאפשר לבטל: פס בתחתית עם "↺ ביטול" (הערכים הקודמים מהשרת) */
export interface UndoState { label: string; prev: BulkItem[] }
export function UndoBar({ undo, onClose }: { undo: UndoState | null; onClose(): void }) {
  const { leadsBulk, toast } = useStore();
  const [busy, setBusy] = useState(false);
  if (!undo) return null;
  return (
    <div className="undo-bar" role="status">
      <span>{undo.label}</span>
      {leadsBulk && undo.prev.length > 0 && (
        <button
          className="btn sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              // בקבוצות (עד 1,000 לידים בפעולה אחת; לשרת עד 200 בכל בקשה)
              let changed = 0;
              for (const part of chunks(undo.prev, BULK_BATCH)) changed += (await leadsBulk(part, "↺ בוטל (פעולה על כמה לידים)")).changed;
              toast(`בוטל ✓ ${changed} לידים חזרו למה שהיה`);
              onClose();
            } catch (e) {
              toast((e as Error).message);
            }
            setBusy(false);
          }}
        >
          ↺ ביטול
        </button>
      )}
      <button className="ib" aria-label="סגירה" onClick={onClose}>
        ✕
      </button>
    </div>
  );
}

const DOW = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];
const short = (d: Date) => `${DOW[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}`;

/** "🗓 תכנון פולואפ" (מנהל): תצוגה מקדימה למטפל ליום → אישור → ביטול. רק במערכת, לא בגוגל */
export function FollowPlanner({ onClose, onDone }: { onClose(): void; onDone(u: UndoState): void }) {
  const { db, leadsBulk, toast } = useStore();
  const now = useMemo(() => new Date(), []);
  const plan = useMemo(() => planFollowups(db.leads, now), [db.leads, now]);
  const [busy, setBusy] = useState(false);
  const nameOf = (id: string) => (id ? db.members.find((m) => m.id === id)?.name ?? "?" : "בלי מטפל");
  const days = useMemo(() => {
    const keys = new Set(plan.items.map((i) => dayKey(new Date(i.at))));
    return [...new Set([...nextWorkdays(now, SPREAD_DAYS + 2).map(dayKey), ...keys])].filter((k) => keys.has(k)).sort();
  }, [plan, now]);
  const owners = Object.keys(plan.byOwnerDay).sort((a, b) => nameOf(a).localeCompare(nameOf(b), "he"));
  const dormant = useMemo(() => db.leads.filter((l) => isDormant(l, now)), [db.leads, now]);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <Modal title="🗓 תכנון פולואפ" onClose={onClose}>
      <p className="muted" style={{ fontSize: 13.5, marginBottom: 8 }}>
        לכל ליד פתוח בלי פולואפ: פנו ב-30 הימים האחרונים → מחר 10:00 · נקבעה פגישה → בעוד יומיים · השאר → מפוזר על 10 ימי העבודה הבאים, עד 10 לכל מטפל ביום. נשמר רק במערכת (לא בגוגל), ואפשר לבטל.
      </p>
      {plan.items.length === 0 ? (
        <div className="empty">אין לידים פתוחים בלי פולואפ ✓</div>
      ) : (
        <div className="fp-scroll">
          <table className="fp-table">
            <thead>
              <tr>
                <th>מטפל</th>
                {days.map((k) => (
                  <th key={k}>{short(new Date(k + "T12:00:00"))}</th>
                ))}
                <th>סה״כ</th>
              </tr>
            </thead>
            <tbody>
              {owners.map((o) => (
                <tr key={o}>
                  <th>{nameOf(o)}</th>
                  {days.map((k) => (
                    <td key={k}>{plan.byOwnerDay[o][k] ?? ""}</td>
                  ))}
                  <td>
                    <b>{Object.values(plan.byOwnerDay[o]).reduce((a, b) => a + b, 0)}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {plan.overflow > 0 && <div className="banner warn" style={{ marginTop: 8 }}>{plan.overflow} לידים לא נכנסו (כבר 10 ביום לאותו מטפל בכל 10 הימים). אפשר להריץ שוב בעוד כמה ימים.</div>}
      {dormant.length > 0 && (
        <div className="banner" style={{ marginTop: 8 }}>
          💤 {dormant.length} לידים רדומים (חדש / שיחה, פנו לפני יותר מ-120 יום) לא נכנסים לתכנון.{" "}
          {leadsBulk && (
            <button
              className="link"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  if (!(await askConfirm({ title: `לסמן ${dormant.length} לידים רדומים כ"לא רלוונטי"?`, body: "אפשר לבטל מיד אחרי, וכל ליד אפשר להחזיר לטיפול.", verb: "לא רלוונטי" }))) return;
                  const r = await leadsBulk(dormant.map((l) => ({ id: l.id, set: { handling_status: H_LOST, lost_reason: l.lost_reason || "רדום: אין מענה מעל 120 יום" } })), "💤 סומן לא רלוונטי (רדום מעל 120 יום)");
                  onDone({ label: `${r.changed} לידים רדומים סומנו "לא רלוונטי"`, prev: r.prev });
                  onClose();
                })
              }
            >
              לסמן את כולם &quot;לא רלוונטי&quot;
            </button>
          )}
        </div>
      )}
      <div className="mfoot">
        {leadsBulk ? (
          <button
            className="btn pri"
            disabled={busy || !plan.items.length}
            onClick={() =>
              run(async () => {
                if (!(await askConfirm({ title: `לקבוע פולואפ ל-${plan.items.length} לידים?`, body: "רק במערכת (לא בגוגל). אפשר לבטל מיד אחרי.", verb: "קביעה", danger: false }))) return;
                // בקשה לכל יום (שורה בהיסטוריה עם היום של הליד)
                const byDay = new Map<string, BulkItem[]>();
                for (const i of plan.items) {
                  const k = dayKey(new Date(i.at));
                  byDay.set(k, [...(byDay.get(k) ?? []), { id: i.id, set: { next_followup: i.at } }]);
                }
                const prev: BulkItem[] = [];
                let changed = 0;
                for (const [k, items] of byDay) {
                  const r = await leadsBulk(items, `🗓 פולואפ תוכנן ל-${short(new Date(k + "T12:00:00"))} 10:00`);
                  changed += r.changed;
                  prev.push(...r.prev);
                }
                onDone({ label: `🗓 נקבע פולואפ ל-${changed} לידים`, prev });
                onClose();
              })
            }
          >
            {busy ? "קובע…" : `קביעת פולואפ ל-${plan.items.length} לידים`}
          </button>
        ) : (
          <span className="muted">לא זמין במצב הזה</span>
        )}
        <button className="btn" onClick={onClose}>
          סגירה
        </button>
      </div>
    </Modal>
  );
}
