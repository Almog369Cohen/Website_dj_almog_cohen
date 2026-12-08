"use client";
/**
 * "⚠️ אולי כפול": ליד שהייבוא סימן (אותו טלפון עם שם אחר, או שם דומה עם טלפון אחר).
 * חתונה יכולה להגיע מכמה אנשי קשר: "אותה חתונה – לאחד" (השני נכנס לאנשי הקשר עם תפקיד) או "חתונות שונות" (לא יסומן שוב).
 */
import Link from "next/link";
import { useState } from "react";
import { useStore } from "@/lib/store";
import { CONTACT_ROLES, dupList, keepOf, ROLE_MAX, suspectsOf } from "@/lib/dupes";
import { shortDate } from "@/lib/format";
import { handlingOf } from "@/lib/leadSheet";
import type { Lead } from "@/lib/types";
import { Modal } from "./ui";

const regionsText = (v?: string) => {
  try {
    const j = JSON.parse(v ?? "");
    return Array.isArray(j) ? j.join(", ") : "";
  } catch {
    return v ?? "";
  }
};

/** תג קטן ליד השם (ברשימות) */
export function DupBadge({ l }: { l: Lead }) {
  const { db } = useStore();
  const n = dupList(l.dup_suspect).filter((d) => db.leads.some((x) => x.id === d.id)).length;
  if (!n) return null;
  return (
    <span className="tag dup-tag" title="ייתכן שזו אותה חתונה כמו ליד אחר. פותחים את הכרטיס כדי להחליט">
      ⚠️ אולי כפול
    </span>
  );
}

/** בכרטיס הליד: לכל חשד, מי זה ושני כפתורים */
export function DupPanel({ l }: { l: Lead }) {
  const { db, leadDup, can, toast } = useStore();
  const list = suspectsOf(l, db.leads);
  const [merging, setMerging] = useState<Lead | null>(null);
  const [busy, setBusy] = useState("");
  if (!list.length) return null;
  const dismiss = async (o: Lead) => {
    if (!leadDup) return;
    setBusy(o.id);
    try {
      await leadDup("dismiss", { keep: l.id, other: o.id });
      toast("סומן: חתונות שונות. לא יסומן שוב");
    } catch (e) {
      toast(e instanceof Error ? e.message : "לא נשמר");
    } finally {
      setBusy("");
    }
  };
  return (
    <div className="banner dup-panel" role="status">
      <b>⚠️ אולי כפול: ייתכן שזו אותה חתונה</b>
      {list.map(({ lead: o, reason }) => (
        <div key={o.id} className="dup-row">
          <div className="dup-who">
            <Link className="link" href={`/leads/view?id=${encodeURIComponent(o.id)}`}>
              {o.name}
            </Link>
            <small className="muted">
              {[o.phone && <bdi key="p" dir="ltr">{o.phone}</bdi>, handlingOf(o), o.event_date ? shortDate(o.event_date) : o.preferred_date || "", o.venue || "", o.guests_text || (o.guests ? `${o.guests} מוזמנים` : ""), regionsText(o.regions), reason].filter(Boolean).reduce<React.ReactNode[]>((a, x, i) => (i ? [...a, " · ", x] : [x]), [])}
            </small>
          </div>
          {leadDup ? (
            <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
              {can("delete") && (
                <button className="btn sm pri" disabled={!!busy} onClick={() => setMerging(o)}>
                  אותה חתונה – לאחד
                </button>
              )}
              <button className="btn sm" disabled={!!busy} onClick={() => dismiss(o)}>
                {busy === o.id ? "שומר…" : "חתונות שונות"}
              </button>
            </div>
          ) : (
            <small className="muted">איחוד זמין בשרת של המערכת</small>
          )}
        </div>
      ))}
      {merging && <MergeModal l={l} other={merging} onClose={() => setMerging(null)} />}
    </div>
  );
}

function MergeModal({ l, other, onClose }: { l: Lead; other: Lead; onClose: () => void }) {
  const { db, leadDup, toast } = useStore();
  const pick = keepOf(l, other, db);
  const [role, setRole] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("error" in pick ? pick.error : "");
  const keep = "error" in pick ? l : pick.keep, gone = "error" in pick ? other : pick.other;
  return (
    <Modal title="אותה חתונה – לאחד" onClose={onClose}>
      <p style={{ marginTop: 0 }}>
        נשאר כרטיס אחד: <b>{keep.name}</b>. <b>{gone.name}</b>
        {gone.phone ? (
          <>
            {" "}
            (<bdi dir="ltr">{gone.phone}</bdi>)
          </>
        ) : null}{" "}
        נכנס לאנשי הקשר. ההערות של שניהם נשמרות, וההיסטוריה עוברת לכרטיס שנשאר.
      </p>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || "error" in pick || !leadDup) return;
          setBusy(true);
          setErr("");
          try {
            await leadDup("merge", { keep: keep.id, other: gone.id, role: role.trim() || undefined });
            toast("אוחד לכרטיס אחד ✓");
            onClose();
          } catch (x) {
            setErr(x instanceof Error ? x.message : "לא אוחד");
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="field full">
          <span>מי זה {gone.name}? (תפקיד באנשי הקשר)</span>
          <input list="dup-roles" maxLength={ROLE_MAX} placeholder="למשל: אמא של הכלה, החתן" value={role} onChange={(e) => setRole(e.target.value)} aria-label="תפקיד באנשי הקשר" />
          <datalist id="dup-roles">
            {CONTACT_ROLES.map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
        </label>
        {err && (
          <div className="banner err full" role="alert">
            {err}
          </div>
        )}
        <div className="mfoot full">
          <button className="btn pri" disabled={busy || "error" in pick}>
            {busy ? "מאחד…" : "לאחד"}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            ביטול
          </button>
        </div>
      </form>
    </Modal>
  );
}
