"use client";
import { useEffect, useRef, useState } from "react";
import { askConfirm } from "@/lib/confirm";
import { useStore } from "@/lib/store";
import { relDay, shortDate } from "@/lib/format";
import type { Lead } from "@/lib/types";
import { wonPatch } from "../../supabase/functions/_shared/wonPatch";
import { DEFAULT_CLOSED_SHEET, parseSheetLink } from "../../supabase/functions/_shared/closedDates";
import { CE_FIELD_LABEL, CE_FIELDS, CE_MAX_ROWS, CE_SOURCE, detectMapping, mappingToSave, planClosedEvents, type CeField, type CeRow, type CeValues } from "../../supabase/functions/_shared/closedEvents";
import { AdminModeButton, useAdminMode } from "./AdminMode";
import { ClosedDates, type ClosedDatesStatus } from "./ClosedDates";
import { gcalCall } from "./Gcal";

export interface ClosedEventsStatus { link: string; undo: { at: string; by: string; n: number } | null }
interface Col { index: number; header: string; sample: string; field: CeField; auto: boolean }
interface Check {
  admin_mode: boolean;
  columns: Col[];
  rows: CeRow[];
  counts: Record<"link" | "new" | "convert" | "review" | "skipped" | "over_limit" | "money_skipped", number>;
  /** עמודות שנראות כמו כסף ולא נכנסו להערות (מצב מנהל סגור) */
  money_columns?: string[];
  undo: ClosedEventsStatus["undo"];
}
type Call = <T = Record<string, unknown>>(action: string, payload?: Record<string, unknown>) => Promise<T>;
interface RowPick { on: boolean; date: boolean }

const STATUS: Record<CeRow["status"], { icon: string; label: string; cls: string }> = {
  link: { icon: "🔗", label: "אירוע קיים", cls: "t-gray" },
  new: { icon: "➕", label: "חדש", cls: "t-green" },
  convert: { icon: "↪", label: "ליד פתוח: להפוך לאירוע", cls: "t-gold" },
  review: { icon: "⚠️", label: "לבדיקה", cls: "t-red" },
};
const REASON: Record<string, string> = { ambiguous: "כמה כרטיסים מתאימים", bad_date: "תאריך לא מזוהה", duplicate: "מופיע פעמיים בגיליון", no_name: "בלי שם" };
const VAL_LABEL: Record<string, string> = { ...CE_FIELD_LABEL, fee_value: "שכר הפקה", price: "מחיר", sheet_notes: "הערות פנימיות" };

/**
 * הגדרות > חיבורים: "📥 ייבוא אירועים סגורים" (מנהל). הגיליון בקריאה בלבד.
 * בדיקה (לא כותבת) → מיפוי עמודות (רשימה לכל עמודה, נשמר) → טבלה לפי שורה עם סטטוס וסימון → אישור (רק המסומנים, הכל או כלום) → ביטול.
 * 🔗 קיים: רק שדות ריקים; תאריך שונה = הצעה שמסמנים. ➕ חדש: אירוע סגור (המשימות מהתבנית נוצרות לבד). ↪ ליד פתוח: רק בסימון ידני. ⚠️ לא מיובא.
 * מחיר ושכר הפקה: רק במצב מנהל. "רק תאריכים" = הכלי הקודם (ClosedDates).
 * שרת: rever-gcal/closedEvents.ts. דמו: אותה תוכנית (_shared/closedEvents.ts) על גיליון לדוגמה מהנתונים שבדפדפן
 */
