"use client";
import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import {
  CLIENT_TPL_LIMITS,
  DEFAULT_CLIENT_TASK_TEMPLATE,
  TASK_CATEGORIES,
  TPL_KINDS,
  parseClientTaskTemplate,
  sanitizeClientTaskTemplate,
  type ClientTaskTemplate,
  type ClientTaskTplItem,
  type TaskOwner,
  type TplKind,
} from "@/lib/tasks";

/**
 * הגדרות → תבניות לכל אירוע → "משימות הזוג": מה נטען לזוג כשמתחילים אירוע מתבנית / "טעינת רשימה מוכנה",
 * ומה מוצע להם כ"אולי גם". לפי סוג אירוע. רק מנהל שומר (השרת אוכף: הגדרות = מנהלים בלבד).
 * שינוי חל על רשימות שייטענו מעכשיו; רשימות שהזוג כבר קיבל לא משתנות.
 * נשמר רק מה ששונה מהרשימה שבקוד; כשהכל כמו בקוד נשמר ריק.
 */

const OWNER_LABEL: Record<TaskOwner, string> = { a: "בן/בת זוג א", b: "בן/בת זוג ב", both: "שניהם", none: "לא נקבע" };
type ListKey = "base" | "suggest";
const LIST_LABEL: Record<ListKey, { title: string; hint: string }> = {
  base: { title: "רשימה מוכנה", hint: "נטענת לזוג כשמתחילים את האירוע מתבנית" },
  suggest: { title: "הצעות", hint: "עד 3 מוצגות לזוג בכל פעם, רק אם עוד אין להם משימה בשם הזה" },
};

const whenText = (t: ClientTaskTplItem) =>
  t.days === undefined ? "בלי תאריך" : t.days === 0 ? "ביום האירוע" : t.days > 0 ? `${t.days} ימים לפני` : `${-t.days} ימים אחרי`;

let seq = 0;
const newKey = (kind: TplKind, list: ListKey) => `${kind[0]}${list === "base" ? "t" : "s"}-${Date.now().toString(36)}${(seq++).toString(36)}`;

