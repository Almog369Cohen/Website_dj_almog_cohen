/**
 * קליטת לידים חדשים מהגיליון של רבר (קריאה בלבד: לא נוגעים בגיליון, בסקריפטים שלו או ב-Make).
 * אותו חיבור Google של היומן (spreadsheets.readonly), אותו מנעול, רץ מה-cron כל 5 דקות.
 *
 * שורה חדשה = טביעת אצבע (לשונית + זמן פניה + טלפון + שם) שלא ב-intake_seen (מיגרציה 022). לא לפי מספר שורה.
 * הכללים (מיפוי עמודות, איחוד לפי טלפון + שם, "אולי כפול"): אותו מודול כמו scripts/import-sheet.mjs (_shared/leadIntake.ts).
 * כתיבה: rever_apply (טרנזקציה אחת): הלידים, "📥 נכנס מהגיליון", והשורות ב-intake_seen יחד. או הכל או כלום.
 * הגנות: מצב ניסיון כברירת מחדל (רק ספירות), תקרה של 30 לידים לריצה, "סמן הכל כנקרא".
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { COLS, createdAt, diffLeads, followupFromSheet, parseTabs, planLeads, rowFingerprint, toDb, type ParsedRow } from "../_shared/leadIntake.ts";
import { dupList, INTAKE_BY } from "../_shared/leadSheet.ts";
import { planSheetSync, SYNC_FIELDS, SYNC_LABELS } from "../_shared/sheetSync.ts";
export { INTAKE_BY };

type Row = Record<string, unknown>;
export const MAX_INTAKE = 30;
/** כמה לידים קיימים מתעדכנים מהגיליון בריצה אחת (השאר בריצות הבאות, כל 5 דקות) */
export const SYNC_MAX = 150;
export const DEFAULT_INTAKE_TABS = ["טופס שאלון", "טופס מיידי פייסבוק"];
export const INTAKE_ORDER = ["leads", "activities", "intake_seen"];

/**
 * שיוך אוטומטי (app_config.intake_auto_assign = "1"): ליד חדש מהגיליון בלי מטפל מקבל מטפל בתורו (round-robin)
 * מתוך העובדים שנבחרו (intake_assignees). לא נבחרו / אף אחד לא פעיל: עובדים פעילים שאינם מנהלים, ואם אין כאלה: כל הפעילים.
 * רק בהכנסה של ליד חדש. ליד קיים לא נוגעים.
 */
export function assignPool(members: Row[], raw?: string | null): Row[] {
  const active = members.filter((m) => m.active !== false && m.active !== "false");
  let ids: string[] = [];
  try {
    const x = JSON.parse(raw || "[]");
    if (Array.isArray(x)) ids = x.map(String);
  } catch {
    /* */
  }
  const picked = active.filter((m) => ids.includes(String(m.id)));
  if (picked.length) return picked;
  const team = active.filter((m) => m.role !== "admin");
  return team.length ? team : active;
}

/** יום העבודה הבא (א׳–ה׳) ב-10:00 שעון ישראל */
export function nextWorkday10(now: Date): string {
  const tz = "Asia/Jerusalem";
  const parts = (x: Date) =>
    Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(x).map((p) => [p.type, p.value]));
  const p = parts(now);
  let day = new Date(Date.UTC(+p.year, +p.month - 1, +p.day));
  do day = new Date(day.getTime() + 86400000);
  while (day.getUTCDay() === 5 || day.getUTCDay() === 6); // שישי / שבת
  for (const h of [7, 8]) {
    const t = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), h));
    if (parts(t).hour === "10") return t.toISOString();
  }
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 8)).toISOString();
}

/** "🔄 עודכן מהגיליון: …" + הערך הקודם של כל שדה שהוחלף (אפשר לשחזר). עד 2,000 תווים כמו כל שורה בהיסטוריה */
export function syncText(fields: string[], replaced: Row = {}): string {
  const head = `🔄 עודכן מהגיליון: ${fields.map((f) => SYNC_LABELS[f] ?? f).join(", ")}`;
  const cut = (v: unknown) => {
    const t = String(v ?? "").replace(/\s+/g, " ").trim();
    return t.length > 300 ? t.slice(0, 300) + "…" : t;
  };
  const prev = Object.entries(replaced).map(([f, v]) => `${SYNC_LABELS[f] ?? f}: "${cut(v)}"`);
  return (prev.length ? `${head}. הערך הקודם במערכת: ${prev.join(" · ")}` : head).slice(0, 2000);
}

