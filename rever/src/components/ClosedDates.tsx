"use client";
import { useRef, useState } from "react";
import { askConfirm } from "@/lib/confirm";
import { useStore } from "@/lib/store";
import { relDay, shortDate } from "@/lib/format";
import { DEFAULT_CLOSED_SHEET, parseSheetLink, planClosedDates } from "../../supabase/functions/_shared/closedDates";
import { gcalCall } from "./Gcal";

export interface ClosedDatesStatus { link: string; undo: { at: string; by: string; n: number } | null }
interface Proposal { lead_id: string; name: string; current: string | null; proposed: string }
interface Check {
  columns: { date: string; phone: string | null; name: string | null };
  rows: number;
  proposals: Proposal[];
  same: number;
  unmatched_count: number;
  ambiguous_count: number;
  bad_date: number;
  undo: ClosedDatesStatus["undo"];
}
type Call = <T = Record<string, unknown>>(action: string, payload?: Record<string, unknown>) => Promise<T>;

/**
 * הגדרות > חיבורים: "📅 תאריכים מאירועים סגורים" (מנהל). הגיליון של רבר בקריאה בלבד → הצעות לתאריך אירוע ללידים שנסגרו.
 * בדיקה = הצעות בלבד. מסומן כברירת מחדל רק מה שעוד בלי תאריך; תאריך אחר שכבר קיים מסמנים ידנית.
 * "לעדכן את המסומנים": רק אם התאריך לא השתנה מאז הבדיקה. "ביטול העדכון האחרון": מחזיר מה שלא נערך מאז.
 * שרת: rever-gcal/closedDates.ts. דמו: אותה תוכנית (_shared/closedDates.ts) על גיליון לדוגמה מהנתונים שבדפדפן
 */
