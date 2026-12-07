"use client";
import { useState } from "react";
import { useStore } from "@/lib/store";
import { DEFAULT_TASK_TEMPLATE, MAX_TEMPLATE_ITEMS, daysLabel, newTemplateId, parseTaskTemplate, sanitizeTaskTemplate, type TaskTemplateItem } from "@/lib/taskTemplate";

/**
 * הגדרות → משימות לכל אירוע: מה נוצר אוטומטית כשליד עובר ל"אירוע נסגר".
 * שינוי כאן חל על אירועים שייסגרו מעכשיו (אירועים שכבר נסגרו לא משתנים).
 */
export function TaskTemplateSettings() {
  const { db, settings, save, toast } = useStore();
  const row = db.settings[0] ?? settings;
  const cur = parseTaskTemplate(row.task_template);
  const [list, setList] = useState<TaskTemplateItem[]>(cur);
  const [open, setOpen] = useState(false);
  const members = db.members.filter((m) => m.active !== false);
  const dirty = sanitizeTaskTemplate(list) !== JSON.stringify(cur);
  const setAt = (i: number, p: Partial<TaskTemplateItem>) => setList((l) => l.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const move = (i: number, d: -1 | 1) =>
    setList((l) => {
      const j = i + d;
      if (j < 0 || j >= l.length) return l;
      const c = [...l];
      [c[i], c[j]] = [c[j], c[i]];
      return c;
    });
  return (
    <div className="card" style={{ marginBottom: 20 }}>
      <h2>🔁 משימות לכל אירוע</h2>
      <p className="muted" style={{ fontSize: 13.5 }}>
        כשליד עובר ל&quot;אירוע נסגר&quot; נוצרות לו המשימות האלה, עם תאריך יעד לפי תאריך החתונה. כשהתאריך זז, המשימות הפתוחות זזות איתו (חוץ ממשימה שתאריך היעד שלה שונה ביד).
        פריטים עם ✓ הם פריטי הצ&apos;קליסט של ההכנה: סימון בוצע במשימה מסמן גם בצ&apos;קליסט, ולהפך.
      </p>
      {!open ? (
        <>
          <ul style={{ margin: "6px 0 10px", paddingInlineStart: 18, fontSize: 14 }}>
            {cur.map((t) => (
              <li key={t.id}>
                {t.id.startsWith("chk:") ? "✓ " : ""}
                {t.label} · <span className="muted">{daysLabel(t.days_before)}</span>
              </li>
            ))}
            {!cur.length && <li className="muted">אין משימות. אירועים חדשים לא יקבלו משימות.</li>}
          </ul>
          <button className="btn" onClick={() => (setList(cur), setOpen(true))}>
            ✏️ עריכה
          </button>
        </>
      ) : (
        <>
          {list.map((t, i) => (
            <div key={t.id} className="row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center", borderBottom: "1px solid var(--line)", padding: "6px 0" }}>
              <span style={{ width: 18 }}>{t.id.startsWith("chk:") ? "✓" : ""}</span>
              <input value={t.label} onChange={(e) => setAt(i, { label: e.target.value })} aria-label="שם המשימה" style={{ flex: "2 1 180px", minWidth: 0 }} />
              <input
                type="number"
                value={t.days_before}
                onChange={(e) => setAt(i, { days_before: Number(e.target.value) || 0 })}
                aria-label="ימים לפני האירוע (מינוס = אחרי)"
                title="ימים לפני האירוע. מינוס = אחרי"
                style={{ width: 76 }}
              />
              <span className="muted" style={{ fontSize: 12.5, minWidth: 82 }}>{daysLabel(t.days_before)}</span>
              <select value={t.owner ?? ""} onChange={(e) => setAt(i, { owner: e.target.value || undefined })} aria-label="אחראי" style={{ flex: "1 1 100px", minWidth: 0 }}>
                <option value="">בלי אחראי</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              <input value={t.note ?? ""} onChange={(e) => setAt(i, { note: e.target.value || undefined })} placeholder="הערה" aria-label="הערה" style={{ flex: "2 1 140px", minWidth: 0 }} />
              <button className="btn sm" onClick={() => move(i, -1)} disabled={i === 0} aria-label="למעלה">
                ↑
              </button>
              <button className="btn sm" onClick={() => move(i, 1)} disabled={i === list.length - 1} aria-label="למטה">
                ↓
              </button>
              <button className="btn sm" onClick={() => setList((l) => l.filter((_, j) => j !== i))} aria-label="מחיקה">
                🗑
              </button>
            </div>
          ))}
          <div className="row" style={{ marginTop: 10, gap: 8, flexWrap: "wrap" }}>
            <button className="btn" disabled={list.length >= MAX_TEMPLATE_ITEMS} onClick={() => setList((l) => [...l, { id: newTemplateId(), label: "משימה חדשה", days_before: 30 }])}>
              + משימה
            </button>
            <button
              className="btn pri"
              disabled={!dirty || list.some((t) => !t.label.trim())}
              onClick={async () => {
                await save("settings", { ...row, task_template: sanitizeTaskTemplate(list) }, row);
                toast("משימות האירוע נשמרו");
                setOpen(false);
              }}
            >
              שמירה
            </button>
            <button className="btn" onClick={() => setOpen(false)}>
              ביטול
            </button>
            <button className="btn" onClick={() => setList(DEFAULT_TASK_TEMPLATE)}>
              ברירת המחדל
            </button>
          </div>
        </>
      )}
    </div>
  );
}
