"use client";
import { CopyButton } from "@/components/CopyButton";
import { AdminModeButton, useAdminMode, useAdminModeScope } from "@/components/AdminMode";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { BackBar } from "@/components/BackBar";
import { Suspense, useState } from "react";
import { useStore } from "@/lib/store";
import { contractState, instagramUrl, supplierHistory } from "@/lib/catalog";
import { cleanPhone, nis, shortDate, time, todayYmd } from "@/lib/format";
import { supplierMeetings } from "@/lib/suppliersCatalog";
import "@/components/suppliers/suppliers.css";
import { SUPPLIER_CATEGORIES } from "@/lib/types";
import { SupplierModal } from "@/components/SupplierModal";
import { FilesPanel } from "@/components/FilesPanel";

export default function SupplierViewPage() {
  return (
    <Suspense>
      <SupplierView />
    </Suspense>
  );
}

const STATUS_TAG = { נסגר: "t-green", הוצע: "t-gold", בוטל: "t-gray" } as const;

/** כרטיס ספק: פרטים, חוזה כללי, וכל האירועים שהוצע או נסגר בהם. סכומים (מחיר, עלות, רווח) למנהלים בלבד */
function SupplierView() {
  const id = useSearchParams().get("id") ?? "";
  const { db, can } = useStore();
  const router = useRouter();
  const admin = useAdminMode().on; // סכומים (מחיר, עלות, רווח): במצב מנהל
  useAdminModeScope();
  const [editing, setEditing] = useState(false);
  const s = db.suppliers.find((x) => x.id === id);
  if (!s)
    return (
      <>
        <BackBar parent="/suppliers" parentLabel="ספקים" title="ספק לא נמצא" section="ספקים" escBack />
        <div className="card empty">הספק לא נמצא בקטלוג.</div>
      </>
    );
  const cat = SUPPLIER_CATEGORIES.find((c) => c.id === s.category);
  const h = supplierHistory(db, s);
  const cs = contractState(s.contract_until, todayYmd());
  const meet = supplierMeetings(db.calendar_items, s.name, new Date().toISOString());

  return (
    <>
      <BackBar parent="/suppliers" parentLabel="ספקים" title={s.name} section="ספקים" escBack />
      <div className="top">
        <div>
          <h1>
            {cat?.icon} {s.name} {!s.active && <span className="tag t-gray">לא פעיל</span>}
          </h1>
          <div className="sub vs-sub">
            {cat?.label}
            {/* 0 = בלי צ'יפ (לא "נסגר ב-0 אירועים") */}
            {(h.closed > 0 || h.suggested > 0) && (
              <span className="tag t-gold vs-chip" data-testid="vs-chip">
                {[h.closed > 0 ? `נסגר ב-${h.closed} אירועים` : "", h.suggested > 0 ? `הוצע ב-${h.suggested}` : ""].filter(Boolean).join(" · ")}
              </span>
            )}
          </div>
        </div>
        {/* שורת פעולות: שיחה · וואטסאפ · אינסטגרם · עריכה */}
        <div className="vs-act ml">
          {s.phone && (
            <a className="ib" href={`tel:${s.phone.replace(/[^\d+]/g, "")}`} aria-label={`התקשרות ל${s.name}`} title="שיחה">
              📞
            </a>
          )}
          {s.phone && (
            <a className="ib wa" href={`https://wa.me/${cleanPhone(s.phone)}`} target="_blank" rel="noopener noreferrer" aria-label={`וואטסאפ ל${s.name}`} title="וואטסאפ">
              💬
            </a>
          )}
          {s.phone && <CopyButton text={s.phone} what={`הטלפון של ${s.name}`} big />}
          {s.instagram && (
            <a className="ib" href={instagramUrl(s.instagram)} target="_blank" rel="noopener noreferrer" aria-label={`אינסטגרם: ${s.instagram}`} title={`@${s.instagram}`}>
              📷
            </a>
          )}
          <button className="btn" onClick={() => setEditing(true)}>
            ✏️ עריכה
          </button>
          <AdminModeButton />
        </div>
      </div>

      {admin && (
      <div className="kpis kpis4">
          <>
            <div className="kpi">
              <div className="l">סה״כ ללקוחות</div>
              <div className="v">{h.price ? nis(h.price) : "—"}</div>
              <small>{h.closed && !h.price ? "אין שורת כסף באירועים שנסגרו" : "מאירועים שנסגרו"}</small>
            </div>
            <div className="kpi">
              <div className="l">סה״כ שילמנו לו</div>
              <div className="v">{h.cost ? nis(h.cost) : "—"}</div>
              <small>{h.closed && !h.cost ? "לא הוזנה עלות" : "עלות לרבר"}</small>
            </div>
            <div className="kpi">
              <div className="l">רווח מעבודה איתו</div>
              <div className="v" style={{ color: h.margin >= 0 ? "var(--green)" : "var(--red)" }}>{h.cost ? nis(h.margin) : "—"}</div>
              <small>מחיר פחות עלות, רק בשורות עם עלות</small>
            </div>
          </>
      </div>
      )}

      {/* בלי היסטוריה: עמודה אחת ממורכזת (עד 880), לא עמודה שמאלית ריקה של ~430px. הכרטיסים זה לצד זה כשיש מקום */}
      <div className={"bal-grid" + (h.rows.length ? "" : " vs-one")} data-testid="vs-grid">
        {/* היסטוריה: רק כשיש מה להראות */}
        {h.rows.length > 0 && (
        <div className="card" data-testid="vs-history">
          <h2>🗂️ היסטוריה</h2>
          {h.rows.length > 0 && (
            <div className="tablewrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>תאריך</th>
                    <th>זוג / אירוע</th>
                    <th>סטטוס</th>
                    {admin && <th>מחיר ללקוח</th>}
                    {admin && <th>עלות</th>}
                    <th>חוזה</th>
                  </tr>
                </thead>
                <tbody>
                  {h.rows.map((r) => (
                    <tr key={r.lead.id} className="clickrow" onClick={() => router.push(`/events/view?id=${r.lead.id}#suppliers`)}>
                      <td>{r.date ? shortDate(r.date) : "—"}</td>
                      <td>
                        <Link className="link" href={`/events/view?id=${r.lead.id}#suppliers`} onClick={(e) => e.stopPropagation()}>
                          {r.lead.name}
                        </Link>{" "}
                        <small className="muted">· {r.lead.event_type}</small>
                      </td>
                      <td>
                        <span className={"tag " + STATUS_TAG[r.status]}>{r.status}</span>
                      </td>
                      {admin && <td>{r.price ? nis(r.price) : "—"}</td>}
                      {admin && <td>{r.cost ? nis(r.cost) : "—"}</td>}
                      <td>
                        {r.contract_url ? (
                          <a className="link" href={r.contract_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                            📄 פתיחה
                          </a>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        )}

        <div className="vs-side" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <FilesPanel supplierId={s.id} title="📎 חוזים וקבצים" zipName={`מסמכים - ${s.name}`} formOnDemand />
          <div className="card vs-meet">
            <h2>📅 פגישות ביומן</h2>
            {!meet.next.length && !meet.last.length ? (
              <div className="muted vs-empty">אין ביומן פגישה שמזכירה את &quot;{s.name}&quot;.</div>
            ) : (
              ([["הבאות", meet.next], ["אחרונות", meet.last]] as const).map(([label, list]) =>
                list.length ? (
                  <div key={label} className="vs-mlist">
                    <small className="muted">{label}</small>
                    {list.map((c) => (
                      <div key={c.id} className="trow">
                        <span>{c.title}</span>
                        <span className="ml muted" dir="ltr">
                          {shortDate(c.start)} {c.start.length > 10 ? time(c.start) : ""}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null,
              )
            )}
          </div>
          <div className="card">
            <h2>📇 פרטים</h2>
            {s.instagram && (
              <div className="trow">
                <span>אינסטגרם</span>
                <a className="link ml" dir="ltr" href={instagramUrl(s.instagram)} target="_blank" rel="noreferrer">
                  @{s.instagram}
                </a>
              </div>
            )}
            {s.phone && (
              <div className="trow">
                <span>טלפון (פנימי)</span>
                <a className="link ml" dir="ltr" href={`tel:${s.phone}`}>
                  {s.phone}
                </a>
              </div>
            )}
            {s.notes && <p className="muted" style={{ fontSize: 14, marginTop: 8 }}>📝 {s.notes}</p>}
            {!s.instagram && !s.phone && !s.notes && <div className="muted">אין פרטים נוספים.</div>}
          </div>
          <div className="card">
            <h2>📄 חוזה כללי</h2>
            {s.contract_url ? (
              <a className="btn" href={s.contract_url} target="_blank" rel="noreferrer">
                פתיחת החוזה
              </a>
            ) : (
              <div className="muted">לא צורף חוזה. מוסיפים קישור ב"עריכה".</div>
            )}
            {s.contract_until && (
              <div className="trow" style={{ marginTop: 8 }}>
                <span>בתוקף עד</span>
                <b className="ml" style={{ color: cs === "expired" ? "var(--red)" : cs === "soon" ? "var(--orange)" : undefined }}>
                  {shortDate(s.contract_until)} {cs === "expired" ? "· פג תוקף" : cs === "soon" ? "· פג בקרוב" : ""}
                </b>
              </div>
            )}
            {s.contract_note && <p className="muted" style={{ fontSize: 14, marginTop: 8 }}>{s.contract_note}</p>}
          </div>
        </div>
      </div>
      {editing && <SupplierModal s={s} isNew={false} canDelete={can("delete")} onClose={() => setEditing(false)} onDeleted={() => router.push("/suppliers")} />}
    </>
  );
}
