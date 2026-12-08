"use client";
import { useState } from "react";
import { useStore } from "@/lib/store";
import { BUILTIN_CATS, CAL_COLORS, MAX_CATS, calendarCats, planCatDelete, sanitizeCats, type CalendarCat } from "@/lib/agenda";
import { uid } from "@/lib/format";
import { Modal } from "./ui";

const COLOR_NAMES: Record<string, string> = { green: "ירוק", violet: "סגול", orange: "כתום", blue: "כחול", red: "אדום", gold: "זהב", teal: "טורקיז", pink: "ורוד", gray: "אפור" };

/**
 * קטגוריות צבע ביומן: נשמרות בהגדרות העסק (מאסטר בלבד). הקבועות (אירוע, פגישה, פולואפ, משימות) אפשר לשנות, לא למחוק.
 * מחיקת קטגוריה: הפריטים שלה עוברים לקטגוריה שבוחרים; קטגוריה שמחוברת ליומן Google = מעבירים את החיבור או מפסיקים לסנכרן במפורש.
 * שינוי שם / צבע לא נוגע בחיבור (המזהה נשאר).
 */
export function CategoriesModal({ onClose }: { onClose(): void }) {
  const { settings, save, toast, db, recatCal } = useStore();
  const [list, setList] = useState<CalendarCat[]>(() => calendarCats(settings));
  const [moves, setMoves] = useState<{ from: string; to: string }[]>([]);
  const [del, setDel] = useState<null | { id: string; to: string; link: "move" | "stop" }>(null);
  const [busy, setBusy] = useState(false);
  const set = (i: number, p: Partial<CalendarCat>) => setList((l) => l.map((c, j) => (j === i ? { ...c, ...p } : c)));
  const builtin = (id: string) => BUILTIN_CATS.some((b) => b.id === id);
  const countOf = (id: string) => db.calendar_items.filter((c) => c.cat === id).length;
  const target = del && list.find((c) => c.id === del.id);
  const others = del ? list.filter((c) => c.id !== del.id) : [];
  const freeForLink = others.filter((c) => !c.gcal_calendar_id); // קטגוריה אחת ליומן, יומן אחד לקטגוריה

  const confirmDelete = () => {
    if (!del || !target) return;
    const r = planCatDelete(list, del.id, del.to, del.link === "move" ? "move" : "stop");
    setList(r.list);
    if (countOf(del.id)) setMoves((m) => [...m, { from: del.id, to: del.to }]);
    setDel(null);
  };

  return (
    <Modal title="קטגוריות ביומן" onClose={onClose}>
      <div className="catlist">
        {list.map((c, i) => (
          <div key={c.id} className="catrow">
            <input value={c.label} maxLength={50} aria-label="שם הקטגוריה" onChange={(e) => set(i, { label: e.target.value })} />
            <div className="swatches" role="radiogroup" aria-label={`צבע ל${c.label}`}>
              {CAL_COLORS.map((col) => (
                <button key={col} type="button" role="radio" aria-checked={c.color === col} aria-label={COLOR_NAMES[col]} className={"sw c-" + col + (c.color === col ? " on" : "")} onClick={() => set(i, { color: col })} />
              ))}
            </div>
            {c.gcal_calendar_id && (
              <span className="muted" style={{ fontSize: 12 }} title="מסונכרן עם יומן Google (בוחרים בהגדרות → חיבור יומן Google)">
                ↔ {c.gcal_calendar_name || "יומן Google"}
              </span>
            )}
            {builtin(c.id) ? (
              <span className="muted" style={{ fontSize: 12 }}>קבועה</span>
            ) : (
              <button
                type="button"
                className="btn sm danger"
                onClick={() => {
                  const fallback = list.find((x) => x.id !== c.id && !x.gcal_calendar_id && !builtin(x.id)) ?? list.find((x) => x.id === "meeting")!;
                  setDel({ id: c.id, to: c.gcal_calendar_id ? fallback.id : "meeting", link: "move" });
                }}
              >
                מחיקה
              </button>
            )}
          </div>
        ))}
      </div>

      {del && target && (
        <div className="banner" role="alertdialog" aria-label="מחיקת קטגוריה" style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>
          <b>מחיקת &quot;{target.label}&quot;</b>
          {target.gcal_calendar_id && (
            <>
              <span>הקטגוריה מחוברת ליומן Google &quot;{target.gcal_calendar_name || target.gcal_calendar_id}&quot;:</span>
              <label className="row" style={{ gap: 6 }}>
                <input type="radio" name="link" checked={del.link === "move"} disabled={!freeForLink.length} onChange={() => setDel({ ...del, link: "move", to: freeForLink[0]?.id ?? del.to })} />
                להעביר את החיבור לקטגוריה:
                <select aria-label="הקטגוריה שתקבל את החיבור" value={del.link === "move" ? del.to : ""} disabled={del.link !== "move"} onChange={(e) => setDel({ ...del, to: e.target.value })}>
                  {freeForLink.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="row" style={{ gap: 6 }}>
                <input type="radio" name="link" checked={del.link === "stop"} onChange={() => setDel({ ...del, link: "stop" })} />
                להפסיק לסנכרן את היומן (הפגישות שהגיעו ממנו יוסרו מהמערכת, אחרי אישור בהגדרות)
              </label>
            </>
          )}
          {countOf(del.id) > 0 && (del.link === "stop" || !target.gcal_calendar_id) && (
            <label className="row" style={{ gap: 6 }}>
              {countOf(del.id)} פריטים ביומן בקטגוריה הזו יעברו ל:
              <select aria-label="לאן עוברים הפריטים" value={del.to} onChange={(e) => setDel({ ...del, to: e.target.value })}>
                {others.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {countOf(del.id) > 0 && del.link === "move" && target.gcal_calendar_id && <span className="muted">{countOf(del.id)} הפריטים שלה עוברים יחד עם החיבור.</span>}
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn sm danger" onClick={confirmDelete}>
              מחיקה
            </button>
            <button type="button" className="btn sm" onClick={() => setDel(null)}>
              ביטול
            </button>
          </div>
        </div>
      )}

      {list.length < MAX_CATS && !del && (
        <button type="button" className="link" style={{ marginTop: 10 }} onClick={() => setList((l) => [...l, { id: "k_" + uid(), label: "קטגוריה חדשה", color: CAL_COLORS[l.length % CAL_COLORS.length] }])}>
          + קטגוריה
        </button>
      )}
      <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
        שינוי שם או צבע לא משנה את החיבור ליומן Google. ↔ = הקטגוריה מסונכרנת עם יומן ב-Google (הבחירה בהגדרות → &quot;חיבור יומן Google&quot;).
      </p>
      <div className="mfoot">
        <button
          className="btn pri"
          disabled={busy || !!del}
          onClick={async () => {
            setBusy(true);
            try {
              await save("settings", { ...settings, calendar_cats: JSON.stringify(sanitizeCats(list)) });
              let moved = 0;
              for (const m of moves) if (recatCal) moved += (await recatCal(m.from, m.to)).moved;
              toast(moved ? `הקטגוריות נשמרו · ${moved} פריטים הועברו` : "הקטגוריות נשמרו");
              onClose();
            } finally {
              setBusy(false);
            }
          }}
        >
          שמירה
        </button>
      </div>
    </Modal>
  );
}
