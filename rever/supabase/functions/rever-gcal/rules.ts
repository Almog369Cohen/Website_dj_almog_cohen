/**
 * 🤖 חוקים אוטומטיים ללידים: שמירה, ריצה (cron, כל 5 דקות / פעם בשעה לכל חוק), היסטוריה וביטול ריצה.
 * הכללים עצמם (מה חל על מי ומה משתנה): _shared/leadRules.ts (אותה פונקציה כמו התצוגה המקדימה בדפדפן).
 *
 * רק במערכת: לא נוגעים בגוגל. רק חוקים במצב "live" רצים לבד; "preview" = רק ספירה במסך.
 * כתיבה: rever_apply אחד לכל חוק (טרנזקציה): הלידים (עם expect על גרסת השורה), "🤖 חוק: <שם>" לכל ליד, הריצה (rule_runs) והחוק (done, תור).
 * תקרות: 300 שינויים לחוק בריצה, 1,000 ביום לכל המשרד (app_config.rules_day).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { DAILY_CAP, RULE_CAP, evaluate, undoPlan, validateRule, type Action, type Cond, type RLead, type Rule } from "../_shared/leadRules.ts";

type Row = Record<string, unknown>;
export const RULES_BY = "🤖 חוק";
export const RULES_ORDER = ["leads", "activities", "lead_rules", "rule_runs"];
const LEAD_COLS = "id,name,status,handling_status,inquiry_at,created_at,last_contact,next_followup,source,assigned_to,preferred_date,archived_at,deleted_at,lost_reason,row_rev";
const HOUR = 3600000;

export interface RulesDeps {
  db: any;
  all(table: string, cols: string, key?: string, filter?: (q: any) => any): Promise<Row[]>;
  config(): Promise<Record<string, string>>;
  setConfig(v: Record<string, string | null>): Promise<void>;
  now(): Date;
  uid(): string;
  log(e: unknown): void;
  ping(cfg: Record<string, string>, tables: string[]): void;
}
export interface Who {
  id: string;
  name: string;
  role?: string;
  can_rules?: unknown;
  can_delete?: unknown;
}
const yes = (v: unknown) => v === true || v === "true" || v === 1;
export const canRules = (me: Who) => me.role === "admin" || yes(me.can_rules);
const canDelete = (me: Who) => me.role === "admin" || yes(me.can_delete);
const nul = (v: string | undefined) => (v === undefined || v === "" ? null : v);
const parse = <T>(s: unknown, d: T): T => {
  try {
    return s ? (JSON.parse(String(s)) as T) : d;
  } catch {
    return d;
  }
};

/** שורה בטבלה → חוק */
export function ruleOf(r: Row): Rule {
  const body = parse<{ when?: Cond[]; then?: Action[]; every?: "5m" | "hour"; pool?: string[] }>(r.rule, {});
  return {
    id: String(r.id),
    name: String(r.name ?? ""),
    enabled: yes(r.enabled),
    mode: r.mode === "live" ? "live" : "preview",
    when: body.when ?? [],
    then: body.then ?? [],
    every: body.every === "hour" ? "hour" : "5m",
    pool: body.pool ?? [],
    done: parse<string[]>(r.done, []),
    rr: Number(r.rr) || 0,
    last_run: r.last_run ? new Date(String(r.last_run)).toISOString() : null,
    created_by: r.created_by ? String(r.created_by) : undefined,
    updated_at: r.updated_at ? new Date(String(r.updated_at)).toISOString() : undefined,
  };
}

