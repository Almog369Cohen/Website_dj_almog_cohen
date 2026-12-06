"use client";
import { useCallback, useEffect, useState } from "react";
import { onServer, sheetsToken, sheetsUrl, fetchWithTimeout } from "@/lib/repo";
import { useStore } from "@/lib/store";
import { relDay } from "@/lib/format";

/** הכתובת של rever-gcal: לצד rever-api באותו פרויקט */
const gcalUrl = () => sheetsUrl()?.replace(/\/rever-api\/?$/, "/rever-gcal") ?? null;

interface GcalStatus {
  configured: boolean;
  connected: boolean;
  connected_by?: string | null;
  connected_at?: string | null;
  last_sync?: string | null;
  last_result?: { pulled: Record<string, number>; pushed: Record<string, number>; conflicts: string[] } | null;
  error?: string | null;
  calendar: string;
}

export async function gcalCall<T = Record<string, unknown>>(action: string): Promise<T> {
  const url = gcalUrl();
  if (!url) throw new Error("אין חיבור לשרת");
  const r = await fetchWithTimeout(url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ action, token: sheetsToken.get() }) }, 60000);
  const j = await r.json().catch(() => ({ error: "תקלה זמנית. נסו שוב בעוד רגע" }));
  if (j.error) throw new Error(j.error);
  return j as T;
}

const summary = (r: GcalStatus["last_result"]) => {
  if (!r) return "";
  const n = (o: Record<string, number>) => (o.created ?? 0) + (o.updated ?? 0) + (o.deleted ?? 0);
  return `מגוגל: ${n(r.pulled)} שינויים · לגוגל: ${n(r.pushed)} שינויים${r.conflicts?.length ? ` · ${r.conflicts.length} התנגשויות` : ""}`;
};

/** הגדרות → "🔗 חיבור יומן Google" (מנהלים, במערכת האמיתית): מצב, סנכרון אחרון, סנכרן עכשיו, ניתוק */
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
      const msg: Record<string, string> = { connected: "יומן Google חובר ✓ הסנכרון הראשון רץ עכשיו", cancelled: "החיבור בוטל", denied: "החיבור נדחה. נסו שוב מהמערכת", expired: "עבר יותר מדי זמן. נסו שוב", error: "החיבור לגוגל נכשל. נסו שוב" };
      toast(msg[back] ?? back);
      window.history.replaceState(null, "", window.location.pathname);
      if (back === "connected") setTimeout(load, 4000);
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
    <div className="card" style={{ marginBottom: 20 }}>
      <h2>🔗 חיבור יומן Google</h2>
      {!st ? (
        <p className="muted">{err || "טוען…"}</p>
      ) : (
        <>
          <p className="muted" style={{ fontSize: 13.5 }}>
            סנכרון בשני הכיוונים כל 5 דקות: מה שביומן Google נכנס ליומן המערכת (בצבע = הקטגוריה), ופגישות מהמערכת ותאריכי חתונה של אירועים סגורים נכתבים ליומן &quot;{st.calendar}&quot; בגוגל. שאר היומנים בחשבון לא נוגעים.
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
          {!st.configured && <div className="banner" style={{ marginTop: 8 }}>חסרים פרטי החיבור של Google בשרת (מדריך: docs/GOOGLE-CALENDAR.md).</div>}
          {err && <div className="banner err" role="alert" style={{ marginTop: 8 }}>{err}</div>}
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
                {busy === "connect" ? "פותח את Google…" : "חיבור יומן Google"}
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
                  onClick={() => {
                    if (!confirm("לנתק את יומן Google? הסנכרון ייעצר. מה שכבר ביומנים נשאר.")) return;
                    run("disconnect", async () => {
                      await gcalCall("gcal_disconnect");
                      toast("יומן Google נותק");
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
      title="סנכרון עם יומן Google"
      onClick={async () => {
        setBusy(true);
        try {
          await gcalCall("gcal_sync");
          await refreshAll();
          toast("היומן סונכרן עם Google ✓");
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
