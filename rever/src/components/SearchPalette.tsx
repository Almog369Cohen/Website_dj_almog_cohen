"use client";
import { composing } from "@/lib/enterSubmit";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import type { CalendarItem, TeamTask } from "@/lib/types";
import { globalSearch, type SearchHit } from "@/lib/globalSearch";
import { TaskSheet } from "./TaskSheet";
import { Layer } from "./ui";

/**
 * חיפוש בכל המערכת: ⌘K / Ctrl+K במחשב, 🔍 בראש המסך בטלפון. מהנתונים שכבר בזיכרון (מהיר, בלי שרת).
 * לידים (שם / טלפון / מייל), אירועים, ספקים, פריטי יומן ומשימות, מקובצים לפי סוג. חצים + Enter, Esc לסגירה.
 * פריט יומן / משימה נפתח בחלון המשימה (אין להם עמוד משלהם).
 */
export function useSearchShortcut(open: () => void) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") (e.preventDefault(), open());
    };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [open]);
}

export function SearchPalette({ onClose }: { onClose(): void }) {
  const { db } = useStore();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [sheet, setSheet] = useState<{ task?: TeamTask; item?: CalendarItem } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const dismiss = useRef<(() => void) | null>(null);
  const cancel = () => (dismiss.current ?? onClose)(); // ✕ / רקע / Esc: סוגר ומוציא את החלון מההיסטוריה
  const groups = useMemo(() => globalSearch(db, q), [db, q]);
  const flat = groups.flatMap((g) => g.hits);
  useEffect(() => setSel(0), [q]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);
  const go = (h: SearchHit) => {
    if (h.href) return onClose(), router.push(h.href);
    if (h.type === "task") setSheet({ task: db.tasks.find((t) => t.id === h.id) });
    if (h.type === "calendar") setSheet({ item: db.calendar_items.find((c) => c.id === h.id) });
  };
  if (sheet) return <TaskSheet task={sheet.task} item={sheet.item} onClose={onClose} />;
  let i = -1;
  return (
    <Layer onClose={onClose} dismissRef={dismiss}>
    <div className="overlay sp-back" onClick={cancel}>
      <div className="sp" role="dialog" aria-modal="true" aria-label="חיפוש בכל המערכת" onClick={(e) => e.stopPropagation()}>
        <div className="sp-in">
          <span aria-hidden="true">🔍</span>
          <input
            autoFocus
            type="search"
            enterKeyHint="go"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="חיפוש: ליד, טלפון, אירוע, ספק, משימה…"
            aria-label="חיפוש"
            aria-controls="sp-list"
            aria-activedescendant={flat[sel] ? `sp-${sel}` : undefined}
            onKeyDown={(e) => {
              if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), cancel());
              else if (e.key === "ArrowDown") (e.preventDefault(), setSel((s) => Math.min(flat.length - 1, s + 1)));
              else if (e.key === "ArrowUp") (e.preventDefault(), setSel((s) => Math.max(0, s - 1)));
              else if (e.key === "Enter" && flat[sel] && !composing(e.nativeEvent)) (e.preventDefault(), go(flat[sel]));
            }}
          />
          {/* במגע: "ביטול" (אין Esc במקלדת של טלפון) */}
          <button className="btn sm sp-esc" onClick={cancel} aria-label="סגירה">
            <span className="sp-esc-k">Esc</span>
            <span className="sp-esc-t">ביטול</span>
          </button>
        </div>
        <div className="sp-list" id="sp-list" role={flat.length ? "listbox" : undefined} aria-label="תוצאות החיפוש" ref={list}>
          {!q.trim() && <div className="sp-empty">מקלידים שם, טלפון, מייל, ספק או משימה.<span className="desk-only"> ⌘K / Ctrl+K פותח את החיפוש מכל מסך.</span></div>}
          {q.trim() && !flat.length && <div className="sp-empty">לא נמצא כלום עבור &quot;{q}&quot;. אפשר לנסות חלק מהשם או מהטלפון.</div>}
          {groups.map((g) => (
            <div key={g.type} className="sp-g" role="group" aria-labelledby={`sp-g-${g.type}`}>
              <div className="sp-gh" id={`sp-g-${g.type}`}>
                {g.label} <small>{g.total > g.hits.length ? `${g.hits.length} מתוך ${g.total}` : g.total}</small>
              </div>
              {g.hits.map((h) => {
                i++;
                const n = i;
                return (
                  <button key={h.type + h.id} id={`sp-${n}`} data-i={n} role="option" aria-selected={n === sel} className={"sp-hit" + (n === sel ? " on" : "")} onMouseMove={() => setSel(n)} onClick={() => go(h)}>
                    <span className="e" aria-hidden="true">{h.icon}</span>
                    <span className="sp-t">
                      <b>{h.title}</b>
                      {h.sub && <small>{h.sub}</small>}
                    </span>
                  </button>
                );
              })}
              {g.type === "lead" && g.total > g.hits.length && (
                <button className="sp-all link" onClick={() => (onClose(), router.push(`/leads?q=${encodeURIComponent(q.trim())}`))}>
                  הצגת כל {g.total.toLocaleString("he-IL")} בלידים →
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
    </Layer>
  );
}
