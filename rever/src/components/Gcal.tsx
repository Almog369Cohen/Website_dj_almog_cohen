"use client";
import { useCallback, useEffect, useState } from "react";
import { askConfirm } from "@/lib/confirm";
import { adminModeToken, onServer, sheetsToken, sheetsUrl, fetchWithTimeout } from "@/lib/repo";
import { useStore } from "@/lib/store";
import { relDay } from "@/lib/format";
import { calendarCats } from "@/lib/agenda";
import { EventFilesImport, type EventsImportStatus } from "./EventFilesImport";
import { DupRecheck } from "./DupRecheck";
import { GcalWriteAdvanced, type GcalWriteStatus } from "./GcalWrite";
import type { ClosedDatesStatus } from "./ClosedDates";
import { ClosedEvents, type ClosedEventsStatus } from "./ClosedEvents";

/** הכתובת של rever-gcal: לצד rever-api באותו פרויקט */
const gcalUrl = () => sheetsUrl()?.replace(/\/rever-api\/?$/, "/rever-gcal") ?? null;

interface GcalStatus {
  configured: boolean;
  connected: boolean;
  connected_by?: string | null;
  connected_at?: string | null;
  last_sync?: string | null;
  last_result?: { pulled: Record<string, number>; pushed: Record<string, number>; conflicts: string[]; read_only?: boolean; not_sent?: number } | null;
  error?: string | null;
  /** בטיחות: מצב ניסיון קבוע, יומן ניסיון, מחיקות שנעצרו, תוצאת הבדיקה האחרונה */
  dry_run?: boolean;
  read_only?: boolean;
  /** חיבור ישן עם הרשאת כתיבה בגוגל: כדאי לחבר מחדש (הכל ממילא קריאה בלבד) */
  wide_scope?: boolean;
  /** ההרשאה שאושרה בגוגל + כתיבה ליומן ("מתקדם", כבוי כברירת מחדל) */
  granted_scope?: string | null;
  write?: GcalWriteStatus;
  test_cal?: string | null;
  held?: number;
  held_detail?: { cal: string; name: string; n: number; reason: "gone" | "unmapped"; sample: string[] }[];
  max_deletes?: number;
  last_dry?: (NonNullable<GcalStatus["last_result"]> & { at: string; plan: string[] }) | null;
  intake?: IntakeStatus;
  events_import?: EventsImportStatus;
  closed_dates?: ClosedDatesStatus;
  closed_events?: ClosedEventsStatus;
}
interface IntakeStatus {
  /** שיוך אוטומטי של לידים חדשים (בתורות) + מי מקבל */
  auto_assign?: boolean;
  assignees?: string[];
  sheet_id: string | null;
  tabs: string[];
  dry_run: boolean;
  last_run: string | null;
  last: { dry: boolean; rows: number; new: number; created: number; merged: number; flagged: number; held: number; followups?: number; followups_kept?: number; exceptions: string[] } | null;
  error: string | null;
  held: number;
  max: number;
}
interface GCal { id: string; summary: string; color: string; primary: boolean; writable: boolean; cat: string; suggested: string }

export async function gcalCall<T = Record<string, unknown>>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const url = gcalUrl();
  if (!url) throw new Error("אין חיבור לשרת");
  const r = await fetchWithTimeout(url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ action, token: sheetsToken.get(), ...(adminModeToken.get() ? { am: adminModeToken.get()!.token } : {}), ...payload }) }, 60000);
  const j = await r.json().catch(() => ({ error: "תקלה זמנית. נסו שוב בעוד רגע" }));
  if (j.error) throw new Error(j.error);
  return j as T;
}

