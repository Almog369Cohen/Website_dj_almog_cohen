"use client";
import { friendlyError } from "@/lib/errors";
import { IconButton } from "./ui";
import { askConfirm } from "@/lib/confirm";
import { useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { downloadAll, downloadFile, fileSize, openFile, uploadFile, uploadsAvailable } from "@/lib/fileClient";
import { shortDate, uid } from "@/lib/format";
import { FILE_KINDS, PAY_METHODS, SENSITIVE_FILE_KINDS, type FileDoc, type FileKind, type MoneyItem, type PayMethod } from "@/lib/types";
import { moneyItems, moneyPlan } from "@/lib/money";
import { nis } from "@/lib/format";

const ICON: Record<FileKind, string> = { contract: "📝", transfer: "💳", service: "🤝", quote: "🧾", receipt: "🧾", other: "📎" };

/**
 * מסמכים של אירוע או של ספק: קבצים שהועלו (Supabase Storage) או קישורים (Drive/PDF).
 * כל הצוות רואה ומוסיף; מחיקה: מי שהעלה, או מי שיש לו הרשאת מחיקה. הזוג לא מקבל קבצים.
 */
/** formOnDemand: הטופס (העלאה / קישור) נפתח רק בלחיצה על "+ קובץ" (כרטיס ספק: פחות גובה, וכפתור צף לא מסתיר אותו) */
export function FilesPanel({ leadId, supplierId, title = "📎 מסמכים", zipName = "מסמכים", formOnDemand = false }: { leadId?: string; supplierId?: string; title?: React.ReactNode; zipName?: string; formOnDemand?: boolean }) {
  const [formOpen, setFormOpen] = useState(!formOnDemand);
  const { db, me, save, remove, can, toast, updateLead } = useStore();
  // חוזה / הצעה / קבלה: רק עם הרשאת מחירים (השרת בודק; כאן רק לא מציעים)
  const kinds = (Object.keys(FILE_KINDS) as FileKind[]).filter((k) => !SENSITIVE_FILE_KINDS.includes(k) || can("prices") || me?.role === "admin");
  // ברירת מחדל "אחר" (16.12: מסמכים עלו כ"חוזה" ונכנסו לחלק החוזה בטעות)
  const [kind, setKind] = useState<FileKind>("other");
  // לאן המסמך שייך (כמה מקומות בבת אחת): שורות בכספים "m:id" ותשלומים "p:id". רק במסמך של אירוע, לא בחוזה מול רבר
  const [links, setLinks] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [link, setLink] = useState({ name: "", url: "" });
  const input = useRef<HTMLInputElement>(null);
  const owner = leadId ? { lead_id: leadId } : { supplier_id: supplierId };
  const all = db.files.filter((f) => (leadId ? f.lead_id === leadId : f.supplier_id === supplierId)).sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
  // באירוע: חוזה מול רבר מוצג בחלק החוזה, לא כאן
  const list = leadId ? all.filter((f) => f.kind !== "contract") : all;
  const contracts = all.length - list.length;
  // חיפוש מסמך (ארד 16.12): לפי שם, סוג ולאן שויך
  const [fq, setFq] = useState("");
  const lead = leadId ? db.leads.find((x) => x.id === leadId) : undefined;
  const rows = lead ? moneyItems(lead) : [];
  const pays = lead ? moneyPlan(lead) : [];
  const targets = [
    ...rows.map((r) => ({ key: "m:" + r.id, label: "🧾 " + ([r.service, r.supplier].filter(Boolean).join(" · ") || "שורה") })),
    ...pays.map((p) => ({ key: "p:" + p.id, label: "💳 " + (p.name || "תשלום") + " · " + nis(Number(p.amount) || 0) + (p.paid ? " · שולם" : "") })),
  ];
  const labelOf = (k: string) => targets.find((t) => t.key === k)?.label;
  const shown = fq.trim()
    ? list.filter((f) => {
        const hay = [f.name, FILE_KINDS[f.kind], f.kind_text, ...(f.links ?? "").split(",").map(labelOf)].filter(Boolean).join(" ").toLowerCase();
        return fq.trim().toLowerCase().split(/\s+/).every((w) => hay.includes(w));
      })
    : list;
  const linkable = !!leadId && kind !== "contract" && targets.length > 0;
  const who = (id?: string) => db.members.find((m) => m.id === id)?.name;
  const canUpload = uploadsAvailable();
  const add = (p: Partial<FileDoc>, extra: string[] = []) => {
    const ls = [...(linkable && mode === "link" ? links : []), ...extra];
    const kt = kind === "other" ? kindText.replace(/\s+/g, " ").trim().slice(0, 60) : "";
    return save("files", { id: "f_" + uid(), kind, name: "", ...(kt ? { kind_text: kt } : {}), ...owner, ...(ls.length ? { links: ls.join(",") } : {}), ...p, uploaded_by: me?.id, created_at: new Date().toISOString() } as FileDoc);
  };
  // הטופס (מוקאפ v2): קובץ שנבחר מחכה לשמירה; שיוך בכספים: בלי / שורות קיימות / שורה חדשה
  const [pending, setPending] = useState<File | null>(null);
  const [kindText, setKindText] = useState(""); // "אחר": מה המסמך (טקסט חופשי, אלמוג 18.12)
  const [drag, setDrag] = useState(false);
  const [mode, setMode] = useState<"none" | "link" | "new">("none");
  const NR0 = { service: "", supplier: "", note: "", price: "", paid: "", method: "" as PayMethod | "", due: "", show: false };
  const [nr, setNr] = useState(NR0);
  const canPrices = can("prices") || me?.role === "admin";
  const num = (v: string) => Number(String(v).replace(/[^\d.]/g, "")) || 0;
  const supNames = [...new Set([...rows.map((r) => r.supplier ?? ""), ...db.suppliers.map((x) => x.name ?? "")].filter(Boolean))].slice(0, 300);
  const urlOk = /^https?:\/\/\S+$/i.test(link.url.trim());
  const ready = !!pending || urlOk;
  const pickFile = (f?: File | null) => {
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) return toast("קובץ גדול מדי (עד 20MB)");
    setPending(f);
    setLink((l) => ({ ...l, url: "" }));
  };
  const reset = () => (setPending(null), setLink({ name: "", url: "" }), setLinks([]), setMode("none"), setNr(NR0), setKindText(""));
  const submit = async () => {
    if (!pending && !urlOk) return toast(link.url.trim() ? "קישור לא תקין (צריך להתחיל ב-https://)" : "בוחרים קובץ או מדביקים קישור");
    if (mode === "new" && leadId && kind !== "contract" && !nr.service.trim() && !nr.supplier.trim()) return toast("שורה חדשה בכספים: צריך לפחות שירות או שם ספק");
    setBusy(true);
    try {
      const name = (link.name.trim() || pending?.name || nr.service.trim() || "קישור").slice(0, 120);
      const extra: string[] = [];
      // שורה חדשה בכספים: נשמרת קודם, ואז המסמך מתחבר אליה ("m:id"). "נותר" מחושב לבד (מחיר פחות שולם)
      if (mode === "new" && lead && kind !== "contract") {
        const item: MoneyItem = {
          id: uid(),
          service: (nr.service.trim() || nr.supplier.trim()).slice(0, 120),
          price: num(nr.price),
          ...(nr.supplier.trim() ? { supplier: nr.supplier.trim().slice(0, 120) } : {}),
          ...(nr.note.trim() ? { note: nr.note.trim().slice(0, 500) } : {}),
          ...(canPrices && num(nr.paid) ? { deposit: num(nr.paid) } : {}),
          ...(canPrices && nr.method ? { method: nr.method } : {}),
          ...(canPrices && nr.due ? { due: nr.due } : {}),
          show_client: nr.show,
        };
        const next = [...moneyItems(lead), item];
        const ok = await updateLead(lead, { money_items: JSON.stringify(next), price: next.reduce((t, i) => t + (Number(i.price) || 0), 0) });
        if (ok === false) throw new Error("השורה בכספים לא נשמרה");
        extra.push("m:" + item.id);
      }
      if (pending) {
        const path = await uploadFile(pending, owner, kind);
        await add({ name, path, size: pending.size }, extra);
      } else await add({ name, url: link.url.trim() }, extra);
      toast(extra.length ? "המסמך נשמר ושורה נוספה לכספים ✓" : pending ? "הקובץ הועלה ✓" : "הקישור נשמר ✓");
      reset();
    } catch (x) {
      toast(friendlyError(x));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card files">
      <h2>
        {title} <span className="r muted" style={{ fontSize: 13, fontWeight: 500 }}>{list.length ? list.length : ""}</span>
        {list.length > 0 && (
          <button
            className="btn sm"
            style={{ marginInlineStart: 8 }}
            disabled={zipping}
            onClick={async () => {
              setZipping(true);
              try {
                await downloadAll(list, zipName);
              } catch (x) {
                toast(friendlyError(x));
              }
              setZipping(false);
            }}
          >
            {zipping ? "מכין…" : "⬇ הורדת כל המסמכים (zip)"}
          </button>
        )}
      </h2>
      {!list.length && <div className="muted" style={{ fontSize: 14, marginBottom: 8 }}>עוד אין מסמכים.</div>}
      {contracts > 0 && <div className="muted" style={{ fontSize: 13, marginBottom: 8 }}>📝 חוזה מול רבר ({contracts}): בחלק החוזה של האירוע</div>}
      {list.length > 3 && (
        <input className="search file-search" type="search" placeholder="🔍 חיפוש מסמך: שם, סוג, ספק" value={fq} onChange={(e) => setFq(e.target.value)} aria-label="חיפוש מסמך" />
      )}
      {fq.trim() && !shown.length && <div className="muted" style={{ fontSize: 13, margin: "6px 0" }}>לא נמצא מסמך</div>}
      {shown.map((f) => (
        <div key={f.id} className="file-row">
          <span className="file-ic">{ICON[f.kind] ?? "📎"}</span>
          <button className="file-name" onClick={() => openFile(f).catch((e) => toast(friendlyError(e)))}>
            {f.name}
            {f.url && !f.path && <small className="muted"> · קישור</small>}
          </button>
          <span className="tag t-gray">{(f.kind === "other" && f.kind_text) || FILE_KINDS[f.kind] || "אחר"}</span>
          {(f.links ?? "").split(",").filter((k) => labelOf(k)).map((k) => (
            <span key={k} className="tag t-gold" title="המסמך שייך לכאן">
              {labelOf(k)}
            </span>
          ))}
          {f.path && (
            <button className="btn sm" aria-label={`הורדה: ${f.name}`} title="הורדה" onClick={() => downloadFile(f).catch((e) => toast(friendlyError(e)))}>
              ⬇ הורדה
            </button>
          )}
          <small className="muted file-meta">
            {[who(f.uploaded_by), f.created_at ? shortDate(f.created_at) : "", fileSize(f.size)].filter(Boolean).join(" · ")}
          </small>
          {(can("delete") || f.uploaded_by === me?.id) && (
            <IconButton size="sm" tone="danger" label={`מחיקת ${f.name}`} onClick={async () => (await askConfirm({ title: `למחוק את "${f.name}"?`, body: "הקובץ יימחק מהמערכת.", verb: "מחיקה" })) && remove("files", f.id)} />
          )}
        </div>
      ))}
      {!formOpen && (
        <button className="btn file-open" onClick={() => setFormOpen(true)}>
          + קובץ
        </button>
      )}
      {formOpen && (
        <div className="file-form" data-testid="file-form">
          {/* מוקאפ v2 (16.12): קובץ או קישור → שם → סוג → שיוך בכספים (בלי / שורות קיימות / שורה חדשה) → שמירה. ההעלאה קורית רק בשמירה */}
          {canUpload && (
            <div
              className={"file-drop" + (drag ? " on" : "")}
              role="button"
              tabIndex={0}
              data-testid="file-drop"
              onClick={() => input.current?.click()}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), input.current?.click())}
              onDragOver={(e) => (e.preventDefault(), setDrag(true))}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDrag(false);
                pickFile(e.dataTransfer.files?.[0]);
              }}
            >
              {pending ? (
                <>
                  📄 <b>{pending.name}</b> <small className="muted">· {fileSize(pending.size)} · לחיצה להחלפה</small>
                </>
              ) : (
                <>⬆️ גוררים קובץ לכאן או לוחצים לבחירה</>
              )}
              <input ref={input} type="file" hidden accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg,.heic" onChange={(e) => (pickFile(e.target.files?.[0]), (e.target.value = ""))} />
            </div>
          )}
          {!pending && (
            <input className="file-url" dir="ltr" type="url" aria-label="קישור למסמך" placeholder={canUpload ? "או קישור (דרייב, וואטסאפ, כל אתר): https://…" : "קישור (דרייב, וואטסאפ, כל אתר): https://…"} value={link.url} onChange={(e) => setLink({ ...link, url: e.target.value })} />
          )}
          <label className="file-f">
            <span>שם המסמך</span>
            <input placeholder="למשל: חשבונית צלם · מקדמה" value={link.name} maxLength={120} onChange={(e) => setLink({ ...link, name: e.target.value })} />
          </label>
          <div className="file-f">
            <span>סוג המסמך</span>
            <div className="file-kinds" role="radiogroup" aria-label="סוג מסמך">
              {kinds.map((k) => (
                <button key={k} type="button" role="radio" aria-checked={kind === k} className={"btn sm" + (kind === k ? " on" : "")} onClick={() => setKind(k)}>
                  {ICON[k]} {FILE_KINDS[k]}
                </button>
              ))}
            </div>
            {kind === "other" && (
              <input className="file-kind-text" data-testid="file-kind-text" aria-label="איזה מסמך (אחר)" placeholder="איזה מסמך? למשל: אישור ביטוח, תפריט, רישיון" maxLength={60} value={kindText} onChange={(e) => setKindText(e.target.value)} />
            )}
          </div>
          {leadId && kind !== "contract" && (
            <div className="file-f">
              <span>🧾 טבלת הכספים</span>
              <div className="file-kinds" role="radiogroup" aria-label="שיוך בטבלת הכספים">
                <button type="button" role="radio" aria-checked={mode === "none"} className={"btn sm" + (mode === "none" ? " on" : "")} onClick={() => setMode("none")}>
                  בלי
                </button>
                {targets.length > 0 && (
                  <button type="button" role="radio" aria-checked={mode === "link"} className={"btn sm" + (mode === "link" ? " on" : "")} onClick={() => setMode("link")}>
                    חיבור לשורה קיימת
                  </button>
                )}
                <button type="button" role="radio" aria-checked={mode === "new"} data-testid="file-newrow-b" className={"btn sm" + (mode === "new" ? " on" : "")} onClick={() => setMode("new")}>
                  + שורה חדשה בכספים
                </button>
              </div>
              {mode === "link" && (
                <fieldset className="file-links" aria-label="לאן המסמך שייך">
                  <legend className="muted" style={{ fontSize: 12.5 }}>שייך ל (אפשר כמה):</legend>
                  {targets.map((t) => (
                    <label key={t.key}>
                      <input type="checkbox" checked={links.includes(t.key)} onChange={(e) => setLinks(e.target.checked ? [...links, t.key] : links.filter((x) => x !== t.key))} />
                      {t.label}
                    </label>
                  ))}
                </fieldset>
              )}
              {mode === "new" && (
                <div className="file-newrow" data-testid="file-newrow">
                  <label className="file-f">
                    <span>שירות</span>
                    <input value={nr.service} placeholder="למשל: צילום" maxLength={120} onChange={(e) => setNr({ ...nr, service: e.target.value })} />
                  </label>
                  <label className="file-f">
                    <span>שם ספק</span>
                    <input value={nr.supplier} list={`file-sups-${leadId}`} maxLength={120} onChange={(e) => setNr({ ...nr, supplier: e.target.value })} />
                    <datalist id={`file-sups-${leadId}`}>
                      {supNames.map((n) => (
                        <option key={n} value={n} />
                      ))}
                    </datalist>
                  </label>
                  <label className="file-f wide">
                    <span>פירוט</span>
                    <input value={nr.note} maxLength={500} onChange={(e) => setNr({ ...nr, note: e.target.value })} />
                  </label>
                  <label className="file-f">
                    <span>מחיר</span>
                    <input inputMode="numeric" value={nr.price} onChange={(e) => setNr({ ...nr, price: e.target.value })} />
                  </label>
                  {canPrices && (
                    <>
                      <label className="file-f">
                        <span>שולם</span>
                        <input inputMode="numeric" value={nr.paid} onChange={(e) => setNr({ ...nr, paid: e.target.value })} />
                      </label>
                      <div className="file-f">
                        <span>נותר לתשלום</span>
                        <output className="file-calc" title="מחושב לבד: מחיר פחות שולם">{num(nr.paid) > 0 ? nis(Math.max(0, num(nr.price) - num(nr.paid))) : "—"}</output>
                      </div>
                      <label className="file-f">
                        <span>שיטת תשלום</span>
                        <select value={nr.method} onChange={(e) => setNr({ ...nr, method: e.target.value as PayMethod | "" })}>
                          <option value="">—</option>
                          {(Object.keys(PAY_METHODS) as PayMethod[]).map((k) => (
                            <option key={k} value={k}>
                              {PAY_METHODS[k]}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="file-f">
                        <span>מועד תשלום</span>
                        <input type="date" lang="he-IL" value={nr.due} onChange={(e) => setNr({ ...nr, due: e.target.value })} />
                      </label>
                    </>
                  )}
                  <label className="file-f file-sw">
                    <span>להראות ללקוח</span>
                    <span className="switch">
                      <input type="checkbox" checked={nr.show} onChange={(e) => setNr({ ...nr, show: e.target.checked })} aria-label="להראות את השורה ללקוח" />
                      <span />
                    </span>
                  </label>
                </div>
              )}
            </div>
          )}
          <button className="btn pri file-save" data-testid="file-save" disabled={busy || !ready} onClick={() => void submit()}>
            {busy ? "שומר…" : "שמירה"}
          </button>
          <p className="muted file-hint">
            {kind === "contract" && leadId ? "חוזה מול רבר: עולה לחלק החוזה של האירוע." : "המסמך עולה ל\"מסמכים\" של האירוע או הספק."}
            {mode === "new" && kind !== "contract" && leadId ? " השורה החדשה נכנסת לטבלת הכספים, והמסמך מחובר אליה." : ""}
          </p>
          {!canUpload && <p className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>העלאת קבצים זמינה כשהמערכת מחוברת לשרת. בינתיים: קישור ל-Drive או ל-PDF.</p>}
        </div>
      )}
    </div>
  );
}

