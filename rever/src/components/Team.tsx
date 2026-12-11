"use client";
import { friendlyError } from "@/lib/errors";
import { useState } from "react";
import { askConfirm } from "@/lib/confirm";
import { useStore } from "@/lib/store";
import { PERMS } from "@/lib/types";
import type { Member, Role } from "@/lib/types";
import { initials, uid } from "@/lib/format";
import { CommitInput, Field, Modal } from "./ui";
import { useCardLabels } from "./cardTable";
import { onServer } from "@/lib/repo";
import { copyText } from "@/lib/format";
import { waLink } from "@/lib/whatsapp";

/** הלינק האישי של עובד: האתר + ?u=<מזהה>. פותח ישר את מסך הקוד שלו */
export const personalLink = (m: Pick<Member, "id" | "handle">) => {
  const base = window.location.origin + window.location.pathname.replace(/\/settings\/?$/, "").replace(/\/$/, "");
  return `${base}/?u=${encodeURIComponent(m.handle ?? m.id)}`; // הידית מהשרת (לא המזהה)
};
const personalText = (m: Pick<Member, "id" | "name">) =>
  `היי ${m.name} 👋\nזה הלינק האישי שלך למערכת של רבר:\n${personalLink(m)}\nנכנסים עם הקוד האישי שלך. כדאי לשמור אותו במסך הבית של הטלפון.`;

const FLAG = { prices: "can_prices", admin_mode: "can_admin_mode", vault: "can_vault", delete: "can_delete", templates: "can_templates", portal: "can_portal", rules: "can_rules" } as const;
type PermId = keyof typeof FLAG;
/** מצב מנהל: גם "כספים" הישן נחשב (עד שמכבים); כיבוי מנקה את שניהם */
const isOn = (m: Partial<Member>, id: PermId) => (id === "admin_mode" ? !!(m.can_admin_mode || m.can_finance) : !!m[FLAG[id]]);
const flagsOf = (id: PermId, v: boolean): Partial<Member> => (id === "admin_mode" ? { can_admin_mode: v, can_finance: false } : { [FLAG[id]]: v });

async function setPinOnServer(staffId: string, pin: string, oldPin?: string) {
  const r = await fetch("/api/staff/pin", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ staff_id: staffId, pin, old_pin: oldPin }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "שמירת הקוד נכשלה");
}

