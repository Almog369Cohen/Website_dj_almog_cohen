"use client";
import { BrandLogo } from "@/components/BrandLogo";
import { friendlyError } from "./errors";
import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { askConfirm } from "@/lib/confirm";
import { demoMembers, errorCode, sheetsCall, sheetsToken, sheetsUrl, supabase } from "./repo";

/** מזהה העובד מתוך האסימון שבמכשיר (בלי לבדוק חתימה: רק כדי להציג את המסך כשאין חיבור. השרת בודק בכל בקשה) */
function tokenStaff(t: string | null): string | null {
  try {
    const o = JSON.parse(atob(String(t).split(".")[0].replace(/-/g, "+").replace(/_/g, "/")));
    return o && o.typ === "staff" && typeof o.sid === "string" && o.exp > Date.now() ? o.sid : null;
  } catch {
    return null;
  }
}
import type { Member } from "./types";
import { initials } from "./format";
import { installErrorReporting } from "./errorReport";
import { composing, installEnterConfirm } from "./enterSubmit";
import { installPhoneInputs } from "./phoneInput";
import { installUnsavedGuard } from "./unsaved";
import { clearStaffDevice, DEVICE_TOKEN_PREFIX, unsentCount, UNSENT_WARNING } from "./logout";
import { clearAllDrafts, draftCount, setDraftOwner } from "./drafts";

/**
 * כניסה בשני שלבים:
 * 1. המכשיר מחובר לחשבון הגוגל של העסק (פעם אחת).
 * 2. כל עובד בוחר את עצמו ומקיש קוד אישי. גל וליאל = קוד מנהל.
 */
interface Auth {
  staffId: string;
  demo: boolean;
  /** התנתקות / החלפת עובד: חוזרים למסך הקוד. false = העובד בחר להישאר (יש שינויים שלא נשמרו). אפשר לחבר ישר ל-onClick */
  lock(): Promise<boolean>;
  /** אחרי "התנתקות מכל המכשירים" (השרת כבר ניתק): מנקים את המכשיר בלי לשאול */
  lockAfterLogoutAll(): Promise<boolean>;
  /** ניתוק המכשיר מחשבון הגוגל */
  signOutGoogle(): Promise<void>;
}
const Ctx = createContext<Auth | null>(null);
const DEMO_KEY = "rever-demo-staff";

type Stage = "loading" | "google" | "pick" | "in";

