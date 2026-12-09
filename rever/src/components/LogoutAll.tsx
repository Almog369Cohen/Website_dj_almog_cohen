"use client";
import { friendlyError } from "@/lib/errors";
import { useState } from "react";
import { askConfirm } from "@/lib/confirm";
import { onServer, sheetsCall } from "@/lib/repo";
import { useAuth } from "@/lib/auth";
import { unsentCount, UNSENT_WARNING } from "@/lib/logout";

/** "התנתקות מכל המכשירים": כל הכניסות של העובד (גם "זכור את המכשיר") מפסיקות לעבוד, כולל במכשיר הזה */
export function LogoutAll() {
  const { lockAfterLogoutAll, staffId } = useAuth();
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
          if (!(await askConfirm({ title: "להתנתק מכל המכשירים?", body: "גם מהמכשיר הזה. בכל מכשיר צריך להיכנס מחדש עם הקוד.", verb: "התנתקות מכולם" }))) return;
          let n = 0;
          try {
            n = unsentCount(localStorage, staffId);
          } catch {}
          if (n && !(await askConfirm({ title: "יש שינויים שעוד לא נשמרו", body: UNSENT_WARNING(n), verb: "התנתקות בכל זאת" }))) return;
          setBusy(true);
          setErr("");
          try {
            await sheetsCall("logout_all");
            await lockAfterLogoutAll(); // השרת כבר ניתק; על שינויים שלא נשמרו כבר שאלנו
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