const summary = (r: GcalStatus["last_result"]) => {
  if (!r) return "";
  const n = (o: Record<string, number>) => (o.created ?? 0) + (o.updated ?? 0) + (o.deleted ?? 0);
  return `מגוגל: ${n(r.pulled)} שינויים · לגוגל: ${n(r.pushed)} שינויים${r.read_only ? ` · קריאה בלבד: ${r.not_sent ?? 0} פריטים לא נשלחו לגוגל` : ""}${r.conflicts?.length ? ` · ${r.conflicts.length} התנגשויות` : ""}`;
};

/** הגדרות → "🔗 חיבור יומן גוגל" (מנהלים, במערכת האמיתית): מצב, סנכרון אחרון, סנכרן עכשיו, ניתוק */
export function GcalSettings() {
  const { me, toast, refreshAll } = useStore();
  const [st, setSt] = useState<GcalStatus | null>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    try {
      setSt(await gcalCall<GcalStatus>("gcal_status"));
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);
  useEffect(() => {
    if (!onServer() || me?.role !== "admin") return;
    load();
    const back = new URLSearchParams(window.location.search).get("gcal");
    if (back) {
      const msg: Record<string, string> = { connected: "יומן גוגל חובר ✓ מצב ניסיון דלוק: לחצו \"בדיקה בלי לשנות\", ואז כבו אותו כדי לסנכרן באמת", cancelled: "החיבור בוטל", denied: "החיבור נדחה. נסו שוב מהמערכת", expired: "עבר יותר מדי זמן. נסו שוב", error: "החיבור לגוגל נכשל. נסו שוב", wrong_account: "החשבון הזה לא מורשה. התחברו עם חשבון הגוגל של רבר" };
      toast(msg[back] ?? back);
      window.history.replaceState(null, "", window.location.pathname);
      if (back === "connected") setTimeout(load, 1500);
    }
  }, [me?.role, load, toast]);
  if (!onServer() || me?.role !== "admin") return null;
  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    setErr("");
    try {
      await fn();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy("");
    load();
  };
  return (
    <>
    <div className="card" style={{ marginBottom: 20 }} id="gcal-card">
      <h2>🔗 חיבור יומן גוגל</h2>
      {!st && !err ? (
        <p className="muted">טוען…</p>
      ) : !st ? (
        // 15.12: כשהחיבור פג, בדיקת המצב עצמה נכשלת. בדיוק אז צריך את כפתור החיבור, לא רק את השגיאה
        <>
          <div className="banner err" role="alert" style={{ marginTop: 8 }}>{err}</div>
          <div className="row" style={{ marginTop: 10, gap: 8, flexWrap: "wrap" }}>
            <button
              className="btn pri"
              disabled={!!busy}
              onClick={() =>
                run("connect", async () => {
                  const r = await gcalCall<{ url: string }>("gcal_connect");
                  window.location.href = r.url; // לגוגל, ובחזרה להגדרות
                })
              }
            >
              {busy === "connect" ? "פותח את גוגל…" : "חיבור יומן גוגל מחדש"}
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="muted" style={{ fontSize: 13.5 }}>
            קריאה מיומן גוגל כל 5 דקות, רק מהיומנים שבוחרים כאן: כל יומן בגוגל = קטגוריה במערכת (בצבע של היומן). המערכת לא כותבת ולא מוחקת כלום בגוגל. יומנים שלא נבחרו (אישיים, ימי הולדת): לא נוגעים בהם.
          </p>
          <div className="field">
            <span>מצב</span>
            <b>{st.connected ? `✅ מחובר${st.connected_by ? ` (חיבר/ה: ${st.connected_by}${st.connected_at ? `, ${relDay(st.connected_at, false)}` : ""})` : ""}` : "לא מחובר"}</b>
          </div>
          {st.connected && (
            <div className="field">
              <span>סנכרון אחרון</span>
              <b>{st.last_sync ? relDay(st.last_sync) : "עוד לא"}</b>
            </div>
          )}
          {st.connected && st.last_result && <div className="muted" style={{ fontSize: 13 }}>{summary(st.last_result)}</div>}
          {st.error && <div className="banner err" role="alert" style={{ marginTop: 8 }}>{st.error}</div>}
          {st.connected && st.wide_scope && (
            <div className="banner" role="note" style={{ marginTop: 8 }} data-testid="gcal-wide-scope">
              כדאי לחבר מחדש כדי לצמצם הרשאות{" "}
              <button
                className="btn sm"
                disabled={!!busy || !st.configured}
                onClick={async () => {
                  if (!(await askConfirm({ title: "לחבר מחדש את יומן גוגל?", body: "החיבור הנוכחי יבוטל, ותתבקשו לאשר שוב בגוגל (הרשאות קריאה בלבד). ההגדרות נשמרות.", verb: "חיבור מחדש", danger: false }))) return;
                  run("reconnect", async () => {
                    const r = await gcalCall<{ url: string }>("gcal_reconnect");
                    window.location.href = r.url;
                  });
                }}
              >
                {busy === "reconnect" ? "פותח את גוגל…" : "חיבור מחדש"}
              </button>
            </div>
          )}
          {!st.configured && <div className="banner" style={{ marginTop: 8 }}>החיבור ליומן גוגל עוד לא הוגדר בשרת. צריך לפנות למי שהקים את המערכת.</div>}
          {err && <div className="banner err" role="alert" style={{ marginTop: 8 }}>{err}</div>}
          {st.connected && <GcalCalendars onSaved={load} />}
          {st.connected && <GcalSafety st={st} busy={busy} run={run} />}
          {st.connected && st.write && <GcalWriteAdvanced w={st.write} scope={st.granted_scope ?? null} busy={busy} run={run} call={gcalCall} />}
          <div className="row" style={{ marginTop: 10, gap: 8, flexWrap: "wrap" }}>
            {!st.connected ? (
              <button
                className="btn pri"
                disabled={!st.configured || !!busy}
                onClick={() =>
                  run("connect", async () => {
                    const r = await gcalCall<{ url: string }>("gcal_connect");
                    window.location.href = r.url; // לגוגל, ובחזרה להגדרות
                  })
                }
              >
                {busy === "connect" ? "פותח את גוגל…" : "חיבור יומן גוגל"}
              </button>
            ) : (
              <>
                <button
                  className="btn pri"
                  disabled={!!busy}
                  onClick={() =>
                    run("sync", async () => {
                      await gcalCall("gcal_sync");
                      await refreshAll();
                      toast("היומן סונכרן ✓");
                    })
                  }
                >
                  {busy === "sync" ? "מסנכרן…" : "🔄 סנכרן עכשיו"}
                </button>
                <button
                  className="btn danger"
                  disabled={!!busy}
                  onClick={async () => {
                    if (!(await askConfirm({ title: "לנתק את יומן גוגל?", body: "הסנכרון ייעצר. מה שכבר ביומנים נשאר.", verb: "ניתוק" }))) return;
                    run("disconnect", async () => {
                      await gcalCall("gcal_disconnect");
                      toast("יומן גוגל נותק");
                    });
                  }}
                >
                  ניתוק
                </button>
              </>
            )}
          </div>
        </>
      )}
    </div>
    {/* כל חלק בכרטיס משלו (בתוך "חיבורים" בהגדרות): לידים מהגיליון, תיקי אירוע, "אולי כפול" */}
    {st?.connected && st.intake && (
      <div className="card conn-card" id="sheet-intake" style={{ marginBottom: 20 }}>
        <SheetIntake s={st.intake} busy={busy} run={run} />
      </div>
    )}
    {st?.connected && st.events_import && (
      <div className="card conn-card" id="event-files" style={{ marginBottom: 20 }}>
        <EventFilesImport s={st.events_import} busy={busy} run={run} />
      </div>
    )}
    {st?.connected && st.closed_events && <ClosedEvents status={st.closed_events} dates={st.closed_dates} />}
    <div className="card conn-card" id="dup-recheck" style={{ marginBottom: 20 }}>
      <DupRecheck busy={busy} run={run} />
    </div>
    </>
  );
}

