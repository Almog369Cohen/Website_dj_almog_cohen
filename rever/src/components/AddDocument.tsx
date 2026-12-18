"use client";
import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { Modal } from "@/components/ui";
import { FilesPanel } from "./FilesPanel";
import { matchEvent } from "@/lib/eventList";
import { shortDate } from "@/lib/format";
import { isWon } from "@/lib/leadList";

/**
 * "📎 הוספת מסמך" מחוץ לאירוע (אלמוג 16.12): בוחרים קודם למי המסמך שייך (אירוע או ספק מהקטלוג),
 * ואז מעלים עם אותו טופס כמו בתוך האירוע (סוג, שם, שיוך לשורות בכספים ולתשלומים).
 */
export function AddDocumentButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn" data-testid="add-doc" onClick={() => setOpen(true)}>
        📎 הוספת מסמך
      </button>
      {open && <AddDocument onClose={() => setOpen(false)} />}
    </>
  );
}

export function AddDocument({ onClose }: { onClose(): void }) {
  const { db } = useStore();
  const [q, setQ] = useState("");
  const [to, setTo] = useState<{ lead?: string; supplier?: string } | null>(null);
  const events = useMemo(() => db.leads.filter(isWon).sort((a, b) => (a.event_date ?? "9").localeCompare(b.event_date ?? "9")), [db.leads]);
  const t = q.trim();
  const evHits = (t ? events.filter((l) => matchEvent(l, t)) : events).slice(0, 8);
  const supHits = t ? db.suppliers.filter((s) => (s.name + " " + (s.category ?? "")).includes(t)).slice(0, 6) : [];
  const lead = to?.lead ? db.leads.find((l) => l.id === to.lead) : undefined;
  const sup = to?.supplier ? db.suppliers.find((s) => s.id === to.supplier) : undefined;

  return (
    <Modal title="📎 הוספת מסמך" onClose={onClose}>
      {!to ? (
        <div className="add-doc">
          <p className="muted" style={{ marginTop: 0 }}>למי המסמך שייך? אירוע (זוג) או ספק.</p>
          <input className="search" type="search" autoFocus placeholder="🔍 שם הזוג, מקום, טלפון או שם ספק" value={q} onChange={(e) => setQ(e.target.value)} aria-label="חיפוש אירוע או ספק" />
          {evHits.length > 0 && <h4 className="add-doc-h">אירועים</h4>}
          {evHits.map((l) => (
            <button key={l.id} type="button" className="add-doc-row" onClick={() => setTo({ lead: l.id })}>
              💍 <b>{l.name}</b> <small className="muted">{[l.event_date && shortDate(l.event_date), l.venue].filter(Boolean).join(" · ")}</small>
            </button>
          ))}
          {supHits.length > 0 && <h4 className="add-doc-h">ספקים</h4>}
          {supHits.map((s) => (
            <button key={s.id} type="button" className="add-doc-row" onClick={() => setTo({ supplier: s.id })}>
              🤝 <b>{s.name}</b> <small className="muted">{s.category ?? ""}</small>
            </button>
          ))}
          {t && !evHits.length && !supHits.length && <div className="muted">לא נמצא אירוע או ספק</div>}
        </div>
      ) : (
        <div className="add-doc">
          <button type="button" className="link" onClick={() => setTo(null)}>
            → בחירה אחרת
          </button>
          {lead && <FilesPanel leadId={lead.id} title={<>📎 מסמכים · {lead.name}</>} zipName={`מסמכים - ${lead.name}`} />}
          {sup && <FilesPanel supplierId={sup.id} title={<>📎 מסמכים · {sup.name}</>} zipName={`מסמכים - ${sup.name}`} />}
        </div>
      )}
    </Modal>
  );
}