export function AuthProvider({ children }: { children: React.ReactNode }) {
  useEffect(installEnterConfirm, []); // Enter = אישור בכל הטפסים (src/lib/enterSubmit.ts)
  useEffect(installPhoneInputs, []); // טלפון: ניקוי בהדבקה / ביציאה מהשדה (src/lib/phoneInput.ts)
  useEffect(installUnsavedGuard, []); // "יש שינויים שלא נשמרו" (src/lib/unsaved.ts)
  useEffect(installErrorReporting, []); // שגיאות מהדפדפן → "שגיאות אחרונות" בהגדרות (רק במערכת האמיתית)
  const sb = supabase();
  const sheets = !sb && !!sheetsUrl(); // מחובר לגוגל שיטס
  const demo = !sb && !sheets;
  const [stage, setStage] = useState<Stage>("loading");
  const [staffId, setStaffId] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  // טיוטות של שדות (drafts.ts) שייכות לעובד המחובר. פקיעת כניסה לא מוחקת אותן: אחרי כניסה מחדש של אותו עובד הן חוזרות
  useEffect(() => setDraftOwner(staffId), [staffId]);

  const checkStaff = useCallback(async () => {
    if (demo) {
      let id: string | null = null;
      // דמו: נזכר במכשיר (כמו "זכור" במערכת האמיתית), כדי שלשונית חדשה / אפליקציה מהמסך הבית לא יבקשו קוד שוב
      try {
        id = localStorage.getItem(DEMO_KEY) ?? sessionStorage.getItem(DEMO_KEY);
      } catch {}
      const ok = id && demoMembers().some((m) => m.id === id && m.active);
      setStaffId(ok ? id : null);
      setStage(ok ? "in" : "pick");
      return;
    }
    if (sheets) {
      if (!sheetsToken.get()) return setStage("pick");
      try {
        const r = await sheetsCall<{ me: { id: string } }>("me");
        setStaffId(r.me.id);
        setStage("in");
      } catch (e) {
        // אין חיבור (לא "קוד לא תקף"): נשארים מחוברים לפי האסימון שבמכשיר, כדי שהשינויים שממתינים במכשיר יוצגו
        // וישלחו כשהחיבור חוזר. השרת בודק את האסימון בכל בקשה, ואסימון לא תקף מנתק (rever:signed-out)
        const sid = errorCode(e) === "net" ? tokenStaff(sheetsToken.get()) : null;
        setStaffId(sid);
        setStage(sid ? "in" : "pick");
      }
      return;
    }
    const res = await fetch("/api/session", { credentials: "same-origin" });
    const data = await res.json().catch(() => ({}));
    if (data.me) {
      setStaffId(data.me.id);
      setStage("in");
    } else setStage("pick");
  }, [demo, sheets]);

  useEffect(() => {
    if (demo || sheets) {
      checkStaff();
      const onOut = () => (setStaffId(null), setStage("pick"));
      window.addEventListener("rever:signed-out", onOut);
      return () => window.removeEventListener("rever:signed-out", onOut);
    }
    const apply = (s: { access_token: string } | null) => {
      setToken(s?.access_token ?? null);
      if (!s) setStage("google");
      else checkStaff();
    };
    sb!.auth.getSession().then(({ data }) => apply(data.session));
    const { data } = sb!.auth.onAuthStateChange((_e, s) => {
      setToken(s?.access_token ?? null);
      if (!s) setStage("google");
    });
    const onOut = () => setStage("pick");
    window.addEventListener("rever:signed-out", onOut);
    return () => {
      data.subscription.unsubscribe();
      window.removeEventListener("rever:signed-out", onOut);
    };
  }, [sb, demo, sheets, checkStaff]);

  /**
   * התנתקות. opts.already: השרת כבר ניתק (למשל "התנתקות מכל המכשירים"), אז לא שולחים logout.
   * opts.force: בלי לשאול על שינויים שלא נשמרו. מחזיר false אם העובד בחר להישאר
   */
  const doLock = async (opts: { already?: boolean; force?: boolean } = {}): Promise<boolean> => {
    const out = await doLockInner(opts);
    if (out) clearAllDrafts(); // התנתקות מכוונת: טיוטות לא נשארות לעובד הבא באותו טאב
    return out;
  };
  const doLockInner = async (opts: { already?: boolean; force?: boolean }): Promise<boolean> => {
    if (demo) {
      try {
        sessionStorage.removeItem(DEMO_KEY);
        localStorage.removeItem(DEMO_KEY);
      } catch {}
    } else if (sheets) {
      if (staffId && !opts.force) {
        let n = 0;
        try {
          n = unsentCount(localStorage, staffId) + draftCount();
        } catch {}
        if (n && !(await askConfirm({ title: "יש שינויים שעוד לא נשמרו", body: UNSENT_WARNING(n), verb: "התנתקות בכל זאת" }))) return false;
      }
      // האסימון של המכשיר הזה בלבד נחסם בשרת (מכשירים אחרים של העובד נשארים מחוברים). כישלון (אין רשת) לא עוצר את ההתנתקות
      if (!opts.already && sheetsToken.get()) await sheetsCall("logout").catch(() => {});
      const handle = deviceStaff.get();
      sheetsToken.set(null);
      deviceStaff.set(null); // התנתקות: המכשיר לא זוכר יותר
      try {
        if (staffId) clearStaffDevice(localStorage, staffId, handle); // "מכשיר מוכר" + שינויים שלא נשמרו
        else if (handle) deviceToken.set(handle, null);
      } catch {}
    }
    else await fetch("/api/session", { method: "DELETE", credentials: "same-origin" });
    setStaffId(null);
    setStage("pick");
    return true;
  };

  const lock = () => doLock();

  if (stage === "loading") return <div className="empty">טוען…</div>;
  if (stage === "google") return <GoogleLogin />;
  if (stage === "pick" || !staffId)
    return (
      <StaffPicker
        demo={demo}
        sheets={sheets}
        token={token}
        onDone={(id) => {
          if (demo) {
            try {
              localStorage.setItem(DEMO_KEY, id);
            } catch {}
          }
          setStaffId(id);
          setStage("in");
        }}
        onSignOutGoogle={async () => {
          await sb?.auth.signOut();
        }}
      />
    );
  return (
    <Ctx.Provider value={{ staffId, demo, lock, lockAfterLogoutAll: () => doLock({ already: true, force: true }), signOutGoogle: async () => {
          if (await lock()) await sb?.auth.signOut();
        } }}>
      {children}
    </Ctx.Provider>
  );
}

