"use client";
import { useState } from "react";
import { askConfirm } from "@/lib/confirm";
import { relDay } from "@/lib/format";
import { scopeLabel } from "@/lib/systemHealth";
import { useStore } from "@/lib/store";

/** חייב להתאים ל-WRITE_CONFIRM / LIVE_CONFIRM ב-rever-gcal/write.ts */
export const WRITE_CONFIRM = "כתיבה ליומן";
export const LIVE_CONFIRM = "להתחיל לכתוב באמת";

export interface GcalWriteStatus {
  mode: "off" | "create_edit";
  state: "off" | "no_scope" | "dry" | "live";
  scope_ok: boolean;
  dry: boolean;
  since: string | null;
  live_at: string | null;
  live_by: string | null;
  preview: { at: string; by: string; op: string; line: string }[];
  written: number;
}
type Call = <T = Record<string, unknown>>(action: string, payload?: Record<string, unknown>) => Promise<T>;
type Run = (what: string, fn: () => Promise<void>) => Promise<void>;

const STATE: Record<GcalWriteStatus["state"], string> = {
  off: "כבוי: המערכת רק קוראת מיומן Google",
  no_scope: "הופעל, ממתין לחיבור עם הרשאת כתיבה (עד אז לא נכתב כלום)",
  dry: "מצב ניסיון: מה שהיה נכתב נרשם כאן, ולא נשלח לגוגל",
  live: "כותב ליומן Google: יצירה ועריכה של פגישות (אף פעם לא מחיקה)",
};

/** הגדרות > חיבורים > Google > "מתקדם" (מנהלים): כתיבה ליומן. כבוי כברירת מחדל; הפעלה והתחלה בהקלדת אישור */
export function GcalWriteAdvanced({ w, scope, busy, run, call }: { w: GcalWriteStatus; scope: string | null; busy: string; run: Run; call: Call }) {
  const { toast, refreshAll } = useStore();
  const [typed, setTyped] = useState("");
  const [live, setLive] = useState("");
  return (
    <details className="gcal-adv" data-testid="gcal-advanced" style={{ marginTop: 14 }}>
      <summary style={{ cursor: "pointer", fontWeight: 600 }}>מתקדם</summary>
      <div style={{ marginTop: 8 }}>
        <h3 style={{ fontSize: 15, margin: "0 0 6px" }}>כתיבה ליומן Google</h3>
        <p className="muted" style={{ fontSize: 13 }}>
          כשזה דלוק: &quot;📅 לקבוע פגישה&quot; בכרטיס ליד יוצר אירוע ביומן Google, ואפשר לערוך מהמערכת כותרת, שעה והערות של פגישה מגוגל. מחיקה: אף פעם, רק בגוגל עצמו.
          מתחיל במצב ניסיון, עד שמנהל מאשר להתחיל לכתוב באמת.
        </p>
        <div className="field">
          <span>מצב</span>
          <b data-testid="gcal-write-state">{STATE[w.state]}</b>
        </div>
        {scope != null && (
          <div className="field">
            <span>הרשאה בגוגל</span>
            <b>{scopeLabel(scope)}</b>
          </div>
        )}
        {w.state === "live" && w.live_at && <p className="muted" style={{ fontSize: 12.5 }}>התחיל לכתוב {relDay(w.live_at)}{w.live_by ? ` (אישר/ה: ${w.live_by})` : ""} · נכתבו {w.written} שינויים</p>}
        {w.state === "dry" && w.since && <p className="muted" style={{ fontSize: 12.5 }}>במצב ניסיון מאז {relDay(w.since)}</p>}

        {w.state === "off" && (
          <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }} data-enter-scope>
            <label className="muted" style={{ fontSize: 13 }}>
              כדי להפעיל, הקלידו: <b>{WRITE_CONFIRM}</b>{" "}
              <input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="אישור הפעלת כתיבה ליומן" style={{ width: 140 }} />
            </label>
            <button
              className="btn sm"
              data-enter-primary
              disabled={!!busy || typed.trim() !== WRITE_CONFIRM}
              onClick={() =>
                run("write-on", async () => {
                  await call("gcal_write_mode_save", { mode: "create_edit", confirm_text: typed.trim() });
                  setTyped("");
                  await refreshAll();
                  toast("הכתיבה ליומן הופעלה במצב ניסיון. השלב הבא: חיבור עם הרשאת כתיבה");
                })
              }
            >
              הפעלה (במצב ניסיון)
            </button>
          </div>
        )}

        {w.state === "no_scope" && (
          <button
            className="btn pri sm"
            disabled={!!busy}
            onClick={async () => {
              if (!(await askConfirm({ title: "חיבור עם הרשאת כתיבה?", body: "תתבקשו לאשר בגוגל גם יצירה ועריכה של אירועים. ההגדרות והיומנים נשמרים. עד שתאשרו להתחיל לכתוב באמת, שום דבר לא נשלח לגוגל.", verb: "לגוגל", danger: false }))) return;
              run("write-connect", async () => {
                const r = await call<{ url: string }>("gcal_connect_write");
                window.location.href = r.url;
              });
            }}
          >
            {busy === "write-connect" ? "פותח את גוגל…" : "חיבור עם הרשאת כתיבה"}
          </button>
        )}

        {w.state === "dry" && (
          <>
            <div style={{ margin: "8px 0" }}>
              <b style={{ fontSize: 13.5 }}>מה היה נכתב ליומן ({w.preview.length})</b>
              {w.preview.length ? (
                <ul className="gcal-preview" style={{ fontSize: 13, margin: "4px 0", paddingInlineStart: 18 }}>
                  {w.preview.map((p, i) => (
                    <li key={i}>
                      {p.line} <small className="muted">({p.by}, {relDay(p.at)})</small>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted" style={{ fontSize: 13 }}>עוד כלום. מנהלים יכולים לנסות &quot;📅 לקבוע פגישה&quot; בכרטיס ליד.</p>
              )}
            </div>
            <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }} data-enter-scope>
              <label className="muted" style={{ fontSize: 13 }}>
                כדי להתחיל, הקלידו: <b>{LIVE_CONFIRM}</b>{" "}
                <input value={live} onChange={(e) => setLive(e.target.value)} aria-label="אישור התחלת כתיבה ליומן" style={{ width: 170 }} />
              </label>
              <button
                className="btn pri sm"
                data-enter-primary
                disabled={!!busy || live.trim() !== LIVE_CONFIRM}
                onClick={() =>
                  run("write-live", async () => {
                    await call("gcal_write_go_live", { confirm_text: live.trim() });
                    setLive("");
                    await refreshAll();
                    toast("מעכשיו פגישות נכתבות ליומן Google");
                  })
                }
              >
                {LIVE_CONFIRM}
              </button>
            </div>
          </>
        )}

        {w.state === "live" && (
          <button className="btn sm" disabled={!!busy} onClick={() => run("write-dry", async () => (await call("gcal_write_back_to_dry"), await refreshAll(), toast("חזרה למצב ניסיון")))}>
            חזרה למצב ניסיון
          </button>
        )}

        {w.mode === "create_edit" && (
          <button
            className="btn danger sm"
            style={{ marginInlineStart: 8 }}
            disabled={!!busy}
            onClick={() =>
              run("write-off", async () => {
                await call("gcal_write_mode_save", { mode: "off" });
                await refreshAll();
                toast("הכתיבה ליומן כובתה. כדאי לחבר מחדש כדי לחזור להרשאת קריאה בלבד");
              })
            }
          >
            כיבוי הכתיבה
          </button>
        )}
      </div>
    </details>
  );
}
