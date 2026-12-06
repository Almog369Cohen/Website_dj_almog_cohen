"use client";
import { CommitInput } from "./ui";
import { createContext, useContext, useEffect, useState } from "react";
import { useStore } from "@/lib/store";
import { DEFAULT_LABELS, L, LABEL_GROUPS, LABEL_MAX, cleanLabel, isEdited, parseLabels, setLabelOverrides, type LabelKey } from "@/lib/labels";
import { Modal } from "./ui";

/**
 * עריכת טקסטים (גל וליאל): מצב "✏️ עריכת טקסטים" מציג עיפרון ליד כל טקסט שאפשר לערוך.
 * הטקסט עצמו תמיד דרך המפתח (src/lib/labels.ts); שום החלטה בקוד לא תלויה בו.
 */
const Ctx = createContext<{ edit: boolean; setEdit(v: boolean): void; open(k: LabelKey): void } | null>(null);
const EDIT_KEY = "rever-label-edit";

export function LabelsProvider({ children }: { children: React.ReactNode }) {
  const { settings, me } = useStore();
  setLabelOverrides(settings.labels); // לפני הרינדור של הילדים: כל L() רואה את הטקסטים העדכניים
  const admin = me?.role === "admin";
  const [edit, setEditState] = useState(false);
  const [key, setKey] = useState<LabelKey | null>(null);
  useEffect(() => {
    try {
      setEditState(sessionStorage.getItem(EDIT_KEY) === "1");
    } catch {}
  }, []);
  const setEdit = (v: boolean) => {
    setEditState(v);
    try {
      sessionStorage.setItem(EDIT_KEY, v ? "1" : "");
    } catch {}
  };
  return (
    <Ctx.Provider value={{ edit: admin && edit, setEdit, open: setKey }}>
      {children}
      {admin && key && <LabelEditor k={key} onClose={() => setKey(null)} />}
    </Ctx.Provider>
  );
}

export const useLabelEdit = () => useContext(Ctx);

/** טקסט ניתן לעריכה. בלי Provider (למשל בדף הזוג) = טקסט רגיל */
export function T({ k }: { k: LabelKey }) {
  const c = useContext(Ctx);
  const text = L(k);
  if (!c?.edit) return <>{text}</>;
  return (
    <span className="lbl-edit">
      {text}
      {/* span ולא button: הטקסט יושב לפעמים בתוך כפתור / קישור (לשונית, תפריט) */}
      <span
        role="button"
        tabIndex={0}
        className="lbl-pen"
        aria-label={`עריכת הטקסט: ${text}`}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          c.open(k);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          e.stopPropagation();
          c.open(k);
        }}
      >
        ✏️
      </span>
    </span>
  );
}

/** שמירה של טקסט אחד (ריק / זהה לברירת המחדל = חוזרים לברירת המחדל) */
export function useSaveLabel() {
  const { settings, save, toast } = useStore();
  return async (k: LabelKey, value: string | null) => {
    const all = parseLabels(settings.labels);
    const v = value === null ? "" : cleanLabel(value);
    if (!v || v === DEFAULT_LABELS[k]) delete all[k];
    else all[k] = v;
    await save("settings", { ...settings, labels: JSON.stringify(all) });
    toast(v && v !== DEFAULT_LABELS[k] ? "הטקסט נשמר" : "חזר לברירת המחדל");
  };
}

function LabelEditor({ k, onClose }: { k: LabelKey; onClose(): void }) {
  const saveLabel = useSaveLabel();
  const [v, setV] = useState(L(k));
  return (
    <Modal title="עריכת טקסט" onClose={onClose}>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          await saveLabel(k, v);
          onClose();
        }}
      >
        <label className="full">
          <span>טקסט (עד {LABEL_MAX} תווים, טקסט רגיל)</span>
          <input autoFocus maxLength={LABEL_MAX} value={v} onChange={(e) => setV(e.target.value)} />
        </label>
        <div className="full muted" style={{ fontSize: 13 }}>
          ברירת מחדל: {DEFAULT_LABELS[k]} · מפתח: <span dir="ltr">{k}</span>
        </div>
        <div className="mfoot full">
          <button className="btn pri">שמירה</button>
          {isEdited(k) && (
            <button
              type="button"
              className="btn"
              onClick={async () => {
                await saveLabel(k, null);
                onClose();
              }}
            >
              החזר לברירת מחדל
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}

/** במסך ההגדרות: כל הטקסטים לפי קבוצה (כולל דף הזוג, שאין בו מצב עריכה), ומתג מצב עריכה */
export function LabelsSettings() {
  const c = useLabelEdit();
  const saveLabel = useSaveLabel();
  const keys = Object.keys(DEFAULT_LABELS) as LabelKey[];
  return (
    <div className="card lbl-settings">
      <h2>
        ✏️ טקסטים במערכת
        {c && (
          <button className={"btn sm r" + (c.edit ? " pri" : "")} onClick={() => c.setEdit(!c.edit)}>
            {c.edit ? "סיום עריכת טקסטים" : "✏️ עריכת טקסטים במסכים"}
          </button>
        )}
      </h2>
      <p className="muted" style={{ fontSize: 13.5, marginBottom: 8 }}>
        במצב עריכה מופיע עיפרון ליד כל כותרת, לשונית וכפתור שאפשר לשנות. את הטקסטים של דף הזוג עורכים כאן. טקסט רגיל בלבד, עד {LABEL_MAX} תווים.
      </p>
      {LABEL_GROUPS.map((g) => (
        <details key={g.prefix} className="lbl-group">
          <summary>{g.title}</summary>
          {keys
            .filter((k) => k.startsWith(g.prefix))
            .map((k) => (
              <div key={k + L(k)} className="lbl-row">
                <CommitInput live={`labels:${k}`} aria-label={DEFAULT_LABELS[k]} maxLength={LABEL_MAX} value={L(k)} onCommit={(val) => val.trim() !== L(k) && saveLabel(k, val)} />
                {isEdited(k) ? (
                  <button className="btn sm" title={`ברירת מחדל: ${DEFAULT_LABELS[k]}`} onClick={() => saveLabel(k, null)}>
                    החזר לברירת מחדל
                  </button>
                ) : (
                  <span className="muted lbl-def">ברירת מחדל</span>
                )}
              </div>
            ))}
        </details>
      ))}
    </div>
  );
}
