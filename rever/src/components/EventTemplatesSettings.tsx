"use client";
import { useState } from "react";
import { useStore } from "@/lib/store";
import { CHECKS } from "@/lib/events";
import {
  BUILTIN_CHECK_IDS,
  TPL_LIMITS,
  newTplId,
  parseBundles,
  parseCheckTemplate,
  parseClientTaskTemplate,
  sanitizeBundles,
  sanitizeCheckTemplate,
  sanitizeClientTaskTemplate,
  type Bundle,
  type BundleKind,
  type CheckTplItem,
  type CoupleTplItem,
} from "@/lib/eventTemplates";
import { TaskTemplateSettings } from "./TaskTemplate";
import { KIND_LABEL, confirmDeleteBundle } from "./EventTemplates";

type Tab = BundleKind;
const TABS: { id: Tab; label: string }[] = [
  { id: "check", label: "✅ צ'קליסט" },
  { id: "couple", label: "📝 משימות הזוג" },
  { id: "team", label: "📋 משימות צוות" },
];

/** הגדרות → "📋 תבניות לכל אירוע" (מנהל): צ'קליסט, משימות הזוג ומשימות צוות, ובכל אחת גם המקבצים */
export function EventTemplatesSettings() {
  const { me } = useStore();
  const [tab, setTab] = useState<Tab>("check");
  if (me?.role !== "admin") return null;
  return (
    <div className="card" style={{ marginBottom: 20 }} data-testid="event-templates">
      <h2>📋 תבניות לכל אירוע</h2>
      <p className="muted" style={{ fontSize: 13.5 }}>
        מה כל אירוע חדש מקבל, ומקבצים שאפשר להוסיף לאירוע בלחיצה. שינוי כאן לא משנה אירועים קיימים (בכרטיס האירוע: &quot;📋 להחיל את התבנית&quot;).
      </p>
      <div className="seg tpl-tabs" role="tablist" aria-label="סוג התבנית" style={{ marginBottom: 12 }}>
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? "on" : ""} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === "check" && <CheckTemplateEditor />}
      {tab === "couple" && <CoupleTemplateEditor />}
      {tab === "team" && <TaskTemplateSettings />}
      <BundlesEditor kind={tab} />
    </div>
  );
}