export const useAuth = () => {
  const a = useContext(Ctx);
  if (!a) throw new Error("useAuth outside provider");
  return a;
};

/* ---------------- שלב 1: חשבון גוגל של העסק ---------------- */
function GoogleLogin() {
  const sb = supabase()!;
  const [err, setErr] = useState("");
  return (
    <div className="loginwrap">
      <div className="modal logincard">
        <BrandLogo size="login" />
        <div>
          <h3>רבר הפקות</h3>
          <div className="muted" style={{ marginTop: 4 }}>מערכת ניהול</div>
        </div>
        <button
          className="btn gbtn"
          onClick={async () => {
            setErr("");
            const { error } = await sb.auth.signInWithOAuth({
              provider: "google",
              options: { redirectTo: window.location.origin + "/today", queryParams: { prompt: "select_account" } },
            });
            if (error) setErr(error.message);
          }}
        >
          <GoogleIcon /> כניסה עם חשבון הגוגל של רבר
        </button>
        {err && <div className="banner err">{err}</div>}
        <div className="muted" style={{ fontSize: 13 }}>אחרי הכניסה כל עובד בוחר את עצמו ומקיש קוד אישי.</div>
      </div>
    </div>
  );
}

/* ---------------- שלב 2: בחירת עובד + קוד ---------------- */
type Staff = Pick<Member, "id" | "name" | "has_pin">;

/** העובד שהמכשיר זוכר ("זכור את המכשיר הזה"): נפתח ישר מסך הקוד שלו. "זה לא אני" / "התנתקות" מוחקים */
const DEVICE_KEY = "rever-device-staff";
/** מכשיר מוכר: אסימון מהשרת אחרי "זכור", לכל עובד. עוקף את ההשהיה אחרי טעויות של אחרים (עדיין צריך את הקוד) */
const DEVICE_TOKEN_KEY = DEVICE_TOKEN_PREFIX;
export const deviceToken = {
  get: (handle: string): string | null => {
    try {
      return localStorage.getItem(DEVICE_TOKEN_KEY + handle);
    } catch {
      return null;
    }
  },
  set: (handle: string, t: string | null | undefined) => {
    try {
      if (t) localStorage.setItem(DEVICE_TOKEN_KEY + handle, t);
      else localStorage.removeItem(DEVICE_TOKEN_KEY + handle);
    } catch {}
  },
};
export const deviceStaff = {
  get: (): string | null => {
    try {
      return localStorage.getItem(DEVICE_KEY);
    } catch {
      return null;
    }
  },
  set: (id: string | null) => {
    try {
      if (id) localStorage.setItem(DEVICE_KEY, id);
      else localStorage.removeItem(DEVICE_KEY);
    } catch {}
  },
};