/** במסך היומן: "🔄 סנכרן עכשיו" (מנהלים, במערכת האמיתית, כשיש חיבור) */
export function GcalSyncButton() {
  const { me, toast, refreshAll } = useStore();
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (onServer() && me?.role === "admin") gcalCall<GcalStatus>("gcal_status").then((s) => setConnected(s.connected), () => {});
  }, [me?.role]);
  if (!connected) return null;
  return (
    <button
      className="btn"
      disabled={busy}
      title="סנכרון עם יומן גוגל"
      onClick={async () => {
        setBusy(true);
        try {
          await gcalCall("gcal_sync");
          await refreshAll();
          toast("היומן סונכרן עם גוגל ✓");
        } catch (e) {
          toast((e as Error).message);
        }
        setBusy(false);
      }}
    >
      {busy ? "מסנכרן…" : "🔄 גוגל"}
    </button>
  );
}

/** אחרי החיבור: היומנים בחשבון, ולכל אחד קטגוריה או "לא לסנכרן". ברירת מחדל: "רבר הפקה" (היומן הראשי) + שלושת יומני הפגישות */
function GcalCalendars({ onSaved }: { onSaved(): void }) {
  const { settings, toast, refreshAll } = useStore();
  const cats = calendarCats(settings);
  const [cals, setCals] = useState<GCal[] | null>(null);
  const [pick, setPick] = useState<Record<string, string>>({});
  const [def, setDef] = useState(cats.find((c) => c.gcal_default)?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    gcalCall<{ calendars: GCal[] }>("gcal_calendars").then(
      (r) => {
        setCals(r.calendars);
        setPick(Object.fromEntries(r.calendars.map((c) => [c.id, c.cat])));
      },
      (e) => setErr((e as Error).message),
    );
  }, []);
  if (err) return <div className="banner err" style={{ marginTop: 8 }}>{err}</div>;
  if (!cals) return <p className="muted">טוען את היומנים…</p>;
  const usedBy = (cat: string, except: string) => Object.entries(pick).some(([id, c]) => c === cat && id !== except);
  const mapped = cats.filter((c) => Object.values(pick).includes(c.id));
  return (
    <div className="gcal-cals" style={{ marginTop: 12 }}>
      <h3 style={{ fontSize: 15, margin: "0 0 6px" }}>היומנים בחשבון</h3>
      {cals.map((c) => (
        <div key={c.id} className="field gcal-cal">
          <span className="row" style={{ gap: 8 }}>
            <i className="gcal-dot" style={{ background: c.color || "#999" }} aria-hidden="true" />
            {c.summary}
            {c.primary && <small className="muted">(ראשי)</small>}
          </span>
          <select
            value={pick[c.id] ?? ""}
            disabled={!c.writable}
            aria-label={`קטגוריה ליומן ${c.summary}`}
            title={c.writable ? "" : "יומן לקריאה בלבד: לא ניתן לסנכרן"}
            onChange={(e) => setPick((p) => ({ ...p, [c.id]: e.target.value }))}
          >
            <option value="">לא לסנכרן</option>
            {cats.map((k) => (
              <option key={k.id} value={k.id} disabled={usedBy(k.id, c.id)}>
                {k.label}
              </option>
            ))}
          </select>
        </div>
      ))}
      <div className="field">
        <span>פגישה בקטגוריה בלי יומן נכתבת ל:</span>
        <select value={mapped.some((m) => m.id === def) ? def : ""} onChange={(e) => setDef(e.target.value)} aria-label="יומן ברירת מחדל לפגישות">
          <option value="">לא לגוגל</option>
          {mapped.map((k) => (
            <option key={k.id} value={k.id}>
              {k.label}
            </option>
          ))}
        </select>
      </div>
      <p className="muted" style={{ fontSize: 12.5 }}>תאריכי חתונה של אירועים סגורים נכתבים ליומן של &quot;{cats.find((k) => k.id === "event")?.label ?? "אירוע"}&quot;.</p>
      <button
        className="btn pri sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await gcalCall("gcal_map_save", { mapping: pick, default_cat: def || undefined });
            await refreshAll();
            toast("היומנים נשמרו. הסנכרון הבא ישתמש בבחירה החדשה");
            onSaved();
          } catch (e) {
            setErr((e as Error).message);
          }
          setBusy(false);
        }}
      >
        {busy ? "שומר…" : "שמירת היומנים"}
      </button>
    </div>
  );
}

