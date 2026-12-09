"use client";
/**
 * הגדרות → התאמות → "🤖 חוקים אוטומטיים" (מנהל, או עובד עם הרשאת "חוקים אוטומטיים").
 * בונה במשפט ("כש[מצב טיפול] הוא [פולו אפ] ועברו [30] ימים מ[הקשר האחרון] → [סמן לא רלוונטי · סיבה: לא חזרו]"),
 * תצוגה מקדימה חיה (כמה לידים + 10 שמות) לפני שמירה, 3 תבניות כבויות, הפעלה עם אישור (ריצה ראשונה מיד), היסטוריה וביטול ריצה.
 * חוק חדש = "תצוגה מקדימה" (לא נוגע בכלום). הכללים: _shared/leadRules.ts (אותה פונקציה כמו בשרת). בשרת: rever-gcal (rules_*). בדמו: בדפדפן.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { onServer } from "@/lib/repo";
import { uid, relDay } from "@/lib/format";
import { LOST_REASONS, SOURCES, memberCan, type Lead } from "@/lib/types";
import { H_LOST, H_WON, leadStatuses } from "@/lib/leadSheet";
import { BULK_FIELDS, chunks, type BulkItem } from "@/lib/leadBulk";
import { DAILY_CAP, RULE_TEMPLATES, STAGE_NAMES, evaluate, ruleSentence, validateRule, type Action, type Cond, type RLead, type Rule } from "../../supabase/functions/_shared/leadRules";
import { gcalCall } from "./Gcal";
import { Modal, askConfirm } from "./ui";

interface Run {
  id: string;
  rule_id: string;
  rule_name: string;
  at: string;
  trigger?: string;
  count: number;
  matched?: number;
  capped?: boolean;
  by?: string;
  undone_at?: string | null;
  undone_by?: string | null;
  undo_skipped?: number | null;
}
interface RunResult {
  rule: string;
  count?: number;
  matched?: number;
  capped?: boolean;
  busy?: boolean;
}

/* ───── גישה לחוקים: שרת (rever-gcal) או דמו (בדפדפן, אותו מנוע) ───── */
const DEMO_KEY = "rever-rules-demo-v1";
type DemoRun = Run & { prev: BulkItem[] };
const demoGet = (): { rules: Rule[]; runs: DemoRun[]; day?: { date: string; n: number } } => {
  try {
    return JSON.parse(localStorage.getItem(DEMO_KEY) || "null") ?? { rules: [], runs: [] };
  } catch {
    return { rules: [], runs: [] };
  }
};
const demoPut = (v: ReturnType<typeof demoGet>) => {
  try {
    localStorage.setItem(DEMO_KEY, JSON.stringify(v));
  } catch {
    /* בלי אחסון */
  }
};
const todayKey = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date());