export function ClosedDates({ status, demo }: { status: ClosedDatesStatus; demo?: boolean }) {
  const store = useStore();
  const { toast, refreshAll } = store;
  const demoCall = useDemoCall();
  const call: Call = demo ? (demoCall as Call) : gcalCall;
  const [link, setLink] = useState(status.link || DEFAULT_CLOSED_SHEET);
  const [res, setRes] = useState<Check | null>(null);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [undo, setUndo] = useState(status.undo);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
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
  const check = () =>
    run("check", async () => {
      const r = await call<Check>("closed_dates_check", { link: link.trim() });
      setRes(r);
      setUndo(r.undo);
      setPick(new Set(r.proposals.filter((p) => !p.current).map((p) => p.lead_id))); // תאריך קיים אחר: ליאל מסמן ידנית
    });
  const sel = res?.proposals.filter((p) => pick.has(p.lead_id)) ?? [];
  return (
    <div className="card conn-card" id="closed-dates" data-testid="closed-dates" style={{ marginBottom: 20 }}>
      <h2>📅 תאריכים מאירועים סגורים</h2>
      <p className="muted" style={{ fontSize: 13.5 }}>
        קוראים את הגיליון של האירועים הסגורים (רק קריאה, לא כותבים אליו ולא שומרים ממנו כלום) ומציעים תאריך אירוע לכרטיסים של זוגות שנסגרו. התאמה לפי טלפון, ואם אין, לפי השם המלא. מתעדכן רק מה שמסמנים.
      </p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }} data-enter-scope>
        <input dir="ltr" className="cd-link" aria-label="קישור לגיליון האירועים הסגורים" value={link} onChange={(e) => setLink(e.target.value)} style={{ flex: "1 1 320px", minWidth: 0 }} />
        <button className="btn pri" disabled={!!busy || !parseSheetLink(link)} onClick={check}>
          {busy === "check" ? "בודק…" : "בדיקה"}
        </button>
      </div>
      {err && (
        <div className="banner err" role="alert" style={{ marginTop: 8 }}>
          {err}
        </div>
      )}
      {res && (
        <div style={{ marginTop: 10 }} data-testid="cd-result">
          <p className="muted" style={{ fontSize: 13 }} data-testid="cd-columns">
            זוהו עמודות: תאריך &quot;{res.columns.date}&quot;{res.columns.phone ? ` · טלפון "${res.columns.phone}"` : " · בלי טלפון"}
            {res.columns.name ? ` · שם "${res.columns.name}"` : " · בלי שם"}
          </p>
          <p style={{ fontSize: 14 }} data-testid="cd-summary">
            <b>{res.proposals.length}</b> הצעות · {res.same} כבר עם אותו תאריך
            {res.unmatched_count + res.ambiguous_count + res.bad_date > 0 && (
              <span className="muted">
                {" "}
                · לבדיקה ידנית: {res.unmatched_count} בלי התאמה, {res.ambiguous_count} לא חד-משמעיות{res.bad_date ? `, ${res.bad_date} תאריך לא מזוהה` : ""}
              </span>
            )}
          </p>
          {res.proposals.length > 0 && (
            <div className="tablewrap">
              <table className="tbl cd-tbl" data-testid="cd-table">
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        aria-label="לסמן הכל"
                        checked={sel.length === res.proposals.length}
                        onChange={(e) => setPick(new Set(e.target.checked ? res.proposals.map((p) => p.lead_id) : []))}
                      />
                    </th>
                    <th>אירוע</th>
                    <th>תאריך נוכחי</th>
                    <th>תאריך מוצע</th>
                  </tr>
                </thead>
                <tbody>
                  {res.proposals.map((p) => (
                    <tr key={p.lead_id} className={p.current ? "cd-other" : undefined}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`לעדכן: ${p.name}`}
                          checked={pick.has(p.lead_id)}
                          onChange={(e) =>
                            setPick((s) => {
                              const n = new Set(s);
                              if (e.target.checked) n.add(p.lead_id);
                              else n.delete(p.lead_id);
                              return n;
                            })
                          }
                        />
                      </td>
                      <td>{p.name}</td>
                      <td>{p.current ? <span className="tag t-gray">{shortDate(p.current)}</span> : <span className="muted">אין</span>}</td>
                      <td>
                        <b>{shortDate(p.proposed)}</b>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: "wrap" }}>
            {res.proposals.length > 0 && (
              <button
                className="btn pri"
                disabled={!!busy || !sel.length}
                onClick={async () => {
                  const other = sel.filter((p) => p.current).length;
                  if (!(await askConfirm({ title: `לעדכן תאריך ב-${sel.length} אירועים?`, body: `${sel.length - other} בלי תאריך${other ? `, ${other} עם תאריך אחר שיוחלף` : ""}. אירוע שהתאריך שלו השתנה מאז הבדיקה לא ייגע. אפשר לבטל אחר כך.`, verb: "עדכון", danger: other > 0 }))) return;
                  run("confirm", async () => {
                    const r = await call<{ updated: number; skipped_changed: number; skipped_gone: number }>("closed_dates_confirm", { confirm: true, items: sel.map((p) => ({ lead_id: p.lead_id, current: p.current })) });
                    toast(`עודכנו ${r.updated} תאריכים${r.skipped_changed ? ` · ${r.skipped_changed} השתנו בינתיים ולא נגענו` : ""}`);
                    await refreshAll();
                    const again = await call<Check>("closed_dates_check", { link: link.trim() });
                    setRes(again);
                    setUndo(again.undo);
                    setPick(new Set(again.proposals.filter((x) => !x.current).map((x) => x.lead_id)));
                  });
                }}
              >
                {busy === "confirm" ? "מעדכן…" : `לעדכן את המסומנים (${sel.length})`}
              </button>
            )}
          </div>
        </div>
      )}
      {undo && (
        <div className="row" style={{ gap: 8, marginTop: 10, alignItems: "center", flexWrap: "wrap" }}>
          <span className="muted" style={{ fontSize: 13 }}>
            העדכון האחרון: {undo.n} תאריכים, {relDay(undo.at)}
            {undo.by ? ` (${undo.by})` : ""}
          </span>
          <button
            className="btn sm"
            disabled={!!busy}
            onClick={async () => {
              if (!(await askConfirm({ title: "לבטל את העדכון האחרון?", body: `${undo.n} תאריכים יחזרו למה שהיה. תאריך שנערך מאז לא ייגע.`, verb: "ביטול העדכון", danger: false }))) return;
              run("undo", async () => {
                const r = await call<{ restored: number; kept: number }>("closed_dates_undo", { confirm: true });
                toast(`הוחזרו ${r.restored} תאריכים${r.kept ? ` · ${r.kept} נערכו מאז ונשארו` : ""}`);
                setUndo(null);
                await refreshAll();
                if (res) setRes(await call<Check>("closed_dates_check", { link: link.trim() }));
              });
            }}
          >
            ביטול העדכון האחרון
          </button>
        </div>
      )}
    </div>
  );
}