/**
 * ארד 15.12: "כשאני מסמן נחתם, שתהיה אופציה להעלות את קובץ החוזה החתום". בחלק "📝 חוזה" בכרטיס האירוע.
 * נשמר כמסמך מסוג "חוזה" (מופיע גם ב"📎 מסמכים"). חוזה = מסמך רגיש: רק מי שיש לו הרשאת מחירים / מנהל.
 */
export function SignedContract({ leadId }: { leadId: string }) {
  const { db, me, save, can, toast } = useStore();
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const allowed = can("prices") || me?.role === "admin";
  const files = db.files.filter((f) => f.lead_id === leadId && f.kind === "contract").sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
  if (!allowed) return <p className="muted" style={{ fontSize: 13, marginTop: 8 }}>העלאת החוזה החתום: רק עם הרשאת מחירים.</p>;
  return (
    <div className="contract-file" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 10 }} data-testid="signed-contract">
      {files.map((f) => (
        <button key={f.id} className="btn sm" onClick={() => openFile(f)} title={f.name}>
          📄 {f.name.length > 40 ? f.name.slice(0, 38) + "…" : f.name}
        </button>
      ))}
      {uploadsAvailable() && (
        <>
          <button className="btn sm" disabled={busy} onClick={() => input.current?.click()}>
            {busy ? "מעלה…" : files.length ? "⬆️ העלאת גרסה נוספת" : "⬆️ העלאת החוזה החתום"}
          </button>
          <input
            ref={input}
            type="file"
            hidden
            accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.heic"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              if (file.size > 20 * 1024 * 1024) return toast("קובץ גדול מדי (עד 20MB)");
              setBusy(true);
              try {
                const path = await uploadFile(file, { lead_id: leadId }, "contract");
                await save("files", { id: "f_" + uid(), kind: "contract", name: file.name.slice(0, 120), lead_id: leadId, path, size: file.size, uploaded_by: me?.id, created_at: new Date().toISOString() } as FileDoc);
                toast("החוזה החתום הועלה ✓");
              } catch (x) {
                toast(friendlyError(x));
              } finally {
                setBusy(false);
              }
            }}
          />
        </>
      )}
    </div>
  );
}