/* ───────── צ'קליסט ───────── */
function CheckTemplateEditor() {
  const { db, settings, save, toast } = useStore();
  const s = db.settings[0] ?? settings;
  const init = () => {
    const t = parseCheckTemplate(s.check_template);
    const have = new Set(t.items.map((i) => i.id));
    return [...t.items, ...BUILTIN_CHECK_IDS.filter((id) => !have.has(id)).map((id) => ({ id }))] as CheckTplItem[];
  };
  const [list, setList] = useState<CheckTplItem[]>(init);
  const [nw, setNw] = useState("");
  const [sec, setSec] = useState<"before" | "after">("before");
  const set = (i: number, p: Partial<CheckTplItem>) => setList((l) => l.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const move = (i: number, d: -1 | 1) =>
    setList((l) => {
      const j = i + d;
      if (j < 0 || j >= l.length) return l;
      const c = [...l];
      [c[i], c[j]] = [c[j], c[i]];
      return c;
    });
  const out = sanitizeCheckTemplate({ items: list });
  const dirty = out !== (s.check_template ?? "");
  return (
    <div data-testid="tpl-check">
      <p className="muted" style={{ fontSize: 13 }}>הפריטים הקבועים: שם אחר, הסתרה (לא מוצג ולא נספר במוכנות) וסדר. פריטים נוספים: כל אירוע חדש מקבל אותם. בלי שינוי = כמו היום.</p>
      <ol className="tpl-list">
        {list.map((it, i) => {
          const builtin = (BUILTIN_CHECK_IDS as readonly string[]).includes(it.id);
          const def = CHECKS.find((c) => c.id === it.id)?.label ?? "";
          return (
            <li key={it.id} className={"tpl-row" + (it.hidden ? " off" : "")}>
              <input aria-label={builtin ? `שם לפריט: ${def}` : "שם הפריט"} maxLength={TPL_LIMITS.label} value={it.label ?? ""} placeholder={def} onChange={(e) => set(i, { label: e.target.value })} />
              {builtin ? (
                <label className="tpl-chk">
                  <span className="switch">
                    <input type="checkbox" checked={!it.hidden} onChange={(e) => set(i, { hidden: !e.target.checked || undefined })} aria-label={`מוצג: ${def}`} />
                    <span />
                  </span>
                  מוצג
                </label>
              ) : (
                <select aria-label={`מתי: ${it.label}`} value={it.section ?? "before"} onChange={(e) => set(i, { section: e.target.value === "after" ? "after" : undefined })}>
                  <option value="before">לפני האירוע</option>
                  <option value="after">אחרי האירוע</option>
                </select>
              )}
              <span className="tpl-move">
                <button type="button" className="ib sm" aria-label="למעלה" onClick={() => move(i, -1)} disabled={i === 0}>
                  ↑
                </button>
                <button type="button" className="ib sm" aria-label="למטה" onClick={() => move(i, 1)} disabled={i === list.length - 1}>
                  ↓
                </button>
                {!builtin && (
                  <button type="button" className="ib sm rm" aria-label={`מחיקה: ${it.label}`} onClick={() => setList((l) => l.filter((_, j) => j !== i))}>
                    ✕
                  </button>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        <input aria-label="פריט נוסף לצ'קליסט" placeholder="פריט נוסף (למשל: הזמנת גנרטור)" maxLength={TPL_LIMITS.label} value={nw} onChange={(e) => setNw(e.target.value)} style={{ flex: "1 1 220px" }} />
        <select aria-label="מתי" value={sec} onChange={(e) => setSec(e.target.value as "before" | "after")}>
          <option value="before">לפני האירוע</option>
          <option value="after">אחרי האירוע</option>
        </select>
        <button className="btn" disabled={!nw.trim() || list.length >= TPL_LIMITS.checkItems} onClick={() => (setList((l) => [...l, { id: newTplId("t"), label: nw.trim(), ...(sec === "after" ? { section: "after" as const } : {}) }]), setNw(""))}>
          + הוספה
        </button>
      </div>
      <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: "wrap" }}>
        <button className="btn pri" disabled={!dirty} onClick={async () => (await save("settings", { ...s, check_template: out }, s), toast("תבנית הצ'קליסט נשמרה"))}>
          שמירה
        </button>
        <button className="btn" disabled={!s.check_template} onClick={async () => (await save("settings", { ...s, check_template: "" }, s), setList(BUILTIN_CHECK_IDS.map((id) => ({ id }))), toast("חזרה לברירת המחדל"))}>
          חזרה לברירת המחדל
        </button>
      </div>
    </div>
  );
}

/* ───────── משימות הזוג (dev1 יחליף ב-ClientTaskTemplateEditor) ───────── */
function CoupleTemplateEditor() {
  const { db, settings, save, toast } = useStore();
  const s = db.settings[0] ?? settings;
  const [list, setList] = useState<CoupleTplItem[]>(() => parseClientTaskTemplate(s.client_task_template));
  const [nw, setNw] = useState("");
  const out = sanitizeClientTaskTemplate(list);
  const dirty = out !== (s.client_task_template ?? "");
  const set = (i: number, p: Partial<CoupleTplItem>) => setList((l) => l.map((x, j) => (j === i ? { ...x, ...p } : x)));
  return (
    <div data-testid="tpl-couple">
      <p className="muted" style={{ fontSize: 13 }}>מה הזוג מקבל באירוע חדש. ריק = הרשימה המוכנה של היום (לפי סוג האירוע). משימות הזוג מוצגות לזוג, ואין בהן מחירים או הערות פנימיות.</p>
      {!list.length && <p className="muted" style={{ fontSize: 13 }}>אין תבנית: אירוע חדש מקבל את הרשימה המוכנה.</p>}
      <ol className="tpl-list">
        {list.map((it, i) => (
          <li key={i} className="tpl-row">
            <input aria-label="משימה לזוג" maxLength={TPL_LIMITS.label} value={it.title} onChange={(e) => set(i, { title: e.target.value })} />
            <input aria-label={`ימים לפני האירוע: ${it.title}`} type="number" min={-365} max={730} style={{ width: 90 }} value={it.days ?? ""} placeholder="ימים לפני" onChange={(e) => set(i, { days: e.target.value === "" ? undefined : Number(e.target.value) })} />
            <button type="button" className="ib sm rm" aria-label={`מחיקה: ${it.title}`} onClick={() => setList((l) => l.filter((_, j) => j !== i))}>
              ✕
            </button>
          </li>
        ))}
      </ol>
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        <input aria-label="משימה חדשה לזוג" placeholder="משימה לזוג (למשל: לבחור שיר לכניסה)" maxLength={TPL_LIMITS.label} value={nw} onChange={(e) => setNw(e.target.value)} style={{ flex: "1 1 220px" }} />
        <button className="btn" disabled={!nw.trim()} onClick={() => (setList((l) => [...l, { title: nw.trim() }]), setNw(""))}>
          + הוספה
        </button>
      </div>
      <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: "wrap" }}>
        <button className="btn pri" disabled={!dirty} onClick={async () => (await save("settings", { ...s, client_task_template: out }, s), toast("תבנית משימות הזוג נשמרה"))}>
          שמירה
        </button>
      </div>
    </div>
  );
}

/* ───────── מקבצים ───────── */
function BundlesEditor({ kind }: { kind: BundleKind }) {
  const { db, settings, save, toast } = useStore();
  const s = db.settings[0] ?? settings;
  const all = parseBundles(s.task_bundles);
  const mine = all.filter((b) => b.kind === kind);
  const [edit, setEdit] = useState<Bundle | null>(null);
  const store = async (next: Bundle[], msg: string) => {
    await save("settings", { ...s, task_bundles: sanitizeBundles(next) }, s);
    toast(msg);
  };
  return (
    <div className="tpl-bundles" data-testid={`bundles-${kind}`} style={{ marginTop: 16 }}>
      <h3 style={{ fontSize: 15, margin: "0 0 6px" }}>מקבצים: {KIND_LABEL[kind]}</h3>
      <p className="muted" style={{ fontSize: 13 }}>רשימה שמוסיפים לאירוע בלחיצה (רק מה שחסר). &quot;ברירת מחדל&quot; = כל אירוע חדש מקבל אותו.</p>
      {mine.map((b) => (
        <div key={b.id} className="tpl-bundle row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <b>{b.name}</b>
          <span className="muted">{b.items.length} פריטים</span>
          {b.default && <span className="tag t-gold">ברירת מחדל</span>}
          <button className="btn sm" onClick={() => setEdit(b)}>
            עריכה
          </button>
          <button
            className="btn sm danger"
            onClick={async () => {
              if (!(await confirmDeleteBundle(b))) return;
              await store(all.filter((x) => x.id !== b.id), `המקבץ "${b.name}" נמחק`);
            }}
          >
            מחיקה
          </button>
        </div>
      ))}
      {!edit && (
        <button className="btn sm" style={{ marginTop: 6 }} disabled={all.length >= TPL_LIMITS.bundles} onClick={() => setEdit({ id: newTplId("b"), name: "", kind, items: [] })}>
          + מקבץ חדש
        </button>
      )}
      {edit && (
        <div className="tpl-bedit" data-testid="bundle-edit" style={{ marginTop: 8 }}>
          <input aria-label="שם המקבץ" placeholder="שם המקבץ (למשל: חתונת חוץ)" maxLength={TPL_LIMITS.name} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
          <textarea aria-label="פריטים במקבץ, אחד בכל שורה" rows={5} placeholder="פריט אחד בכל שורה" value={edit.items.join("\n")} onChange={(e) => setEdit({ ...edit, items: e.target.value.split("\n") })} style={{ width: "100%", marginTop: 6 }} />
          <label className="row" style={{ gap: 6, marginTop: 6 }}>
            <input type="checkbox" checked={!!edit.default} onChange={(e) => setEdit({ ...edit, default: e.target.checked || undefined })} /> ברירת מחדל לכל אירוע חדש
          </label>
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            <button
              className="btn pri sm"
              disabled={!edit.name.trim() || !edit.items.some((x) => x.trim())}
              onClick={async () => {
                const others = all.filter((x) => x.id !== edit.id).map((x) => (edit.default && x.kind === kind ? { ...x, default: undefined } : x)); // ברירת מחדל אחת לסוג
                const exists = all.some((x) => x.id === edit.id);
                const next = exists ? all.map((x) => (x.id === edit.id ? edit : others.find((o) => o.id === x.id)!)) : [...others, edit];
                await store(next, `המקבץ "${edit.name.trim()}" נשמר`);
                setEdit(null);
              }}
            >
              שמירת המקבץ
            </button>
            <button className="btn sm" onClick={() => setEdit(null)}>
              ביטול
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
