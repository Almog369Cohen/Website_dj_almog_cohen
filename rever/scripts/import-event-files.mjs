#!/usr/bin/env node
/**
 * ייבוא "תיק אירוע" (Google Sheets, הורד כ-xlsx) לכרטיס של הלקוח במערכת.
 *
 *   קלט: תיקייה של קבצי xlsx, שם הקובץ = מזהה הקובץ ב-Drive (<id>.xlsx).
 *   בדיקה בלבד (ברירת מחדל): ספירות בלבד, בלי שמות.
 *     node --import tsx scripts/import-event-files.mjs <dir> [--existing existing.json] [--names names.json] [--past past.txt] [--catalog]
 *   SQL להרצה ב-Supabase (execute_sql), בחלקים:
 *     1. node --import tsx scripts/import-event-files.mjs --export-sql            → שאילתה שמוציאה את מה שכבר במערכת (JSON)
 *     2. שומרים את התוצאה ל-existing.json
 *     3. node --import tsx scripts/import-event-files.mjs <dir> --sql --existing existing.json [--out dir] [--batch 20]
 *   או ישירות: REVER_DB_URL=postgres://... ... <dir> [--apply]
 *
 * קישור ליד ↔ קובץ: מזהה הקובץ בתוך lead.event_file_url (עמודה F בשאלון). קובץ בלי ליד → ליד "נסגר" חדש מהקובץ,
 * עם "⚠️ אולי כפול" מול לידים עם שם דומה. שם הליד מ---names (מזהה → שם הקובץ ב-Drive); בלי = "תיק אירוע <מזהה>" + חריג.
 *
 * תבנית א' (לשוניות: ספקים, הוצאות ותשלומים, גאנט, אולמות, מוזמנים). סדר העמודות משתנה בין קבצים: לפי טקסט הכותרת.
 *   - הוצאות ותשלומים → שורות הכסף בליד (שירות, ספק, מחיר, מקדמה = שולם, שיטה, מועד; פרטים = הערה בשורה).
 *     "נותר" מחושב מחדש (אי-התאמה = חריג). עלות / רווח (אם יש) → עלות (מצב מנהל בלבד; הזוג אף פעם לא רואה).
 *   - ספקים שמופיעים בשורות הכסף → ספקי האירוע (מקושרים לקטלוג לפי השם אם יש).
 *   - גאנט → צ'קליסט ההכנה (בוצע / תאריך יעד / "בעבודה" בהערה).
 *   - מוזמנים → רשימת המוזמנים (אותו ייבוא כמו בפורמט של רבר).
 *   - ספקים = אפשרויות, לא הוזמנו: לא נכנסים לאירוע. עם --catalog: לקטלוג הספקים (בלי כפילויות לפי שם).
 * תבנית ב' (ישנה: לשונית לכל אולם מועמד): מה שממופה בוודאות (מוזמנים) נכנס; השאר "לבדיקה" בדוח. לא מנחשים.
 * --past: רשימת מזהים של קבצים מ"אירועים שהתקיימו". אירוע עם תאריך עבר נמצא ב"📁 עברו" ממילא; בלי תאריך = חריג.
 *
 * תמיד: ממלא רק מה שריק (שום דבר שנערך במערכת לא נדרס), idempotent (הרצה חוזרת = אפס שינויים). חוזים / קבלות: לא כאן.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { readXlsxSheets } from "../src/lib/xlsx.ts";
import { nameTokens } from "../supabase/functions/_shared/leadSheet.ts";
import { inlineSql } from "./import-sheet.mjs";
// קריאת הקובץ והתוכנית: אותו קוד בדיוק כמו בייבוא בשרת (rever-gcal)
import { IMPORT_BY, parseSheets, planImport, driveId, num, nameFromTitle, dateFromTitle } from "../supabase/functions/_shared/eventFiles.ts";
export { IMPORT_BY, planImport, driveId, num, nameFromTitle };

const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const norm = (s) => nameTokens(s).join(" ");
/** קובץ xlsx אחד → מה שנמצא בו (בלי לגעת במערכת) */
export const parseFile = (buf, fileId) => parseSheets(readXlsxSheets(new Uint8Array(buf)), fileId);