type Run = (what: string, fn: () => Promise<void>) => Promise<void>;
/** בטיחות הסנכרון: בדיקה בלי לשנות, אישור מחיקות שנעצרו, מצב ניסיון קבוע ויומן ניסיון לסנכרון הראשון */
function GcalSafety({ st, busy, run }: { st: GcalStatus; busy: string; run: Run }) {
  const { toast, refreshAll } = useStore();
  const [cals, setCals] = useState<GCal[] | null>(null);
  const [test, setTest] = useState(st.test_cal ?? "");
  useEffect(() => {
    gcalCall<{ calendars: GCal[] }>("gcal_calendars").then((r) => setCals(r.calendars), () => setCals([]));
  }, []);
  const dry = st.last_dry;
  return (
    <div style={{ marginTop: 12, paddingTop: 10, borderTop: "1px solid var(--line2)" }}>
      <b>🛡️ בטיחות</b>
      <label className="row" style={{ gap: 6, marginTop: 6, fontSize: 14, fontWeight: 600 }}>
        <input type="checkbox" checked disabled readOnly />
        קריאה בלבד מגוגל (קבוע)
      </label>
      <p className="muted" style={{ fontSize: 13 }}>
        {st.read_only !== false
          ? "מגוגל למערכת בלבד: המערכת לא כותבת ולא מוחקת כלום ביומני גוגל. פריטים מגוגל עורכים בגוגל; מה שנוצר כאן נשאר רק במערכת."
          : "סנכרון בשני הכיוונים: המערכת כותבת ומוחקת ביומני גוגל."}
      </p>
      <p className="muted" style={{ fontSize: 13 }}>
        יותר מ-{st.max_deletes ?? 25} מחיקות, או יותר מ-50 אירועים חדשים בגוגל, בבת אחת, נעצרים עד שמנהל מאשר (בסנכרון האמיתי הראשון זה צפוי). מערכת או יומן שחזרו ריקים לא גורמים למחיקה.
      </p>
      {!!st.held_detail?.length && (
        <ul className="muted" style={{ fontSize: 13, margin: "4px 0 6px", paddingInlineStart: 18 }}>
          {st.held_detail.map((h) => (
            <li key={h.cal + h.reason}>
              {h.reason === "unmapped" ? (
                <>
                  היומן &quot;{h.name}&quot; הוסר מהמיפוי: {h.n} פגישות יוסרו מהמערכת – לאשר? (אם זו טעות: מחברים אותו שוב לקטגוריה למטה)
                </>
              ) : (
                <>
                  {h.n} מחיקות ממתינות מיומן &quot;{h.name}&quot; (לא נמצאו בגוגל)
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {!!st.held && (
        <button
          className="btn danger sm"
          disabled={!!busy}
          onClick={async () => {
            if (!(await askConfirm({ title: `לאשר ${st.held} פעולות שהסנכרון עצר?`, body: "מחיקות / אירועים חדשים. כדאי קודם \"בדיקה בלי לשנות\" ולוודא שזה מכוון.", verb: "אישור" }))) return;
            run("allow", async () => {
              await gcalCall("gcal_sync", { allow_deletes: true });
              await refreshAll();
              toast("בוצע ✓");
            });
          }}
        >
          {busy === "allow" ? "מבצע…" : `אישור ${st.held} פעולות שנעצרו`}
        </button>
      )}
      <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 8 }}>
        <button className="btn sm" disabled={!!busy} onClick={() => run("dry", async () => void (await gcalCall("gcal_sync", { dry: true })))}>
          {busy === "dry" ? "בודק…" : "🔍 בדיקה בלי לשנות"}
        </button>
      </div>
      {dry && (
        <details style={{ marginTop: 6 }}>
          <summary className="muted" style={{ fontSize: 13 }}>
            בדיקה אחרונה ({relDay(dry.at)}): {summary(dry)}
          </summary>
          <ul style={{ fontSize: 12.5, maxHeight: 200, overflow: "auto", margin: "6px 0", overflowWrap: "anywhere" }}>
            {dry.plan.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
            {!dry.plan.length && <li>אין שינויים</li>}
          </ul>
        </details>
      )}
      <label className="row" style={{ gap: 6, marginTop: 8, fontSize: 14 }}>
        <input
          type="checkbox"
          checked={!!st.dry_run}
          disabled={!!busy}
          onChange={(e) => run("opts", async () => void (await gcalCall("gcal_options_save", { dry_run: e.target.checked, test_cal: st.test_cal ?? "" })))}
        />
        מצב ניסיון קבוע (גם הסנכרון האוטומטי רק בודק, לא כותב)
      </label>
      <div className="field" style={{ marginTop: 8, flexWrap: "wrap", minWidth: 0 }}>
        <span>יומן ניסיון לסנכרון הראשון</span>
        <select value={test} disabled={!!busy || !cals} onChange={(e) => setTest(e.target.value)} style={{ maxWidth: "100%", minWidth: 0 }}>
          <option value="">— בלי (היומנים האמיתיים) —</option>
          {(cals ?? []).filter((c) => c.writable).map((c) => (
            <option key={c.id} value={c.id}>
              {c.summary}
            </option>
          ))}
        </select>
        {test !== (st.test_cal ?? "") && (
          <button className="btn sm pri" disabled={!!busy} onClick={() => run("opts", async () => void (await gcalCall("gcal_options_save", { dry_run: !!st.dry_run, test_cal: test })))}>
            שמירה
          </button>
        )}
      </div>
      {st.test_cal && <div className="banner" style={{ marginTop: 6 }}>הסנכרון כותב וקורא רק מיומן הניסיון. היומנים האמיתיים לא נגעים עד שמבטלים.</div>}
    </div>
  );
}

/** לידים חדשים מהגיליון של רבר (קריאה בלבד), כל 5 דקות עם הסנכרון */
function SheetIntake({ s, busy, run }: { s: IntakeStatus; busy: string; run: Run }) {
  const { toast, refreshAll } = useStore();
  const [sheet, setSheet] = useState(s.sheet_id ?? "");
  const [tabs, setTabs] = useState(s.tabs.join(", "));
  const save = (dry: boolean) =>
    run("intake-save", async () => void (await gcalCall("gcal_intake_save", { sheet_id: sheet, tabs: tabs.split(",").map((t) => t.trim()).filter(Boolean), dry_run: dry })));
  const last = s.last;
  return (
    <div style={{ marginTop: 12, paddingTop: 10, borderTop: "1px solid var(--line2)" }} data-enter-scope>
      <b>📥 לידים חדשים מהגיליון</b>
      <p className="muted" style={{ fontSize: 13 }}>
        כל 5 דקות המערכת קוראת את הגיליון (בלי לשנות בו כלום) ומכניסה לידים חדשים. אותו טלפון עם שם מתאים מתאחד לליד הקיים; שם אחר מסומן &quot;⚠️ אולי כפול&quot;. יותר מ-{s.max} חדשים בבת אחת נעצרים.
      </p>
      <div className="field" style={{ flexWrap: "wrap", minWidth: 0 }}>
        <span>קישור לגיליון</span>
        <input dir="ltr" style={{ maxWidth: "100%", minWidth: 0, flex: 1 }} value={sheet} onChange={(e) => setSheet(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" />
      </div>
      <div className="field" style={{ flexWrap: "wrap", minWidth: 0 }}>
        <span>לשוניות (מופרדות בפסיק)</span>
        <input style={{ maxWidth: "100%", minWidth: 0, flex: 1 }} value={tabs} onChange={(e) => setTabs(e.target.value)} />
      </div>
      <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 8 }}>
        <button className="btn sm pri" data-enter-primary disabled={!!busy} onClick={() => save(s.dry_run)}>
          שמירה
        </button>
        {s.sheet_id && (
          <>
            <button className="btn sm" disabled={!!busy} onClick={() => run("intake-dry", async () => void (await gcalCall("gcal_intake_run", { dry: true })))}>
              🔍 בדיקה בלי לשנות
            </button>
            <button
              className="btn sm"
              disabled={!!busy}
              onClick={async () => {
                if (!(await askConfirm({ title: "לסמן את כל השורות שבגיליון כ'נקראו'?", body: "מעכשיו ייכנסו רק שורות חדשות. לידים לא נוצרים.", verb: "סימון", danger: false }))) return;
                run("intake-mark", async () => {
                  const r = await gcalCall<{ marked: number }>("gcal_intake_mark_all");
                  toast(`${r.marked} שורות סומנו כנקראו ✓`);
                });
              }}
            >
              סמן הכל כנקרא
            </button>
            {!!s.held && (
              <button
                className="btn sm danger"
                disabled={!!busy}
                onClick={async () => {
                  if (!(await askConfirm({ title: `להכניס ${s.held} לידים חדשים בבת אחת?`, body: "הם נעצרו כי היו יותר מדי בבת אחת.", verb: "הכנסה", danger: false }))) return;
                  run("intake-allow", async () => {
                    await gcalCall("gcal_intake_run", { allow: true });
                    await refreshAll();
                  });
                }}
              >
                אישור {s.held} לידים שנעצרו
              </button>
            )}
          </>
        )}
      </div>
      {s.sheet_id && (
        <label className="row" style={{ gap: 6, marginTop: 8, fontSize: 14 }}>
          <input type="checkbox" checked={s.dry_run} disabled={!!busy} onChange={(e) => save(e.target.checked)} />
          מצב ניסיון (רק סופר, לא מכניס לידים)
        </label>
      )}
      {s.sheet_id && <IntakeAssign s={s} busy={busy} run={run} />}
      {s.last_run && (
        <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>
          ריצה אחרונה {relDay(s.last_run)}
          {last ? ` · ${last.dry ? "בדיקה: " : ""}${last.new} שורות חדשות · ${last.created} לידים חדשים · ${last.merged} אוחדו · ${last.flagged} "אולי כפול"${last.followups ? ` · פולואפ מהגיליון: ${last.followups}` : ""}${last.followups_kept ? ` · ${last.followups_kept} נשארו כמו ברבר` : ""}` : ""}
        </div>
      )}
      {s.sheet_id && <IntakeDrift />}
      {s.error && <div className="banner err" role="alert" style={{ marginTop: 6 }}>{s.error}</div>}
    </div>
  );
}

/** דוח פערים (תוכנית המועצה 17.12, שלב 2): שדות שהצוות שינה במערכת והגיליון אומר אחרת. קריאה בלבד: המערכת לא משתנה. נטען רק כשפותחים */
function IntakeDrift() {
  type Item = { id: string; name: string; field: string; sheet: string; system: string };
  const [d, setD] = useState<{ at: string | null; total: number; items: Item[] } | null>(null);
  const [err, setErr] = useState("");
  return (
    <details
      style={{ marginTop: 8 }}
      data-testid="intake-drift"
      onToggle={(e) => {
        if (!(e.target as HTMLDetailsElement).open || d) return;
        gcalCall<{ at: string | null; total: number; items: Item[] }>("gcal_intake_drift").then(setD, (x) => setErr(String(x?.message ?? x)));
      }}
    >
      <summary style={{ fontSize: 13.5, cursor: "pointer" }}>🔎 פערים בין הגיליון למערכת{d ? ` (${d.total})` : ""}</summary>
      <p className="muted" style={{ fontSize: 12.5, margin: "4px 0" }}>
        שדות שמישהו מהצוות שינה במערכת, ובגיליון כתוב משהו אחר. המערכת לא משתנה לבד: אם הגיליון צודק, מתקנים בכרטיס הליד.
      </p>
      {err && <div className="banner err">{err}</div>}
      {!d && !err && <div className="muted" style={{ fontSize: 13 }}>טוען…</div>}
      {d && !d.items.length && <div className="muted" style={{ fontSize: 13 }}>אין פערים{d.at ? ` (נבדק ${relDay(d.at)})` : ""}.</div>}
      {d && d.items.length > 0 && (
        <ul style={{ margin: "4px 18px 0", fontSize: 13, display: "flex", flexDirection: "column", gap: 4 }}>
          {d.items.map((x, i) => (
            <li key={x.id + x.field + i}>
              <a href={`/leads/view?id=${encodeURIComponent(x.id)}`}>{x.name || "ליד"}</a> · <b>{x.field}</b>: בגיליון &quot;{x.sheet}&quot; · במערכת &quot;{x.system || "ריק"}&quot;
            </li>
          ))}
        </ul>
      )}
      {d && d.total > d.items.length && <div className="muted" style={{ fontSize: 12.5 }}>מוצגים {d.items.length} מתוך {d.total}</div>}
    </details>
  );
}

/** שיוך אוטומטי של לידים חדשים מהגיליון: בתורות בין העובדים שנבחרו, עם פולואפ ליום העבודה הבא ב-10:00 */
function IntakeAssign({ s, busy, run }: { s: IntakeStatus; busy: string; run: Run }) {
  const { db, toast } = useStore();
  const [on, setOn] = useState(!!s.auto_assign);
  const [ids, setIds] = useState<string[]>(s.assignees ?? []);
  const members = db.members.filter((m) => m.active);
  const save = (nextOn: boolean, nextIds: string[]) =>
    run("intake-assign", async () => {
      await gcalCall("gcal_intake_assign_save", { auto_assign: nextOn, assignees: nextIds });
      setOn(nextOn);
      setIds(nextIds);
      toast("נשמר ✓");
    });
  return (
    <div className="intake-assign" style={{ marginTop: 10 }}>
      <label className="row" style={{ gap: 6, fontSize: 14 }}>
        <input type="checkbox" role="switch" checked={on} disabled={!!busy} onChange={(e) => save(e.target.checked, ids)} />
        שיוך אוטומטי של לידים חדשים
      </label>
      {on && (
        <fieldset style={{ border: 0, padding: 0, margin: "6px 0 0" }}>
          <legend className="muted" style={{ fontSize: 13 }}>
            מי מקבל לידים (בתורות). בלי בחירה: כל הצוות חוץ ממנהלים. כל ליד חדש מקבל גם פולואפ ליום העבודה הבא ב-10:00
          </legend>
          <div className="row" style={{ gap: 6, flexWrap: "wrap", marginTop: 6 }}>
            {members.map((m) => {
              const sel = ids.includes(m.id);
              return (
                <button key={m.id} type="button" className={"fl" + (sel ? " on" : "")} aria-pressed={sel} disabled={!!busy} onClick={() => save(on, sel ? ids.filter((x) => x !== m.id) : [...ids, m.id])}>
                  {m.name}
                </button>
              );
            })}
          </div>
        </fieldset>
      )}
    </div>
  );
}
