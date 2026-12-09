"use client";
import { friendlyError } from "@/lib/errors";
import { useEffect, useState } from "react";
import { onServer, sheetsCall } from "@/lib/repo";
import { Fold } from "./Fold";

export interface ClientErrorRow { id: number; at: string; message: string; stack: string | null; route: string | null; version: string | null; ua: string | null }

/** דפדפן בקצרה מתוך user-agent: "Safari · iPhone" */
export function uaShort(ua: string | null) {
  if (!ua) return "";
  const b = /Edg\//.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /FxiOS|Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "";
  const d = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "";
  return [b, d].filter(Boolean).join(" · ");
}

function List() {
  const [rows, setRows] = useState<ClientErrorRow[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    sheetsCall<{ errors: ClientErrorRow[] }>("client_errors")
      .then((r) => setRows(r.errors))
      .catch((e) => setErr(friendlyError(e)));
  }, []);
  if (err) return <div className="banner err" role="alert">{err}</div>;
  if (!rows) return <p className="muted">טוען…</p>;
  if (!rows.length) return <p className="muted">אין שגיאות ב-30 הימים האחרונים 🎉</p>;
  return (
    <ul className="cerr-list">
      {rows.map((r) => (
        <li key={r.id}>
          <div className="cerr-head">
            <b dir="auto">{r.message}</b>
            <span className="muted">
              {new Date(r.at).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" })} · <span dir="ltr">{r.route || "/"}</span>
              {r.version ? ` · ${r.version}` : ""}
              {uaShort(r.ua) ? ` · ${uaShort(r.ua)}` : ""}
            </span>
          </div>
          {r.stack && (
            <details>
              <summary>פרטים טכניים</summary>
              <pre dir="ltr" tabIndex={0}>{r.stack}</pre>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}

/** הגדרות (מנהל): "שגיאות אחרונות" — מה נשבר אצל מישהו בדפדפן. נטען רק כשפותחים */
export function ClientErrorsSettings() {
  if (!onServer()) return null;
  return (
    <Fold id="client-errors" title="🐞 שגיאות אחרונות" summary="תקלות שקרו אצל עובדים בדפדפן (30 יום)" lazy>
      <List />
    </Fold>
  );
}
