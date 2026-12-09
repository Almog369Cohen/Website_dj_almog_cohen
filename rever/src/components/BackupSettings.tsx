"use client";
import { useCallback, useEffect, useState } from "react";
import { fetchWithTimeout, onServer, sheetsToken, sheetsUrl } from "@/lib/repo";
import { useStore } from "@/lib/store";
import { relDay } from "@/lib/format";

interface Last { at: string; day: string; hm: string; rows: number; bytes: number; counts: Record<string, number>; trigger: "cron" | "manual"; by?: string }
interface Status { last: Last | null; failure: { at: string; error: string } | null; encrypted?: boolean }

const backupUrl = () => sheetsUrl()?.replace(/\/rever-api\/?$/, "/rever-backup") ?? null;
async function call<T>(action: string): Promise<T> {
  const url = backupUrl();
  if (!url) throw new Error("אין חיבור לשרת");
  const r = await fetchWithTimeout(url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ action, token: sheetsToken.get() }) }, 120000);
  const j = await r.json().catch(() => ({ error: "תקלה זמנית. נסו שוב בעוד רגע" }));
  if (j.error) throw new Error(j.error);
  return j as T;
}
const mb = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(b / 1024))}KB`);

/** הגדרות → "💾 גיבוי" (מנהלים, במערכת האמיתית): גיבוי אחרון, גיבוי עכשיו, הורדת הגיבוי האחרון */
export function BackupSettings() {
  const { me, toast } = useStore();
  const [st, setSt] = useState<Status | null>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    try {
      setSt(await call<Status>("backup_status"));
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);
  useEffect(() => {
    if (onServer() && me?.role === "admin") load();
  }, [me?.role, load]);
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
  };
  const last = st?.last;
  const failedAfter = st?.failure && (!last || st.failure.at > last.at);
  return (
    <div className="card" style={{ marginBottom: 20 }} data-testid="backup-settings">
      <h2>💾 גיבוי</h2>
      <p className="muted" style={{ fontSize: 13.5 }}>
        כל לילה ב-03:15 נשמר עותק של כל המערכת (לידים, אירועים, ספקים, משימות, הגדרות) במקום פרטי. נשמרים 30 הימים האחרונים, וגיבוי אחד מכל חודש לשנה. הקבצים שהועלו (חוזים, תמונות) לא בגיבוי הזה.
      </p>
      {!st ? (
        <p className="muted">{err || "טוען…"}</p>
      ) : (
        <>
          <div className="field">
            <span>גיבוי אחרון</span>
            <b>{last ? `✓ ${relDay(last.at)} · ${last.rows.toLocaleString("he-IL")} שורות · ${mb(last.bytes)}${last.trigger === "manual" && last.by ? ` (ידני: ${last.by})` : ""}` : "עוד לא היה"}</b>
          </div>
          {st.encrypted === false && (
            <div className="banner" role="note" style={{ marginTop: 8 }} data-testid="backup-unencrypted">
              הגיבוי לא מוצפן · להגדיר מפתח
            </div>
          )}
          {failedAfter && (
            <div className="banner err" role="alert" style={{ marginTop: 8 }}>
              {st.failure!.error} ({relDay(st.failure!.at)})
            </div>
          )}
          {err && <div className="banner err" role="alert" style={{ marginTop: 8 }}>{err}</div>}
          <div className="row" style={{ marginTop: 10, gap: 8, flexWrap: "wrap" }}>
            <button
              className="btn sm"
              disabled={!!busy}
              onClick={() =>
                run("now", async () => {
                  const r = await call<Last>("backup_run");
                  toast(`גיבוי נשמר ✓ ${r.rows.toLocaleString("he-IL")} שורות`);
                  await load();
                })
              }
            >
              {busy === "now" ? "מגבה…" : "גיבוי עכשיו"}
            </button>
            {last && (
              <button
                className="btn sm"
                disabled={!!busy}
                onClick={() =>
                  run("dl", async () => {
                    const r = await call<{ url: string }>("backup_download");
                    window.location.href = r.url; // קישור חתום ל-2 דקות
                  })
                }
              >
                ⬇️ הורדת הגיבוי האחרון
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