function StaffPicker({
  demo,
  sheets,
  token,
  onDone,
  onSignOutGoogle,
}: {
  demo: boolean;
  sheets: boolean;
  token: string | null;
  onDone: (id: string) => void;
  onSignOutGoogle: () => Promise<void>;
}) {
  const [staff, setStaff] = useState<Staff[] | null>(null);
  const [setup, setSetup] = useState(false);
  const [sel, setSel] = useState<Staff | null>(null);
  const [pin, setPin] = useState("");
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [remember, setRemember] = useState(true);
  /** קוד ישן (פחות מ-6 ספרות): חייבים להחליף לפני שהמערכת נפתחת. האסימון נשמר רק אחרי ההחלפה */
  const [mustChange, setMustChange] = useState<{ token: string; id: string; old: string; handle: string; device?: string } | null>(null);
  /** קוד הקמה חד-פעמי (owner_setup): מנהל בלי קוד אישי קובע קוד בעצמו. לא בדמו */
  const [ownerSetup, setOwnerSetup] = useState(false);

  // לינק אישי (?u=<מזהה>) או עובד שהמכשיר זוכר: ישר למסך הקוד שלו (הלינק לבד לא נותן גישה: הקוד חובה)
  const pickInitial = (list: Staff[]) => {
    let want: string | null = null;
    try {
      want = new URLSearchParams(window.location.search).get("u");
    } catch {}
    const s0 = list.find((x) => x.id === (want || deviceStaff.get()));
    if (s0) setSel(s0);
  };
  const notMe = () => {
    deviceStaff.set(null);
    try {
      const u = new URL(window.location.href);
      if (u.searchParams.has("u")) (u.searchParams.delete("u"), history.replaceState(null, "", u.pathname + u.search + u.hash));
    } catch {}
    setSel(null);
    setPin("");
    setErr("");
  };

  useEffect(() => {
    if (demo) {
      setStaff(demoMembers().filter((m) => m.active).map((m) => ({ id: m.id, name: m.name, has_pin: true })));
      return;
    }
    if (sheets) {
      sheetsCall<{ staff: Staff[]; setup: boolean }>("staff")
        .then((d) => (setStaff(d.staff), setSetup(d.setup), pickInitial(d.staff)))
        .catch((e) => setErr(friendlyError(e)));
      return;
    }
    fetch("/api/staff", { headers: { Authorization: `Bearer ${token}` } })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error);
        setStaff(d.staff);
        setSetup(d.setup);
      })
      .catch((e) => setErr(friendlyError(e)));
  }, [demo, sheets, token]);

  const submit = async (code: string) => {
    if (!sel || busy) return;
    setBusy(true);
    setErr("");
    try {
      if (demo) {
        const m = demoMembers().find((x) => x.id === sel.id);
        if (m?.pin === code) return onDone(sel.id);
        throw new Error("קוד שגוי");
      }
      if (sheets) {
        // sel.id = הידית מהשרת (לא המזהה); המזהה האמיתי חוזר אחרי כניסה
        const r = await sheetsCall<{ token: string; id?: string; device?: string; pin_change?: boolean }>("login", { staff_id: sel.id, pin: code, remember, device: deviceToken.get(sel.id) ?? undefined });
        if (r.pin_change) return setMustChange({ token: r.token, id: r.id ?? sel.id, old: code, handle: sel.id, device: r.device });
        sheetsToken.set(r.token);
        deviceStaff.set(remember ? sel.id : null);
        deviceToken.set(sel.id, r.device);
        return onDone(r.id ?? sel.id);
      }
      const r = await fetch("/api/session", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ staff_id: sel.id, pin: code }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      onDone(sel.id);
    } catch (e) {
      setErr(friendlyError(e));
      setPin("");
    } finally {
      setBusy(false);
    }
  };

  const press = (k: string) => {
    if (k === "⌫") return setPin((p) => p.slice(0, -1));
    const next = (pin + k).slice(0, 8);
    setPin(next);
    if (next.length === 4 && demo) submit(next);
  };

  if (mustChange) return <ForcePinChange {...mustChange} remember={remember} onDone={onDone} />;
  if (ownerSetup && sel && !demo)
    return (
      <OwnerSetup
        staff={sel}
        sheets={sheets}
        token={token}
        remember={remember}
        onBack={() => (setOwnerSetup(false), setErr(""))}
        onDone={onDone}
      />
    );

  // הגדרה ראשונה (אין עובדים)
  if (setup)
    return (
      <div className="loginwrap">
        <form
          className="modal logincard"
          onSubmit={async (e) => {
            e.preventDefault();
            setErr("");
            if (sheets) {
              try {
                const d = await sheetsCall<{ id: string; token: string }>("setup_first", { name, pin, remember: true });
                sheetsToken.set(d.token);
                deviceStaff.set(d.id);
                return onDone(d.id);
              } catch (x) {
                return setErr(friendlyError(x));
              }
            }
            const r = await fetch("/api/staff", {
              method: "POST",
              credentials: "same-origin",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
              body: JSON.stringify({ name, pin }),
            });
            const d = await r.json();
            if (!r.ok) return setErr(d.error);
            onDone(d.id);
          }}
        >
          <BrandLogo size="login" />
          <h3>הגדרה ראשונה</h3>
          <p className="muted">יוצרים את המנהל הראשון עם קוד מנהל. אחר כך מוסיפים את שאר הצוות בהגדרות.</p>
          <input className="search" style={{ width: "100%" }} placeholder="שם (למשל: גל)" value={name} onChange={(e) => setName(e.target.value)} required />
          <input className="search" style={{ width: "100%" }} placeholder="קוד מנהל (6-8 ספרות)" inputMode="numeric" type="password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} required minLength={demo ? 4 : 6} maxLength={8} />
          {err && <div className="banner err">{err}</div>}
          <button className="btn pri" style={{ width: "100%" }}>יצירה וכניסה</button>
        </form>
      </div>
    );

  return (
    <div className="loginwrap">
      <div className="modal logincard" style={{ width: "min(460px,100%)" }}>
        <BrandLogo size="login" />
        {!sel ? (
          <>
            <div>
              <h3>מי נכנס?</h3>
              <div className="muted" style={{ marginTop: 4 }}>בחרו את השם שלכם</div>
            </div>
            {!staff && !err && <div className="muted">טוען…</div>}
            <div className="staffgrid">
              {staff?.map((s) => (
                <button key={s.id} className="staffbtn" onClick={() => (setSel(s), setPin(""), setErr(""))}>
                  <div className="av">{initials(s.name)}</div>
                  <b>{s.name}</b>
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div>
              <h3>שלום {sel.name}</h3>
              <div className="muted" style={{ marginTop: 4 }}>{sel.has_pin === false ? "עוד לא הוגדר לך קוד. בקשו מגל או מליאל." : "הקישו את הקוד האישי"}</div>
            </div>
            {/* 14.12: הקוד יכול להיות 4–8 ספרות. בלי 4 עיגולים קבועים שנראים כמו "קוד של 4"; רק מה שהוקלד */}
            <div className="pindots" aria-label={`הוקלדו ${pin.length} ספרות`} data-len={pin.length}>
              {!pin && !demo && <span className="pinhint">הקישו את כל הספרות ואז ✓</span>}
              {Array.from({ length: demo ? Math.max(4, pin.length) : pin.length }, (_, i) => (
                <span key={i} className={i < pin.length ? "on" : ""} />
              ))}
            </div>
            <div className="pinpad">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9", "⌫", "0", "✓"].map((k) => (
                <button
                  key={k}
                  className={"pinkey" + (k === "✓" ? " ok" : "")}
                  disabled={busy || (k === "✓" && pin.length < 4)}
                  onClick={() => (k === "✓" ? submit(pin) : press(k))}
                >
                  {k}
                </button>
              ))}
            </div>
            <input
              className="sr"
              autoFocus
              inputMode="numeric"
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
              enterKeyHint="done"
              onKeyDown={(e) => {
                if (e.key !== "Enter" || composing(e.nativeEvent)) return;
                e.preventDefault();
                if (!e.repeat && !busy && pin.length >= 4) submit(pin);
              }}
              aria-label="קוד אישי"
            />
            {sheets && (
              <label className="row remember" style={{ gap: 8, justifyContent: "center", fontSize: 14 }}>
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                זכור את המכשיר הזה (14 יום)
              </label>
            )}
            {/* קוד הקמה: מתחת להודעה למי שאין קוד. בגוגל שיטס / Supabase השרת לא מגלה למי אין קוד, אז הקישור תמיד מוצג */}
            {!demo && (sel.has_pin === false || sheets) && (
              <button type="button" className="link ownerlink" onClick={() => (setOwnerSetup(true), setPin(""), setErr(""))}>
                יש לי קוד הקמה
              </button>
            )}
            <button className="link" onClick={notMe}>
              → זה לא אני
            </button>
          </>
        )}
        {err && <div className="banner err">{err}</div>}
        {!demo && !sheets && (
          <button className="muted" style={{ fontSize: 12.5 }} onClick={onSignOutGoogle}>
            ניתוק המכשיר מחשבון הגוגל
          </button>
        )}
        {demo && <div className="banner" style={{ fontSize: 12.5 }}>מצב דמו · קודים: גל 1111 · ליאל 2222 · ארד 3333 · ספיר 4444 · נועה 5555</div>}
      </div>
    </div>
  );
}