export default function Team() {
  const { db, save, remove, me, toast, mode, reload, setPin } = useStore();
  const pinOnServer = (id: string, pin: string, oldPin?: string) => (setPin ? setPin(id, pin, oldPin) : setPinOnServer(id, pin, oldPin));
  const [adding, setAdding] = useState(false);
  const cards = useCardLabels<HTMLDivElement>();
  const [pinFor, setPinFor] = useState<Member | null>(null);
  const admins = db.members.filter((m) => m.role === "admin" && m.active);
  const list = [...db.members].sort((a, b) => (a.role === b.role ? 0 : a.role === "admin" ? -1 : 1));

  const update = async (m: Member, patch: Partial<Member>) => {
    const next = { ...m, ...patch };
    if (m.id === me?.id && (next.role !== "admin" || !next.active)) return toast("אי אפשר להוריד לעצמך הרשאת מנהל");
    if (m.role === "admin" && (next.role !== "admin" || !next.active) && admins.length <= 1) return toast("חייב להישאר לפחות מנהל אחד");
    await save("members", next);
  };

  const savePin = async (m: Member, pin: string, oldPin?: string) => {
    if (mode === "demo") {
      if (m.id === me?.id && m.pin && oldPin !== m.pin) throw new Error("הקוד הנוכחי שגוי");
      await save("members", { ...m, pin, has_pin: true });
    } else {
      await pinOnServer(m.id, pin, oldPin);
      await reload();
    }
    toast(`הקוד של ${m.name} נשמר`);
  };

  return (
    <div className="card" ref={cards}>
      <h2>
        👥 צוות והרשאות
        <button className="btn sm pri r" onClick={() => setAdding(true)}>
          + הוספת עובד
        </button>
      </h2>
      <p className="muted" style={{ fontSize: 14, marginBottom: 6, lineHeight: 1.6 }}>
        {onServer() ? "כל אחד בוחר את עצמו ומקיש " : "כולם נכנסים עם חשבון הגוגל של רבר, ואז כל אחד בוחר את עצמו ומקיש "}<b>קוד אישי</b>. <b>מנהל</b> רואה ועושה הכל.
        לכל עובד פותחים או סוגרים: <b>רואה מחירים</b> (מחיר ללקוח, מקדמה, נותר, מועד ושיטת תשלום), <b>מצב מנהל</b> (עלות לרבר, שולם לספק, רווח ושכר הפקה, אחרי הקלדת הקוד שוב), <b>כספת</b> (מאזן, הוצאות העסק ותובנות), מחיקה, תבניות וקישור ללקוח. לעובד חדש הכל סגור. בלי הרשאה, המספרים לא נשלחים בכלל.
      </p>
      <div className="tablewrap">
        <table className="tbl tbl-cards team-tbl">
          <thead>
            <tr>
              <th>עובד</th>
              <th>הרשאה</th>
              {/* כל ההרשאות בעמודה אחת שנשברת לשורות: הטבלה נכנסת ב-1366 בלי גלילה הצידה (🔑 תמיד גלוי) */}
              <th>הרשאות</th>
              <th>פעיל</th>
              <th>קוד</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {list.map((m) => {
              const admin = m.role === "admin";
              return (
                <tr key={m.id} style={{ opacity: m.active ? 1 : 0.5 }}>
                  <td>
                    <div className="row">
                      <div className="av" style={{ width: 34, height: 34, fontSize: 13, background: admin ? "var(--goldbg)" : "#f0f1f3", color: admin ? "var(--gold)" : "var(--muted)" }}>
                        {initials(m.name)}
                      </div>
                      <div>
                        <b>
                          {m.name}
                          {m.id === me?.id ? " (את/ה)" : ""}
                        </b>
                        <CommitInput
                          live={`members:${m.id}:title`}
                          className="titleinput"
                          value={m.title ?? ""}
                          placeholder="תפקיד"
                          onCommit={(val) => update(m, { title: val || undefined })}
                        />
                        <CommitInput
                          live={`members:${m.id}:phone`}
                          className="titleinput"
                          dir="ltr"
                          type="tel"
                          inputMode="tel"
                          autoComplete="tel"
                          style={{ textAlign: "right" }}
                          value={m.phone ?? ""}
                          placeholder="טלפון (מוצג ללקוחות שלו)"
                          onCommit={(val) => update(m, { phone: val || undefined })}
                        />
                        <CommitInput
                          live={`members:${m.id}:google_email`}
                          className="titleinput"
                          dir="ltr"
                          type="email"
                          autoComplete="email"
                          style={{ textAlign: "right" }}
                          value={m.google_email ?? ""}
                          placeholder="מייל גוגל (לשם היוצר ביומן)"
                          onCommit={(val) => update(m, { google_email: val.trim().toLowerCase() || undefined })}
                        />
                      </div>
                    </div>
                  </td>
                  <td>
                    <select
                      className={"tag " + (admin ? "t-gold" : "t-gray")}
                      aria-label={`הרשאה של ${m.name}`}
                      style={{ border: "none", cursor: "pointer" }}
                      value={m.role}
                      onChange={(e) => update(m, { role: e.target.value as Role })}
                    >
                      <option value="admin">מנהל</option>
                      <option value="team">עובד</option>
                    </select>
                  </td>
                  <td>
                    <div className="team-perms">
                      {PERMS.map((p) => (
                        <label key={p.id} className="team-perm" title={admin ? "למנהל יש הכל" : p.hint}>
                          <span className="switch">
                            <input type="checkbox" aria-label={`${p.label}: ${m.name}`} disabled={admin} checked={admin || isOn(m, p.id)} onChange={(e) => update(m, flagsOf(p.id, e.target.checked))} />
                            <span />
                          </span>
                          <span className="team-perm-l">{p.label}</span>
                        </label>
                      ))}
                    </div>
                  </td>
                  <td>
                    <label className="switch">
                      <input type="checkbox" aria-label={`${m.name} פעיל`} checked={m.active} disabled={m.id === me?.id} onChange={(e) => update(m, { active: e.target.checked })} />
                      <span />
                    </label>
                  </td>
                  <td>
                    {/* קוד אישי: מנהל לכל אחד, עובד רק לעצמו (השרת חוסם בכל מקרה) */}
                    {(me?.role === "admin" || m.id === me?.id) && (
                      <button className="btn sm" onClick={() => setPinFor(m)}>
                        {m.has_pin ? "🔑 החלפה" : "🔑 קביעה"}
                      </button>
                    )}
                    {me?.role === "admin" && onServer() && m.active && (
                      // לינק אישי: פותח ישר את מסך הקוד של העובד (בלי רשימת הצוות). הלינק לבד לא נותן גישה: הקוד חובה
                      <span className="row" style={{ gap: 4, marginTop: 4, flexWrap: "wrap" }}>
                        <button className="btn sm" onClick={() => copyText(personalLink(m)).then((ok) => toast(ok ? `הלינק של ${m.name} הועתק` : "לא הצלחנו להעתיק"))}>
                          🔗 לינק אישי
                        </button>
                        <a className="btn sm wa" href={waLink(m.phone ?? "", personalText(m))} target="_blank" rel="noreferrer" title="שליחה בוואטסאפ">
                          💬
                        </a>
                      </span>
                    )}
                  </td>
                  <td>
                    {m.id !== me?.id &&
                      (() => {
                        // השבתה (active=false) במקום מחיקה: ההיסטוריה ("מי עשה") נשארת. מחיקה אמיתית רק בלי לידים ובלי משימות
                        const nLeads = db.leads.filter((l) => l.assigned_to === m.id).length;
                        const nTasks = db.tasks.filter((t) => t.assignee === m.id && t.status !== "done").length;
                        return (
                          <span className="row" style={{ gap: 4, flexWrap: "wrap" }}>
                            {m.active && (
                              <button
                                className="btn sm danger"
                                onClick={async () => {
                                  if (admin && admins.length <= 1) return toast("חייב להישאר לפחות מנהל אחד");
                                  if (!(await askConfirm({ title: `להשבית את ${m.name}?`, body: `${m.name} לא יוכל/תוכל להיכנס. ${nLeads} לידים ו-${nTasks} משימות פתוחות נשארים משויכים, וההיסטוריה נשמרת. אפשר להפעיל שוב בכל רגע.`, verb: "השבתה" }))) return;
                                  await update(m, { active: false });
                                  toast(`${m.name} הושבת/ה`);
                                }}
                              >
                                השבתה
                              </button>
                            )}
                            {!m.active && (
                              <button
                                className="btn sm danger"
                                disabled={nLeads > 0 || nTasks > 0}
                                title={nLeads || nTasks ? `אי אפשר למחוק: ${nLeads} לידים ו-${nTasks} משימות משויכים. מעבירים אותם קודם` : undefined}
                                onClick={async () => {
                                  if (!(await askConfirm({ title: `למחוק את ${m.name} לצמיתות?`, body: "0 לידים ו-0 משימות משויכים. ההיסטוריה תציג \"עובד שהוסר\". אין ביטול.", verb: "מחיקה" }))) return;
                                  await remove("members", m.id);
                                }}
                              >
                                מחיקה{nLeads || nTasks ? ` (${nLeads} לידים · ${nTasks} משימות)` : ""}
                              </button>
                            )}
                          </span>
                        );
                      })()}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {adding && (
        <AddMember
          onClose={() => setAdding(false)}
          onCreate={async (m, pin) => {
            await save("members", mode === "demo" ? { ...m, pin, has_pin: true } : m);
            if (mode !== "demo") {
              await pinOnServer(m.id, pin);
              await reload();
            }
            toast(`${m.name} נוסף/ה עם קוד אישי`);
          }}
        />
      )}
      {pinFor && <PinModal m={pinFor} onClose={() => setPinFor(null)} self={pinFor.id === me?.id} onSave={(pin, old) => savePin(pinFor, pin, old)} />}
    </div>
  );
}

/** current: הקוד הקיים (אולי ישן בן 4 ספרות). קוד חדש: 6-8 */
function PinInput({ value, onChange, label, current }: { value: string; onChange: (v: string) => void; label: string; current?: boolean }) {
  return (
    <Field label={label}>
      <input
        required
        inputMode="numeric"
        pattern={current ? "\\d{4,8}" : "\\d{6,8}"}
        minLength={current ? 4 : 6}
        maxLength={8}
        dir="ltr"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 8))}
        placeholder={current ? "הקוד שלך" : "6-8 ספרות"}
      />
    </Field>
  );
}

function PinModal({ m, self, onClose, onSave }: { m: Member; self: boolean; onClose: () => void; onSave: (pin: string, oldPin?: string) => Promise<void> }) {
  const [pin, setPin] = useState("");
  const [old, setOld] = useState("");
  const [err, setErr] = useState("");
  return (
    <Modal title={`קוד אישי: ${m.name}`} onClose={onClose}>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await onSave(pin, self ? old : undefined);
            onClose();
          } catch (x) {
            setErr(friendlyError(x));
          }
        }}
      >
        {self && (
          <div className="full">
            <PinInput label="הקוד הנוכחי שלך" value={old} onChange={setOld} current />
          </div>
        )}
        <div className="full">
          <PinInput label="קוד חדש" value={pin} onChange={setPin} />
        </div>
        <div className="full muted" style={{ fontSize: 13.5 }}>
          תמסרו את הקוד ל{m.name} בעל-פה או בהודעה פרטית. אחרי 5 ניסיונות שגויים הקוד ננעל ל-10 דקות.
        </div>
        {err && <div className="banner err full">{err}</div>}
        <div className="mfoot full">
          <button className="btn pri">שמירה</button>
        </div>
      </form>
    </Modal>
  );
}