function useRulesApi() {
  const { db, me, leadsBulk, log, reload: load } = useStore();
  const live = onServer();
  const list = useCallback(async (): Promise<{ rules: Rule[]; runs: Run[]; today: number }> => {
    if (live) return gcalCall("rules_list");
    const s = demoGet();
    return { rules: s.rules, runs: s.runs.slice().sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30), today: s.day?.date === todayKey() ? s.day.n : 0 };
  }, [live]);

  /** דמו: אותו מנוע, כתיבה דרך leadsBulk (מחזיר את הערכים הקודמים לביטול) */
  const demoRun = useCallback(
    async (rule: Rule, trigger: string): Promise<RunResult> => {
      const s = demoGet();
      const used = s.day?.date === todayKey() ? s.day.n : 0;
      const [plan] = evaluate([rule], db.leads as unknown as RLead[], { now: new Date(), members: db.members, activities: db.activities, budget: Math.max(0, DAILY_CAP - used) });
      const items: BulkItem[] = plan.items.map((i) => ({ id: i.id, set: Object.fromEntries(Object.entries(i.set).filter(([k]) => (BULK_FIELDS as readonly string[]).includes(k))) }));
      const prev: BulkItem[] = [];
      for (const part of chunks(items.filter((i) => Object.keys(i.set).length)))
        if (leadsBulk) prev.push(...(await leadsBulk(part, `🤖 חוק: ${rule.name}`)).prev);
      for (const i of plan.items) if (!Object.keys(i.set).length || i.note) await log(i.id, "note", `🤖 חוק: ${rule.name}${i.note ? ` · ${i.note}` : ""}`);
      const at = new Date().toISOString();
      const cur = demoGet();
      const r = cur.rules.find((x) => x.id === rule.id);
      if (r) Object.assign(r, { done: [...new Set([...(r.done ?? []), ...plan.items.map((i) => i.id)])], rr: plan.rr, last_run: at });
      if (plan.items.length) cur.runs.push({ id: "run-" + uid(), rule_id: rule.id, rule_name: rule.name, at, trigger, count: plan.items.length, matched: plan.matched, capped: plan.capped, by: me?.name, prev });
      cur.day = { date: todayKey(), n: used + plan.items.length };
      demoPut(cur);
      return { rule: rule.id, count: plan.items.length, matched: plan.matched, capped: plan.capped };
    },
    [db, leadsBulk, log, me],
  );

  const save = useCallback(
    async (rule: Rule): Promise<{ id: string; run?: { results: RunResult[] } | null }> => {
      if (live) {
        const r = await gcalCall<{ id: string; run?: { results: RunResult[] } | null }>("rules_save", { rule });
        if (r.run) await load();
        return r;
      }
      const bad = validateRule(rule, { canDelete: memberCan(me, "delete"), members: db.members });
      if (bad) throw new Error(bad);
      const s = demoGet();
      const old = s.rules.find((x) => x.id === rule.id);
      const id = old ? rule.id : rule.id || "rule-" + uid();
      const next: Rule = { ...rule, id, done: old?.done ?? [], rr: old?.rr ?? 0, last_run: old?.last_run ?? null, updated_at: new Date().toISOString(), created_by: old?.created_by ?? me?.id };
      s.rules = old ? s.rules.map((x) => (x.id === id ? next : x)) : [...s.rules, next];
      demoPut(s);
      const wentLive = next.mode === "live" && next.enabled && !(old && old.mode === "live" && old.enabled);
      return { id, run: wentLive ? { results: [await demoRun(next, "enable")] } : null };
    },
    [live, load, me, db.members, demoRun],
  );
  const remove = useCallback(
    async (id: string) => {
      if (live) return void (await gcalCall("rules_delete", { id }));
      const s = demoGet();
      s.rules = s.rules.filter((x) => x.id !== id);
      demoPut(s);
    },
    [live],
  );
  const runNow = useCallback(
    async (rule: Rule): Promise<RunResult | undefined> => {
      if (live) {
        const r = await gcalCall<{ results?: RunResult[]; busy?: boolean }>("rules_run", { id: rule.id });
        await load();
        if (r.busy) throw new Error("ריצה אחרת באמצע. נסו שוב בעוד רגע");
        return r.results?.[0];
      }
      return demoRun(demoGet().rules.find((x) => x.id === rule.id) ?? rule, "manual");
    },
    [live, load, demoRun],
  );
  const undo = useCallback(
    async (run: Run): Promise<{ restored: number; skipped: number }> => {
      if (live) {
        const r = await gcalCall<{ restored: number; skipped: number }>("rules_undo", { run_id: run.id });
        await load();
        return r;
      }
      const s = demoGet();
      const x = s.runs.find((y) => y.id === run.id);
      if (!x || x.undone_at) throw new Error("הריצה כבר בוטלה");
      let restored = 0;
      for (const part of chunks(x.prev)) if (leadsBulk) restored += (await leadsBulk(part, `↺ בוטל: חוק "${x.rule_name}"`)).changed;
      x.undone_at = new Date().toISOString();
      x.undone_by = me?.name;
      const r = s.rules.find((y) => y.id === x.rule_id);
      const back = new Set(x.prev.map((p) => p.id));
      if (r) r.done = (r.done ?? []).filter((id) => !back.has(id));
      demoPut(s);
      return { restored, skipped: x.prev.length - restored };
    },
    [live, load, leadsBulk, me],
  );
  return { list, save, remove, runNow, undo };
}