/**
 * קוד הקמה חד-פעמי (owner_setup): הבעלים כתב קוד הקמה ישירות במסד (app_config.owner_setup_code).
 * כאן מקלידים אותו + קוד אישי חדש (6-8 ספרות, פעמיים). הצלחה = נכנסים ישר, והשרת מוחק את קוד ההקמה
 */
function OwnerSetup({ staff, sheets, token, remember, onBack, onDone }: { staff: Staff; sheets: boolean; token: string | null; remember: boolean; onBack: () => void; onDone: (id: string) => void }) {
  const [setup, setSetup] = useState("");
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="loginwrap">
      <form
        className="modal logincard"
        aria-labelledby="owner-code-title"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          if (!setup.trim()) return setErr("הקלידו את קוד ההקמה");
          if (!/^\d{6,8}$/.test(pin)) return setErr("הקוד החדש צריך להיות 6-8 ספרות");
          if (pin !== pin2) return setErr("שני הקודים לא זהים");
          setBusy(true);
          setErr("");
          try {
            if (sheets) {
              const r = await sheetsCall<{ token: string; id?: string; device?: string }>("owner_setup", { staff_id: staff.id, setup, pin, remember });
              sheetsToken.set(r.token);
              deviceStaff.set(remember ? staff.id : null);
              deviceToken.set(staff.id, r.device);
              return onDone(r.id ?? staff.id);
            }
            const r = await fetch("/api/session/owner-setup", {
              method: "POST",
              credentials: "same-origin",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
              body: JSON.stringify({ staff_id: staff.id, setup, pin }),
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || "קוד ההקמה לא נכון או שפג");
            onDone(d.id ?? staff.id);
          } catch (x) {
            setErr(friendlyError(x));
            setSetup("");
          } finally {
            setBusy(false);
          }
        }}
      >
        <BrandLogo size="login" />
        <h3 id="owner-code-title">הגדרת קוד עם קוד הקמה</h3>
        <p className="muted">{staff.name}: הקלידו את קוד ההקמה ובחרו קוד אישי חדש של 6-8 ספרות.</p>
        <input className="search" style={{ width: "100%" }} placeholder="קוד הקמה" type="password" autoComplete="off" autoCapitalize="off" spellCheck={false} autoFocus value={setup} onChange={(e) => setSetup(e.target.value.slice(0, 200))} required aria-label="קוד הקמה" />
        <input className="search" style={{ width: "100%" }} placeholder="קוד אישי חדש (6-8 ספרות)" inputMode="numeric" type="password" autoComplete="new-password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))} required minLength={6} maxLength={8} aria-label="קוד אישי חדש" />
        <input className="search" style={{ width: "100%" }} placeholder="שוב, לאימות" inputMode="numeric" type="password" autoComplete="new-password" value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, "").slice(0, 8))} required minLength={6} maxLength={8} aria-label="הקוד האישי החדש שוב" />
        {err && <div className="banner err" role="alert">{err}</div>}
        <button className="btn pri" style={{ width: "100%" }} disabled={busy}>{busy ? "שומר…" : "הגדרת קוד וכניסה"}</button>
        <button type="button" className="link ownerlink" onClick={onBack}>
          → חזרה
        </button>
      </form>
    </div>
  );
}

