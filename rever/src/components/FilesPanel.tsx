"use client";
import { friendlyError } from "@/lib/errors";
import { IconButton } from "./ui";
import { askConfirm } from "@/lib/confirm";
import { useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { downloadAll, downloadFile, fileSize, openFile, uploadFile, uploadsAvailable } from "@/lib/fileClient";
import { shortDate, uid } from "@/lib/format";
import { FILE_KINDS, SENSITIVE_FILE_KINDS, type FileDoc, type FileKind } from "@/lib/types";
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
  const { db, me, save, remove, can, toast } = useStore();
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
        const hay = [f.name, FILE_KINDS[f.kind], ...(f.links ?? "").split(",").map(labelOf)].filter(Boolean).join(" ").toLowerCase();
        return fq.trim().toLowerCase().split(/\s+/).every((w) => hay.includes(w));
      })
    : list;
  const linkable = !!leadId && kind !== "contract" && targets.length > 0;
  const who = (id?: string) => db.members.find((m) => m.id === id)?.name;
  const canUpload = uploadsAvailable();
  const add = (p: Partial<FileDoc>) =>
    save("files", { id: "f_" + uid(), kind, name: "", ...owner, ...(linkable && links.length ? { links: links.join(",") } : {}), ...p, uploaded_by: me?.id, created_at: new Date().toISOString() } as FileDoc);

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
          <span className="tag t-gray">{FILE_KINDS[f.kind] ?? "אחר"}</span>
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
      <>
      <div className="file-add">
        <select aria-label="סוג מסמך" value={kind} onChange={(e) => setKind(e.target.value as FileKind)}>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {FILE_KINDS[k]}
            </option>
          ))}
        </select>
        {linkable && (
          <fieldset className="file-links" aria-label="לאן המסמך שייך">
            <legend className="muted" style={{ fontSize: 12.5 }}>שייך ל (אפשר כמה):</legend>
            {targets.map((t) => (
              <label key={t.key} style={{ display: "inline-flex", gap: 4, alignItems: "center", marginInlineEnd: 10, fontSize: 13.5 }}>
                <input type="checkbox" checked={links.includes(t.key)} onChange={(e) => setLinks(e.target.checked ? [...links, t.key] : links.filter((x) => x !== t.key))} />
                {t.label}
              </label>
            ))}
          </fieldset>
        )}
        {canUpload && (
          <>
            <button className="btn" disabled={busy} onClick={() => input.current?.click()}>
              {busy ? "מעלה…" : "⬆️ העלאת קובץ"}
            </button>
            <input
              ref={input}
              type="file"
              hidden
              accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg,.heic"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                if (file.size > 20 * 1024 * 1024) return toast("קובץ גדול מדי (עד 20MB)");
                setBusy(true);
                try {
                  const path = await uploadFile(file, owner, kind);
                  await add({ name: (link.name.trim() || file.name).slice(0, 120), path, size: file.size });
                  setLink({ name: "", url: "" });
                  setLinks([]);
                  toast("הקובץ הועלה ✓");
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
      <form
        className="file-link"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!/^https?:\/\/\S+$/i.test(link.url.trim())) return toast("קישור לא תקין (צריך להתחיל ב-https://)");
          await add({ name: (link.name.trim() || "קישור").slice(0, 120), url: link.url.trim() });
          setLink({ name: "", url: "" });
          setLinks([]);
        }}
      >
        <input placeholder="שם המסמך (לא חובה)" value={link.name} maxLength={120} onChange={(e) => setLink({ ...link, name: e.target.value })} />
        <input dir="ltr" type="url" placeholder="או קישור (דרייב, וואטסאפ, כל אתר): https://…" value={link.url} onChange={(e) => setLink({ ...link, url: e.target.value })} />
        <button className="btn" disabled={!link.url.trim()}>
          + קישור
        </button>
      </form>
      {!canUpload && <p className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>העלאת קבצים זמינה כשהמערכת מחוברת לשרת. בינתיים: קישור ל-Drive או ל-PDF.</p>}
      </>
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