/** בלי עטיפה (embedded) כשמוטמע כלשונית אצל dev3 */
export function ClientTaskTemplateEditor({ embedded = false }: { embedded?: boolean }) {
  const { db, settings, save, toast, me } = useStore();
  const row = db.settings[0] ?? settings;
  const isAdmin = me?.role === "admin";
  const cur = useMemo(() => parseClientTaskTemplate(row.client_task_template), [row.client_task_template]);
  const [tpl, setTpl] = useState<ClientTaskTemplate>(cur);
  const [kind, setKind] = useState<TplKind>("wedding");
  const [busy, setBusy] = useState(false);

  /** נשמר רק סוג ששונה מהרשימה שבקוד */
  const toStore = (t: ClientTaskTemplate) => {
    const out: Partial<ClientTaskTemplate> = {};
    for (const { id } of TPL_KINDS) if (JSON.stringify(t[id]) !== JSON.stringify(DEFAULT_CLIENT_TASK_TEMPLATE[id])) out[id] = t[id];
    return sanitizeClientTaskTemplate(out);
  };
  const dirty = toStore(tpl) !== toStore(cur);
  const custom = (k: TplKind) => JSON.stringify(tpl[k]) !== JSON.stringify(DEFAULT_CLIENT_TASK_TEMPLATE[k]);
  const emptyTitle = TPL_KINDS.some(({ id }) => [...tpl[id].base, ...tpl[id].suggest].some((t) => !t.title.trim()));

  const setList = (list: ListKey, f: (l: ClientTaskTplItem[]) => ClientTaskTplItem[]) => setTpl((t) => ({ ...t, [kind]: { ...t[kind], [list]: f(t[kind][list]) } }));
  const setAt = (list: ListKey, i: number, p: Partial<ClientTaskTplItem>) => setList(list, (l) => l.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const move = (list: ListKey, i: number, d: -1 | 1) =>
    setList(list, (l) => {
      const j = i + d;
      if (j < 0 || j >= l.length) return l;
      const c = [...l];
      [c[i], c[j]] = [c[j], c[i]];
      return c;
    });

  const doSave = async () => {
    if (!isAdmin || busy) return;
    setBusy(true);
    try {
      await save("settings", { ...row, client_task_template: toStore(tpl) }, row);
      toast("משימות הזוג נשמרו. יחולו על רשימות שייטענו מעכשיו");
    } finally {
      setBusy(false);
    }
  };

  const body = (
    <div className="ctt" data-testid="client-task-template" data-enter-scope>
      <p className="muted">
        מה נטען לזוג ב&quot;משימות שלנו&quot; כשמתחילים אירוע מתבנית, ומה מוצע להם בהמשך. לפי סוג האירוע. רשימות שהזוג כבר קיבל לא משתנות.
      </p>
      <div className="ctt-kinds" role="tablist" aria-label="סוג אירוע">
        {TPL_KINDS.map((k) => (
          <button key={k.id} type="button" role="tab" aria-selected={kind === k.id} className={"btn sm" + (kind === k.id ? " pri" : "")} onClick={() => setKind(k.id)}>
            {k.label}
            {custom(k.id) && <span aria-label="שונה מהרשימה שבקוד"> •</span>}
          </button>
        ))}
      </div>

      {(["base", "suggest"] as ListKey[]).map((list) => {
        const items = tpl[kind][list];
        const max = CLIENT_TPL_LIMITS[list];
        return (
          <div key={list} className="ctt-list" data-list={list}>
            <h3>
              {LIST_LABEL[list].title} <span className="muted">· {items.length}</span>
            </h3>
            <p className="muted">{LIST_LABEL[list].hint}</p>
            {items.map((t, i) => (
              <div key={t.key} className="ctt-row" data-key={t.key}>
                <input
                  className="ctt-title"
                  value={t.title}
                  maxLength={CLIENT_TPL_LIMITS.title}
                  disabled={!isAdmin}
                  onChange={(e) => setAt(list, i, { title: e.target.value })}
                  aria-label="שם המשימה"
                  aria-invalid={!t.title.trim() || undefined}
                />
                <select value={t.owner} disabled={!isAdmin} onChange={(e) => setAt(list, i, { owner: e.target.value as TaskOwner })} aria-label="מי אחראי">
                  {(Object.keys(OWNER_LABEL) as TaskOwner[]).map((o) => (
                    <option key={o} value={o}>
                      {OWNER_LABEL[o]}
                    </option>
                  ))}
                </select>
                <select value={t.category} disabled={!isAdmin} onChange={(e) => setAt(list, i, { category: e.target.value })} aria-label="קטגוריה">
                  {TASK_CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.icon} {c.label}
                    </option>
                  ))}
                </select>
                <select value={t.section} disabled={!isAdmin} onChange={(e) => setAt(list, i, { section: e.target.value === "after" ? "after" : "before" })} aria-label="לפני או אחרי האירוע">
                  <option value="before">לפני האירוע</option>
                  <option value="after">אחרי האירוע</option>
                </select>
                <input
                  className="ctt-days"
                  type="number"
                  min={CLIENT_TPL_LIMITS.daysMin}
                  max={CLIENT_TPL_LIMITS.daysMax}
                  value={t.days ?? ""}
                  disabled={!isAdmin}
                  onChange={(e) => {
                    const v = e.target.value;
                    setAt(list, i, { days: v === "" ? undefined : Math.max(CLIENT_TPL_LIMITS.daysMin, Math.min(CLIENT_TPL_LIMITS.daysMax, Math.round(Number(v)) || 0)) });
                  }}
                  aria-label="ימים לפני האירוע (מינוס = אחרי, ריק = בלי תאריך)"
                  title="ימים לפני האירוע. מינוס = אחרי. ריק = בלי תאריך"
                />
                <span className="muted ctt-when">{whenText(t)}</span>
                {isAdmin && (
                  <span className="ctt-acts">
                    <button type="button" className="btn sm" onClick={() => move(list, i, -1)} disabled={i === 0} aria-label="למעלה">
                      ↑
                    </button>
                    <button type="button" className="btn sm" onClick={() => move(list, i, 1)} disabled={i === items.length - 1} aria-label="למטה">
                      ↓
                    </button>
                    <button type="button" className="btn sm" onClick={() => setList(list, (l) => l.filter((_, j) => j !== i))} aria-label={`מחיקה: ${t.title}`}>
                      🗑
                    </button>
                  </span>
                )}
              </div>
            ))}
            {!items.length && <div className="muted">{list === "base" ? "אין משימות: הזוג יתחיל מרשימה ריקה." : "אין הצעות."}</div>}
            {isAdmin && (
              <button
                type="button"
                className="btn sm ctt-add"
                disabled={items.length >= max}
                onClick={() => setList(list, (l) => [...l, { key: newKey(kind, list), title: "משימה חדשה", owner: "both", category: "other", section: "before", days: 30 }])}
              >
                + {list === "base" ? "משימה" : "הצעה"}
              </button>
            )}
          </div>
        );
      })}

      {isAdmin ? (
        <div className="row ctt-bar">
          <button type="button" className="btn pri" data-enter-primary disabled={!dirty || emptyTitle || busy} onClick={doSave}>
            שמירה
          </button>
          <button type="button" className="btn" disabled={!dirty} onClick={() => setTpl(cur)}>
            ביטול
          </button>
          <button type="button" className="btn" disabled={!custom(kind)} onClick={() => setTpl((t) => ({ ...t, [kind]: DEFAULT_CLIENT_TASK_TEMPLATE[kind] }))}>
            חזרה לרשימה הקבועה ({TPL_KINDS.find((k) => k.id === kind)?.label})
          </button>
          {emptyTitle && <span className="muted">יש משימה בלי שם</span>}
        </div>
      ) : (
        <p className="muted">רק מנהלים יכולים לשנות את התבנית.</p>
      )}
    </div>
  );

  if (embedded) return body;
  return (
    <div className="card" style={{ marginBottom: 20 }}>
      <h2>✅ משימות הזוג</h2>
      {body}
    </div>
  );
}