/** קוד ישן וקצר: מסך החלפת קוד לפני שהמערכת נפתחת (השרת מחזיר pin_change בכניסה) */
function ForcePinChange({ token, id, old, handle, device, remember, onDone }: { token: string; id: string; old: string; handle: string; device?: string; remember: boolean; onDone: (id: string) => void }) {
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="loginwrap">
      <form
        className="modal logincard"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          if (!/^\d{6,8}$/.test(pin)) return setErr("הקוד החדש צריך להיות 6-8 ספרות");
          if (pin !== pin2) return setErr("שני הקודים לא זהים");
          setBusy(true);
          setErr("");
          try {
            const r = await sheetsCall<{ token?: string }>("set_pin", { token, staff_id: id, pin, old_pin: old });
            sheetsToken.set(r.token ?? null);
            deviceStaff.set(remember ? handle : null);
            deviceToken.set(handle, device);
            onDone(id);
          } catch (x) {
            setErr(x instanceof Error ? x.message : String(x));
          } finally {
            setBusy(false);
          }
        }}
      >
        <BrandLogo size="login" />
        <h3>צריך להחליף קוד</h3>
        <p className="muted">הקוד שלך קצר מדי. בחרו קוד חדש של 6-8 ספרות כדי להמשיך.</p>
        <input className="search" style={{ width: "100%" }} placeholder="קוד חדש (6-8 ספרות)" inputMode="numeric" type="password" autoComplete="new-password" autoFocus value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))} required minLength={6} maxLength={8} aria-label="קוד חדש" />
        <input className="search" style={{ width: "100%" }} placeholder="שוב, לאימות" inputMode="numeric" type="password" autoComplete="new-password" value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, "").slice(0, 8))} required minLength={6} maxLength={8} aria-label="הקוד החדש שוב" />
        {err && <div className="banner err" role="alert">{err}</div>}
        <button className="btn pri" style={{ width: "100%" }} disabled={busy}>{busy ? "שומר…" : "שמירה וכניסה"}</button>
      </form>
    </div>
  );
}

const GoogleIcon = () => (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
    <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
  </svg>
);
