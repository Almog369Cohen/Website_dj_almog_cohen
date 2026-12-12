"use client";
import { useState } from "react";
import { useStore } from "@/lib/store";
import { askConfirm } from "@/lib/confirm";
import { uid } from "@/lib/format";
import { checkItems, checkOps, type PlanView } from "@/lib/events";
import { applyCoupleBundle, parseTasks, starterTasks, type ClientTask, type ClientTaskTplItem } from "@/lib/tasks";
import {
  bundleTitles,
  defaultBundle,
  missingChecks,
  missingTeamTasks,
  newTplId,
  parseBundles,
  parseCheckTemplate,
  sanitizeBundles,
  templateExtraChecks,
  type Bundle,
  type BundleKind,
} from "@/lib/eventTemplates";
import type { EventPlan, Lead } from "@/lib/types";
import { Modal } from "./ui";

export const KIND_LABEL: Record<BundleKind, string> = { check: "צ'קליסט", couple: "משימות הזוג", team: "משימות צוות" };

/** מה ייווסף לאירוע מהתבנית + המקבצים "ברירת מחדל" (רק מה שחסר). couple=false: בלי משימות הזוג */
export function templatePlan(settings: { check_template?: string; client_task_template?: string; task_bundles?: string }, l: Lead, v: PlanView, teamTasks: { title: string; lead_id?: string }[], o: { couple: boolean; starter: boolean }) {
  const bundles = parseBundles(settings.task_bundles);
  const checkEntries = [...templateExtraChecks(parseCheckTemplate(settings.check_template)), ...(defaultBundle(bundles, "check") ? bundleTitles(defaultBundle(bundles, "check")!).map((label) => ({ label })) : [])];
  const checks = missingChecks(checkItems(v), v.extra, checkEntries);
  const team = missingTeamTasks(teamTasks, l.id, defaultBundle(bundles, "team") ? bundleTitles(defaultBundle(bundles, "team")!) : []);
  let couple: { tasks: ClientTask[]; added: string[] } = { tasks: parseTasks(v.plan.client_tasks), added: [] };
  if (o.couple) {
    // משימות הזוג: פעם אחת, מהתבנית של dev1 (starterTasks עם client_task_template; בלי תבנית = הרשימות שבקוד),
    // רק לאירוע שעוד אין לו משימות; ואז מקבץ "ברירת מחדל" לזוג דרך applyCoupleBundle (רק מה שחסר)
    const cur = parseTasks(v.plan.client_tasks);
    const base = !cur.length && o.starter ? starterTasks(l.event_type, l.event_date, settings.client_task_template) : cur;
    const def = defaultBundle(bundles, "couple");
    const a = def ? applyCoupleBundle({ client_tasks: JSON.stringify(base) }, def.items as ClientTaskTplItem[], l.event_date) : { tasks: base, added: [] as ClientTask[] };
    couple = { tasks: a.tasks, added: [...(base === cur ? [] : base.map((t) => t.title)), ...a.added.map((t) => t.title)] };
  }
  return { checks, team, couple };
}

/** החלה בפועל (אחרי תצוגה מקדימה / באירוע חדש) */
export function useApplyTemplates() {
  const { db, settings, save, saveTasks, log } = useStore();
  return async (l: Lead, v: PlanView, savePlan: (p: Partial<EventPlan>) => void | Promise<void>, o: { couple: boolean; starter: boolean; extra?: Partial<EventPlan> }) => {
    const p = templatePlan(db.settings[0] ?? settings, l, v, db.tasks, o);
    const patch = { ...(o.extra ?? {}), ...checkOps.addMany(v, p.checks) };
    if (Object.keys(patch).length) await savePlan(patch);
    if (o.couple && p.couple.added.length) await saveTasks(l.id, p.couple.tasks, JSON.parse(v.plan.dismissed_suggestions || "[]"));
    for (const title of p.team) await save("tasks", { id: "bnd_" + uid().replace(/-/g, "").slice(0, 12), title, status: "open", lead_id: l.id });
    const n = p.checks.length + p.couple.added.length + p.team.length;
    if (n) void log(l.id, "note", `📋 מהתבנית: ${p.checks.length} פריטי צ'קליסט, ${p.couple.added.length} משימות לזוג, ${p.team.length} משימות צוות`);
    return { checks: p.checks.length, couple: p.couple.added.length, team: p.team.length };
  };
}