/* ───────── מה שכבר במערכת ───────── */
export const EXPORT_SQL = `select json_build_object(
  'leads', (select coalesce(json_agg(t), '[]'::json) from (select id, name, phone, event_file_url, status, event_date, money_items, dup_suspect, dup_ok from leads) t),
  'plans', (select coalesce(json_agg(t), '[]'::json) from (select id, suppliers, checklist, extra_checks, check_meta from event_plans) t),
  'guests', (select coalesce(json_object_agg(lead_id, n), '{}'::json) from (select lead_id, count(*)::int n from guests group by lead_id) t),
  'catalog', (select coalesce(json_agg(t), '[]'::json) from (select id, name, category from suppliers) t),
  'members', (select coalesce(json_agg(t), '[]'::json) from (select id, name from members) t),
  'task_template', (select task_template from settings where id = 'main')
) as existing;`;
export async function loadExisting(db) {
  const r = (await db.query(EXPORT_SQL)).rows[0];
  return normExisting(r.existing ?? r);
}
export function normExisting(x) {
  const j = Array.isArray(x) ? (x[0]?.existing ?? x[0]) : (x?.existing ?? x);
  return { leads: j?.leads ?? [], plans: j?.plans ?? [], guests: j?.guests ?? {}, catalog: j?.catalog ?? [], members: j?.members ?? [], task_template: j?.task_template ?? null };
}

/* ───────── כתיבה ───────── */
const LEAD_COLS = ["id", "name", "phone", "status", "handling_status", "event_type", "source", "event_file_url", "event_date", "dup_suspect", "row_rev", "updated_by", "created_at"];
const GUEST_COLS = [["id", "text"], ["lead_id", "text"], ["name", "text"], ["phone", "text"], ["side", "text"], ["group_name", "text"], ["count", "int"], ["rsvp", "text"], ["table_no", "text"], ["notes", "text"], ["arrived", "int"], ["kids", "int"], ["added_by", "text"], ["created_at", "timestamptz"], ["rev", "int"]];
const DUP_APPEND = `update leads set dup_suspect = (select coalesce(jsonb_agg(x), '[]'::jsonb)::text from (select x from jsonb_array_elements(case when coalesce(dup_suspect, '') ~ '^\\s*\\[' then dup_suspect::jsonb else '[]'::jsonb end) x union all select y from jsonb_array_elements($2::jsonb) y where not exists (select 1 from jsonb_array_elements(case when coalesce(dup_suspect, '') ~ '^\\s*\\[' then dup_suspect::jsonb else '[]'::jsonb end) z where z->>'id' = y->>'id')) q), row_rev = coalesce(row_rev, 0) + 1 where id = $1`;