/* ───────── דמו: גיליון לדוגמה מהנתונים שבדפדפן, אותה תוכנית, כתיבה דרך המסך ───────── */
const DEMO_UNDO = "rever-demo-closed-dates-undo";
/** "הגיליון" של הדמו: כל זוג סגור עם תאריך (חלק זהה, חלק שונה, ובלי תאריך = מוצע), + שורה בלי התאמה */
export function demoClosedSheet(leads: { id: string; name: string; phone?: string; status: string; event_date?: string; archived_at?: string }[]): string[][] {
  const rows: string[][] = [["רשימת אירועים סגורים"], ["שם הזוג", "טלפון", "תאריך האירוע"]];
  const fmt = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
  leads
    .filter((l) => l.status === "won" && !l.archived_at)
    .forEach((l, i) => {
      const base = l.event_date?.slice(0, 10) || new Date(Date.UTC(2027, 4, 10 + i)).toISOString().slice(0, 10);
      const shifted = i % 3 === 1 ? new Date(Date.parse(base + "T12:00:00Z") + 7 * 86400000).toISOString().slice(0, 10) : base;
      rows.push([l.name, l.phone ?? "", fmt(shifted)]);
    });
  rows.push(["זוג שלא במערכת", "058-000-0000", "01/01/2027"]);
  return rows;
}
function useDemoCall() {
  const { db: db0, updateLead, log } = useStore();
  const ref = useRef(db0);
  ref.current = db0; // אחרי עדכון: הבדיקה הבאה רואה את הנתונים החדשים
  return async (action: string, payload: Record<string, unknown> = {}) => {
    const db = ref.current;
    const undoInfo = () => {
      try {
        const u = JSON.parse(localStorage.getItem(DEMO_UNDO) || "null");
        return u?.items?.length ? { at: u.at, by: u.by, n: u.items.length } : null;
      } catch {
        return null;
      }
    };
    const plan = () => planClosedDates(demoClosedSheet(db.leads), db.leads);
    if (action === "closed_dates_check") {
      if (!parseSheetLink(payload.link)) throw new Error("הקישור לא נראה כמו גיליון של Google. מדביקים את כתובת הגיליון");
      const p = plan();
      const c = p.columns!;
      return { ok: true, dry: true, columns: { date: c.labels.date, phone: c.labels.phone || null, name: c.labels.name || null }, rows: p.rows, proposals: p.proposals, same: p.same, unmatched_count: p.unmatched_count, ambiguous_count: p.ambiguous_count, bad_date: p.bad_date, undo: undoInfo() };
    }
    if (action === "closed_dates_confirm") {
      const items = (payload.items as { lead_id: string; current: string | null }[]) ?? [];
      const p = plan();
      const done: { id: string; before: string | null; after: string }[] = [];
      let changed = 0;
      for (const x of items) {
        const pr = p.proposals.find((y) => y.lead_id === x.lead_id);
        const l = db.leads.find((y) => y.id === x.lead_id);
        if (!pr || !l) continue;
        if ((l.event_date?.slice(0, 10) || null) !== x.current) {
          changed++;
          continue;
        }
        const ok = await updateLead(l, { event_date: pr.proposed });
        if (ok === false) continue;
        ref.current = { ...ref.current, leads: ref.current.leads.map((y) => (y.id === l.id ? { ...y, event_date: pr.proposed } : y)) };
        await log(l.id, "note", `📅 תאריך האירוע עודכן מהגיליון של האירועים הסגורים: ${x.current ?? "ריק"} → ${pr.proposed}`);
        done.push({ id: l.id, before: x.current, after: pr.proposed });
      }
      try {
        if (done.length) localStorage.setItem(DEMO_UNDO, JSON.stringify({ at: new Date().toISOString(), by: "", items: done }));
      } catch {
        /* */
      }
      return { ok: true, updated: done.length, skipped_changed: changed, skipped_gone: 0 };
    }
    if (action === "closed_dates_undo") {
      let items: { id: string; before: string | null; after: string }[] = [];
      try {
        items = JSON.parse(localStorage.getItem(DEMO_UNDO) || "{}").items ?? [];
      } catch {
        items = [];
      }
      let restored = 0, kept = 0;
      for (const x of items) {
        const l = db.leads.find((y) => y.id === x.id);
        if (!l || l.event_date?.slice(0, 10) !== x.after) {
          kept++;
          continue;
        }
        await updateLead(l, { event_date: x.before ?? undefined });
        ref.current = { ...ref.current, leads: ref.current.leads.map((y) => (y.id === l.id ? { ...y, event_date: x.before ?? undefined } : y)) };
        restored++;
      }
      try {
        localStorage.removeItem(DEMO_UNDO);
      } catch {
        /* */
      }
      return { ok: true, restored, kept };
    }
    throw new Error("בקשה לא תקינה");
  };
}
