"use client";
import { useState } from "react";
import { useStore } from "@/lib/store";
import { CHECKS } from "@/lib/events";
import { DEFAULT_TASK_TEMPLATE, MAX_TEMPLATE_ITEMS, WHO_LABEL, checkKey, newTemplateId, parseTaskTemplate, sanitizeTaskTemplate, whenLabel, type TaskTemplateItem } from "@/lib/taskTemplate";

/**
 * הגדרות → משימות לכל אירוע: מה נוצר אוטומטית כשליד עובר ל"אירוע נסגר".
 * שינוי כאן חל רק על אירועים שייסגרו מעכשיו (משימות שכבר נוצרו לא משתנות).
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
  const chkLabel = (t: TaskTemplateItem) => {
    const k = checkKey(t);
    return k ? CHECKS.find((c) => c.id === k)?.label : undefined;
  };
  const counts = { couple: cur.filter((t) => t.who === "couple").length, production: cur.filter((t) => t.who !== "couple").length };
  return (
    <div className="card" style={{ marginBottom: 20 }} data-enter-scope>
      <h2>🔁 משימות לכל אירוע</h2>
      <p className="muted" style={{ fontSize: 13.5 }}>
        כשליד עובר ל&quot;אירוע נסגר&quot; נוצרות לו המשימות האלה. &quot;לפני החתונה&quot; זזות עם תאריך החתונה (חוץ ממשימה שתאריך היעד שלה שונה ביד); &quot;אחרי הסגירה&quot; נקבעות מיום הסגירה.
        משימות <b>זוג</b> מופיעות בכרטיס האירוע (ההפקה עוקבת) ולא ביומן; משימות <b>הפקה</b> גם ביומן.
      </p>
      <p className="muted" style={{ fontSize: 13.5, fontWeight: 600 }}>שינוי בתבנית חל רק על אירועים שייסגרו מעכשיו. משימות שכבר נוצרו לא משתנות.</p>
      {!open ? (
        <>
          <div className="muted" style={{ fontSize: 13 }}>
            {cur.length} משימות · {counts.couple} של הזוג · {counts.production} של ההפקה
          </div>
          <ul style={{ margin: "6px 0 10px", paddingInlineStart: 18, fontSize: 14 }}>
            {cur.map((t) => (
              <li key={t.id}>
                {t.label} · <span className="muted">{whenLabel(t)} · {WHO_LABEL[t.who]}</span>
                {chkLabel(t) && <span className="tag t-gray" style={{ marginInlineStart: 6 }} title="מסונכרן עם הצ'קליסט של ההכנה">✓ {chkLabel(t)}</span>}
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
          {list.map((t, i) => {
            const close = t.anchor === "close";
            return (
              <div key={t.id} className="row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center", borderBottom: "1px solid var(--line)", padding: "6px 0" }}>
                <input value={t.label} onChange={(e) => setAt(i, { label: e.target.value })} aria-label="שם המשימה" style={{ flex: "2 1 200px", minWidth: 0 }} />
                <select
                  value={close ? "close" : "event"}
                  onChange={(e) => setAt(i, e.target.value === "close" ? { anchor: "close", days: Math.max(0, t.days_before ?? 0), days_before: undefined } : { anchor: undefined, days: undefined, days_before: t.days ?? 30 })}
                  aria-label="ממתי סופרים"
                >
                  <option value="event">לפני החתונה</option>
                  <option value="close">אחרי הסגירה</option>
                </select>
                <input
                  type="number"
                  min={close ? 0 : -365}
                  value={close ? (t.days ?? 0) : (t.days_before ?? 0)}
                  onChange={(e) => setAt(i, close ? { days: Number(e.target.value) || 0 } : { days_before: Number(e.target.value) || 0 })}
                  aria-label={close ? "ימים אחרי הסגירה" : "ימים לפני החתונה (מינוס = אחרי)"}
                  title={close ? "ימים אחרי הסגירה (0 = מיד)" : "ימים לפני החתונה. מינוס = אחרי"}
                  style={{ width: 70 }}
                />
                <span className="muted" style={{ fontSize: 12.5, minWidth: 96 }}>{whenLabel(t)}</span>
                <select value={t.who} onChange={(e) => setAt(i, { who: e.target.value === "couple" ? "couple" : "production" })} aria-label="מי עושה">
                  <option value="production">הפקה</option>
                  <option value="couple">זוג</option>
                </select>
                <select value={t.owner ?? ""} onChange={(e) => setAt(i, { owner: e.target.value || undefined })} aria-label="אחראי" style={{ flex: "1 1 100px", minWidth: 0 }}>
                  <option value="">בלי אחראי</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <input value={t.note ?? ""} onChange={(e) => setAt(i, { note: e.target.value || undefined })} placeholder="הערה" aria-label="הערה" style={{ flex: "2 1 140px", minWidth: 0 }} />
                {chkLabel(t) && <span className="tag t-gray" title="מסונכרן עם הצ'קליסט של ההכנה">✓ {chkLabel(t)}</span>}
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
            );
          })}
          <div className="row" style={{ marginTop: 10, gap: 8, flexWrap: "wrap" }}>
            <button className="btn" disabled={list.length >= MAX_TEMPLATE_ITEMS} onClick={() => setList((l) => [...l, { id: newTemplateId(), label: "משימה חדשה", days_before: 30, who: "production" }])}>
              + משימה
            </button>
            <button
              className="btn pri"
              data-enter-primary
              disabled={!dirty || list.some((t) => !t.label.trim())}
              onClick={async () => {
                await save("settings", { ...row, task_template: sanitizeTaskTemplate(list) }, row);
                toast("משימות האירוע נשמרו. יחולו על אירועים שייסגרו מעכשיו");
                setOpen(false);
              }}
            >
              שמירה
            </button>
            <button className="btn" onClick={() => setOpen(false)}>
              ביטול
            </button>
            <button className="btn" onClick={() => setList(DEFAULT_TASK_TEMPLATE)}>
              הגאנט הקבוע של רבר
            </button>
          </div>
        </>
      )}
    </div>
  );
}
