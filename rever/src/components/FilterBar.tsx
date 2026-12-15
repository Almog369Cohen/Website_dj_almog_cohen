"use client";
import { heCount } from "@/lib/heCount";
import { useEffect, useMemo, useRef, useState } from "react";
import { activeCount, applyFilters, countBy, isActive, toggleValue, type DateRange, type FilterDef, type FilterOption, type FilterState } from "@/lib/filters";
import "./filterBar.css";

/**
 * שורת סינון אחת לכל רשימה: חיפוש · צ'יפים מהירים עם מספרים · "🎚 סינון מתקדם" (מונה) · "נקה הכל".
 * כמה ערכים באותו שדה = או; שדות שונים = וגם (src/lib/filters.ts). במחשב: לוח מתחת לשורה. בטלפון: חלונית מלמטה עם "הצג N".
 * extra: כפתורים נוספים בשורה (תצוגות שמורות, ארכיון…). base: השורות לפני הסינון (למספרים).
 */
/** covers: שדה הסינון שהצ'יפ מפעיל. כשהצ'יפ לחוץ, השדה לא מוצג שוב בשורת "סינונים פעילים" (וגם לא "קופצת" שורה) */
export interface QuickChip { id: string; label: string; count?: number; on: boolean; toggle(): void; title?: string; covers?: string }

export function FilterBar<T>({
  defs,
  base,
  state,
  setState,
  q,
  setQ,
  quickKey,
  chips,
  extra,
  noun,
  placeholder,
  open,
  setOpen,
  focusKey,
  total: totalOverride,
}: {
  defs: FilterDef<T>[];
  base: T[];
  state: FilterState;
  setState(s: FilterState): void;
  q: string;
  setQ(q: string): void;
  /** השדה שהערכים שלו מוצגים כצ'יפים מהירים (למשל סטאטוס) */
  quickKey?: string;
  /** צ'יפים נוספים לפני הצ'יפים של השדה (למשל "👤 שלי") */
  chips?: QuickChip[];
  extra?: React.ReactNode;
  noun: string;
  placeholder: string;
  open: boolean;
  setOpen(v: boolean): void;
  /** הסינון המתקדם נפתח על השדה הזה (⏷ בכותרת עמודה) */
  focusKey?: string;
  /** כמה שורות יוצגו (כשלרשימה יש כלל משלה מעבר לסינון, למשל חיפוש). בלי: לפי base + הסינון */
  total?: number;
}) {
  const n = activeCount(state);
  const quickDef = defs.find((d) => d.key === quickKey);
  const quickCounts = useMemo(() => (quickKey ? countBy(base, defs, state, quickKey) : new Map<string, number>()), [base, defs, state, quickKey]);
  const computed = useMemo(() => (totalOverride === undefined ? applyFilters(base, defs, state).length : totalOverride), [base, defs, state, totalOverride]);
  const total = computed;
  const qv = (state[quickKey ?? ""] as string[] | undefined) ?? [];
  const covered = new Set((chips ?? []).filter((c) => c.on && c.covers).map((c) => c.covers!));
  const tags = defs.filter((d) => isActive(state[d.key]) && !covered.has(d.key));
  const clearAll = () => (setState({}), setQ(""));

  return (
    <div className="fb">
      <div className="fb-row">
        <input className="search fb-search" type="search" enterKeyHint="search" placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)} aria-label={placeholder} />
        <button className={"fl fb-adv" + (n ? " on" : "")} aria-expanded={open} onClick={() => setOpen(!open)}>
          🎚 <span className="hide-narrow">סינון מתקדם</span>
          <span className="show-narrow">סינון</span>
          {/* תמיד במקום (מוסתר כשאין): הכפתורים והחיפוש לא זזים כשמסננים */}
          <i className={n ? undefined : "fb-hide"} aria-hidden={!n}>
            {n || 0}
          </i>
        </button>
        <button className={"fl fb-clear" + (n > 0 || q ? "" : " fb-hide")} onClick={clearAll} tabIndex={n > 0 || q ? 0 : -1} aria-hidden={!(n > 0 || q)}>
          נקה הכל ✕
        </button>
        {extra}
      </div>
      <div className="fb-chips" role="group" aria-label="סינון מהיר">
        {chips?.map((c) => (
          <button key={c.id} className={"fl" + (c.on ? " on" : "")} aria-pressed={c.on} onClick={c.toggle} title={c.title}>
            <bdi>{c.label}</bdi>
            {c.count !== undefined && <i>{c.count.toLocaleString("he-IL")}</i>}
          </button>
        ))}
        {quickDef?.options
          ?.filter((o) => (quickCounts.get(o.value) ?? 0) > 0 || qv.includes(o.value))
          .map((o) => (
            <button key={o.value} className={"fl" + (qv.includes(o.value) ? " on" : "")} aria-pressed={qv.includes(o.value)} onClick={() => setState(toggleValue(state, quickDef.key, o.value))}>
              <bdi>{o.label}</bdi>
              <i>{quickCounts.get(o.value) ?? 0}</i>
            </button>
          ))}
      </div>
      {tags.length > 0 && (
        <div className="fb-active" aria-label="סינונים פעילים">
          {tags.map((d) => (
              <span key={d.key} className="fb-tag">
                <b>{d.label}:</b> <bdi>{describe(d, state[d.key])}</bdi>
                <button
                  aria-label={`הסרת הסינון: ${d.label}`}
                  onClick={() => {
                    const { [d.key]: _drop, ...rest } = state;
                    setState(rest);
                  }}
                >
                  ✕
                </button>
              </span>
            ))}
        </div>
      )}
      {open && <Advanced defs={defs} base={base} state={state} setState={setState} total={total} noun={noun} onClose={() => setOpen(false)} focusKey={focusKey} onClear={clearAll} canClear={n > 0 || !!q} />}
    </div>
  );
}