function AddMember({ onClose, onCreate }: { onClose: () => void; onCreate: (m: Member, pin: string) => Promise<void> }) {
  const [f, setF] = useState<Member>({
    id: uid(), name: "", title: "", role: "team", can_prices: false, can_finance: false, can_admin_mode: false, can_vault: false, can_rules: false, can_delete: false, can_templates: false, can_portal: false, active: true,
  });
  const [pin, setPin] = useState("");
  const [err, setErr] = useState("");
  return (
    <Modal title="הוספת עובד" onClose={onClose}>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await onCreate({ ...f, title: f.title || undefined, phone: f.phone || undefined, created_at: new Date().toISOString() }, pin);
            onClose();
          } catch (x) {
            setErr(friendlyError(x));
          }
        }}
      >
        <Field label="שם *">
          <input required autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="תפקיד">
          <input value={f.title ?? ""} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="מזכירה / תפעול / שירות לקוחות" />
        </Field>
        <Field label="טלפון (מוצג ללקוח בקישור לאירוע)">
          <input dir="ltr" type="tel" inputMode="tel" autoComplete="tel" value={f.phone ?? ""} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="050-0000000" />
        </Field>
        <PinInput label="קוד אישי *" value={pin} onChange={setPin} />
        <Field label="הרשאה">
          <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
            <option value="team">עובד: לפי מה שמסמנים</option>
            <option value="admin">מנהל: הכל</option>
          </select>
        </Field>
        {f.role === "team" &&
          PERMS.map((p) => (
            <label key={p.id} className="full row" style={{ justifyContent: "space-between", cursor: "pointer" }}>
              <span>
                <b>{p.label}</b> <span className="muted" style={{ fontSize: 13.5 }}>· {p.hint}</span>
              </span>
              <span className="switch">
                <input type="checkbox" aria-label={p.label} checked={isOn(f, p.id)} onChange={(e) => setF({ ...f, ...flagsOf(p.id, e.target.checked) })} />
                <span />
              </span>
            </label>
          ))}
        {err && <div className="banner err full">{err}</div>}
        <div className="mfoot full">
          <button className="btn pri">הוספה</button>
        </div>
      </form>
    </Modal>
  );
}
