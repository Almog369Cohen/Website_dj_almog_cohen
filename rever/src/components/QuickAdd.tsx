"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { uid } from "@/lib/format";
import type { Lead, TeamTask } from "@/lib/types";
import { matches, searchIndex } from "@/lib/leadsGrid";
import { CalendarModal } from "./forms";

/**
 * כפתור ＋ צף (טלפון, מעל הסרגל התחתון, בצד של האגודל): ליד / משימה / פגישה / הערה.
 * כל אחד = טופס קצר, הפוקוס על השדה הראשון. פגישה = חלון היומן הקיים.
 */
type Kind = "lead" | "task" | "meeting" | "note";
const ITEMS: { id: Kind; e: string; label: string }[] = [
  { id: "lead", e: "👥", label: "ליד" },
  { id: "task", e: "✅", label: "משימה" },
  { id: "meeting", e: "📅", label: "פגישה" },
  { id: "note", e: "📝", label: "הערה" },
];

export function QuickAddFab({ hidden }: { hidden?: boolean }) {
  const [menu, setMenu] = useState(false);
  const [kind, setKind] = useState<Kind | null>(null);
  useEffect(() => {
    if (!menu) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [menu]);
  return (
    <>
      {!hidden && (
        <button type="button" className={"fab" + (menu ? " open" : "")} aria-label="הוספה מהירה" aria-expanded={menu} onClick={() => setMenu((x) => !x)}>
          ＋
        </button>
      )}
      {menu && (
        <div className="fab-back" onClick={() => setMenu(false)}>
          <div className="fab-menu" role="menu" aria-label="הוספה מהירה" onClick={(e) => e.stopPropagation()}>
            {ITEMS.map((it) => (
              <button key={it.id} role="menuitem" className="fab-item" onClick={() => (setMenu(false), setKind(it.id))}>
                <span className="e">{it.e}</span>
                {it.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {kind === "lead" && <QuickLead onClose={() => setKind(null)} />}
      {kind === "task" && <QuickTask onClose={() => setKind(null)} />}
      {kind === "meeting" && <CalendarModal onClose={() => setKind(null)} />}
      {kind === "note" && <QuickNote onClose={() => setKind(null)} />}
    </>
  );
}

function Sheet({ title, onClose, onSubmit, busy, ok, children, cta }: { title: string; onClose(): void; onSubmit(): void; busy: boolean; ok: boolean; children: React.ReactNode; cta: string }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="overlay qa-back" onClick={onClose}>
      <form
        className="modal qa"
        role="dialog"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (ok && !busy) onSubmit();
        }}
      >
        <h3>{title}</h3>
        {children}
        <div className="mfoot">
          <button className="btn pri" disabled={!ok || busy}>
            {busy ? "שומר…" : cta}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            ביטול
          </button>
        </div>
      </form>
    </div>
  );
}

function QuickLead({ onClose }: { onClose(): void }) {
  const { save, log, me, toast } = useStore();
  const router = useRouter();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Sheet
      title="👥 ליד חדש"
      cta="שמירה ופתיחה"
      ok={!!name.trim()}
      busy={busy}
      onClose={onClose}
      onSubmit={async () => {
        setBusy(true);
        const now = new Date().toISOString();
        const l: Lead = { id: uid(), name: name.trim(), phone: phone.trim(), event_type: "חתונה", source: "ידני", status: "new", created_at: now, next_followup: now, followup_note: "לשלוח הודעת היכרות", assigned_to: me?.id, ...(date ? { preferred_date: date.split("-").reverse().join("/") } : {}) };
        const ok = await save("leads", l);
        setBusy(false);
        if (ok === false) return;
        await log(l.id, "created", "ליד חדש נוסף (ידני)");
        toast("✓ נשמר");
        onClose();
        router.push(`/leads/view?id=${l.id}`);
      }}
    >
      <label className="qa-f">
        שם הזוג
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="למשל: דנה ויובל" maxLength={120} />
      </label>
      <label className="qa-f">
        טלפון
        <input type="tel" inputMode="tel" autoComplete="tel" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="050-0000000" />
      </label>
      <label className="qa-f">
        תאריך מועדף (לא חובה)
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
    </Sheet>
  );
}

function LeadPicker({ value, onChange }: { value: string; onChange(id: string): void }) {
  const { db } = useStore();
  const [q, setQ] = useState("");
  const index = useMemo(() => searchIndex(db.leads), [db.leads]);
  const picked = db.leads.find((l) => l.id === value);
  const list = q.trim() ? db.leads.filter((l) => matches(index, l.id, q)).slice(0, 6) : [];
  if (picked)
    return (
      <div className="qa-picked">
        <b>{picked.name}</b>
        <button type="button" className="btn sm" onClick={() => onChange("")}>
          החלפה
        </button>
      </div>
    );
  return (
    <div className="qa-picker">
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 שם או טלפון" aria-label="חיפוש ליד" />
      {list.map((l) => (
        <button type="button" key={l.id} className="qa-opt" onClick={() => onChange(l.id)}>
          <b>{l.name}</b> <small className="muted" dir="ltr">{l.phone}</small>
        </button>
      ))}
      {q.trim() && !list.length && <small className="muted">לא נמצא ליד כזה</small>}
    </div>
  );
}

function QuickTask({ onClose }: { onClose(): void }) {
  const { db, save, me, toast } = useStore();
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [assignee, setAssignee] = useState(me?.id ?? "");
  const [leadId, setLeadId] = useState("");
  const [withLead, setWithLead] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Sheet
      title="✅ משימה חדשה"
      cta="הוספה"
      ok={!!title.trim()}
      busy={busy}
      onClose={onClose}
      onSubmit={async () => {
        setBusy(true);
        const t: TeamTask = { id: uid(), title: title.trim(), status: "open", assignee: assignee || undefined, due: due || undefined, lead_id: leadId || undefined, created_by: me?.id, created_at: new Date().toISOString() };
        const ok = await save("tasks", t);
        setBusy(false);
        if (ok === false) return;
        toast("✓ נשמר");
        onClose();
      }}
    >
      <label className="qa-f">
        מה צריך לעשות
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="למשל: לשלוח הצעת מחיר" maxLength={200} />
      </label>
      <div className="qa-two">
        <label className="qa-f">
          עד מתי
          <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
        <label className="qa-f">
          אחראי
          <select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">בלי</option>
            {db.members
              .filter((m) => m.active)
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
          </select>
        </label>
      </div>
      {withLead ? (
        <div className="qa-f">
          ליד / אירוע
          <LeadPicker value={leadId} onChange={setLeadId} />
        </div>
      ) : (
        <button type="button" className="link" onClick={() => setWithLead(true)}>
          + לשייך לליד או לאירוע
        </button>
      )}
    </Sheet>
  );
}

function QuickNote({ onClose }: { onClose(): void }) {
  const { log, toast } = useStore();
  const [leadId, setLeadId] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Sheet
      title="📝 הערה לליד"
      cta="שמירה"
      ok={!!leadId && !!text.trim()}
      busy={busy}
      onClose={onClose}
      onSubmit={async () => {
        setBusy(true);
        const ok = await log(leadId, "note", text.trim());
        setBusy(false);
        if (ok === false) return;
        toast("✓ נשמר");
        onClose();
      }}
    >
      <div className="qa-f">
        לאיזה ליד
        <LeadPicker value={leadId} onChange={setLeadId} />
      </div>
      {leadId && (
        <label className="qa-f">
          ההערה
          <textarea autoFocus rows={3} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} placeholder="מה קרה, מה סיכמנו" />
        </label>
      )}
    </Sheet>
  );
}