function describe<T>(d: FilterDef<T>, v: FilterState[string]): string {
  if (Array.isArray(v)) return v.map((x) => d.options?.find((o) => o.value === x)?.label ?? x).join(" או ");
  if (typeof v === "boolean") return "כן";
  const r = v as DateRange;
  const dm = (s?: string) => (s ? `${Number(s.slice(8, 10))}.${Number(s.slice(5, 7))}.${s.slice(2, 4)}` : "…");
  return [r.from && `מ-${dm(r.from)}`, r.to && `עד ${dm(r.to)}`].filter(Boolean).join(" ");
}

function Advanced<T>({ defs, base, state, setState, total, noun, onClose, focusKey, onClear, canClear }: { defs: FilterDef<T>[]; base: T[]; state: FilterState; setState(s: FilterState): void; total: number; noun: string; onClose(): void; focusKey?: string; onClear(): void; canClear: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  useEffect(() => {
    if (!focusKey) return;
    const el = box.current?.querySelector<HTMLElement>(`[data-fkey="${focusKey}"]`);
    el?.scrollIntoView({ block: "nearest" });
    el?.querySelector<HTMLElement>("button,input")?.focus();
  }, [focusKey]);
  return (
    <div className="fb-back" onClick={onClose}>
      <div className="fb-panel" role="dialog" aria-label="סינון מתקדם" ref={box} onClick={(e) => e.stopPropagation()}>
        <div className="fb-ph">
          <b>🎚 סינון מתקדם</b>
          <span className="muted">כמה בחירות באותו נושא: מראה כל אחת מהן. בכמה נושאים: רק מה שמתאים לכולם</span>
        </div>
        <div className="fb-fields">
          {defs.filter((d) => !d.hidden || isActive(state[d.key])).map((d) => (
            <Field key={d.key} d={d} base={base} defs={defs} state={state} setState={setState} focused={d.key === focusKey} />
          ))}
        </div>
        <div className="fb-foot">
          <button className="btn pri" onClick={onClose}>
            הצג {heCount(total, noun)}
          </button>
          {/* אין מה לנקות: כפתור כבוי (לא כפתור שלא עושה כלום) */}
          <button className="btn" onClick={onClear} disabled={!canClear}>
            נקה הכל
          </button>
        </div>
      </div>
    </div>
  );
}

function Field<T>({ d, base, defs, state, setState, focused }: { d: FilterDef<T>; base: T[]; defs: FilterDef<T>[]; state: FilterState; setState(s: FilterState): void; focused: boolean }) {
  const counts = useMemo(() => (d.kind === "multi" ? countBy(base, defs, state, d.key) : null), [base, defs, state, d]);
  const set = (v: FilterState[string] | undefined) => {
    const { [d.key]: _drop, ...rest } = state;
    setState(v === undefined || !isActive(v) ? rest : { ...rest, [d.key]: v });
  };
  return (
    <fieldset className={"fb-f" + (focused ? " focus" : "")} data-fkey={d.key}>
      <legend>{d.label}</legend>
      {d.kind === "multi" &&
        groupsOf(d.options ?? [...(counts?.keys() ?? [])].map((v) => ({ value: v, label: v }))).map(([group, opts]) => (
          <div key={group || "-"}>
            {group && <div className="muted">{group}</div>}
            <div className="fb-opts">
              {opts.map((o) => {
                const on = Array.isArray(state[d.key]) && (state[d.key] as string[]).includes(o.value);
                return (
                  <button key={o.value} className={"fl" + (on ? " on" : "")} aria-pressed={on} onClick={() => setState(toggleValue(state, d.key, o.value))}>
                    <bdi>{o.label}</bdi>
                    <i>{counts?.get(o.value) ?? 0}</i>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      {d.kind === "date" && (
        <div className="fb-dates">
          <label>
            מ-
            <input type="date" lang="he-IL" value={(state[d.key] as DateRange | undefined)?.from ?? ""} onChange={(e) => set({ ...((state[d.key] as DateRange) ?? {}), from: e.target.value || undefined })} />
          </label>
          <label>
            עד
            <input type="date" lang="he-IL" value={(state[d.key] as DateRange | undefined)?.to ?? ""} onChange={(e) => set({ ...((state[d.key] as DateRange) ?? {}), to: e.target.value || undefined })} />
          </label>
        </div>
      )}
      {d.kind === "bool" && (
        <button className={"fl" + (state[d.key] === true ? " on" : "")} aria-pressed={state[d.key] === true} onClick={() => set(state[d.key] === true ? undefined : true)}>
          {state[d.key] === true ? "✓ רק אלה" : "רק אלה"}
        </button>
      )}
    </fieldset>
  );
}

/** אפשרויות לפי קבוצה (בסדר ההופעה). בלי קבוצות = קבוצה אחת בלי כותרת */
function groupsOf(opts: FilterOption[]): [string, FilterOption[]][] {
  const m = new Map<string, FilterOption[]>();
  for (const o of opts) {
    const g = o.group ?? "";
    if (!m.has(g)) m.set(g, []);
    m.get(g)!.push(o);
  }
  return [...m];
}
