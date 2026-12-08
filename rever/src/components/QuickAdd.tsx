"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { uid } from "@/lib/format";
import type { Lead, TeamTask } from "@/lib/types";
import { EVENT_TYPES, SOURCES } from "@/lib/types";
import { GUEST_RANGES } from "@/lib/leadSheet";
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
        noValidate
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

/** פולואפ ברירת מחדל לליד חדש: מחר ב-10:00 (לא "הערב ב-22:23") */
export function defaultFollowup(now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 10, 0, 0);
  return d.toISOString();
}

/**
 * ליד חדש: אותו טופס קצר בטלפון ובמחשב. שם (חובה), טלפון, תאריך מועדף; "פרטים נוספים" מקופל.
 * בדיקה בעברית מתחת לשדה (לא הודעת הדפדפן באנגלית). אחרי שמירה נפתח כרטיס הליד.
 */
export function QuickLead({ onClose, onSaved }: { onClose(): void; onSaved?(l: Lead): void }) {
  const { db, save, log, me, toast } = useStore();
  const router = useRouter();
  const [f, setF] = useState({ name: "", phone: "", date: "", email: "", event_type: "חתונה", source: "ידני", guests: "", notes: "", assigned_to: me?.id ?? "" });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const [more, setMore] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const digits = f.phone.replace(/\D/g, "");
  const errName = !f.name.trim() ? "צריך שם (למשל: דנה ויובל)" : "";
  const errPhone = f.phone.trim() && (digits.length < 9 || digits.length > 13) ? "מספר טלפון לא תקין (9–10 ספרות, למשל 050-1234567)" : "";
  const errEmail = f.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim()) ? "כתובת מייל לא תקינה" : "";
  const dup = digits.length >= 9 ? db.leads.find((l) => String(l.phone ?? "").replace(/\D/g, "").endsWith(digits.slice(-9))) : undefined;
  const ok = !errName && !errPhone && !errEmail;
  return (
    <Sheet
      title="👥 ליד חדש"
      cta="שמירה ופתיחה"
      ok={true}
      busy={busy}
      onClose={onClose}
      onSubmit={async () => {
        setTried(true);
        if (!ok) return;
        setBusy(true);
        const now = new Date().toISOString();
        const l: Lead = {
          id: uid(),
          name: f.name.trim(),
          phone: f.phone.trim(),
          event_type: f.event_type,
          source: f.source,
          status: "new",
          created_at: now,
          next_followup: defaultFollowup(),
          followup_note: "לשלוח הודעת היכרות",
          assigned_to: f.assigned_to || undefined,
          ...(f.date ? { preferred_date: f.date.split("-").reverse().join("/") } : {}),
          ...(f.email.trim() ? { email: f.email.trim() } : {}),
          ...(f.guests ? { guests_text: f.guests } : {}),
          ...(f.notes.trim() ? { notes: f.notes.trim() } : {}),
        };
        const saved = await save("leads", l);
        setBusy(false);
        if (saved === false) return;
        await log(l.id, "created", `ליד חדש נוסף (${f.source})`);
        toast("✓ נשמר");
        onClose();
        if (onSaved) onSaved(l);
        else router.push(`/leads/view?id=${l.id}`);
      }}
    >
      <label className="qa-f">
        שם הזוג
        <input autoFocus value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="למשל: דנה ויובל" maxLength={120} aria-invalid={tried && !!errName} />
        {tried && errName && <small className="qa-err" role="alert">{errName}</small>}
      </label>
      <label className="qa-f">
        טלפון (לא חובה)
        <input type="tel" inputMode="tel" autoComplete="tel" dir="ltr" value={f.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="050-0000000" aria-invalid={!!errPhone && tried} />
        {tried && errPhone && <small className="qa-err" role="alert">{errPhone}</small>}
        {dup && <small className="qa-warn">⚠️ קיים כבר ליד עם הטלפון הזה: {dup.name}</small>}
      </label>
      <label className="qa-f">
        תאריך מועדף (לא חובה)
        <input type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} />
      </label>
      <details className="qa-more" open={more} onToggle={(e) => setMore((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>פרטים נוספים (לא חובה)</summary>
        <div className="qa-two">
          <label className="qa-f">
            סוג אירוע
            <select value={f.event_type} onChange={(e) => set({ event_type: e.target.value })}>
              {EVENT_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label className="qa-f">
            מקור
            <select value={f.source} onChange={(e) => set({ source: e.target.value })}>
              {["ידני", ...SOURCES].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="qa-two">
          <label className="qa-f">
            בטיפול של
            <select value={f.assigned_to} onChange={(e) => set({ assigned_to: e.target.value })}>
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
          <label className="qa-f">
            כמות מוזמנים
            <select value={f.guests} onChange={(e) => set({ guests: e.target.value })}>
              <option value="">—</option>
              {GUEST_RANGES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
        </div>
        <label className="qa-f">
          מייל
          <input type="email" inputMode="email" dir="ltr" value={f.email} onChange={(e) => set({ email: e.target.value })} />
          {tried && errEmail && <small className="qa-err" role="alert">{errEmail}</small>}
        </label>
        <label className="qa-f">
          הערות
          <textarea rows={2} maxLength={2000} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
        </label>
      </details>
      <small className="muted">פולואפ ראשון: מחר ב-10:00 (אפשר לשנות בכרטיס).</small>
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
