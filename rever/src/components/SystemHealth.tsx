"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { onServer, sheetsCall } from "@/lib/repo";
import { anyRed, healthRows, type HealthGcal, type HealthServer } from "@/lib/systemHealth";
import { gcalCall } from "./Gcal";

/**
 * "מצב המערכת" (מנהלים): health מהשרת (קריאה בלבד) + מצב החיבור לגוגל. נשמר בזיכרון 60 שניות לכל הדפדפן,
 * כך שהנקודה האדומה בתפריט וכרטיס ההגדרות משתמשים באותה תשובה. במצב דמו: בלי שרת (לא מחובר, בלי גיבוי).
 */
const TTL = 60_000;
type Snap = { server: HealthServer | null; gcal: HealthGcal | null; at: number; failed?: boolean };
let cache: Snap | null = null;
let inflight: Promise<Snap> | null = null;
const subs = new Set<(s: Snap) => void>();

async function fetchHealth(): Promise<Snap> {
  if (!onServer()) return { server: { backup_last: null, errors_7d: 0 }, gcal: null, at: Date.now() };
  const [server, gcal] = await Promise.all([sheetsCall<HealthServer>("health").catch(() => null), gcalCall<HealthGcal>("gcal_status").catch(() => null)]);
  return { server, gcal, at: Date.now(), failed: !server };
}
function refresh(force = false): Promise<Snap> {
  if (!force && cache && Date.now() - cache.at < TTL) return Promise.resolve(cache);
  inflight ??= fetchHealth()
    .then((s) => {
      cache = s;
      subs.forEach((f) => f(s));
      return s;
    })
    .finally(() => (inflight = null));
  return inflight;
}

export function useSystemHealth() {
  const { db, me } = useStore();
  const admin = me?.role === "admin";
  const [snap, setSnap] = useState<Snap | null>(cache);
  useEffect(() => {
    if (!admin) return;
    subs.add(setSnap);
    refresh().catch(() => {});
    const t = setInterval(() => refresh().catch(() => {}), TTL);
    return () => {
      subs.delete(setSnap);
      clearInterval(t);
    };
  }, [admin]);
  const rows = useMemo(() => (admin && snap ? healthRows({ server: snap.server, gcal: snap.gcal, leads: db.leads, members: db.members }) : []), [admin, snap, db.leads, db.members]);
  const recheck = useCallback(() => refresh(true), []);
  return { admin, rows, red: anyRed(rows), loading: admin && !snap, failed: !!snap?.failed, at: snap?.at, recheck };
}

const DOT: Record<string, string> = { green: "🟢", amber: "🟠", red: "🔴" };
/** כרטיס "מצב המערכת" בראש ההגדרות */
export function SystemHealthCard() {
  const h = useSystemHealth();
  const [busy, setBusy] = useState(false);
  if (!h.admin) return null;
  return (
    <div className="sh" data-testid="system-health">
      {h.loading ? (
        <p className="muted">בודק…</p>
      ) : (
        <ul className="sh-list">
          {h.rows.map((r) => (
            <li key={r.id} className={"sh-row " + r.state} data-row={r.id}>
              <span className="sh-dot" aria-label={r.state === "green" ? "תקין" : r.state === "amber" ? "לבדוק" : "צריך טיפול"}>
                {DOT[r.state]}
              </span>
              <b className="sh-l">{r.label}</b>
              <span className="sh-t">{r.text}</span>
              {r.action && (
                <Link
                  className="link sh-a"
                  href={r.action.href}
                  onClick={(e) => {
                    // אותו דף עם # (למשל /settings#connections): Next לא מפעיל hashchange, אז פותחים את החלק בעצמנו
                    const [path, hash] = r.action!.href.split("#");
                    if (hash && typeof window !== "undefined" && window.location.pathname.replace(/\/$/, "").endsWith(path.replace(/\/$/, ""))) {
                      e.preventDefault();
                      window.location.hash = hash;
                    }
                  }}
                >
                  {r.action.label}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
      {h.failed && <div className="banner err" role="alert">לא הצלחנו לקבל את מצב השרת. נסו שוב בעוד רגע.</div>}
      <div className="row" style={{ gap: 8, marginTop: 8 }}>
        <button
          className="btn sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await h.recheck().catch(() => {});
            setBusy(false);
          }}
        >
          {busy ? "בודק…" : "בדיקה עכשיו"}
        </button>
        {!onServer() && <small className="muted">מצב דמו: אין שרת, ולכן יומן וגיבוי מסומנים כלא מחוברים</small>}
      </div>
    </div>
  );
}

/** סיכום קצר לכותרת המקופלת: "2 לטיפול · 3 לבדוק" / "הכל תקין" */
export function healthSummary(rows: { state: string }[]) {
  const red = rows.filter((r) => r.state === "red").length, amber = rows.filter((r) => r.state === "amber").length;
  if (!rows.length) return "";
  return red || amber ? [red && `${red} לטיפול`, amber && `${amber} לבדוק`].filter(Boolean).join(" · ") : "הכל תקין ✓";
}
