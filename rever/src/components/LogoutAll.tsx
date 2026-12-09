"use client";
import { friendlyError } from "@/lib/errors";
import { useState } from "react";
import { onServer, sheetsCall } from "@/lib/repo";
import { useAuth } from "@/lib/auth";

/** "התנתקות מכל המכשירים": כל הכניסות של העובד (גם "זכור את המכשיר") מפסיקות לעבוד, כולל במכשיר הזה */
export function LogoutAll() {
  const { lock } = useAuth();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!onServer()) return null;
  return (
    <div className="card" style={{ marginBottom: 20 }}>
      <h2>🚪 התנתקות מכל המכשירים</h2>
      <p className="muted" style={{ fontSize: 13.5 }}>אם טלפון אבד או שנכנסת ממחשב של מישהו אחר: כל הכניסות שלך מתנתקות, גם כאן. נכנסים מחדש עם הקוד.</p>
      {err && (
        <div className="banner err" role="alert">
          {err}
        </div>
      )}
      <button
        className="btn danger"
        disabled={busy}
        onClick={async () => {
          if (!confirm("להתנתק מכל המכשירים (גם מהמכשיר הזה)?")) return;
          setBusy(true);
          setErr("");
          try {
            await sheetsCall("logout_all");
            lock();
          } catch (e) {
            setErr(friendlyError(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "מנתק…" : "התנתקות מכל המכשירים"}
      </button>
    </div>
  );
}