export function ClosedEvents({ status, dates, demo }: { status: ClosedEventsStatus; dates?: ClosedDatesStatus; demo?: boolean }) {
  const { toast, refreshAll, db } = useStore();
  const am = useAdminMode();
  const demoCall = useDemoCall(am.on);
  const call: Call = demo ? (demoCall as Call) : gcalCall;
  const [link, setLink] = useState(status.link || DEFAULT_CLOSED_SHEET);
  const [res, setRes] = useState<Check | null>(null);
  const [pick, setPick] = useState<Record<number, RowPick>>({});
  const [undo, setUndo] = useState(status.undo);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [datesOnly, setDatesOnly] = useState(!!dates?.undo);
  const memberName = (id: unknown) => db.members.find((m) => m.id === id)?.name ?? String(id);
  const show = (k: string, v: unknown) => (k === "assigned_to" ? memberName(v) : k === "event_date" ? shortDate(String(v)) : k === "fee_value" || k === "price" ? `₪${Number(v).toLocaleString("he-IL")}` : String(v));
  const valuesLine = (v: CeValues) =>
    Object.entries(v)
      .filter(([k]) => k !== "fee_type" && k !== "name")
      .map(([k, x]) => `${VAL_LABEL[k] ?? k}: ${show(k, x)}`)
      .join(" · ");

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    setErr("");
    try {
      await fn();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy("");
  };
  const load = async (mapping?: Record<string, string>) => {
    const r = await call<Check & { error?: string }>("closed_events_check", { link: link.trim(), ...(mapping ? { mapping } : {}) });
    if (r.error) throw new Error(r.error);
    setRes(r);
    setUndo(r.undo);
    // ברירת מחדל: קיים וחדש מסומנים; ליד פתוח וכל הצעת תאריך = רק ידנית; לבדיקה לא ניתן לסמן
    setPick(Object.fromEntries(r.rows.map((x) => [x.row, { on: x.status === "new" || (x.status === "link" && Object.keys(x.values).length > 0), date: false }])));
  };
  const check = () => run("check", () => load());
  // מצב מנהל נפתח / נסגר אחרי בדיקה: בודקים שוב (שדות הכסף נכנסים / יוצאים)
  useEffect(() => {
    if (res && !busy && res.admin_mode !== am.on) void run("check", () => load());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [am.on]);
  const remap = (index: number, field: CeField) =>
    run("map", async () => {
      const m: Record<string, string> = {};
      for (const c of res!.columns) if (!c.auto || c.index === index) m[c.header] = c.index === index ? field : c.field;
      await load(m);
    });
  const sel = res?.rows.filter((r) => r.status !== "review" && pick[r.row]?.on) ?? [];
  const selectable = res?.rows.filter((r) => r.status !== "review") ?? [];
  const toggle = (row: number, k: keyof RowPick, v: boolean) => setPick((p) => ({ ...p, [row]: { ...(p[row] ?? { on: false, date: false }), [k]: v, ...(k === "date" && v ? { on: true } : {}) } }));

  const confirm = async () => {
    const n = { new: sel.filter((r) => r.status === "new").length, link: sel.filter((r) => r.status === "link").length, convert: sel.filter((r) => r.status === "convert").length, date: sel.filter((r) => r.date && pick[r.row]?.date).length };
    const parts = [n.new && `${n.new} אירועים חדשים`, n.link && `השלמת פרטים ב-${n.link} אירועים קיימים`, n.convert && `${n.convert} לידים פתוחים יהפכו לאירוע`, n.date && `${n.date} תאריכים יוחלפו`].filter(Boolean);
    if (!(await askConfirm({ title: `לייבא ${sel.length} שורות?`, body: `${parts.join(" · ")}. רק שדות ריקים מתמלאים. אם משהו השתנה מאז הבדיקה, לא נכתב כלום. אפשר לבטל אחר כך.`, verb: "ייבוא", danger: n.convert + n.date > 0 }))) return;
    run("confirm", async () => {
      const r = await call<{ error?: string; created: number; linked: number; converted: number }>("closed_events_confirm", { confirm: true, items: sel.map((x) => ({ row: x.row, lead_id: x.lead_id, sig: x.sig, take_date: !!(x.date && pick[x.row]?.date) })) });
      if (r.error) {
        setErr(r.error);
        await load();
        return;
      }
      toast(`יובאו: ${r.created} חדשים · ${r.linked} הושלמו · ${r.converted} הפכו לאירוע`);
      await refreshAll();
      await load();
    });
  };

  return (
    <div className="card conn-card" id="closed-events" data-testid="closed-events" style={{ marginBottom: 20 }}>
      <h2>📥 ייבוא אירועים סגורים</h2>
      <p className="muted" style={{ fontSize: 13.5 }}>
        קוראים את גיליון האירועים הסגורים (רק קריאה: לא כותבים אליו ולא שומרים ממנו עותק) ומכניסים למערכת את מה שחסר: שמות, טלפונים, תאריך, מקום, מוזמנים, מטפל ועוד. אירוע שכבר קיים מקבל רק את מה שריק אצלו. שום דבר לא נכתב עד שמסמנים ומאשרים. דף הזוג לא נפתח.
      </p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }} data-enter-scope>
        <input dir="ltr" className="cd-link" aria-label="קישור לגיליון האירועים הסגורים" value={link} onChange={(e) => setLink(e.target.value)} style={{ flex: "1 1 320px", minWidth: 0 }} />
        <button className="btn pri" disabled={!!busy || !parseSheetLink(link)} onClick={check} data-testid="ce-check">
          {busy === "check" ? "בודק…" : "בדיקה"}
        </button>
      </div>
      {err && (
        <div className="banner err" role="alert" style={{ marginTop: 8 }} data-testid="ce-error">
          {err}
        </div>
      )}
      {res && (
        <div style={{ marginTop: 10 }} data-testid="ce-result">
          <p style={{ fontSize: 14 }} data-testid="ce-summary">
            {(["link", "new", "convert", "review"] as const).map((k) => (
              <span key={k} className={`tag ${STATUS[k].cls}`} style={{ marginInlineEnd: 6 }} data-testid={`ce-count-${k}`}>
                {STATUS[k].icon} {res.counts[k]} {STATUS[k].label}
              </span>
            ))}
            {res.counts.skipped > 0 && <span className="muted"> · {res.counts.skipped} שורות ריקות דולגו</span>}
            {res.counts.over_limit > 0 && <span className="muted"> · רק {CE_MAX_ROWS} השורות הראשונות ({res.counts.over_limit} לא נבדקו)</span>}
          </p>
          {(res.counts.money_skipped > 0 || !!res.money_columns?.length) && !res.admin_mode && (
            <div className="banner" style={{ marginBottom: 8, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }} data-testid="ce-money-skipped">
              <span>
                💰 מצב מנהל סגור, אז סכומים לא ייובאו:
                {res.counts.money_skipped > 0 && ` מחיר ושכר הפקה ב-${res.counts.money_skipped} שורות.`}
                {!!res.money_columns?.length && <span data-testid="ce-money-columns"> דולגו עמודות כסף: {res.money_columns.join(", ")}.</span>} פותחים מצב מנהל כדי לכלול אותם.
              </span>
              <AdminModeButton />
            </div>
          )}
          <details className="ce-map" data-testid="ce-mapping" open={res.columns.some((c) => !c.auto) || undefined}>
            <summary>
              🧭 מיפוי עמודות ({res.columns.filter((c) => c.field !== "ignore").length} מתוך {res.columns.length} מיובאות)
            </summary>
            <div className="ce-map-grid">
              {res.columns.map((c) => (
                <label key={c.index} className="ce-map-row" data-testid="ce-map-row">
                  <span className="ce-map-h">
                    <b>{c.header || `עמודה ${c.index + 1}`}</b>
                    {c.sample && <span className="muted"> · למשל: {c.sample}</span>}
                  </span>
                  <select aria-label={`העמודה "${c.header || c.index + 1}" נכנסת אל`} value={c.field} disabled={!!busy} onChange={(e) => remap(c.index, e.target.value as CeField)}>
                    {CE_FIELDS.map((f) => (
                      <option key={f} value={f}>
                        {CE_FIELD_LABEL[f]}
                      </option>
                    ))}
                  </select>
                  {!c.auto && <span className="tag t-gray">נבחר ידנית</span>}
                </label>
              ))}
            </div>
            <p className="muted" style={{ fontSize: 12.5, margin: "6px 0 0" }}>
              עמודה שלא זוהתה נכנסת להערות הפנימיות של האירוע (לא מוצגות לזוג). שינוי כאן נשמר לפעם הבאה.
            </p>
          </details>
          {res.rows.length > 0 && (
            <div className="tablewrap" style={{ marginTop: 8 }}>
              <table className="tbl ce-tbl" data-testid="ce-table">
                <thead>
                  <tr>
                    <th>
                      <input type="checkbox" aria-label="לסמן הכל" checked={selectable.length > 0 && sel.length === selectable.length} onChange={(e) => setPick((p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, { ...v, on: e.target.checked }])))} />
                    </th>
                    <th>שורה</th>
                    <th>מצב</th>
                    <th>זוג</th>
                    <th>מה ייכנס</th>
                  </tr>
                </thead>
                <tbody>
                  {res.rows.map((r) => {
                    const s = STATUS[r.status];
                    const pk = pick[r.row];
                    return (
                      <tr key={r.row} data-testid="ce-row" data-status={r.status} className={r.status === "review" ? "ce-review" : undefined}>
                        <td>
                          <input type="checkbox" aria-label={`לייבא: ${r.name || `שורה ${r.row}`}`} disabled={r.status === "review"} checked={r.status !== "review" && !!pk?.on} onChange={(e) => toggle(r.row, "on", e.target.checked)} />
                        </td>
                        <td className="muted">{r.row}</td>
                        <td>
                          <span className={`tag ${s.cls}`}>
                            {s.icon} {s.label}
                          </span>
                          {r.reason && <div className="muted" style={{ fontSize: 12 }}>{REASON[r.reason] ?? r.reason}</div>}
                        </td>
                        <td>
                          <b>{r.name || "—"}</b>
                          {r.lead_name && r.lead_name !== r.name && <div className="muted" style={{ fontSize: 12 }}>במערכת: {r.lead_name}</div>}
                        </td>
                        <td className="ce-vals">
                          {r.status === "review" ? <span className="muted">לא מיובא</span> : valuesLine(r.values) || <span className="muted">{r.status === "link" ? "כבר מעודכן: אין שדות ריקים להשלים" : "רק השלב משתנה לאירוע סגור"}</span>}
                          {r.money_skipped?.length ? <div className="muted" style={{ fontSize: 12 }}>💰 דילגנו (מצב מנהל סגור): {r.money_skipped.map((k) => VAL_LABEL[k] ?? k).join(", ")}</div> : null}
                          {r.date && (
                            <label className="ce-date">
                              <input type="checkbox" checked={!!pk?.date} onChange={(e) => toggle(r.row, "date", e.target.checked)} />
                              להחליף תאריך: {shortDate(r.date.current)} ← {shortDate(r.date.proposed)} (מהגיליון)
                            </label>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: "wrap" }}>
            <button className="btn pri" disabled={!!busy || !sel.length} onClick={confirm} data-testid="ce-confirm">
              {busy === "confirm" ? "מייבא…" : `לייבא את המסומנים (${sel.length})`}
            </button>
          </div>
        </div>
      )}
      {undo && (
        <div className="row" style={{ gap: 8, marginTop: 10, alignItems: "center", flexWrap: "wrap" }} data-testid="ce-undo">
          <span className="muted" style={{ fontSize: 13 }}>
            הייבוא האחרון: {undo.n} אירועים, {relDay(undo.at)}
            {undo.by ? ` (${undo.by})` : ""}
          </span>
          <button
            className="btn sm"
            disabled={!!busy}
            onClick={async () => {
              if (!(await askConfirm({ title: "לבטל את הייבוא האחרון?", body: `אירועים שנוצרו יעברו ל"נמחקו לאחרונה", ושדות שמולאו יחזרו לריקים. מה שנערך מאז, או אירוע שנוספו לו נתונים, לא ייגע. אפשר לבטל עד 7 ימים אחרי הייבוא.`, verb: "ביטול הייבוא", danger: false }))) return;
              run("undo", async () => {
                const r = await call<{ error?: string; restored: number; kept: number; blocked?: number; notice?: string }>("closed_events_undo", { confirm: true });
                setUndo(null);
                if (r.error) throw new Error(r.error);
                toast(`בוטלו ${r.restored}${r.kept ? ` · ${r.kept} נערכו מאז ונשארו` : ""}${r.blocked ? ` · ${r.blocked} לא בוטלו` : ""}`);
                if (r.notice) setErr(`${r.notice} (${r.blocked})`);
                await refreshAll();
                if (res) await load();
              });
            }}
          >
            ביטול הייבוא האחרון
          </button>
        </div>
      )}
      <div style={{ marginTop: 12 }}>
        <button className="btn sm ghost" aria-expanded={datesOnly} onClick={() => setDatesOnly((v) => !v)} data-testid="ce-dates-only">
          {datesOnly ? "▾" : "▸"} רק לעדכן תאריכים (בלי שאר הפרטים)
        </button>
      </div>
      {datesOnly && (
        <div style={{ marginTop: 8 }}>
          <ClosedDates demo={demo} status={dates ?? { link, undo: null }} />
        </div>
      )}
    </div>
  );
}

/* ───────── דמו: גיליון לדוגמה מהנתונים שבדפדפן, אותה תוכנית, כתיבה דרך המסך ───────── */
const DEMO_UNDO = "rever-demo-closed-events-undo";
const CE_UNDO_DAYS_DEMO = 7;
const DEMO_MAP = "rever-demo-closed-events-map";
/** הגיליון לדוגמה נבנה פעם אחת (כמו גיליון אמיתי: לא משתנה כשמייבאים ממנו) */
const DEMO_SHEET = "rever-demo-closed-events-sheet";
type DemoLead = Pick<Lead, "id" | "name" | "phone" | "status" | "event_date" | "archived_at"> & { email?: string; venue?: string };
/** "הגיליון" של הדמו: זוגות סגורים (חלק עם תאריך אחר), לידים פתוחים לפי שם, 2 זוגות חדשים, שורה כפולה ותאריך שבור */
export function demoClosedEventsSheet(leads: DemoLead[]): string[][] {
  const fmt = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
  const rows: string[][] = [["אירועים סגורים 2027"], ["שם הזוג", "נייד", "מייל", "תאריך האירוע", "סוג", "אולם", "כמות מוזמנים", "מפיקה", "מחיר", "שכר הפקה", "תיק אירוע", "הערות", "צבע", "מקדמה"]];
  const won = leads.filter((l) => l.status === "won" && !l.archived_at).slice(0, 6);
  won.forEach((l, i) => {
    const base = l.event_date?.slice(0, 10) || new Date(Date.UTC(2027, 4, 10 + i)).toISOString().slice(0, 10);
    const d = i === 1 ? new Date(Date.parse(base + "T12:00:00Z") + 7 * 86400000).toISOString().slice(0, 10) : base;
    rows.push([l.name, l.phone ?? "", l.email ? "" : `couple${i}@example.com`, fmt(d), "חתונה", l.venue ? "" : "גן האירועים", String(250 + i * 20), "גל", "₪85,000", "7500", `https://drive.example/file${i}`, i % 2 ? "רוצים DJ עד 3" : "", "ירוק", "₪20,000"]);
  });
  const open = leads.filter((l) => l.status !== "won" && l.status !== "lost" && !l.archived_at).slice(0, 2);
  open.forEach((l, i) => rows.push([l.name, "", "", fmt(new Date(Date.UTC(2027, 7, 5 + i)).toISOString().slice(0, 10)), "חתונה", "", "", "", "", "", "", "", "", ""]));
  rows.push(["תמר ויונתן", "054-700-1122", "tamar@example.com", "14/09/2027", "חתונה", "חוות רונית", "320", "גל", "₪92,000", "8000", "", "שתי חופות", "כחול", "₪25,000"]);
  rows.push(["הילה ואסף", "052-811-3344", "", "02/10/2027", "בר מצווה", "בית הכנסת הגדול", "120", "", "", "", "", "", "", ""]);
  rows.push(["זוג כפול", "050-900-5566", "", "01/11/2027", "", "", "", "", "", "", "", "", "", ""]);
  rows.push(["זוג כפול (שוב)", "050-900-5566", "", "03/11/2027", "", "", "", "", "", "", "", "", "", ""]);
  rows.push(["זוג בלי תאריך ברור", "053-123-9876", "", "אחרי החגים", "", "", "", "", "", "", "", "", "", ""]);
  return rows;
}
function useDemoCall(amOn: boolean) {
  const { db: db0, updateLead, save, remove, log, lead } = useStore();
  const ref = useRef(db0);
  ref.current = db0;
  const ls = {
    get: <T,>(k: string, d: T): T => {
      try {
        return JSON.parse(localStorage.getItem(k) || "null") ?? d;
      } catch {
        return d;
      }
    },
    set: (k: string, v: unknown) => {
      try {
        if (v === null) localStorage.removeItem(k);
        else localStorage.setItem(k, JSON.stringify(v));
      } catch {
        /* */
      }
    },
  };
  type U = { at: string; by: string; items: { kind: "insert" | "update"; id: string; fields: Record<string, { before: unknown; after: unknown }>; had?: string[] }[] };
  const fresh = (u: U | null) => !!u && Date.now() - Date.parse(u.at) <= CE_UNDO_DAYS_DEMO * 86400000;
  const undoInfo = () => {
    const u = ls.get<U | null>(DEMO_UNDO, null);
    return u?.items?.length && fresh(u) ? { at: u.at, by: u.by, n: u.items.length } : null;
  };
  const sheet = () => {
    const saved = ls.get<string[][] | null>(DEMO_SHEET, null);
    if (saved?.length) return saved;
    const rows = demoClosedEventsSheet(ref.current.leads as DemoLead[]);
    ls.set(DEMO_SHEET, rows);
    return rows;
  };
  const plan = () => {
    const db = ref.current;
    const rows = sheet();
    const m = detectMapping(rows, ls.get(DEMO_MAP, {}));
    return planClosedEvents(rows, m, db.leads as never, db.members, { admin: amOn });
  };
  return async (action: string, payload: Record<string, unknown> = {}) => {
    if (action === "closed_events_check") {
      if (!parseSheetLink(payload.link)) throw new Error("הקישור לא נראה כמו גיליון של גוגל. מדביקים את כתובת הגיליון");
      if (payload.mapping) {
        const rows = sheet();
        ls.set(DEMO_MAP, mappingToSave(detectMapping(rows, payload.mapping as Record<string, string>)));
      }
      const p = plan();
      return { ok: true, dry: true, admin_mode: amOn, columns: p.mapping.columns, rows: p.rows, counts: p.counts, money_columns: p.money_columns, undo: undoInfo() };
    }
    if (action === "closed_events_confirm") {
      const items = (payload.items as { row: number; lead_id?: string; sig?: string; take_date?: boolean }[]) ?? [];
      const want = new Map(items.map((x) => [x.row, x]));
      const p = plan();
      const rows = p.rows.filter((r) => want.has(r.row) && r.status !== "review");
      if (rows.some((r) => want.get(r.row)!.sig !== r.sig || want.get(r.row)!.lead_id !== r.lead_id)) return { error: "מישהו עדכן אירוע מהרשימה בדיוק עכשיו. לא נכתב כלום. בודקים שוב ומאשרים" };
      const undo: U["items"] = [];
      let created = 0, linked = 0, converted = 0;
      for (const r of rows) {
        const w = want.get(r.row)!;
        const v = r.values;
        if (r.status === "new") {
          const id = "ce_" + Math.random().toString(36).slice(2, 10);
          const won = wonPatch({ date: v.event_date as string, owner: v.assigned_to as string, guests: v.guests, fee: v.fee_value ? { fee_type: "fixed", fee_value: Number(v.fee_value) } : undefined, adminOn: amOn });
          const row = { id, name: String(v.name), phone: String(v.phone ?? ""), event_type: String(v.event_type || "חתונה"), source: CE_SOURCE, created_at: new Date().toISOString(), ...won } as Record<string, unknown>;
          for (const k of ["email", "venue", "event_file_url", "sheet_notes"] as const) if (v[k] !== undefined) row[k] = v[k];
          if (amOn && v.price !== undefined) row.price = v.price;
          if ((await save("leads", row as unknown as Lead)) === false) continue;
          await log(id, "note", `📥 ייבוא אירועים סגורים: נוצר כאירוע`);
          undo.push({ kind: "insert", id, fields: {} });
          created++;
          continue;
        }
        const l = lead(r.lead_id);
        if (!l) continue;
        const patch: Record<string, unknown> = { ...v };
        if (r.date && w.take_date) patch.event_date = r.date.proposed;
        if (r.status === "convert") {
          // מ-wonPatch רק השלב והפולואפ (מטפל ותאריך קיימים לא נמחקים)
          const won = wonPatch({}) as unknown as Record<string, unknown>;
          for (const k of ["status", "handling_status", "next_followup", "followup_note", "pending_message"]) patch[k] = won[k];
        }
        if (!Object.keys(patch).length) continue;
        const had = (ref.current.tasks ?? []).filter((t) => t.lead_id === l.id && t.template_id).map((t) => t.id);
        if ((await updateLead(l, patch as Partial<Lead>)) === false) continue;
        await log(l.id, "note", r.status === "convert" ? "📥 ייבוא אירועים סגורים: הפך לאירוע" : "📥 ייבוא אירועים סגורים: הושלמו פרטים");
        undo.push({ kind: "update", id: l.id, ...(r.status === "convert" ? { had } : {}), fields: Object.fromEntries(Object.keys(patch).map((k) => [k, { before: (l as unknown as Record<string, unknown>)[k] ?? null, after: patch[k] ?? null }])) });
        if (r.status === "convert") converted++;
        else linked++;
      }
      if (undo.length) ls.set(DEMO_UNDO, { at: new Date().toISOString(), by: "", items: undo });
      return { ok: true, created, linked, converted };
    }
    if (action === "closed_events_undo") {
      const u = ls.get<U | null>(DEMO_UNDO, null);
      if (!u?.items?.length) return { error: "אין מה לבטל" };
      if (!fresh(u)) {
        ls.set(DEMO_UNDO, null);
        return { error: `עברו יותר מ-${CE_UNDO_DAYS_DEMO} ימים מהייבוא. לא ניתן לבטל אוטומטית` };
      }
      const db = ref.current;
      const tasks = db.tasks ?? [];
      // כמו בשרת: אירוע שנוספו לו דף זוג / תשלומים / מוזמנים / משימות שלא מהתבנית: לא מבטלים אוטומטית
      const added = (id: string) => (db.event_plans ?? []).some((p) => p.id === id) || (db.payments ?? []).some((p) => p.lead_id === id) || ((db as unknown as { guests?: { lead_id: string }[] }).guests ?? []).some((g) => g.lead_id === id) || tasks.some((t) => t.lead_id === id && !t.template_id);
      let restored = 0, kept = 0, blocked = 0;
      for (const x of u.items) {
        const l = lead(x.id);
        if (!l) {
          kept++;
          continue;
        }
        if (x.kind === "insert" && added(x.id)) {
          blocked++;
          continue;
        }
        const cur = l as unknown as Record<string, unknown>;
        const same = Object.entries(x.fields).every(([k, f]) => String(cur[k] ?? "").slice(0, k === "event_date" ? 10 : undefined) === String(f.after ?? ""));
        if (!same) {
          kept++;
          continue;
        }
        if (x.kind === "insert") {
          await remove("leads", x.id); // בדמו אין "נמחקו לאחרונה": המשימות מהתבנית יוצאות איתו
          for (const t of tasks.filter((t) => t.lead_id === x.id && t.template_id)) await remove("tasks", t.id);
        } else {
          await updateLead(l, Object.fromEntries(Object.entries(x.fields).map(([k, f]) => [k, f.before ?? undefined])) as Partial<Lead>);
          // הפיכה לאירוע: משימות התבנית שנוצרו ממנה ועוד פתוחות
          if (x.had) for (const t of tasks.filter((t) => t.lead_id === x.id && t.template_id && !x.had!.includes(t.id) && t.status !== "done")) await remove("tasks", t.id);
        }
        restored++;
      }
      ls.set(DEMO_UNDO, null);
      return { ok: true, restored, kept, blocked, ...(blocked ? { notice: "נוספו נתונים לאירוע מאז הייבוא. לא ניתן לבטל אוטומטית" } : {}) };
    }
    throw new Error("בקשה לא תקינה");
  };
}