/** פעולות → שאילתות עם פרמטרים, לפי ליד (כל ליד בחלק אחד) */
export function statementsByLead(ops) {
  const by = new Map();
  const push = (lead, sql, params) => (by.get(lead) ?? by.set(lead, []).get(lead)).push([sql, params]);
  const now = new Date().toISOString();
  for (const l of ops.newLeads)
    push(l.id, `insert into leads (${LEAD_COLS.map((c) => `"${c}"`).join(", ")}) values (${LEAD_COLS.map((_, i) => `$${i + 1}`).join(", ")}) on conflict (id) do nothing`, [l.id, l.name, l.phone, l.status, l.handling_status, l.event_type, l.source, l.event_file_url, l.event_date ?? null, l.dup_suspect?.length ? JSON.stringify(l.dup_suspect) : null, 1, IMPORT_BY, now]);
  for (const id of ops.ensurePlans) push(id, `insert into event_plans (id) values ($1) on conflict (id) do nothing`, [id]);
  for (const m of ops.money) push(m.id, `update leads set money_items = $2, row_rev = coalesce(row_rev, 0) + 1, updated_by = $3 where id = $1 and coalesce(nullif(trim(money_items), '[]'), '') = ''`, [m.id, JSON.stringify(m.items), IMPORT_BY]);
  for (const s of ops.suppliers) push(s.id, `update event_plans set suppliers = $2, row_rev = coalesce(row_rev, 0) + 1, updated_by = $3 where id = $1 and coalesce(nullif(trim(suppliers), '[]'), '') = ''`, [s.id, JSON.stringify(s.suppliers), IMPORT_BY]);
  // משימה מהגאנט. משימת תבנית (שהטריגר של 023 אולי כבר יצר): הייבוא הראשון קובע סטטוס / תאריך יעד (= ידני, לא זז) / הערה / אחראי;
  // הרצה חוזרת לא דורסת (created_by כבר של הייבוא). משימה שנמחקה (tombstone) לא חוזרת
  for (const t of ops.tasks)
    push(
      t.lead_id,
      t.template_id
        ? `insert into tasks (id, title, assignee, due, status, lead_id, notes, created_by, template_id, due_manual, who, row_rev) select $1, $2, $3, $4::date, $5, $6, $7, $8, $9, $4::date is not null, $10, 1 where not exists (select 1 from tombstones where id = 'tasks:' || $1) on conflict (id) do update set status = excluded.status, due = coalesce(excluded.due, tasks.due), due_manual = tasks.due_manual or excluded.due is not null, notes = coalesce(excluded.notes, case when excluded.due is not null and tasks.notes like 'אין תאריך חתונה%' then null else tasks.notes end), assignee = coalesce(excluded.assignee, tasks.assignee), created_by = excluded.created_by, row_rev = coalesce(tasks.row_rev, 0) + 1 where tasks.created_by is distinct from excluded.created_by`
        : `insert into tasks (id, title, assignee, due, status, lead_id, notes, created_by, row_rev) select $1, $2, $3, $4::date, $5, $6, $7, $8, 1 where not exists (select 1 from tombstones where id = 'tasks:' || $1) on conflict (id) do nothing`,
      t.template_id ? [t.id, t.title, t.assignee, t.due, t.status, t.lead_id, t.notes, IMPORT_BY, t.template_id, t.who] : [t.id, t.title, t.assignee, t.due, t.status, t.lead_id, t.notes, IMPORT_BY],
    );
  for (const g of ops.guests) {
    const params = [g.id];
    const rows = g.guests.map((x) => {
      const vals = GUEST_COLS.map(([k, t]) => {
        const v = k === "lead_id" ? g.id : k === "added_by" ? IMPORT_BY : k === "created_at" ? now : k === "rev" ? 0 : x[k] ?? null;
        params.push(v);
        return `$${params.length}::${t}`;
      });
      return `(${vals.join(", ")})`;
    });
    push(g.id, `insert into guests (${GUEST_COLS.map(([k]) => `"${k}"`).join(", ")}) select * from (values ${rows.join(", ")}) v where not exists (select 1 from guests where lead_id = $1) on conflict (id) do nothing`, params);
  }
  for (const n of ops.notes) push(n.lead_id, `insert into activities (id, lead_id, kind, text, at, by) values ($1, $2, 'note', $3, now(), $4) on conflict (id) do nothing`, [n.id, n.lead_id, n.text, IMPORT_BY]);
  for (const f of ops.flags) push(f.id, DUP_APPEND, [f.id, JSON.stringify(f.add)]);
  const cat = ops.catalog.map((c) => [`insert into suppliers (id, category, name, phone, instagram, notes, active) select $1, $2, $3, $4, $5, $6, true where not exists (select 1 from suppliers where lower(trim(name)) = lower(trim($3))) on conflict (id) do nothing`, [c.id, c.category, c.name, c.phone ?? null, c.instagram ?? null, c.notes ?? null]]);
  // לידים חדשים קודם (ספקי האירוע / מוזמנים צריכים את הליד)
  const order = [...by.keys()].sort((a, b) => Number(!ops.newLeads.some((l) => l.id === a)) - Number(!ops.newLeads.some((l) => l.id === b)));
  return { groups: order.map((id) => by.get(id)), catalog: cat };
}

export async function applyEventFiles(db, ops) {
  const { groups, catalog } = statementsByLead(ops);
  await db.query("begin");
  try {
    for (const [sql, p] of catalog) await db.query(sql, p);
    for (const g of groups) for (const [sql, p] of g) await db.query(sql, p);
    await db.query("commit");
  } catch (e) {
    await db.query("rollback");
    throw e;
  }
}
/** --sql: חלקים (כל חלק = כמה לידים, בטרנזקציה). הקטלוג בחלק הראשון */
export function sqlBatches(ops, perBatch = 20) {
  const { groups, catalog } = statementsByLead(ops);
  const out = [];
  const lines = (list) => list.map(([q, p]) => inlineSql(q, p) + ";").join("\n");
  if (catalog.length) out.push(lines(catalog));
  for (let i = 0; i < groups.length; i += perBatch) out.push(lines(groups.slice(i, i + perBatch).flat()));
  return out.map((b, i) => `-- חלק ${i + 1}/${out.length}\nbegin;\n${b}\ncommit;\n`);
}

