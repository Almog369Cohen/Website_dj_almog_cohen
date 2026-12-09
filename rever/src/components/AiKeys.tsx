"use client";
import { useCallback, useEffect, useState } from "react";
import { askConfirm } from "@/lib/confirm";
import { onServer, sheetsCall } from "@/lib/repo";
import { useStore } from "@/lib/store";
import { relDay } from "@/lib/format";

interface AiKey { id: string; label?: string; created: string; last_used?: string; revoked?: string }

/**
 * הגדרות → "🤖 חיבור ל-ChatGPT" (מנהלים, במערכת האמיתית בלבד): יצירת מפתח אישי (מוצג פעם אחת), רשימה וביטול.
 * המפתח נותן ל-ChatGPT לפעול בשמי, בלי כסף / מחיקה / הגדרות. החלפת הקוד האישי מבטלת את כל המפתחות שלי.
 * הדרכה: docs/CHATGPT.md
 */
export function AiKeysSettings() {
  const { me, toast } = useStore();
  const [keys, setKeys] = useState<AiKey[] | null>(null);
  const [fresh, setFresh] = useState<{ key: string; url: string | null; pathUrl?: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const run = useCallback(async (action: string, payload: Record<string, unknown> = {}) => {
    setErr("");
    try {
      const r = await sheetsCall<{ keys: AiKey[]; key?: string; url?: string | null; path_url?: string | null }>(action, payload);
      setKeys(r.keys ?? []);
      return r;
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);
  useEffect(() => {
    if (onServer() && me?.role === "admin") run("ai_keys");
  }, [run, me?.role]);
  if (!onServer() || me?.role !== "admin") return null;
  const active = (keys ?? []).filter((k) => !k.revoked);
  return (
    <div className="card" style={{ marginBottom: 20 }}>
      <h2>🤖 חיבור ל-ChatGPT</h2>
      <p className="muted" style={{ fontSize: 13.5 }}>
        מפתח אישי שמחבר את ChatGPT שלך למערכת: חיפוש לידים, עדכון סטאטוס והערות, משימות ולו&quot;ז. כל שינוי נרשם בשמך עם &quot;(AI)&quot;.
        בלי מחירים, תשלומים, מחיקה או שליחת הודעות. החלפת הקוד האישי מבטלת את המפתחות.
      </p>
      {fresh && (
        <div className="banner" role="status" style={{ display: "grid", gap: 8 }}>
          <b>החיבור ל-ChatGPT (המפתח מוצג רק עכשיו, פעם אחת):</b>
          {fresh.url && (
            <>
              <small className="muted">כתובת השרת (MCP Server URL):</small>
              <code dir="ltr" style={{ wordBreak: "break-all", userSelect: "all", fontSize: 13 }}>{fresh.url}</code>
            </>
          )}
          {fresh.pathUrl && (
            <>
              <small className="muted">ל-ChatGPT בלי OAuth (זמני, No authentication): הכתובת עם המפתח בתוכה</small>
              <code dir="ltr" style={{ wordBreak: "break-all", userSelect: "all", fontSize: 13 }}>{fresh.pathUrl}</code>
            </>
          )}
          <small className="muted">אימות: Bearer / API key. המפתח:</small>
          <code dir="ltr" style={{ wordBreak: "break-all", userSelect: "all", fontSize: 13 }}>{fresh.key}</code>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            {fresh.url && (
              <button className="btn sm" onClick={() => navigator.clipboard?.writeText(fresh.url!).then(() => toast("הכתובת הועתקה"), () => toast("סמנו והעתיקו ידנית"))}>
                📋 העתקת הכתובת
              </button>
            )}
            <button className="btn sm pri" onClick={() => navigator.clipboard?.writeText(fresh.key).then(() => toast("המפתח הועתק. מדביקים ב-ChatGPT ← Connectors ← אימות"), () => toast("סמנו והעתיקו ידנית"))}>
              📋 העתקת המפתח
            </button>
            <button className="btn sm" onClick={() => setFresh(null)}>
              שמרתי, אפשר להסתיר
            </button>
          </div>
          <small className="muted">מי שיש לו את המפתח הזה יכול לפעול בשמך. לא שולחים אותה לאף אחד. אם היא דלפה: מבטלים כאן ויוצרים חדשה.</small>
        </div>
      )}
      {err && <div className="banner err" role="alert">{err}</div>}
      {active.map((k) => (
        <div key={k.id} className="row" style={{ justifyContent: "space-between", padding: "8px 0", borderTop: "1px solid var(--line2)", flexWrap: "wrap" }}>
          <span>
            🔑 {k.label || "ChatGPT"} <small className="muted">· נוצר {relDay(k.created, false)} · {k.last_used ? `שימוש אחרון ${relDay(k.last_used, false)}` : "עוד לא בשימוש"}</small>
          </span>
          <button
            className="btn sm danger"
            disabled={busy}
            onClick={async () => {
              if (!(await askConfirm({ title: "לבטל את המפתח?", body: "ChatGPT יפסיק לגשת למערכת עד שתיצרו מפתח חדש.", verb: "ביטול המפתח" }))) return;
              setBusy(true);
              await run("ai_key_revoke", { id: k.id });
              setBusy(false);
              toast("המפתח בוטל");
            }}
          >
            ביטול
          </button>
        </div>
      ))}
      <div className="row" style={{ marginTop: 10 }}>
        <button
          className="btn pri"
          disabled={busy || keys === null}
          onClick={async () => {
            setBusy(true);
            const r = await run("ai_key_create", { label: "ChatGPT" });
            setBusy(false);
            if (r?.key) setFresh({ key: r.key, url: r.url ?? null, pathUrl: r.path_url ?? null });
          }}
        >
          {active.length ? "+ מפתח נוסף" : "יצירת מפתח לחיבור"}
        </button>
      </div>
    </div>
  );
}
