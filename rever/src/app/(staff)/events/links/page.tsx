"use client";
import { BackBar } from "@/components/BackBar";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { copyText, relDay, shortDate, todayYmd } from "@/lib/format";
import { waLink } from "@/lib/whatsapp";
import { coupleLinkRows, filterLinkRows, type CoupleLinkRow, type LinkFilter } from "@/lib/coupleLinks";
import { useNarrow } from "@/components/SectionJump";
import "./links.css";

/**
 * 🔗 לינקים לזוגות: כל האירועים הסגורים, הקישור האישי והקוד של כל זוג, ומה הם רואים.
 * לצוות בלבד, ורק למי שיש הרשאת "קישור ללקוח" (אותו כלל כמו לשונית "קישור ללקוח" בכרטיס; בלי ההרשאה השרת לא שולח קישור וקוד).
 * קריאה בלבד: לא מדליקים, לא מכבים ולא מנפיקים קוד מכאן. העתקה / וואטסאפ (רק פותח, אף פעם לא שולח לבד) / לכרטיס.
 * הנתונים מה-store (אותה טעינה חיה כמו בשאר המסכים): שינוי בכרטיס מופיע כאן בלי לרענן.
 */
export default function CoupleLinksPage() {
  const { db, can, toast } = useStore();
  const narrow = useNarrow(1279); // מחשב רחב: טבלה. מתחת: כרטיסים (כמו רשימת האירועים)
  const [base, setBase] = useState("");
  useEffect(() => setBase(window.location.origin + window.location.pathname.split("/events")[0]), []);
  const [f, setF] = useState<LinkFilter>("all");
  const [q, setQ] = useState("");
  const today = todayYmd();
  const all = useMemo(() => (base ? coupleLinkRows(db, base, today) : []), [db, base, today]);
  const rows = filterLinkRows(all, f, q);
  const nActive = all.filter((r) => r.enabled).length;

  if (!can("portal"))
    return (
      <>
        <BackBar parent="/events" parentLabel="אירועים" title="לינקים לזוגות" section="אירועים" />
        <div className="top">
          <h1>🔗 לינקים לזוגות</h1>
        </div>
        <div className="card empty">המסך הזה למי שיש לו הרשאת &quot;קישור ללקוח&quot;.</div>
      </>
    );

  const copy = (r: CoupleLinkRow) => copyText(r.message).then((ok) => toast(ok ? `ההודעה ל${r.lead.name} הועתקה. אפשר להדביק לזוג` : "לא הצלחנו להעתיק. אפשר לסמן ולהעתיק ידנית"));
  const cardHref = (r: CoupleLinkRow) => `/events/view?id=${encodeURIComponent(r.lead.id)}#portal`;

  const actions = (r: CoupleLinkRow) => (
    <div className="cl-acts">
      <button type="button" className="btn" data-testid="cl-copy" disabled={!!r.blocked} title={r.blocked} onClick={() => copy(r)}>
        📋 העתקה
      </button>
      {r.blocked ? (
        <button type="button" className="btn wa-ic" disabled title={r.blocked}>
          💬 וואטסאפ
        </button>
      ) : (
        <a className="btn wa-ic" data-testid="cl-wa" href={waLink(r.lead.phone, r.message)} target="_blank" rel="noreferrer">
          💬 וואטסאפ
        </a>
      )}
      <Link className="btn" href={cardHref(r)} data-testid="cl-open">
        פתיחת הכרטיס
      </Link>
    </div>
  );
  const status = (r: CoupleLinkRow) => (r.enabled ? <span className="tag t-green">פעיל</span> : <span className="tag t-gray">כבוי</span>);
  const chips = (r: CoupleLinkRow) =>
    r.chips.length ? (
      <span className="cl-chips">
        {r.chips.map((c) => (
          <span key={c} className="cl-chip">
            {c}
          </span>
        ))}
      </span>
    ) : (
      <span className={r.enabled ? "cl-none warn" : "cl-none"}>{r.enabled ? "⚠ דף ריק" : "—"}</span>
    );
  const url = (r: CoupleLinkRow) =>
    r.url ? (
      <span className="cl-url" dir="ltr" data-testid="cl-url">
        {r.url.replace(/^https?:\/\//, "")}
      </span>
    ) : (
      <span className="muted">עוד לא הונפק</span>
    );
  const code = (r: CoupleLinkRow) =>
    r.code ? (
      <b className="cl-code" dir="ltr" data-testid="cl-code">
        {r.code}
      </b>
    ) : (
      <span className="muted">—</span>
    );
  const seen = (r: CoupleLinkRow) => (r.seenAt ? relDay(r.seenAt) : "עוד לא נכנסו");

  return (
    <>
      <BackBar parent="/events" parentLabel="אירועים" title="לינקים לזוגות" section="אירועים" />
      <div className="top">
        <div>
          <h1>🔗 לינקים לזוגות</h1>
          <div className="sub">הקישור והקוד של כל זוג במקום אחד. הדלקה, כיבוי וקוד חדש: בכרטיס האירוע</div>
        </div>
      </div>
      <div className="cl-bar">
        <span className="seg" role="group" aria-label="סינון לפי מצב הדף">
          {(
            [
              ["all", `הכל (${all.length})`],
              ["active", `פעיל (${nActive})`],
              ["inactive", `כבוי (${all.length - nActive})`],
            ] as [LinkFilter, string][]
          ).map(([id, label]) => (
            <button key={id} type="button" className={f === id ? "on" : ""} aria-pressed={f === id} onClick={() => setF(id)}>
              {label}
            </button>
          ))}
        </span>
        <input className="cl-search" type="search" aria-label="חיפוש זוג" placeholder="🔍 חיפוש: שם, מקום, טלפון או קוד" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {base && rows.length === 0 && <div className="card empty">{all.length ? "לא נמצאו זוגות" : "אין עדיין אירועים סגורים"}</div>}
      {rows.length > 0 &&
        (narrow === false ? (
          <div className="card cl-tablecard">
            <table className="tbl cl-tbl" data-testid="cl-table">
              <thead>
                <tr>
                  <th>זוג</th>
                  <th>תאריך</th>
                  <th>מקום</th>
                  <th>אורחים</th>
                  <th>קישור</th>
                  <th>קוד</th>
                  <th>הדף</th>
                  <th>מה הזוג רואה</th>
                  <th>ביקור אחרון</th>
                  <th>
                    <span className="sr-only">פעולות</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.lead.id} data-testid="cl-row" data-id={r.lead.id}>
                    <td>
                      <Link href={cardHref(r)}>
                        <b>{r.lead.name}</b>
                      </Link>
                    </td>
                    <td className="num">{r.lead.event_date ? shortDate(r.lead.event_date) : <span className="muted">אין תאריך</span>}</td>
                    <td>{r.lead.venue || <span className="muted">—</span>}</td>
                    <td className="num">{r.lead.guests || <span className="muted">—</span>}</td>
                    <td>{url(r)}</td>
                    <td>{code(r)}</td>
                    <td>{status(r)}</td>
                    <td>{chips(r)}</td>
                    <td>{seen(r)}</td>
                    <td>{actions(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="cl-list">
            {rows.map((r) => (
              <div key={r.lead.id} className="card cl-card" data-testid="cl-row" data-id={r.lead.id}>
                <div className="cl-head">
                  <Link href={cardHref(r)} className="cl-name">
                    {r.lead.name}
                  </Link>
                  {status(r)}
                </div>
                <div className="muted cl-meta">
                  {r.lead.event_date ? shortDate(r.lead.event_date) : "אין תאריך"}
                  {r.lead.venue ? ` · ${r.lead.venue}` : ""}
                  {r.lead.guests ? ` · ${r.lead.guests} אורחים` : ""}
                </div>
                <div className="cl-kv">
                  <span className="muted">קישור</span>
                  {url(r)}
                </div>
                <div className="cl-kv">
                  <span className="muted">קוד</span>
                  {code(r)}
                </div>
                <div className="cl-kv">
                  <span className="muted">רואים</span>
                  {chips(r)}
                </div>
                <div className="cl-kv">
                  <span className="muted">ביקור אחרון</span>
                  <span>{seen(r)}</span>
                </div>
                {actions(r)}
              </div>
            ))}
          </div>
        ))}
    </>
  );
}