/** דוח: ספירות בלבד (בלי שמות) */
export function report(r, mode = "dry") {
  const s = r.stats;
  const lines = [
    `קבצים: ${s.files} · מקושרים לליד: ${s.linked} · לידים חדשים מקבצים: ${s.created} · תבנית ישנה (לבדיקה): ${s.templateB}`,
    `ייכתב: ${s.money} שורות כסף, ${s.suppliers} ספקי אירוע, ${s.tasks} משימות מהגאנט (מתוכן ${s.tasksTpl} משימות תבנית), ${s.guests} מוזמנים${s.catalog ? `, ${s.catalog} ספקים לקטלוג` : ""}`,
    `דולג (כבר יש במערכת, לא נדרס): כספים ${s.skipped.money}, ספקים ${s.skipped.suppliers}, גאנט שכבר בצ'קליסט ${s.skipped.checklist}, מוזמנים ${s.skipped.guests}; גאנט של אירוע שעבר (לא יובא) ${s.skipped.pastTasks}`,
    `"אולי כפול" (קובץ בלי ליד מול שם דומה): ${s.suspects} זוגות`,
    `"אירועים שהתקיימו": ${s.past} (בלי תאריך: ${s.pastNoDate})`,
    mode === "apply" ? "נכתב." : mode === "sql" ? "SQL מוכן." : "בדיקה בלבד: שום דבר לא נכתב.",
    `חריגים: ${r.exceptions.length}`,
  ];
  for (const e of r.exceptions.slice(0, 300)) lines.push(`  · ${e.file.slice(0, 10)}…${e.tab ? ` ${e.tab}` : ""}${e.row ? ` שורה ${e.row}` : ""}: ${e.what}`);
  return lines.join("\n");
}

export function readDir(dir) {
  return readdirSync(dir)
    .filter((f) => /\.xlsx$/i.test(f))
    .sort()
    .map((f) => {
      const fileId = basename(f).replace(/\.xlsx$/i, "");
      return { fileId, parsed: parseFile(readFileSync(join(dir, f)), fileId) };
    });
}

/* ───────── --derive-template: תבנית משימות מהגאנטים של כל הקבצים ───────── */
/**
 * לכל שם משימה (מנורמל): בכמה קבצים הופיעה, וחציון (תאריך החתונה − תאריך היעד) בימים.
 * תאריך החתונה: מהליד המקושר (existing), אחרת מהתאריך בשם הקובץ (--names). קובץ בלי תאריך לא נספר.
 * בפלט רק שמות משימות ומספרים: משימה שמופיעה בפחות מ-minFiles קבצים (ברירת מחדל 2) לא נכנסת,
 * וגם לא משימה שיש בה מילה משם של זוג / קובץ, טלפון או מייל (פרטי לקוח).
 */
