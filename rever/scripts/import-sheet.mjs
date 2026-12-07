#!/usr/bin/env node
/**
 * ייבוא הגיליון של רבר (xlsx: "טופס שאלון" + "טופס מיידי פייסבוק") ללידים ב-Supabase.
 *
 *   בדיקה בלבד (ברירת מחדל, לא כותב כלום):
 *     REVER_DB_URL=postgres://... node --import tsx scripts/import-sheet.mjs leads.xlsx
 *   כתיבה:
 *     REVER_DB_URL=postgres://... node --import tsx scripts/import-sheet.mjs leads.xlsx --apply
 *
 *   SQL להרצה ב-Supabase (execute_sql, בחלקים של 200), בלי חיבור ישיר:
 *     1. node --import tsx scripts/import-sheet.mjs --export-sql            → שאילתה שמוציאה את הלידים הקיימים כ-JSON
 *     2. שומרים את התוצאה לקובץ existing.json
 *     3. node --import tsx scripts/import-sheet.mjs leads.xlsx --sql --existing existing.json [--out dir]
 *
 * - מזהה יציב: sheet:<hash של 9 ספרות הטלפון + תאריך הפניה הראשון>. הרצה שנייה לא יוצרת כפילויות.
 * - ליד שכבר קיים (לפי המזהה, או אותו טלפון + שם מתאים): רק שדות ריקים מתמלאים. שדה שנערך במערכת לא נדרס אף פעם.
 * - חתונה = כמה אנשי קשר (כלה, חתן, הורים). אותו טלפון מאוחד רק אם השמות מתאימים ואין תאריך חתונה סותר;
 *   אחרת: שני לידים שמסומנים "⚠️ אולי כפול". טלפונים שונים עם שם דומה: מסומנים, לא מאוחדים.
 *   מה שסומן "חתונות שונות" במערכת לא מסומן שוב; ליד שאוחד במערכת לא נוצר מחדש.
 * - איזורים / סוג לוקיישן: פיצול לפי הרשימה הידועה (יש פסיקים בתוך הערכים), לא לפי פסיק.
 * - בלי כסף. בלי שליחת הודעות.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { readXlsxSheets } from "../src/lib/xlsx.ts";

// הכללים (כותרות, ניקוי, איחוד, מזהה יציב, "אולי כפול", השוואה מול הקיימים): גרסה אחת, משותפת לקליטה האוטומטית
export { IMPORT_BY, COLS, planLeads, parseTabs } from "../supabase/functions/_shared/leadIntake.ts";
import { IMPORT_BY, COLS, planLeads, parseTabs, diffLeads, toDb, createdAt } from "../supabase/functions/_shared/leadIntake.ts";

/** קריאת הקובץ: שורות מכל לשונית, עם מפתחות שדה. כותרת לא מוכרת = חריג (לא נבלעת בשקט) */
export const parseBook = (buf) => parseTabs(readXlsxSheets(new Uint8Array(buf)));
const empty = (v) => v === undefined || v === null || String(v).trim() === "";

/** השאילתה שמוציאה את הלידים הקיימים (למצב --sql, דרך execute_sql) */
export const EXPORT_SQL = `select coalesce(json_agg(t), '[]'::json) as leads from (select id, phone, name, dup_suspect, dup_ok, ${COLS.filter((c) => !["phone", "name"].includes(c)).map((c) => `"${c}"`).join(", ")} from leads) t;`;

/**
 * השוואה מול מה שכבר במערכת. db.query(sql, params) → {rows} (pg Pool או pglite), או existing = מערך לידים (מצב --sql).
 * מחזיר: חדשים, שדות ריקים שיתמלאו בקיימים, וסימוני "אולי כפול" לקיימים.
 */
export async function diffWithDb(db, plan, existingRows) {
  const existing = existingRows ?? (await db.query(`select id, phone, name, dup_suspect, dup_ok, ${COLS.filter((c) => !["phone", "name"].includes(c)).map((c) => `"${c}"`).join(", ")} from leads`)).rows;
  return diffLeads(plan, existing);
}

const insertCols = ["id", ...COLS, "dup_suspect", "row_rev", "updated_by", "created_at"];
const insertVals = (l) => [l.id, ...COLS.map((c) => toDb(c, l[c]) ?? (c === "phone" ? "" : null)), l.dup_suspect?.length ? JSON.stringify(l.dup_suspect) : null, 1, IMPORT_BY, createdAt(l.inquiry_at) ?? new Date().toISOString()];
const histText = (l) => ("שינויים בגיליון (הערך הקודם):\n" + l.history.join("\n")).slice(0, 4000);

