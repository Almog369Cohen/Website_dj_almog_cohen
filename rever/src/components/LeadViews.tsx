"use client";
import { useEffect, useState } from "react";
import { askConfirm } from "@/lib/confirm";
import { useStore } from "@/lib/store";
import { uid as newId } from "@/lib/format";
import { MAX_VIEWS, sanitizeLeadViews, type LeadView } from "@/lib/leadFilters";
import type { FilterState } from "@/lib/filters";
import type { GridPrefs } from "@/lib/leadsGrid";

/**
 * "⭐ תצוגות": שם + סינון + מיון + עמודות. אישית (במכשיר, לכל עובד) כברירת מחדל;
 * "לשתף עם הצוות" = נשמר בהגדרות (settings.lead_views, מיגרציה 028) ורק מנהל יכול (השרת אוכף: הגדרות = מנהלים).
 */
const KEY = (id: string) => `rever-lead-views:${id}`;
const readMine = (id: string): LeadView[] => {
  try {
    return sanitizeLeadViews(localStorage.getItem(KEY(id)) || "[]");
  } catch {
    return [];
  }
};

export function LeadViews({ filters, prefs, onApply }: { filters: FilterState; prefs: GridPrefs; onApply(v: LeadView): void }) {
  const { me, db, settings, save, toast } = useStore();
  const uid = me?.id ?? "anon";
  const admin = me?.role === "admin";
  const [open, setOpen] = useState(false);
  const [mine, setMine] = useState<LeadView[]>([]);
  useEffect(() => setMine(readMine(uid)), [uid]);
  const row = db.settings[0] ?? settings;
  const shared = sanitizeLeadViews(row?.lead_views).map((v) => ({ ...v, shared: true }));
  // 4 תצוגות מוכנות לכל הצוות (קריאה בלבד, לא נשמרות): מה שעושים כל בוקר
  const presets: (LeadView & { preset: true })[] = [
    { id: "p-today", name: "צריך לחזור היום", filters: { followup: ["late", "today"] }, preset: true },
    { id: "p-new", name: "חדשים שלא טופלו", filters: { fresh: true, status: ["-"] }, preset: true },
    { id: "p-meet", name: "פגישות שלא נסגרו", filters: { pipe: ["meeting"] }, preset: true },
    { id: "p-mine", name: "שלי פתוחים", filters: { owner: [uid] }, preset: true },
  ];
  const [name, setName] = useState("");
  const [share, setShare] = useState(false);
  const writeMine = (list: LeadView[]) => {
    setMine(list);
    try {
      localStorage.setItem(KEY(uid), JSON.stringify(list));
    } catch {
      /* חסום */
    }
  };
  const writeShared = async (list: LeadView[]) => {
    const ok = await save("settings", { ...row, lead_views: JSON.stringify(list.map(({ shared: _s, ...v }) => v)) }, row);
    return ok !== false;
  };
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [open]);

  const current = (): LeadView => ({ id: newId().replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || String(Date.now()), name: name.trim().slice(0, 60), filters, sort: prefs.sort, columns: { order: prefs.order, hidden: prefs.hidden }, by: me?.name });

  return (
    <>
      <button className="fl" aria-expanded={open} onClick={() => setOpen(!open)}>
        ⭐ תצוגות{mine.length + shared.length ? <i>{mine.length + shared.length}</i> : null}
      </button>
      {open && (
        <div className="fb-back" onClick={() => setOpen(false)}>
          <div className="fb-panel lv" role="dialog" aria-label="תצוגות שמורות" onClick={(e) => e.stopPropagation()}>
            <div className="fb-ph">
              <b>⭐ תצוגות שמורות</b>
              <span className="muted">סינון + מיון + עמודות בלחיצה אחת</span>
            </div>
            <div className="lv-list">
              {presets.map((v) => (
                <div key={v.id} className="lv-row">
                  <button className="lv-apply" onClick={() => (onApply(v), setOpen(false), toast(`תצוגה: ${v.name}`))}>
                    <b>{v.name}</b>
                    <small className="muted">מוכנה</small>
                  </button>
                </div>
              ))}
              {[...shared, ...mine].map((v) => (
                <div key={(v.shared ? "s:" : "m:") + v.id} className="lv-row">
                  <button className="lv-apply" onClick={() => (onApply(v), setOpen(false), toast(`תצוגה: ${v.name}`))}>
                    <b>{v.name}</b>
                    <small className="muted">{v.shared ? `👥 משותפת${v.by ? " · " + v.by : ""}` : "אישית"}</small>
                  </button>
                  {!v.shared && admin && (
                    <button
                      className="btn sm"
                      title="לשתף עם כל הצוות"
                      onClick={async () => {
                        if (shared.length >= MAX_VIEWS) return toast(`עד ${MAX_VIEWS} תצוגות משותפות`);
                        if (await writeShared([...shared, { ...v, shared: undefined }])) (writeMine(mine.filter((x) => x.id !== v.id)), toast("✓ שותפה עם הצוות"));
                      }}
                    >
                      👥 לשתף
                    </button>
                  )}
                  {(!v.shared || admin) && (
                    <button
                      className="btn sm danger"
                      aria-label={`מחיקת התצוגה ${v.name}`}
                      onClick={async () => {
                        if (!(await askConfirm({ title: `למחוק את התצוגה "${v.name}"?`, body: v.shared ? "התצוגה תימחק לכל הצוות." : "התצוגה תימחק רק אצלך.", verb: "מחיקה" }))) return;
                        if (v.shared) (await writeShared(shared.filter((x) => x.id !== v.id))) && toast("✓ נמחקה");
                        else writeMine(mine.filter((x) => x.id !== v.id)), toast("✓ נמחקה");
                      }}
                    >
                      🗑️
                    </button>
                  )}
                </div>
              ))}
            </div>
            <form
              className="lv-save"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!name.trim()) return;
                const v = current();
                if (share && admin) {
                  if (shared.length >= MAX_VIEWS) return toast(`עד ${MAX_VIEWS} תצוגות משותפות`);
                  if (!(await writeShared([...shared, v]))) return;
                } else {
                  if (mine.length >= MAX_VIEWS) return toast(`עד ${MAX_VIEWS} תצוגות`);
                  writeMine([...mine, v]);
                }
                setName("");
                setShare(false);
                toast("✓ נשמר");
              }}
            >
              <label className="lv-name">
                שמירת התצוגה הנוכחית
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="למשל: פולואפ השבוע של ארד" maxLength={60} />
              </label>
              <label className="row lv-share" title={admin ? "כל הצוות יראו את התצוגה" : "רק מנהל משתף תצוגות עם הצוות"}>
                <input type="checkbox" checked={share} disabled={!admin} onChange={(e) => setShare(e.target.checked)} />
                לשתף עם הצוות {!admin && <small className="muted">(רק מנהל)</small>}
              </label>
              <div className="fb-foot" style={{ padding: 0, border: "none" }}>
                <button className="btn pri" disabled={!name.trim()}>
                  ⭐ שמירה
                </button>
                <button type="button" className="btn" onClick={() => setOpen(false)}>
                  סגירה
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