function seenOf_(v: unknown): Row {
  try {
    const x = typeof v === "string" ? JSON.parse(v || "{}") : v;
    return x && typeof x === "object" ? (x as Row) : {};
  } catch {
    return {};
  }
}

export interface IntakeDeps {
  db: any;
  config(): Promise<Record<string, string>>;
  setConfig(v: Record<string, string | null>): Promise<void>;
  all(table: string, cols: string, key?: string, filter?: (q: any) => any): Promise<Row[]>;
  /** GET ל-Sheets API (עם אותו טוקן של היומן) */
  sheetsGet(cfg: Record<string, string>, path: string): Promise<{ status: number; json: Row }>;
  sha(s: string): string;
  now(): Date;
  log(e: unknown): void;
  /** נקישה לערוץ המשרד (הרשימות מתעדכנות מיד) */
  ping(cfg: Record<string, string>, tables: string[]): void;
}

export function makeIntake(d: IntakeDeps) {
  const tabsOf = (cfg: Record<string, string>) => {
    try {
      const t = JSON.parse(cfg.intake_tabs || "null");
      if (Array.isArray(t) && t.length) return t.map((x) => String(x)).filter(Boolean).slice(0, 10);
    } catch {
      /* ברירת מחדל */
    }
    return DEFAULT_INTAKE_TABS;
  };
  const range = (tab: string) => `'${tab.replace(/'/g, "''")}'`;

  /** הלשוניות מהגיליון → שורות עם טביעת אצבע */
  async function read(cfg: Record<string, string>) {
    const id = cfg.intake_sheet_id;
    const tabs = tabsOf(cfg);
    const q = new URLSearchParams({ valueRenderOption: "FORMATTED_VALUE", dateTimeRenderOption: "FORMATTED_STRING" });
    for (const t of tabs) q.append("ranges", range(t));
    const r = await d.sheetsGet(cfg, `/spreadsheets/${encodeURIComponent(id)}/values:batchGet?${q}`);
    if (r.status === 403) throw new IntakeError("אין הרשאה לקרוא את הגיליון. צריך לחבר מחדש את Google בהגדרות (כדי לאשר קריאת גיליונות), ולוודא שהגיליון שייך לחשבון או משותף איתו");
    if (r.status === 404) throw new IntakeError("הגיליון לא נמצא. בדקו את מזהה הגיליון בהגדרות");
    if (r.status === 400) throw new IntakeError(`לשונית לא נמצאה בגיליון. בדקו את שמות הלשוניות (${tabs.join(", ")})`);
    if (r.status >= 300) throw new Error(`sheets: ${r.status}`);
    const ranges = (r.json.valueRanges as Row[]) ?? [];
    const sheets = tabs.map((name, i) => ({ name, rows: ((ranges[i]?.values as unknown[][]) ?? []).map((row) => row.map((c) => String(c ?? ""))) }));
    const parsed = parseTabs(sheets);
    const rows = new Map<string, ParsedRow>(); // טביעה → שורה (אותה שורה פעמיים בגיליון = פעם אחת)
    for (const row of parsed.rows) {
      const fp = rowFingerprint(row);
      if (!rows.has(fp)) rows.set(fp, row);
    }
    return { parsed, rows };
  }
  /** טביעות שכבר נקלטו → הליד שאליו נכנסו */
  async function seenOf(fps: string[]) {
    const seen = new Map<string, string>();
    for (let i = 0; i < fps.length; i += 100) {
      const { data, error } = await d.db.from("intake_seen").select("fp,lead_id").in("fp", fps.slice(i, i + 100));
      if (error) throw new Error(`intake_seen: ${error.message}`);
      for (const x of (data ?? []) as Row[]) seen.set(String(x.fp), String(x.lead_id ?? ""));
    }
    return seen;
  }
  /** לידים לפי מזהה (רק העמודות של הפולואפ) */
  async function leadsById(ids: string[]) {
    const out = new Map<string, Row>();
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await d.db.from("leads").select("id,next_followup,sheet_followup,row_rev,deleted_at").in("id", ids.slice(i, i + 100));
      if (error) throw new Error(`leads: ${error.message}`);
      for (const x of (data ?? []) as Row[]) if (!x.deleted_at) out.set(String(x.id), x);
    }
    return out;
  }
  /** לידים שיש להם היסטוריה מעובד (by = מזהה עובד): הצוות נגע בהם, גם אם updated_by חזר להיות של הקליטה */
  async function staffTouched(ids: string[], members: Row[]) {
    const staff = new Set(members.map((m) => String(m.id)));
    const out = new Set<string>();
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await d.db.from("activities").select("lead_id,by").in("lead_id", ids.slice(i, i + 100));
      if (error) throw new Error(`activities: ${error.message}`);
      for (const x of (data ?? []) as Row[]) if (staff.has(String(x.by))) out.add(String(x.lead_id));
    }
    return out;
  }
  /**
   * פולואפ מהגיליון, לכל השורות (גם שנקלטו כבר: ערך שהשתנה בגיליון). lead → הערך בשורה האחרונה שלו.
   * מחזיר את השינויים (עדכון ליד + "📥 פולואפ מהגיליון") וכמה נכתבו / נשמרו ברבר
   */
  function followupChanges(byLead: Map<string, string>, leads: Map<string, Row>, changes: Row[], at: string, exceptions: string[]) {
    let written = 0, kept = 0;
    for (const [id, raw] of byLead) {
      const ins = changes.find((c) => c.table === "leads" && c.id === id && c.op === "insert");
      const e = ins ? { next_followup: null, sheet_followup: null } : leads.get(id);
      if (!e) continue;
      const r = followupFromSheet(e, raw);
      if (!r) continue;
      if (r.error && exceptions.length < 20) exceptions.push(r.error);
      if (r.kept) kept++;
      const v: Row = { sheet_followup: r.store, ...(r.write ? { next_followup: r.write } : {}) };
      if (ins) {
        Object.assign(ins.values as Row, v);
      } else {
        const prev = changes.find((c) => c.table === "leads" && c.id === id && c.op === "update");
        if (prev) Object.assign(prev.values as Row, v);
        else changes.push({ table: "leads", op: "update", id, expect: { row_rev: e.row_rev ?? null }, values: { ...v, row_rev: (Number(e.row_rev) || 0) + 1 } }); // השווה והחלף: מישהו שמר בינתיים = הריצה הבאה
      }
      if (r.write) {
        written++;
        changes.push({ table: "activities", op: "insert", id: "intkfu-" + d.sha(id + "|" + r.store), values: { id: "intkfu-" + d.sha(id + "|" + r.store), lead_id: id, kind: "note", text: `📥 פולואפ מהגיליון: ${raw}`, at, by: INTAKE_BY } });
      }
    }
    return { written, kept };
  }

  /**
   * ריצה. dry: מצב ניסיון (ברירת מחדל עד שמנהל מכבה): רק ספירות. allow: אישור מנהל למעבר מהתקרה
   */
  /** הגיליון שנקרא בריצה הנוכחית (לעדכון לידים קיימים אחרי הקליטה) */
  let ctx: { parsed: any; rows: Map<string, ParsedRow> } | null = null;

  /**
   * עדכון לידים קיימים מהגיליון (sheetSync.ts): כל התוכן מהשורות שלהם, בלי לדרוס מה שהצוות שינה במערכת.
   * intake_sync = "1": כותבים. אחרת: רק ספירה (בתוצאת הריצה), לאישור לפני ההפעלה.
   * עד SYNC_MAX לידים בריצה (קודם אלה עם תוכן חדש); השאר בריצות הבאות.
   */
  async function sync(cfg: Record<string, string>, stats: Row) {
    if (!ctx) return;
    const { parsed, rows } = ctx;
    const seen = await seenOf([...rows.keys()]);
    const byLead = new Map<string, ParsedRow[]>();
    for (const [fp, r] of rows) {
      const id = seen.get(fp);
      if (id) (byLead.get(id) ?? byLead.set(id, []).get(id)!).push(r);
    }
    const ids = [...byLead.keys()];
    const leads = new Map<string, Row>();
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await d.db.from("leads").select(["id", "row_rev", "deleted_at", "sheet_seen", "updated_by", ...SYNC_FIELDS].join(",")).in("id", ids.slice(i, i + 100));
      if (error) throw new Error(`leads: ${error.message}`);
      for (const x of (data ?? []) as Row[]) leads.set(String(x.id), x);
    }
    const members = await d.all("members", "id,name,active,role");
    const plan = planSheetSync(byLead, leads, members, parsed.tabs, await staffTouched(ids, members));
    const withFields = plan.updates.filter((u) => u.fields.length);
    const byField: Record<string, number> = {};
    for (const u of withFields) for (const f of u.fields) byField[SYNC_LABELS[f] ?? f] = (byField[SYNC_LABELS[f] ?? f] ?? 0) + 1;
    const live = cfg.intake_sync === "1" && !stats.dry;
    const st: Row = { on: live, leads: withFields.length, fields: byField, kept_system: plan.kept, pending_seen: plan.updates.length - withFields.length };
    stats.sync = st;
    // דוח פערים: נשמר בהגדרות בלבד (לא בליד), עד 300 שורות, ערכים מקוצרים. מוצג למנהלים בהגדרות
    const cut = (v: string) => (v.length > 160 ? v.slice(0, 159) + "…" : v);
    const drift = plan.drift.slice(0, 300).map((x) => ({ id: x.id, field: SYNC_LABELS[x.f] ?? x.f, sheet: cut(x.sheet), system: cut(x.system) }));
    st.drift = plan.drift.length;
    await d.setConfig({ intake_drift: JSON.stringify({ at: d.now().toISOString(), total: plan.drift.length, items: drift }) });
    if (!live || !plan.updates.length) return;
    const batch = [...withFields, ...plan.updates.filter((u) => !u.fields.length)].slice(0, SYNC_MAX);
    const at = d.now().toISOString();
    const changes: Row[] = [];
    for (const u of batch) {
      const e = leads.get(u.id)!;
      if (u.fields.length) {
        changes.push({ table: "leads", op: "update", id: u.id, expect: { row_rev: e.row_rev ?? null }, values: { ...u.set, sheet_seen: u.seen, row_rev: (Number(e.row_rev) || 0) + 1 } });
        const aid = "intksync-" + d.sha(u.id + "|" + JSON.stringify(u.set));
        changes.push({ table: "activities", op: "insert", id: aid, values: { id: aid, lead_id: u.id, kind: "note", text: syncText(u.fields, u.replaced), at, by: INTAKE_BY } });
      } else {
        changes.push({ table: "leads", op: "update", id: u.id, values: { sheet_seen: u.seen } }); // רק "מה ראינו בגיליון": בלי גרסה חדשה (המסכים לא נטענים מחדש)
      }
    }
    // אותו עדכון כבר נרשם בהיסטוריה (ריצה שנפלה באמצע): לא רושמים פעמיים
    const aids = changes.filter((c) => c.table === "activities").map((c) => String(c.id));
    if (aids.length) {
      const { data } = await d.db.from("activities").select("id").in("id", aids);
      const have = new Set(((data ?? []) as Row[]).map((x) => String(x.id)));
      for (let i = changes.length - 1; i >= 0; i--) if (changes[i].table === "activities" && have.has(String(changes[i].id))) changes.splice(i, 1);
    }
    const { error } = await d.db.rpc("rever_apply", { p_changes: changes, p_order: INTAKE_ORDER });
    if (error) {
      if (error.code === "RV409") return void (st.busy = true); // מישהו ערך בדיוק עכשיו: הריצה הבאה
      throw new Error(`rever_apply (sync): ${error.message}`);
    }
    st.written = batch.filter((u) => u.fields.length).length;
    if (st.written) d.ping(cfg, ["leads", "activities"]);
  }

  async function run(trigger: string, o: { dry?: boolean; allow?: boolean } = {}) {
    if (!(await d.db.rpc("rever_try_lock", { p_key: "gcal-sync", p_seconds: 120 })).data) return { busy: true };
    ctx = null;
    const stats = { trigger, dry: false, rows: 0, new: 0, created: 0, merged: 0, flagged: 0, held: 0, assigned: 0, exceptions: [] as string[], at: d.now().toISOString() };
    let cfg: Record<string, string> = {};
    try {
      cfg = await d.config();
      if (!cfg.intake_sheet_id) return { skipped: "not configured" };
      const dry = !!o.dry || cfg.intake_dry_run !== "0";
      stats.dry = dry;
      const { parsed, rows } = await read(cfg);
      ctx = { parsed, rows };
      stats.rows = rows.size;
      const seen = await seenOf([...rows.keys()]);
      const fresh = [...rows].filter(([fp]) => !seen.has(fp));
      stats.new = fresh.length;
      // פולואפ מהגיליון בשורות שכבר נקלטו (ליד → הערך בשורה האחרונה)
      const fuSeen = new Map<string, string>();
      for (const [fp, r] of rows) {
        const lead = seen.get(fp);
        if (lead && r.data.sheet_followup) fuSeen.set(lead, r.data.sheet_followup);
      }
      if (fresh.length > MAX_INTAKE && !o.allow) {
        // כנראה ייבוא היסטורי / גיליון אחר / טעות: לא כותבים כלום
        stats.held = fresh.length;
        return await finish(cfg, stats, `נעצר: ${fresh.length} שורות חדשות בבת אחת (יותר מ-${MAX_INTAKE}). אם זה הייבוא הראשון: "סמן הכל כנקרא", או אשרו בהגדרות`);
      }
      if (!fresh.length) {
        if (!fuSeen.size) return await finish(cfg, stats, null);
        // רק פולואפים מהגיליון (בלי שורות חדשות)
        const at = d.now().toISOString();
        const changes: Row[] = [];
        const fu = followupChanges(fuSeen, await leadsById([...fuSeen.keys()]), changes, at, stats.exceptions);
        Object.assign(stats, { followups: fu.written, followups_kept: fu.kept });
        if (dry || !changes.length) return await finish(cfg, stats, null);
        const { error } = await d.db.rpc("rever_apply", { p_changes: changes, p_order: INTAKE_ORDER });
        if (error && error.code !== "RV409") throw new Error(`rever_apply: ${error.message}`);
        if (!error) d.ping(cfg, ["leads", "activities"]);
        return await finish(cfg, stats, null);
      }
      const members = await d.all("members", "id,name,active,role");
      const plan = planLeads({ rows: fresh.map(([, r]) => r), tabs: parsed.tabs, exceptions: [] }, members);
      stats.exceptions = plan.exceptions.slice(0, 20).map((x: Row) => `${x.tab} ${x.row}: ${x.what}`);
      const existing = (await d.all("leads", ["id", "phone", "name", "dup_suspect", "dup_ok", "row_rev", "deleted_at", "sheet_seen", ...COLS.filter((c: string) => !["phone", "name"].includes(c))].join(","))).filter((l) => !l.deleted_at);
      const diff = diffLeads(plan, existing);
      stats.created = diff.inserts.length;
      stats.merged = plan.leads.length - diff.inserts.length;
      stats.flagged = diff.flags.length;
      if (dry) return await finish(cfg, stats, null);

      const at = d.now().toISOString();
      const byId = new Map(existing.map((e) => [String(e.id), e]));
      const changes: Row[] = [];
      const auto = cfg.intake_auto_assign === "1";
      const pool = auto ? assignPool(members, cfg.intake_assignees) : [];
      let rr = Number(cfg.intake_rr) || 0;
      const followAt = nextWorkday10(d.now());
      for (const l of diff.inserts) {
        const values: Row = { id: l.id };
        for (const c of COLS) values[c] = toDb(c, l[c]) ?? (c === "phone" ? "" : null);
        if (auto && pool.length && !values.assigned_to) {
          values.assigned_to = String(pool[rr % pool.length].id);
          rr = (rr + 1) % pool.length;
          stats.assigned++;
        }
        if (auto && !values.next_followup) values.next_followup = followAt;
        values.dup_suspect = l.dup_suspect?.length ? JSON.stringify(l.dup_suspect) : null;
        values.row_rev = 1;
        values.updated_by = INTAKE_BY; // "חדש" במסך היום, עד שמישהו נוגע בליד
        values.created_at = createdAt(l.inquiry_at) ?? at;
        changes.push({ table: "leads", op: "insert", id: l.id, values });
      }
      // פנייה חוזרת: רק מילוי של שדות ריקים. בלי updated_by (הליד לא חוזר להיות "לא נגעו בו", והגיליון לא דורס את הצוות),
      // ובהשווה והחלף: מישהו מהצוות שמר בינתיים = לא נכתב כלום, הריצה הבאה מחשבת מחדש
      for (const f of diff.fills) {
        const e = byId.get(f.id);
        // שדה ריק במערכת שכבר לקחנו לו ערך מהגיליון בעבר (sheet_seen) = הצוות מחק אותו: לא מחזירים
        const seenBefore = seenOf_(e?.sheet_seen);
        const set = f.set as Row;
        for (const k of Object.keys(set)) if (String(seenBefore[k] ?? "").trim()) delete set[k];
        if (!Object.keys(set).length) continue;
        changes.push({ table: "leads", op: "update", id: f.id, expect: { row_rev: e?.row_rev ?? null }, values: { ...f.set, row_rev: (Number(e?.row_rev) || 0) + 1 } });
      }
      for (const g of diff.flags) {
        const e = byId.get(g.id);
        const cur = dupList(e?.dup_suspect as string);
        const add = (g.add as Row[]).filter((x) => !cur.some((c) => c.id === x.id));
        if (!add.length) continue;
        const prev = changes.find((c) => c.table === "leads" && c.id === g.id && c.op === "update");
        const v = { dup_suspect: JSON.stringify([...cur, ...add]) };
        if (prev) Object.assign(prev.values as Row, v);
        else changes.push({ table: "leads", op: "update", id: g.id, expect: { row_rev: e?.row_rev ?? null }, values: { ...v, row_rev: (Number(e?.row_rev) || 0) + 1 } });
      }
      // פולואפ מהגיליון: שורות חדשות (ליד בתוכנית → הליד במערכת) + שורות שכבר נקלטו
      const fuAll = new Map(fuSeen);
      for (const l of plan.leads) {
        const target = diff.target[l.id] ?? l.id;
        for (const key of l.rows as string[]) {
          const r = fresh.find(([, x]) => `${x.tabName}:${x.row}` === key)?.[1];
          if (r?.data.sheet_followup) fuAll.set(target, r.data.sheet_followup);
        }
      }
      if (fuAll.size) {
        const fu = followupChanges(fuAll, await leadsById([...fuAll.keys()].filter((id) => !diff.inserts.some((x: Row) => x.id === id))), changes, at, stats.exceptions);
        Object.assign(stats, { followups: fu.written, followups_kept: fu.kept });
      }
      // היסטוריה + טביעות: כל ליד בתוכנית → הליד במערכת
      const fpOf = new Map(fresh.map(([fp, r]) => [`${r.tabName}:${r.row}`, fp]));
      const seenRows: Row[] = [];
      for (const l of plan.leads) {
        const target = diff.target[l.id] ?? l.id;
        const isNew = diff.inserts.some((x: Row) => x.id === l.id);
        const tabs = [...new Set((l.rows as string[]).map((x) => x.split(":")[0]))].join(", ");
        const fps = (l.rows as string[]).map((x) => fpOf.get(x)).filter(Boolean) as string[];
        changes.push({
          table: "activities",
          op: "insert",
          id: "intk-" + d.sha(fps.join("|")),
          values: { id: "intk-" + d.sha(fps.join("|")), lead_id: target, kind: isNew ? "created" : "note", text: `📥 נכנס מהגיליון (לשונית ${tabs})${isNew ? "" : ": פנייה חוזרת, אוחד עם ליד קיים"}`, at, by: INTAKE_BY },
        });
        for (const fp of fps) seenRows.push({ table: "intake_seen", op: "insert", id: fp, values: { fp, tab: fresh.find(([x]) => x === fp)![1].tabName, lead_id: target, at } });
      }
      changes.push(...seenRows);
      const { error } = await d.db.rpc("rever_apply", { p_changes: changes, p_order: INTAKE_ORDER });
      if (error) {
        // RV409 = ריצה אחרת סימנה את אותן שורות בדיוק עכשיו: לא נכתב כלום, הריצה הבאה תדלג עליהן
        if (error.code === "RV409") return await finish(cfg, { ...stats, created: 0, merged: 0, flagged: 0 }, null);
        throw new Error(`rever_apply: ${error.message}`);
      }
      if (stats.assigned) await d.setConfig({ intake_rr: String(rr) });
      d.ping(cfg, ["leads", "activities"]);
      return await finish(cfg, stats, null);
    } catch (e) {
      const msg = e instanceof IntakeError ? e.message : "קליטת הלידים מהגיליון נכשלה. ננסה שוב בעוד כמה דקות";
      if (!(e instanceof IntakeError)) d.log(e);
      await d.setConfig({ intake_error: msg, intake_last_run: d.now().toISOString() }).catch(d.log);
      return { error: msg };
    } finally {
      await d.db.rpc("rever_unlock", { p_key: "gcal-sync" });
    }
  }
  async function finish(cfg: Record<string, string>, stats: Row, err: string | null) {
    if (!err) {
      try {
        await sync(cfg, stats);
      } catch (e) {
        d.log(e); // עדכון מהגיליון שנכשל לא מפיל את הקליטה
        stats.sync = { ...((stats.sync as Row) ?? {}), error: true };
      }
    }
    ctx = null;
    await d.setConfig({ intake_last_run: String(stats.at), intake_last_result: JSON.stringify(stats), intake_error: err, intake_held: stats.held ? String(stats.held) : null });
    return { ok: true, ...stats };
  }

  /** "סמן הכל כנקרא": כל השורות שבגיליון עכשיו נחשבות כנקראו (אחרי הייבוא הגדול). ממשיכים רק משורות חדשות */
  async function markAllRead() {
    if (!(await d.db.rpc("rever_try_lock", { p_key: "gcal-sync", p_seconds: 120 })).data) return { busy: true };
    try {
      const cfg = await d.config();
      if (!cfg.intake_sheet_id) return { error: "עוד לא הוגדר גיליון" };
      const { rows } = await read(cfg);
      const seen = await seenOf([...rows.keys()]);
      const add = [...rows].filter(([fp]) => !seen.has(fp)).map(([fp, r]) => ({ fp, tab: r.tabName, lead_id: null, at: d.now().toISOString() }));
      for (let i = 0; i < add.length; i += 500) {
        const { error } = await d.db.from("intake_seen").upsert(add.slice(i, i + 500), { onConflict: "fp", ignoreDuplicates: true });
        if (error) throw new Error(`intake_seen: ${error.message}`);
      }
      await d.setConfig({ intake_held: null, intake_error: null, intake_marked_at: d.now().toISOString() });
      return { ok: true, marked: add.length, total: rows.size };
    } catch (e) {
      if (e instanceof IntakeError) return { error: e.message };
      throw e;
    } finally {
      await d.db.rpc("rever_unlock", { p_key: "gcal-sync" });
    }
  }

  function status(cfg: Record<string, string>) {
    let last: unknown = null;
    try {
      last = cfg.intake_last_result ? JSON.parse(cfg.intake_last_result) : null;
    } catch {
      /* */
    }
    let assignees: string[] = [];
    try {
      const x = JSON.parse(cfg.intake_assignees || "[]");
      if (Array.isArray(x)) assignees = x.map(String);
    } catch {
      /* */
    }
    return { sheet_id: cfg.intake_sheet_id ?? null, tabs: tabsOf(cfg), dry_run: cfg.intake_dry_run !== "0", last_run: cfg.intake_last_run ?? null, last, error: cfg.intake_error ?? null, held: Number(cfg.intake_held) || 0, max: MAX_INTAKE, auto_assign: cfg.intake_auto_assign === "1", assignees };
  }

  return { run, markAllRead, status, tabsOf };
}

export class IntakeError extends Error {}
