"use client";
import { confirmLeave } from "@/lib/unsaved";
import { touchScreen } from "./ui";
import { DateChips } from "./DateChips";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { uid } from "@/lib/format";
import type { Lead, TeamTask } from "@/lib/types";
import { EVENT_TYPES, SOURCES } from "@/lib/types";
import { GUEST_RANGES } from "@/lib/leadSheet";
import { matches, searchIndex } from "@/lib/leadsGrid";
import { CalendarModal } from "./forms";
import { NewLeadForm } from "./NewLeadForm";
import { NewEventFlow } from "./NewEvent";
import { useHideOnScroll } from "@/lib/useHideOnScroll";
import { enterIntent, useEnterBlocked } from "@/lib/enterSubmit";

/**
 * כפתור ＋ צף (טלפון, מעל הסרגל התחתון, בצד של האגודל): ליד / אירוע / משימה / פגישה / הערה.
 * כל אחד = טופס קצר, הפוקוס על השדה הראשון. פגישה = חלון היומן הקיים.
 */
type Kind = "lead" | "event" | "task" | "meeting" | "note";
const ITEMS: { id: Kind; e: string; label: string }[] = [
  { id: "lead", e: "👥", label: "ליד" },
  { id: "event", e: "📋", label: "אירוע" },
  { id: "task", e: "✅", label: "משימה" },
  { id: "meeting", e: "📅", label: "פגישה" },
  { id: "note", e: "📝", label: "הערה" },
];

export function QuickAddFab({ hidden }: { hidden?: boolean }) {
  const [menu, setMenu] = useState(false);
  const [kind, setKind] = useState<Kind | null>(null);
  const away = useHideOnScroll() && !menu; // גלילה למטה: ה-＋ יורד מהמסך ולא מכסה תוכן; למעלה: חוזר
  useEffect(() => {
    if (!menu) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [menu]);
  return (
    <>
      {!hidden && (
        <button type="button" className={"fab" + (menu ? " open" : "") + (away ? " fab-away" : "")} data-away={away ? "1" : undefined} aria-label="הוספה מהירה" aria-expanded={menu} onClick={() => setMenu((x) => !x)}>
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
      {kind === "event" && <NewEventFlow onClose={() => setKind(null)} />}
      {kind === "task" && <QuickTask onClose={() => setKind(null)} />}
      {kind === "meeting" && <CalendarModal onClose={() => setKind(null)} />}
      {kind === "note" && <QuickNote onClose={() => setKind(null)} />}
    </>
  );
}

function Sheet({ title, onClose, onSubmit, busy, ok, why, children, cta }: { title: string; onClose(): void; onSubmit(): void; busy: boolean; ok: boolean; why?: string; children: React.ReactNode; cta: string }) {
  // Enter כשחסר משהו: מה חסר (הכפתור מושבת). Enter עם הכל = כמו לחיצה על הכפתור (src/lib/enterSubmit.ts)
  const [tried, setTried] = useState(false);
  const ref = useEnterBlocked<HTMLFormElement>(() => setTried(true));
  // Esc / רקע באמצע הקלדה: "יש שינויים שלא נשמרו" (src/lib/unsaved.ts). "ביטול" = יציאה בלי שאלה
  const leave = () => void confirmLeave(ref.current).then((ok) => ok && onClose());
  const leaveR = useRef(leave);
  leaveR.current = leave;
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && !document.querySelector(".layer-host") && leaveR.current();
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, []);
  // מסך מגע: בלי פוקוס אוטומטי לשדה (המקלדת לא קופצת לבד). הפוקוס לכותרת, כמו בחלונות (Layer)
  useEffect(() => {
    if (touchScreen()) ref.current?.querySelector<HTMLElement>("h3")?.focus({ preventScroll: true });
  }, [ref]);
  return (
    <div className="overlay qa-back" onClick={leave}>
      <form
        ref={ref}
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
        <h3 tabIndex={-1}>{title}</h3>
        {children}
        <div className="mfoot">
          <button className="btn pri" disabled={!ok || busy}>
            {busy ? "שומר…" : cta}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            ביטול
          </button>
          {tried && !ok && why && (
            <small className="muted" role="status" data-testid="qa-why">
              {why}
            </small>
          )}
        </div>
      </form>
    </div>
  );
}

function QuickLead({ onClose }: { onClose(): void }) {
  const router = useRouter();
  // אותו טופס כמו "+ ליד חדש" ברשימה (NewLeadForm)
  return <NewLeadForm onClose={onClose} onSaved={(l) => router.push(`/leads/view?id=${l.id}`)} />;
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
      <input
        autoFocus={!touchScreen()}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="🔍 שם או טלפון"
        aria-label="חיפוש ליד"
        data-unsaved="off"
        enterKeyHint="search"
        onKeyDown={(e) => {
          // Enter בחיפוש = בחירת התוצאה הראשונה (לא שליחת הטופס בלי ליד)
          if (enterIntent(e.nativeEvent, e.currentTarget) !== "submit" || !list.length) return;
          e.preventDefault();
          onChange(list[0].id);
        }}
      />
      {list.map((l) => (
        <button type="button" key={l.id} className="qa-opt" onClick={() => onChange(l.id)}>
          <b>{l.name}</b> <small className="muted" dir="ltr">{l.phone}</small>
        </button>
      ))}
      {q.trim() && !list.length && <small className="muted">לא נמצא ליד כזה</small>}
    </div>
  );
}

export function QuickTask({ onClose }: { onClose(): void }) {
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
      why="צריך לכתוב מה לעשות"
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
        <input autoFocus={!touchScreen()} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="למשל: לשלוח הצעת מחיר" maxLength={200} enterKeyHint="done" />
      </label>
      <div className="qa-two">
        <label className="qa-f">
          עד מתי
          <input type="date" lang="he-IL" value={due} onChange={(e) => setDue(e.target.value)} />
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
      <DateChips value={due} onChange={setDue} label="עד מתי: מהיר" />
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
      why={!leadId ? "צריך לבחור ליד" : "צריך לכתוב הערה"}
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
          <textarea autoFocus={!touchScreen()} rows={3} maxLength={2000} enterKeyHint="send" value={text} onChange={(e) => setText(e.target.value)} placeholder="מה קרה, מה סיכמנו (Enter לשמירה · Shift+Enter לשורה חדשה)" />
        </label>
      )}
    </Sheet>
  );
}
