"use client";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { adminModeToken, onServer, sheetsCall } from "@/lib/repo";
import { useStore } from "@/lib/store";
import { Modal } from "./ui";

/**
 * מצב מנהל: עלות לרבר, שולם לספק, רווח ושכר הפקה, והכספת. נפתח רק אחרי הקלדת הקוד האישי שוב (admin_mode_unlock),
 * ל-15 דקות או עד שיוצאים מהכרטיס / מהכספת. בלי האסימון השרת לא שולח את השדות בכלל (גם לא למנהל).
 * קוד שגוי נספר באותה נעילה של הכניסה. בדמו (בלי שרת): הקוד נבדק מול קוד הדמו של העובד.
 */
const subscribe = (f: () => void) => {
  window.addEventListener("rever:admin-mode", f);
  const t = setInterval(f, 15000); // תפוגה
  return () => (window.removeEventListener("rever:admin-mode", f), clearInterval(t));
};
let demoAm: { exp: number; vault: boolean } | null = null;
const snap = () => {
  const t = adminModeToken.get();
  if (t) return `${t.exp}|${t.vault ? 1 : 0}`;
  return demoAm && demoAm.exp > Date.now() ? `d${demoAm.exp}|${demoAm.vault ? 1 : 0}` : "";
};

export function useAdminMode() {
  const { can, me, refreshAll } = useStore();
  const s = useSyncExternalStore(subscribe, snap, () => "");
  const allowed = can("admin_mode") || can("vault");
  const lock = useCallback(() => {
    const was = !!snap();
    adminModeToken.set(null);
    demoAm = null;
    window.dispatchEvent(new Event("rever:admin-mode"));
    if (was && onServer()) refreshAll(); // העלויות יוצאות מהזיכרון
  }, [refreshAll]);
  const unlock = useCallback(
    async (pin: string) => {
      if (!onServer()) {
        if (me?.pin && pin !== me.pin) throw new Error("קוד שגוי");
        demoAm = { exp: Date.now() + 15 * 60000, vault: can("vault") };
        window.dispatchEvent(new Event("rever:admin-mode"));
        return;
      }
      const r = await sheetsCall<{ am: string; exp: number; admin_mode: boolean; vault: boolean }>("admin_mode_unlock", { pin });
      adminModeToken.set({ token: r.am, exp: r.exp, adminMode: r.admin_mode, vault: r.vault });
      refreshAll(); // טעינה מחדש עם העלויות
    },
    [me?.pin, can, refreshAll],
  );
  return { on: !!s, vault: s.endsWith("|1"), allowed, lock, unlock };
}

/** נועל כשיוצאים מהמסך (כרטיס האירוע / הליד). רענון / טעינה מחדש של אותו כרטיס לא נועל */
export function useAdminModeScope() {
  const { lock } = useAdminMode();
  useEffect(() => {
    const here = window.location.pathname + window.location.search;
    return () => void setTimeout(() => window.location.pathname + window.location.search !== here && lock(), 0);
  }, [lock]);
}

/** הכפתור: "🔒 מצב מנהל" → הקלדת הקוד. פתוח: "🔓 מצב מנהל · הסתר" */
export function AdminModeButton({ label = "מצב מנהל" }: { label?: string }) {
  const am = useAdminMode();
  const [asking, setAsking] = useState(false);
  if (!am.allowed) return null;
  return (
    <>
      {am.on ? (
        <button className="btn am-on" onClick={am.lock} title="סגירת מצב מנהל (העלויות מוסתרות שוב)">
          🔓 {label} · הסתר
        </button>
      ) : (
        <button className="btn" onClick={() => setAsking(true)} title="עלות, שולם לספק, רווח ושכר הפקה">
          🔒 {label}
        </button>
      )}
      {asking && <UnlockModal onClose={() => setAsking(false)} />}
    </>
  );
}

export function UnlockModal({ onClose, onDone }: { onClose(): void; onDone?(): void }) {
  const am = useAdminMode();
  const [pin, setPin] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="🔒 מצב מנהל" onClose={onClose}>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          setErr("");
          try {
            await am.unlock(pin);
            onDone?.();
            onClose();
          } catch (x) {
            setErr((x as Error).message);
            setPin("");
          }
          setBusy(false);
        }}
      >
        <p className="muted full" style={{ fontSize: 13.5 }}>
          עלות לרבר, שולם לספק, רווח ושכר הפקה. מקלידים שוב את הקוד האישי. נפתח ל-15 דקות, או עד שיוצאים מהכרטיס.
        </p>
        <div className="f full">
          <label htmlFor="am-pin">הקוד האישי</label>
          <input id="am-pin" type="password" inputMode="numeric" autoComplete="off" autoFocus maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
        </div>
        {err && <div className="banner err full" role="alert">{err}</div>}
        <div className="mfoot full">
          <button className="btn pri" disabled={busy || pin.length < 4}>{busy ? "בודק…" : "פתיחה"}</button>
          <button type="button" className="btn" onClick={onClose}>
            ביטול
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** מסגרת כתומה סביב תוכן של מצב מנהל */
export function AdminFrame({ children }: { children: React.ReactNode }) {
  const am = useAdminMode();
  return <div className={am.on ? "am-frame" : undefined}>{children}</div>;
}

/** הכספת (מאזן, כספים, הוצאות): "כספת" + הקלדת הקוד שוב. נסגר כשיוצאים מהכספת */
export function VaultGate({ children }: { children: React.ReactNode }) {
  const { can } = useStore();
  const am = useAdminMode();
  const [asking, setAsking] = useState(false);
  const { lock } = am;
  // נסגר כשיוצאים מהכספת (מעבר בין "כספים" ל"מאזן" לא נועל)
  useEffect(() => () => void setTimeout(() => !/^\/(finance|balance)/.test(window.location.pathname.replace(/^\/demo\/rever/, "")) && lock(), 0), [lock]);
  if (!can("vault"))
    return (
      <div className="card empty">
        <h1 className="vault-h1">🔒 הכספת</h1>
        הכספת פתוחה רק למי שקיבל הרשאת &quot;כספת&quot;
      </div>
    );
  if (!am.on)
    return (
      <div className="card empty" style={{ display: "grid", gap: 12, justifyItems: "center" }}>
        <div style={{ fontSize: 32 }}>🔒</div>
        <h1 className="vault-h1">הכספת: מאזן, הוצאות העסק ותובנות</h1>
        <span className="muted">מקלידים שוב את הקוד האישי. נפתח ל-15 דקות, או עד שיוצאים מהכספת.</span>
        <button className="btn pri" onClick={() => setAsking(true)}>
          פתיחת הכספת
        </button>
        {asking && <UnlockModal onClose={() => setAsking(false)} />}
      </div>
    );
  return (
    <div className="am-frame">
      <div className="row" style={{ justifyContent: "flex-end", marginBottom: 8 }}>
        <button className="btn am-on" onClick={am.lock}>
          🔓 כספת פתוחה · סגירה
        </button>
      </div>
      {children}
    </div>
  );
}