/* ───── עורך התנאים / הפעולות ───── */
const COND_KINDS: { k: Cond["k"]; label: string }[] = [
  { k: "handling", label: "מצב הטיפול" },
  { k: "stage", label: "השלב" },
  { k: "quiet_days", label: "ימים מהקשר האחרון" },
  { k: "inquiry_days", label: "ימים מהפניה" },
  { k: "no_followup", label: "אין פולואפ" },
  { k: "followup_overdue", label: "פולואפ באיחור" },
  { k: "source", label: "המקור" },
  { k: "owner", label: "המטפל" },
  { k: "unassigned", label: "אין מטפל" },
  { k: "preferred_past", label: "התאריך המועדף עבר" },
  { k: "not_watch", label: "לא ⭐ חשוב" },
  { k: "not_archived", label: "לא בארכיון" },
];
const ACT_KINDS: { k: Action["k"]; label: string }[] = [
  { k: "handling", label: "מצב טיפול" },
  { k: "assign", label: "שיוך" },
  { k: "followup", label: "פולואפ" },
  { k: "note", label: "הערה ⭐" },
  { k: "archive", label: "לארכיון" },
];
const newCond = (k: Cond["k"]): Cond =>
  k === "handling" ? { k, in: ["פולו אפ"] } : k === "stage" ? { k, in: ["new"] } : k === "source" ? { k, in: [SOURCES[0]] } : k === "owner" ? { k, in: [] } : k === "quiet_days" || k === "inquiry_days" ? { k, gte: 30 } : k === "followup_overdue" ? { k, gte: 3 } : ({ k } as Cond);
const newAction = (k: Action["k"]): Action => (k === "handling" ? { k, value: H_LOST, reason: "לא חזרו" } : k === "assign" ? { k, to: "rr" } : k === "followup" ? { k, days: 1 } : k === "note" ? { k, text: "" } : { k: "archive" });

function Multi({ value, options, onChange, label }: { value: string[]; options: { v: string; label: string }[]; onChange(v: string[]): void; label: string }) {
  return (
    <span className="rl-multi" role="group" aria-label={label}>
      {options.map((o) => {
        const on = value.includes(o.v);
        return (
          <button key={o.v || "∅"} type="button" className={"chip" + (on ? " on" : "")} aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== o.v) : [...value, o.v])}>
            {o.label}
          </button>
        );
      })}
    </span>
  );
}
const Num = ({ value, onChange, label }: { value: number; onChange(n: number): void; label: string }) => (
  <input className="rl-num" type="number" inputMode="numeric" min={0} max={3650} value={value} aria-label={label} onChange={(e) => onChange(Math.max(0, Math.min(3650, Math.round(+e.target.value || 0))))} />
);

function CondRow({ c, onChange, onRemove, first }: { c: Cond; onChange(c: Cond): void; onRemove?: () => void; first: boolean }) {
  const { db, settings } = useStore();
  const statuses = leadStatuses(settings).filter((h) => h !== H_WON);
  const sources = [...new Set([...SOURCES, ...db.leads.map((l) => String(l.source ?? "").trim()).filter(Boolean)])].slice(0, 14);
  return (
    <div className="rl-row" data-cond={c.k}>
      <span className="rl-w">{first ? "כש" : "ו"}</span>
      <select aria-label="תנאי" value={c.k} onChange={(e) => onChange(newCond(e.target.value as Cond["k"]))}>
        {COND_KINDS.map((x) => (
          <option key={x.k} value={x.k}>
            {x.label}
          </option>
        ))}
      </select>
      {c.k === "handling" && (
        <>
          <span className="rl-w">הוא</span>
          <Multi label="מצב טיפול" value={c.in} options={[...statuses.map((h) => ({ v: h, label: h })), { v: "", label: "ריק" }]} onChange={(v) => onChange({ ...c, in: v })} />
        </>
      )}
      {c.k === "stage" && (
        <>
          <span className="rl-w">הוא</span>
          <Multi label="שלב" value={c.in} options={Object.entries(STAGE_NAMES).map(([v, label]) => ({ v, label }))} onChange={(v) => onChange({ ...c, in: v })} />
        </>
      )}
      {c.k === "source" && (
        <>
          <span className="rl-w">הוא</span>
          <Multi label="מקור" value={c.in} options={sources.map((s) => ({ v: s, label: s }))} onChange={(v) => onChange({ ...c, in: v })} />
        </>
      )}
      {c.k === "owner" && (
        <>
          <span className="rl-w">הוא</span>
          <Multi label="מטפל" value={c.in} options={db.members.filter((m) => m.active).map((m) => ({ v: m.id, label: m.name }))} onChange={(v) => onChange({ ...c, in: v })} />
        </>
      )}
      {(c.k === "quiet_days" || c.k === "inquiry_days") && (
        <>
          <span className="rl-w">לפחות</span>
          <Num label="ימים" value={c.gte} onChange={(n) => onChange({ ...c, gte: n })} />
          <span className="rl-w">ימים</span>
        </>
      )}
      {c.k === "followup_overdue" && (
        <>
          <span className="rl-w">של לפחות</span>
          <Num label="ימים" value={c.gte} onChange={(n) => onChange({ ...c, gte: n })} />
          <span className="rl-w">ימים</span>
        </>
      )}
      {onRemove && (
        <button type="button" className="ib rl-x" aria-label="הסרת התנאי" onClick={onRemove}>
          ✕
        </button>
      )}
    </div>
  );
}