export function makeRules(d: RulesDeps) {
  async function load(): Promise<Rule[]> {
    return (await d.all("lead_rules", "id,name,enabled,mode,rule,done,rr,last_run,created_by,updated_at", "id")).map(ruleOf);
  }
  async function runs(limit = 30) {
    const { data, error } = await d.db.from("rule_runs").select("id,rule_id,rule_name,at,trigger,count,matched,capped,by,undone_at,undone_by,undo_skipped").order("at", { ascending: false }).limit(limit);
    if (error) throw new Error(`rule_runs: ${error.message}`);
    return (data ?? []) as Row[];
  }
  async function list() {
    const cfg = await d.config();
    const day = parse<{ date?: string; n?: number }>(cfg.rules_day, {});
    return { ok: true, rules: await load(), runs: await runs(), today: day.date === dayKey(d.now()) ? Number(day.n) || 0 : 0, daily_cap: DAILY_CAP, rule_cap: RULE_CAP };
  }
  const dayKey = (t: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(t);

  /** שמירה (חדש / עריכה). מעבר ל-live = ריצה ראשונה מיד */
  async function save(me: Who, body: Row) {
    if (!canRules(me)) return { error: "אין הרשאה לחוקים אוטומטיים" };
    const r = (body.rule ?? {}) as Partial<Rule>;
    const members = (await d.all("members", "id,name,active,role")).map((m) => ({ id: String(m.id), name: String(m.name), active: m.active as boolean, role: String(m.role ?? "") }));
    const bad = validateRule(r, { canDelete: canDelete(me), members });
    if (bad) return { error: bad };
    const id = /^[\w-]{4,40}$/.test(String(r.id ?? "")) ? String(r.id) : "rule-" + d.uid();
    const cur = (await d.all("lead_rules", "id,mode,enabled,done,rr,created_by", "id", (q) => q.eq("id", id)))[0];
    const mode = r.mode === "live" ? "live" : "preview";
    const enabled = r.enabled !== false;
    const values: Row = {
      id,
      name: String(r.name).trim().slice(0, 80),
      enabled,
      mode,
      rule: JSON.stringify({ when: r.when, then: r.then, every: r.every === "hour" ? "hour" : "5m", pool: Array.isArray(r.pool) ? r.pool.map(String).slice(0, 20) : [] }),
      updated_by: me.id,
      updated_at: d.now().toISOString(),
    };
    if (!cur) Object.assign(values, { created_by: me.id, done: null, rr: 0 });
    const { error } = cur ? await d.db.from("lead_rules").update(values).eq("id", id) : await d.db.from("lead_rules").insert(values);
    if (error) throw new Error(`lead_rules: ${error.message}`);
    const wentLive = mode === "live" && enabled && !(cur && cur.mode === "live" && yes(cur.enabled));
    const first = wentLive ? await run("enable", { ruleId: id, by: me.name }) : null;
    return { ok: true, id, run: first };
  }
  async function remove(me: Who, id: string) {
    if (!canRules(me)) return { error: "אין הרשאה לחוקים אוטומטיים" };
    const { error } = await d.db.from("lead_rules").delete().eq("id", id);
    if (error) throw new Error(`lead_rules: ${error.message}`);
    return { ok: true };
  }

  /**
   * ריצה: חוקים במצב live שהגיע זמנם (או חוק אחד, ruleId, מיד). כל חוק = טרנזקציה אחת.
   * מחזיר לכל חוק כמה שונו, כמה עומדים בתנאים, ואם נעצר בתקרה
   */
  async function run(trigger: string, o: { ruleId?: string; by?: string } = {}) {
    if (!(await d.db.rpc("rever_try_lock", { p_key: "lead-rules", p_seconds: 120 })).data) return { busy: true };
    try {
      const now = d.now();
      const due = (await load()).filter((r) => r.enabled && r.mode === "live" && (o.ruleId ? r.id === o.ruleId : r.every !== "hour" || !r.last_run || +now - Date.parse(r.last_run) >= HOUR - 5 * 60000));
      if (!due.length) return { ok: true, results: [] };
      const cfg = await d.config();
      const day = parse<{ date?: string; n?: number }>(cfg.rules_day, {});
      let used = day.date === dayKey(now) ? Number(day.n) || 0 : 0;
      const [leads, members, acts] = await Promise.all([
        d.all("leads", LEAD_COLS, "id"),
        d.all("members", "id,name,active,role"),
        d.all("activities", "lead_id,kind,text,at", "id", (q) => q.eq("kind", "status")),
      ]);
      const byId = new Map(leads.map((l) => [String(l.id), l]));
      const results: Row[] = [];
      for (const rule of due) {
        const [plan] = evaluate([rule], leads as unknown as RLead[], {
          now,
          members: members.map((m) => ({ id: String(m.id), name: String(m.name), active: m.active as boolean, role: String(m.role ?? "") })),
          activities: acts as never,
          budget: Math.max(0, DAILY_CAP - used),
        });
        const at = now.toISOString();
        const runId = "run-" + d.uid();
        const changes: Row[] = [];
        const entries: { id: string; prev: Record<string, string>; rev: number }[] = [];
        for (const it of plan.items) {
          const l = byId.get(it.id)!;
          const rev = (Number(l.row_rev) || 0) + 1;
          const values: Row = { row_rev: rev, updated_by: RULES_BY };
          for (const [k, v] of Object.entries(it.set)) values[k] = nul(v);
          changes.push({ table: "leads", op: "update", id: it.id, values, expect: { row_rev: Number(l.row_rev) || 0 } });
          const aid = `rule-${runId}-${it.id}`.slice(0, 120);
          changes.push({ table: "activities", op: "insert", id: aid, values: { id: aid, lead_id: it.id, kind: "note", text: `🤖 חוק: ${rule.name}${it.note ? ` · ${it.note}` : ""}`, at, by: RULES_BY } });
          entries.push({ id: it.id, prev: it.prev, rev });
        }
        // החוק: תמיד מעדכנים "רץ לאחרונה" (גם בלי שינויים), כדי שחוק של "פעם בשעה" לא ירוץ כל 5 דקות
        const done = [...new Set([...(rule.done ?? []), ...plan.items.map((i) => i.id)])];
        changes.push({ table: "lead_rules", op: "update", id: rule.id, values: { done: JSON.stringify(done), rr: plan.rr, last_run: at } });
        if (plan.items.length)
          changes.push({ table: "rule_runs", op: "insert", id: runId, values: { id: runId, rule_id: rule.id, rule_name: rule.name, at, trigger, count: plan.items.length, matched: plan.matched, capped: plan.capped, entries: JSON.stringify(entries), by: o.by ?? RULES_BY } });
        const { error } = await d.db.rpc("rever_apply", { p_changes: changes, p_order: RULES_ORDER });
        if (error) {
          // RV409: ליד השתנה בדיוק עכשיו. לא נכתב כלום מהחוק הזה; הריצה הבאה תנסה שוב
          if (error.code === "RV409") {
            results.push({ rule: rule.id, name: rule.name, busy: true });
            continue;
          }
          throw new Error(`rever_apply: ${error.message}`);
        }
        used += plan.items.length;
        for (const it of plan.items) Object.assign(byId.get(it.id)!, it.set, { row_rev: (Number(byId.get(it.id)!.row_rev) || 0) + 1 });
        results.push({ rule: rule.id, name: rule.name, run: plan.items.length ? runId : null, count: plan.items.length, matched: plan.matched, capped: plan.capped });
      }
      await d.setConfig({ rules_day: JSON.stringify({ date: dayKey(now), n: used }) });
      if (results.some((r) => Number(r.count) > 0)) d.ping(cfg, ["leads", "activities"]);
      return { ok: true, results, today: used };
    } finally {
      await d.db.rpc("rever_unlock", { p_key: "lead-rules" });
    }
  }

  /** ביטול ריצה שלמה: כל ליד חוזר בדיוק למה שהיה, אם לא השתנה מאז. הלידים יוצאים מ"done" של החוק */
  async function undo(me: Who, runId: string) {
    if (!canRules(me)) return { error: "אין הרשאה לחוקים אוטומטיים" };
    const r = (await d.all("rule_runs", "id,rule_id,rule_name,entries,undone_at", "id", (q) => q.eq("id", runId)))[0];
    if (!r) return { error: "הריצה לא נמצאה" };
    if (r.undone_at) return { error: "הריצה כבר בוטלה" };
    const entries = parse<{ id: string; prev: Record<string, string>; rev?: number }[]>(r.entries, []);
    const ids = entries.map((e) => e.id);
    const cur = new Map<string, RLead>();
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await d.db.from("leads").select(LEAD_COLS).in("id", ids.slice(i, i + 100));
      if (error) throw new Error(`leads: ${error.message}`);
      for (const l of (data ?? []) as RLead[]) cur.set(String(l.id), l);
    }
    const plan = undoPlan(entries, cur);
    const at = d.now().toISOString();
    const changes: Row[] = [];
    for (const x of plan.restore) {
      const l = cur.get(x.id)!;
      const values: Row = { row_rev: (Number(l.row_rev) || 0) + 1, updated_by: me.id };
      for (const [k, v] of Object.entries(x.set)) values[k] = nul(v);
      changes.push({ table: "leads", op: "update", id: x.id, values, expect: { row_rev: Number(l.row_rev) || 0 } });
      const aid = `undo-${runId}-${x.id}`.slice(0, 120);
      changes.push({ table: "activities", op: "insert", id: aid, values: { id: aid, lead_id: x.id, kind: "note", text: `↺ בוטל: חוק "${String(r.rule_name ?? "")}"`, at, by: me.id } });
    }
    const rule = (await d.all("lead_rules", "id,done", "id", (q) => q.eq("id", String(r.rule_id))))[0];
    if (rule) {
      const back = new Set(plan.restore.map((x) => x.id));
      changes.push({ table: "lead_rules", op: "update", id: String(rule.id), values: { done: JSON.stringify(parse<string[]>(rule.done, []).filter((id) => !back.has(id))) } });
    }
    changes.push({ table: "rule_runs", op: "update", id: runId, values: { undone_at: at, undone_by: me.name, undo_skipped: plan.skipped.length } });
    const { error } = await d.db.rpc("rever_apply", { p_changes: changes, p_order: RULES_ORDER });
    if (error) {
      if (error.code === "RV409") return { error: "אחד הלידים השתנה בדיוק עכשיו. נסו שוב" };
      throw new Error(`rever_apply: ${error.message}`);
    }
    d.ping(await d.config(), ["leads", "activities"]);
    return { ok: true, restored: plan.restore.length, skipped: plan.skipped.length };
  }

  return { list, save, remove, run, undo };
}