/**
 * כל הכתיבות כשאילתות עם פרמטרים: חדשים = insert (+ "נקלט מהגיליון" והיסטוריית השינויים); קיימים = רק שדות ריקים;
 * "אולי כפול" לקיימים = הוספה לרשימה (בלי כפילויות). idempotent: אפשר להריץ שוב
 */
export function importStatements(diff) {
  const out = [];
  for (const l of diff.inserts) {
    out.push([`insert into leads (${insertCols.map((c) => `"${c}"`).join(", ")}) values (${insertCols.map((_, i) => `$${i + 1}`).join(", ")}) on conflict (id) do nothing`, insertVals(l)]);
    out.push([`insert into activities (id, lead_id, kind, text, at, by) values ($1, $2, 'created', $3, now(), $4) on conflict (id) do nothing`, ["imp-" + l.id.slice(6), l.id, "נקלט מהגיליון של רבר", IMPORT_BY]]);
    if (l.history?.length) out.push([`insert into activities (id, lead_id, kind, text, at, by) values ($1, $2, 'note', $3, now(), $4) on conflict (id) do nothing`, ["imph-" + l.id.slice(6), l.id, histText(l), IMPORT_BY]]);
  }
  for (const f of diff.fills) {
    const cols = Object.keys(f.set).filter((c) => COLS.includes(c));
    if (!cols.length) continue;
    // רק אם עדיין ריק (מישהו אולי מילא בינתיים)
    const sets = cols.map((c, i) => `"${c}" = case when coalesce("${c}"::text, '') = '' then $${i + 2} else "${c}" end`).join(", ");
    out.push([`update leads set ${sets}, row_rev = coalesce(row_rev, 0) + 1, updated_by = $${cols.length + 2} where id = $1`, [f.id, ...cols.map((c) => f.set[c]), IMPORT_BY]]);
  }
  for (const g of diff.flags) {
    // הוספה לרשימה הקיימת, רק מזהים שעוד לא בה
    out.push([
      `update leads set dup_suspect = (select coalesce(jsonb_agg(x), '[]'::jsonb)::text from (select x from jsonb_array_elements(case when coalesce(dup_suspect, '') ~ '^\\s*\\[' then dup_suspect::jsonb else '[]'::jsonb end) x union all select y from jsonb_array_elements($2::jsonb) y where not exists (select 1 from jsonb_array_elements(case when coalesce(dup_suspect, '') ~ '^\\s*\\[' then dup_suspect::jsonb else '[]'::jsonb end) z where z->>'id' = y->>'id')) q), row_rev = coalesce(row_rev, 0) + 1 where id = $1`,
      [g.id, JSON.stringify(g.add)],
    ]);
  }
  return out;
}

/** כתיבה: טרנזקציה אחת */
export async function applyImport(db, diff) {
  await db.query("begin");
  try {
    for (const [sql, params] of importStatements(diff)) await db.query(sql, params);
    await db.query("commit");
  } catch (e) {
    await db.query("rollback");
    throw e;
  }
  return { inserted: diff.inserts.length, filled: diff.fills.length, flagged: diff.flags.length };
}