function ActRow({ a, onChange, onRemove, first, canDelete }: { a: Action; onChange(a: Action): void; onRemove?: () => void; first: boolean; canDelete: boolean }) {
  const { db, settings } = useStore();
  const statuses = leadStatuses(settings).filter((h) => h !== H_WON);
  return (
    <div className="rl-row" data-act={a.k}>
      <span className="rl-w">{first ? "→" : "+"}</span>
      <select aria-label="פעולה" value={a.k} onChange={(e) => onChange(newAction(e.target.value as Action["k"]))}>
        {ACT_KINDS.filter((x) => x.k !== "archive" || canDelete || a.k === "archive").map((x) => (
          <option key={x.k} value={x.k}>
            {x.label}
          </option>
        ))}
      </select>
      {a.k === "handling" && (
        <>
          <select aria-label="מצב טיפול חדש" value={a.value} onChange={(e) => onChange({ ...a, value: e.target.value })}>
            {statuses.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
          {a.value === H_LOST && (
            <>
              <span className="rl-w">· סיבה:</span>
              <select aria-label="סיבה" value={a.reason ?? ""} onChange={(e) => onChange({ ...a, reason: e.target.value || undefined })}>
                <option value="">בלי סיבה</option>
                {LOST_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </>
          )}
        </>
      )}
      {a.k === "assign" && (
        <select aria-label="למי" value={a.to} onChange={(e) => onChange({ ...a, to: e.target.value })}>
          <option value="rr">בתורות (עובדים פעילים)</option>
          {db.members
            .filter((m) => m.active)
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
        </select>
      )}
      {a.k === "followup" && (
        <>
          <span className="rl-w">בעוד</span>
          <Num label="ימים" value={a.days} onChange={(n) => onChange({ ...a, days: Math.min(365, n) })} />
          <span className="rl-w">ימים, 10:00</span>
        </>
      )}
      {a.k === "note" && <input className="rl-note" aria-label="ההערה" placeholder="למשל: לבדוק אם עדיין רלוונטי" value={a.text} onChange={(e) => onChange({ ...a, text: e.target.value })} maxLength={200} />}
      {onRemove && (
        <button type="button" className="ib rl-x" aria-label="הסרת הפעולה" onClick={onRemove}>
          ✕
        </button>
      )}
    </div>
  );
}

/** כמה לידים החוק תופס עכשיו (אותו מנוע כמו בשרת) */
function usePreview(rule: Rule | null) {
  const { db } = useStore();
  return useMemo(() => {
    if (!rule || !rule.when.length || !rule.then.length) return null;
    const [p] = evaluate([{ ...rule, enabled: true }], db.leads as unknown as RLead[], { now: new Date(), members: db.members, activities: db.activities, cap: Infinity });
    return p;
  }, [rule, db.leads, db.members, db.activities]);
}

function Builder({ init, onClose, onSaved }: { init: Rule; onClose(): void; onSaved(): void }) {
  const { db, me, toast } = useStore();
  const api = useRulesApi();
  const [r, setR] = useState<Rule>(init);
  const [busy, setBusy] = useState(false);
  const canDelete = memberCan(me, "delete");
  const p = usePreview(r);
  const nameOf = (id: string) => db.members.find((m) => m.id === id)?.name ?? "?";
  const err = validateRule(r, { canDelete, members: db.members });
  const set = (x: Partial<Rule>) => setR((y) => ({ ...y, ...x }));
  return (
    <Modal title={init.name ? `חוק: ${init.name}` : "חוק חדש"} onClose={onClose} sheet>
      <div className="rl-builder" data-testid="rule-builder">
        <label className="rl-name">
          <span className="muted">שם החוק</span>
          <input value={r.name} onChange={(e) => set({ name: e.target.value })} placeholder="למשל: פולואפ ישן → לא רלוונטי" maxLength={80} />
        </label>
        <div className="rl-part" aria-label="תנאים">
          {r.when.map((c, i) => (
            <CondRow key={i} c={c} first={i === 0} onChange={(c2) => set({ when: r.when.map((x, j) => (j === i ? c2 : x)) })} onRemove={r.when.length > 1 ? () => set({ when: r.when.filter((_, j) => j !== i) }) : undefined} />
          ))}
          {r.when.length < 8 && (
            <button type="button" className="link" onClick={() => set({ when: [...r.when, newCond("quiet_days")] })}>
              + תנאי
            </button>
          )}
        </div>
        <div className="rl-part" aria-label="פעולות">
          {r.then.map((a, i) => (
            <ActRow key={i} a={a} first={i === 0} canDelete={canDelete} onChange={(a2) => set({ then: r.then.map((x, j) => (j === i ? a2 : x)) })} onRemove={r.then.length > 1 ? () => set({ then: r.then.filter((_, j) => j !== i) }) : undefined} />
          ))}
          {r.then.length < 4 && (
            <button type="button" className="link" onClick={() => set({ then: [...r.then, newAction("followup")] })}>
              + פעולה
            </button>
          )}
        </div>
        <label className="rl-every">
          <span className="muted">בודק</span>
          <select value={r.every ?? "5m"} onChange={(e) => set({ every: e.target.value as Rule["every"] })}>
            <option value="5m">כל 5 דקות</option>
            <option value="hour">פעם בשעה</option>
          </select>
        </label>
        <p className="rl-sentence" data-testid="rule-sentence">
          {ruleSentence(r, nameOf)}
        </p>
        <div className="rl-preview" data-testid="rule-preview" aria-live="polite">
          {p ? (
            <>
              <b>{p.matched ? `יחול על ${p.matched.toLocaleString("he-IL")} לידים כרגע` : "לא יחול כרגע על אף ליד"}</b>
              {p.matched > 300 && <span className="muted"> · עד 300 בכל ריצה</span>}
              {p.items.length > 0 && (
                <ul className="rl-sample">
                  {p.items.slice(0, 10).map((i) => (
                    <li key={i.id}>{i.name}</li>
                  ))}
                  {p.matched > 10 && <li className="muted">ועוד {(p.matched - 10).toLocaleString("he-IL")}…</li>}
                </ul>
              )}
            </>
          ) : (
            <span className="muted">צריך לפחות תנאי ופעולה</span>
          )}
        </div>
        {err && r.name && <div className="banner err" role="alert">{err}</div>}
        <div className="mfoot">
          <button
            type="button"
            className="btn pri"
            disabled={!!err || busy}
            onClick={async () => {
              setBusy(true);
              try {
                await api.save({ ...r, name: r.name.trim() });
                toast(r.mode === "live" ? "החוק נשמר" : "החוק נשמר בתצוגה מקדימה (עוד לא עושה כלום)");
                onSaved();
              } catch (e) {
                toast(e instanceof Error ? e.message : "השמירה נכשלה");
              } finally {
                setBusy(false);
              }
            }}
          >
            {r.mode === "live" ? "שמירה" : "שמירה (תצוגה מקדימה)"}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            ביטול
          </button>
        </div>
      </div>
    </Modal>
  );
}

function RuleCard({ rule, onEdit, onChanged }: { rule: Rule; onEdit(): void; onChanged(): void }) {
  const { db, toast } = useStore();
  const api = useRulesApi();
  const p = usePreview(rule);
  const [busy, setBusy] = useState(false);
  const nameOf = (id: string) => db.members.find((m) => m.id === id)?.name ?? "?";
  const isLive = rule.mode === "live" && rule.enabled;
  const n = p?.matched ?? 0;
  const go = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast(e instanceof Error ? e.message : "משהו לא הצליח. נסו שוב");
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  return (
    <div className={"rl-card" + (isLive ? " live" : "")} data-rule={rule.id}>
      <div className="rl-head">
        <b>{rule.name}</b>
        <span className={"tag " + (isLive ? "t-green" : "t-gray")}>{isLive ? "פעיל" : "תצוגה מקדימה"}</span>
        <span className="muted">{rule.every === "hour" ? "פעם בשעה" : "כל 5 דקות"}</span>
      </div>
      <p className="rl-sentence">{ruleSentence(rule, nameOf)}</p>
      <p className="muted rl-count" data-testid="rule-count">
        {n ? `יחול על ${n.toLocaleString("he-IL")} לידים כרגע` : "לא יחול כרגע על אף ליד"}
        {rule.last_run ? ` · רץ לאחרונה ${relDay(rule.last_run)}` : ""}
      </p>
      <div className="row rl-actions" style={{ flexWrap: "wrap", gap: 6 }}>
        {isLive ? (
          <>
            <button type="button" className="btn sm" disabled={busy} onClick={() => go(async () => {
              const r = await api.runNow(rule);
              toast(r?.count ? `🤖 ${r.count} לידים עודכנו${r.capped ? " (עד 300, השאר בריצה הבאה)" : ""}` : "אין עכשיו לידים לעדכן");
            })}>
              ▶ הרצה עכשיו
            </button>
            <button type="button" className="btn sm" disabled={busy} onClick={() => go(async () => {
              await api.save({ ...rule, mode: "preview" });
              toast("החוק הושהה (תצוגה מקדימה)");
            })}>
              ⏸ השהיה
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btn sm pri"
            disabled={busy}
            data-testid="rule-enable"
            onClick={async () => {
              const ok = await askConfirm({
                title: `להפעיל את "${rule.name}"?`,
                body: `עכשיו: ${n.toLocaleString("he-IL")} לידים יעודכנו${n > 300 ? " (300 בכל ריצה)" : ""}. אחר כך ${rule.every === "hour" ? "פעם בשעה" : "כל 5 דקות"}, על לידים שיעמדו בתנאים. כל ריצה אפשר לבטל בהיסטוריה.`,
                verb: "הפעלה",
                danger: false,
              });
              if (!ok) return;
              await go(async () => {
                const r = await api.save({ ...rule, mode: "live", enabled: true });
                const c = r.run?.results?.[0]?.count ?? 0;
                toast(`🤖 החוק פעיל · ${c.toLocaleString("he-IL")} לידים עודכנו עכשיו`);
              });
            }}
          >
            הפעלה
          </button>
        )}
        <button type="button" className="btn sm" disabled={busy} onClick={onEdit}>
          עריכה
        </button>
        <button
          type="button"
          className="btn sm danger"
          disabled={busy}
          onClick={async () => {
            if (!(await askConfirm({ title: `למחוק את החוק "${rule.name}"?`, body: "מה שהחוק כבר עשה נשאר (ואפשר לבטל ריצות בהיסטוריה). הוא פשוט לא ירוץ יותר.", verb: "מחיקה" }))) return;
            await go(() => api.remove(rule.id));
          }}
        >
          מחיקה
        </button>
      </div>
    </div>
  );
}

export function RulesSettings() {
  const { me, toast } = useStore();
  const api = useRulesApi();
  const [data, setData] = useState<{ rules: Rule[]; runs: Run[]; today: number } | null>(null);
  const [err, setErr] = useState("");
  const [edit, setEdit] = useState<Rule | null>(null);
  const refresh = useCallback(() => {
    api.list().then(
      (d) => (setData(d), setErr("")),
      (e) => setErr(e instanceof Error ? e.message : "לא הצלחנו לטעון את החוקים"),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(refresh, [refresh]);
  if (!memberCan(me, "rules")) return null;
  const blank = (): Rule => ({ id: "", name: "", enabled: true, mode: "preview", when: [newCond("handling"), newCond("quiet_days")], then: [newAction("handling")], every: "hour" });
  const fromTpl = (t: (typeof RULE_TEMPLATES)[number]): Rule => ({ ...t, id: "", enabled: true, mode: "preview" });
  const names = new Set(data?.rules.map((r) => r.name));
  return (
    <div className="card rl" style={{ marginBottom: 20 }} id="rules" data-testid="rules-card">
      <h2>🤖 חוקים אוטומטיים</h2>
      <p className="muted" style={{ marginTop: -4 }}>
        חוק מעדכן לידים לבד כשהם עומדים בתנאים (למשל: פולואפ שלא חזרו אליו שבועיים → לא רלוונטי). חוק חדש מתחיל ב"תצוגה מקדימה": רק מראה על כמה לידים יחול. כל ריצה אפשר לבטל. לא נוגע בגוגל ובלידים שנסגרו.
      </p>
      {err && <div className="banner err">{err}</div>}
      {!data && !err && <p className="muted">טוען…</p>}
      {data && (
        <>
          {data.rules.length === 0 && <p className="muted">עוד אין חוקים.</p>}
          {data.rules.map((r) => (
            <RuleCard key={r.id} rule={r} onEdit={() => setEdit(r)} onChanged={refresh} />
          ))}
          <div className="row rl-new" style={{ flexWrap: "wrap", gap: 6, marginTop: 8 }}>
            <button type="button" className="btn sm pri" onClick={() => setEdit(blank())}>
              + חוק חדש
            </button>
          </div>
          {RULE_TEMPLATES.some((t) => !names.has(t.name)) && (
            <div className="rl-tpls">
              <span className="muted">מתבנית (נפתחת לעריכה, כבויה עד שמפעילים):</span>
              <ul>
                {RULE_TEMPLATES.filter((t) => !names.has(t.name)).map((t) => (
                  <li key={t.name}>
                    <button type="button" className="link" onClick={() => setEdit(fromTpl(t))}>
                      {t.name}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="muted rl-today">
            היום עודכנו {data.today.toLocaleString("he-IL")} לידים מחוקים (עד {DAILY_CAP.toLocaleString("he-IL")} ביום, ועד 300 לחוק בכל ריצה)
          </p>
          <details className="rl-hist" open={data.runs.length > 0}>
            <summary>היסטוריית ריצות ({data.runs.length})</summary>
            {data.runs.length === 0 ? (
              <p className="muted">עוד לא היו ריצות.</p>
            ) : (
              <ul>
                {data.runs.map((x) => (
                  <li key={x.id} data-run={x.id}>
                    <span>
                      🤖 <b>{x.rule_name}</b> · {x.count.toLocaleString("he-IL")} לידים · {relDay(x.at)}
                      {x.by ? ` · ${x.by}` : ""}
                    </span>
                    {x.undone_at ? (
                      <span className="muted">
                        בוטל{x.undone_by ? ` ע״י ${x.undone_by}` : ""}
                        {x.undo_skipped ? ` · ${x.undo_skipped} השתנו מאז ולא הוחזרו` : ""}
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="btn sm"
                        onClick={async () => {
                          if (!(await askConfirm({ title: "לבטל את הריצה?", body: `${x.count.toLocaleString("he-IL")} לידים יחזרו בדיוק למה שהיה לפני "${x.rule_name}". ליד ששונה מאז לא ייגע.`, verb: "↺ ביטול ריצה", danger: false }))) return;
                          try {
                            const r = await api.undo(x);
                            toast(`↺ ${r.restored.toLocaleString("he-IL")} לידים הוחזרו${r.skipped ? ` · ${r.skipped} השתנו מאז ולא נגענו` : ""}`);
                          } catch (e) {
                            toast(e instanceof Error ? e.message : "הביטול נכשל");
                          }
                          refresh();
                        }}
                      >
                        ↺ ביטול ריצה
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </details>
        </>
      )}
      {edit && (
        <Builder
          init={edit}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

export type { Lead };