/** "📋 להחיל את התבנית" על אירוע קיים: תצוגה מקדימה של מה שיתווסף (רק מה שחסר), ואז אישור */
export function ApplyTemplateButton({ l, v, savePlan }: { l: Lead; v: PlanView; savePlan: (p: Partial<EventPlan>) => void | Promise<void> }) {
  const { db, settings, toast } = useStore();
  const apply = useApplyTemplates();
  const [pv, setPv] = useState<ReturnType<typeof templatePlan> | null>(null);
  const [busy, setBusy] = useState(false);
  const s = db.settings[0] ?? settings;
  if (!s.check_template && !s.client_task_template && !parseBundles(s.task_bundles).some((b) => b.default)) return null;
  return (
    <>
      <button className="btn sm" data-testid="apply-template" onClick={() => setPv(templatePlan(s, l, v, db.tasks, { couple: true, starter: false }))}>
        📋 להחיל את התבנית
      </button>
      {pv && (
        <Modal title="להחיל את התבנית על האירוע" onClose={() => setPv(null)}>
          <div data-testid="apply-preview">
            {!pv.checks.length && !pv.couple.added.length && !pv.team.length ? (
              <p className="muted">הכל כבר קיים באירוע. אין מה להוסיף.</p>
            ) : (
              <>
                <p className="muted" style={{ fontSize: 13.5 }}>יתווסף רק מה שחסר. שום דבר קיים לא משתנה ולא נמחק.</p>
                {[
                  ["צ'קליסט", pv.checks.map((c) => c.label)],
                  ["משימות הזוג", pv.couple.added],
                  ["משימות צוות", pv.team],
                ].map(([h, list]) =>
                  (list as string[]).length ? (
                    <div key={h as string} style={{ marginBottom: 8 }}>
                      <b>
                        {h as string} ({(list as string[]).length})
                      </b>
                      <ul style={{ margin: "4px 0", paddingInlineStart: 18, fontSize: 14 }}>
                        {(list as string[]).map((x, i) => (
                          <li key={i}>{x}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null,
                )}
              </>
            )}
          </div>
          <div className="mfoot">
            {(pv.checks.length > 0 || pv.couple.added.length > 0 || pv.team.length > 0) && (
              <button
                className="btn pri"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  const r = await apply(l, v, savePlan, { couple: true, starter: false });
                  setBusy(false);
                  setPv(null);
                  toast(`נוסף מהתבנית: ${r.checks + r.couple + r.team} פריטים`);
                }}
              >
                {busy ? "מוסיף…" : "להוסיף"}
              </button>
            )}
            <button className="btn" onClick={() => setPv(null)}>
              ביטול
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

/** "➕ הוספת מקבץ": בוחרים מקבץ מהסוג הזה, ומתווסף רק מה שחסר. "💾 שמירה כמקבץ" (מנהל): הרשימה הנוכחית של האירוע */
export function BundleBar({ kind, l, v, savePlan, current, onCouple, asDefault }: { kind: BundleKind; l: Lead; v: PlanView; savePlan: (p: Partial<EventPlan>) => void | Promise<void>; current: string[] | ClientTaskTplItem[]; onCouple?: (tasks: ClientTask[]) => void | Promise<void>; asDefault?: boolean }) {
  const { db, settings, save, toast, me } = useStore();
  const s = db.settings[0] ?? settings;
  const bundles = parseBundles(s.task_bundles).filter((b) => b.kind === kind);
  const [pick, setPick] = useState("");
  const admin = me?.role === "admin";
  if (!bundles.length && !admin) return null;
  const add = async (b: Bundle) => {
    if (kind === "check") {
      const m = missingChecks(checkItems(v), v.extra, bundleTitles(b).map((label) => ({ label })));
      if (m.length) await savePlan(checkOps.addMany(v, m));
      return m.length;
    }
    if (kind === "team") {
      const m = missingTeamTasks(db.tasks, l.id, bundleTitles(b));
      for (const title of m) await save("tasks", { id: "bnd_" + uid().replace(/-/g, "").slice(0, 12), title, status: "open", lead_id: l.id });
      return m.length;
    }
    // זוג: applyCoupleBundle של dev1 (רק מה שחסר), ואז saveTasks
    const r = applyCoupleBundle(v.plan, b.items as ClientTaskTplItem[], l.event_date);
    if (r.added.length && onCouple) await onCouple(r.tasks);
    return r.added.length;
  };
  return (
    <div className="row bundle-bar" style={{ gap: 6, flexWrap: "wrap", alignItems: "center", margin: "8px 0" }} data-testid={`bundle-bar-${kind}`}>
      {bundles.length > 0 && (
        <>
          <select aria-label={`מקבץ ${KIND_LABEL[kind]}`} value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">➕ הוספת מקבץ…</option>
            {bundles.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({bundleTitles(b).length})
              </option>
            ))}
          </select>
          <button
            className="btn sm"
            disabled={!pick}
            onClick={async () => {
              const b = bundles.find((x) => x.id === pick);
              if (!b) return;
              const n = await add(b);
              setPick("");
              toast(n ? `נוספו ${n} מתוך "${b.name}"` : `"${b.name}": הכל כבר קיים`);
            }}
          >
            הוספה
          </button>
        </>
      )}
      {admin && current.length > 0 && (
        <button
          className="btn sm"
          data-testid={`save-bundle-${kind}`}
          onClick={async () => {
            const name = window.prompt(`שם למקבץ (${current.length} פריטים מ${KIND_LABEL[kind]} של האירוע):`, "")?.trim();
            if (!name) return;
            const all = parseBundles(s.task_bundles);
            const def = !!asDefault && window.confirm(`להפוך את "${name}" לברירת המחדל של ${KIND_LABEL[kind]} (כל אירוע חדש יקבל אותו)?`);
            const next = sanitizeBundles([...all.map((x) => (def && x.kind === kind ? { ...x, default: undefined } : x)), { id: newTplId("b"), name, kind, items: current, ...(def ? { default: true } : {}) }]);
            if (next === (s.task_bundles ?? "")) return toast("לא נשמר (בדקו את השם / כמות המקבצים)");
            await save("settings", { ...s, task_bundles: next }, s);
            toast(`נשמר המקבץ "${name}"`);
          }}
        >
          💾 שמירה כמקבץ{asDefault ? " / כברירת מחדל" : ""}
        </button>
      )}
    </div>
  );
}

/** מחיקת מקבץ / ברירת מחדל: מההגדרות (BundlesEditor) */
export async function confirmDeleteBundle(b: Bundle) {
  return askConfirm({ title: `למחוק את המקבץ "${b.name}"?`, body: "אירועים שכבר קיבלו את הפריטים לא משתנים.", verb: "מחיקה" });
}