/** ערך כ-SQL literal (בלי פרמטרים, להרצה ב-execute_sql) */
const lit = (v) => (v === null || v === undefined ? "null" : typeof v === "number" ? String(v) : "'" + String(v).replace(/'/g, "''") + "'");
export function inlineSql(sql, params) {
  return sql.replace(/\$(\d+)(?!\d)/g, (_, i) => lit(params[Number(i) - 1]));
}
/** --sql: אותן כתיבות כמו applyImport, בחלקים של 200 לידים (כל חלק בטרנזקציה) */
export function sqlBatches(diff, size = 200) {
  const groups = [];
  const take = (part) => importStatements(part).map(([q, p]) => inlineSql(q, p) + ";");
  for (let i = 0; i < diff.inserts.length; i += size) groups.push(take({ inserts: diff.inserts.slice(i, i + size), fills: [], flags: [] }));
  for (let i = 0; i < diff.fills.length; i += size) groups.push(take({ inserts: [], fills: diff.fills.slice(i, i + size), flags: [] }));
  for (let i = 0; i < diff.flags.length; i += size) groups.push(take({ inserts: [], fills: [], flags: diff.flags.slice(i, i + size) }));
  return groups.map((g, i) => `-- חלק ${i + 1}/${groups.length}\nbegin;\n${g.join("\n")}\ncommit;\n`);
}

/** דוח קצר בעברית (בלי שמות) */
export function report(plan, diff, applied) {
  const s = plan.stats;
  const lines = [
    `לשוניות: ${s.tabs.map((t) => `${t.name} (${t.rows} שורות)`).join(", ")}`,
    `שורות: ${s.rows} → לידים: ${s.leads}`,
    `איחוד בטוח (אותו טלפון + שם מתאים): ${s.merged} שורות`,
    `"אולי כפול" בקובץ (לא אוחדו, לבדיקה במערכת): ${s.suspects} זוגות`,
  ];
  if (diff) lines.push(`במערכת: ${diff.inserts.length} חדשים, ${diff.fills.length} קיימים שיקבלו שדות ריקים, ${diff.same} בלי שינוי, ${diff.suspects} זוגות "אולי כפול" חדשים`);
  if (applied) lines.push(`נכתב: ${applied.inserted} חדשים, ${applied.filled} עודכנו (רק שדות ריקים), ${applied.flagged} קיימים סומנו "אולי כפול"`);
  else if (!diff?.sql) lines.push("בדיקה בלבד: שום דבר לא נכתב. להרצה אמיתית: --apply");
  lines.push(`חריגים: ${plan.exceptions.length}`);
  for (const e of plan.exceptions.slice(0, 200)) lines.push(`  · ${e.tab} שורה ${e.row}: ${e.what}`);
  if (plan.exceptions.length > 200) lines.push(`  … ועוד ${plan.exceptions.length - 200}`);
  return lines.join("\n");
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (k) => {
    const i = args.indexOf(k);
    return i >= 0 ? args[i + 1] : undefined;
  };
  if (args.includes("--export-sql")) return console.log(EXPORT_SQL);
  const valued = new Set([opt("--existing"), opt("--out")].filter(Boolean));
  const file = args.find((a) => !a.startsWith("--") && !valued.has(a));
  const apply = args.includes("--apply");
  if (!file) {
    console.error("שימוש: node --import tsx scripts/import-sheet.mjs <file.xlsx> [--apply]   (REVER_DB_URL לבדיקה מול המערכת)\n       ... <file.xlsx> --sql --existing existing.json [--out dir]   (SQL להרצה ב-Supabase)\n       ... --export-sql   (השאילתה שמוציאה את הלידים הקיימים)");
    process.exit(2);
  }
  const parsed = parseBook(readFileSync(file));
  if (args.includes("--sql")) {
    const exFile = opt("--existing");
    let existing = [];
    if (exFile) {
      const j = JSON.parse(readFileSync(exFile, "utf8"));
      existing = Array.isArray(j) ? (j[0]?.leads ?? j) : (j.leads ?? []);
      if (!Array.isArray(existing)) throw new Error("existing.json: מצפה למערך לידים (התוצאה של --export-sql)");
    } else console.error("⚠ בלי --existing: ההשוואה היא מול מערכת ריקה. כדאי להריץ קודם --export-sql");
    const plan = planLeads(parsed, []);
    const diff = await diffWithDb(null, plan, existing);
    const batches = sqlBatches(diff);
    const out = opt("--out");
    if (out) {
      mkdirSync(out, { recursive: true });
      batches.forEach((b, i) => writeFileSync(`${out}/import-${String(i + 1).padStart(3, "0")}.sql`, b));
      console.error(report(plan, { ...diff, sql: true }) + `\nSQL: ${batches.length} קבצים ב-${out}`);
    } else {
      console.log(batches.join("\n"));
      console.error(report(plan, { ...diff, sql: true }));
    }
    return;
  }
  const url = process.env.REVER_DB_URL;
  if (!url) {
    const plan = planLeads(parsed, []);
    console.log(report(plan));
    if (apply) console.error("✗ אין REVER_DB_URL: לא נכתב כלום");
    return;
  }
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  const client = await pool.connect();
  try {
    const { rows: members } = await client.query("select id, name from members");
    const plan = planLeads(parsed, members);
    const diff = await diffWithDb(client, plan);
    const applied = apply ? await applyImport(client, diff) : undefined;
    console.log(report(plan, diff, applied));
  } finally {
    client.release();
    await pool.end();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main().catch((e) => (console.error("✗", e.message ?? e), process.exit(1)));