export function deriveTemplate(files, existing = normExisting({}), opts = {}) {
  const names = opts.names ?? {}, minFiles = opts.minFiles ?? 2;
  const dateByFile = new Map();
  for (const l of existing.leads) {
    const id = driveId(l.event_file_url);
    if (id && l.event_date && !dateByFile.has(id)) dateByFile.set(id, String(l.event_date).slice(0, 10));
  }
  const private_ = new Set();
  for (const t of [...Object.values(names), ...existing.leads.map((l) => l.name)]) for (const w of nameTokens(nameFromTitle(t))) if (w.length >= 2) private_.add(w);
  const day = (d) => Date.parse(String(d).slice(0, 10) + "T00:00:00Z") / 864e5;
  const groups = new Map();
  let withDate = 0, items = 0;
  for (const { fileId, parsed } of files) {
    const wd = dateByFile.get(fileId) ?? dateFromTitle(names[fileId]);
    if (!wd) continue;
    withDate++;
    const seenHere = new Set();
    for (const t of parsed.gantt ?? []) {
      if (!t.due || !t.label) continue;
      const key = norm(t.label);
      if (!key || seenHere.has(key)) continue;
      seenHere.add(key);
      items++;
      const g = groups.get(key) ?? { labels: new Map(), days: [] };
      g.labels.set(t.label, (g.labels.get(t.label) ?? 0) + 1);
      g.days.push(Math.round(day(wd) - day(t.due)));
      groups.set(key, g);
    }
  }
  const median = (a) => {
    const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
    return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
  };
  const personal = (label) => /\d{6,}|@|https?:/.test(label) || nameTokens(label).some((w) => private_.has(w));
  const rows = [...groups.entries()]
    .map(([key, g]) => ({ key, label: [...g.labels.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0], files: g.days.length, days_before: median(g.days) }))
    .filter((r) => r.files >= minFiles && !personal(r.label))
    .sort((a, b) => b.days_before - a.days_before || b.files - a.files);
  const template = rows.map((r) => ({ id: "d_" + sha("tpl:" + r.key).slice(0, 8), label: r.label.slice(0, 200), days_before: Math.max(-365, Math.min(730, r.days_before)), who: "production" }));
  const lines = [
    `תבנית משימות מהגאנטים: ${files.length} קבצים, ${withDate} עם תאריך חתונה, ${items} משימות עם תאריך יעד`,
    `${template.length} משימות שמופיעות ב-${minFiles} קבצים ומעלה:`,
    ...rows.map((r) => `  ${String(r.files).padStart(3)} קבצים · ${String(r.days_before).padStart(4)} ימים לפני · ${r.label}`),
  ];
  return { template, counts: rows.map((r) => ({ label: r.label, files: r.files, days_before: r.days_before })), report: lines.join("\n") };
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
  if (args.includes("--export-sql")) return console.log(EXPORT_SQL);
  const valued = new Set(["--existing", "--names", "--past", "--out", "--batch", "--min-files"].map(opt).filter(Boolean));
  const dir = args.find((a) => !a.startsWith("--") && !valued.has(a));
  if (!dir) {
    console.error("שימוש: node --import tsx scripts/import-event-files.mjs <dir> [--existing existing.json] [--names names.json] [--past past.txt] [--catalog] [--sql [--out dir] [--batch 20] | --apply]\n       ... --export-sql\n       ... <dir> --derive-template [--names names.json] [--existing existing.json] [--min-files 2] > template.json");
    process.exit(2);
  }
  const files = readDir(dir);
  const names = opt("--names") ? JSON.parse(readFileSync(opt("--names"), "utf8")) : {};
  const past = new Set(opt("--past") ? readFileSync(opt("--past"), "utf8").split(/[\s,]+/).filter(Boolean) : []);
  const o = { names, past, catalog: args.includes("--catalog") };
  if (args.includes("--derive-template")) {
    const existing = opt("--existing") ? normExisting(JSON.parse(readFileSync(opt("--existing"), "utf8"))) : normExisting({});
    const d = deriveTemplate(files, existing, { names, minFiles: Number(opt("--min-files")) || 2 });
    console.error(d.report);
    console.log(JSON.stringify(d.template, null, 2)); // מדביקים בהגדרות → תבנית משימות (או שומרים לקובץ עם >)
    return;
  }
  const url = process.env.REVER_DB_URL;
  if (url && !args.includes("--sql")) {
    const { default: pg } = await import("pg");
    const pool = new pg.Pool({ connectionString: url, max: 1 });
    const client = await pool.connect();
    try {
      const r = planImport(files, await loadExisting(client), o);
      if (args.includes("--apply")) await applyEventFiles(client, r.ops);
      console.log(report(r, args.includes("--apply") ? "apply" : "dry"));
    } finally {
      client.release();
      await pool.end();
    }
    return;
  }
  const existing = opt("--existing") ? normExisting(JSON.parse(readFileSync(opt("--existing"), "utf8"))) : (console.error("⚠ בלי --existing: ההשוואה מול מערכת ריקה. כדאי להריץ קודם --export-sql"), normExisting({}));
  const r = planImport(files, existing, o);
  if (!args.includes("--sql")) return console.log(report(r, "dry"));
  const batches = sqlBatches(r.ops, Number(opt("--batch")) || 20);
  const out = opt("--out");
  if (out) {
    mkdirSync(out, { recursive: true });
    batches.forEach((b, i) => writeFileSync(join(out, `event-files-${String(i + 1).padStart(3, "0")}.sql`), b));
    console.error(report(r, "sql") + `\nSQL: ${batches.length} קבצים ב-${out}`);
  } else {
    console.log(batches.join("\n"));
    console.error(report(r, "sql"));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main().catch((e) => (console.error("✗", e.message ?? e), process.exit(1)));
