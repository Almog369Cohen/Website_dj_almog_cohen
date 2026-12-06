#!/usr/bin/env node
/**
 * ייבוא הגיליון של רבר (xlsx: "טופס שאלון" + "טופס מיידי פייסבוק") ללידים ב-Supabase.
 *
 *   בדיקה בלבד (ברירת מחדל, לא כותב כלום):
 *     REVER_DB_URL=postgres://... node --import tsx scripts/import-sheet.mjs leads.xlsx
 *   כתיבה:
 *     REVER_DB_URL=postgres://... node --import tsx scripts/import-sheet.mjs leads.xlsx --apply
 *
 * - מזהה יציב: sheet:<hash של 9 ספרות הטלפון + תאריך הפניה הראשון>. הרצה שנייה לא יוצרת כפילויות.
 * - ליד שכבר קיים (לפי המזהה או לפי 9 הספרות האחרונות של הטלפון): רק שדות ריקים מתמלאים.
 *   שדה שנערך במערכת לא נדרס אף פעם.
 * - אותו טלפון בכמה שורות / בשתי הלשוניות = ליד אחד.
 * - איזורים / סוג לוקיישן: פיצול לפי הרשימה הידועה (יש פסיקים בתוך הערכים), לא לפי פסיק.
 * - בלי כסף. בלי שליחת הודעות.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { readXlsxSheets } from "../src/lib/xlsx.ts";
import {
  FB_FIELDS, LOCATION_TYPES, REGIONS, SHEET_FIELDS, DEFAULT_LEAD_STATUSES,
  normHeader, parseDay, parseInquiry, phoneKey, splitKnown, statusFromHandling,
} from "../src/lib/leadSheet.ts";

export const IMPORT_BY = "ייבוא מהגיליון";
/** עמודות שהסקריפט כותב (רשימה סגורה: שם עמודה לא מגיע מהקובץ) */
export const COLS = [...new Set([...SHEET_FIELDS.map((f) => f.key), ...FB_FIELDS.map((f) => f.key), "status", "event_type"])];
const LONG = new Set(["call_notes", "notes", "liked_locations", "attractions", "khalif_notes"]);
const MULTI = { regions: REGIONS, location_types: LOCATION_TYPES };

/** השוואת כותרות: בלי רווחים, שורות חדשות, סימני פיסוק וגרשיים */
const hkey = (h) => normHeader(h).replace(/[\s"'״׳?!.:()\-–_]/g, "");
const Q_HEADERS = new Map(SHEET_FIELDS.map((f) => [hkey(f.label), f.key]));
const FB_HEADERS = new Map([
  ["שם", "name"], ["שםהזוג", "name"], ["טלפון", "phone"], ["מייל", "email"], ["אימייל", "email"],
  ["תאריך", "inquiry_at"], ["תאריךפניה", "inquiry_at"], ["סטאטוס", "fb_status"], ["סטטוס", "fb_status"],
  ["שאלון", "questionnaire_status"], ["הערותכליף", "khalif_notes"],
].map(([k, v]) => [hkey(k), v]));

/** קריאת הקובץ: שורות מכל לשונית, עם מפתחות שדה. כותרת לא מוכרת = חריג (לא נבלעת בשקט) */
export function parseBook(buf) {
  const out = { rows: [], tabs: [], exceptions: [] };
  for (const sheet of readXlsxSheets(new Uint8Array(buf))) {
    const [head = [], ...body] = sheet.rows;
    const keys = head.map((h) => hkey(h));
    const qHits = keys.filter((k) => Q_HEADERS.has(k)).length;
    const fbHits = keys.filter((k) => FB_HEADERS.has(k)).length;
    const isFb = /פייסבוק|facebook/i.test(sheet.name) || (fbHits > qHits && !/שאלון/.test(sheet.name));
    const map = isFb ? FB_HEADERS : Q_HEADERS;
    if (!head.length || (isFb ? fbHits : qHits) < 3) {
      out.exceptions.push({ tab: sheet.name, row: 1, what: "לשונית לא מזוהה (דילגתי)" });
      continue;
    }
    const tab = isFb ? "fb" : "q";
    out.tabs.push({ name: sheet.name, kind: tab, rows: 0 });
    head.forEach((h, i) => {
      if (normHeader(h) && !map.has(keys[i])) out.exceptions.push({ tab: sheet.name, row: 1, what: `עמודה לא מוכרת: "${normHeader(h)}" (לא יובאה)` });
    });
    body.forEach((cells, i) => {
      if (!cells.some((c) => String(c ?? "").trim())) return; // שורה ריקה
      const data = {};
      cells.forEach((c, j) => {
        const k = map.get(keys[j]);
        const v = String(c ?? "").trim();
        if (k && v && !data[k]) data[k] = v;
      });
      out.tabs[out.tabs.length - 1].rows++;
      out.rows.push({ tab, tabName: sheet.name, row: i + 2, data });
    });
  }
  return out;
}

const empty = (v) => v === undefined || v === null || String(v).trim() === "";
const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);

/**
 * מהשורות ללידים: איחוד לפי טלפון, ניקוי ערכים, חריגים.
 * members: [{id, name}] (בטיפול של = שם → מזהה עובד)
 */
export function planLeads(parsed, members = []) {
  const exceptions = [...parsed.exceptions];
  const ex = (r, what) => exceptions.push({ tab: r.tabName, row: r.row, what });
  const memberOf = (name) => {
    const n = String(name).trim();
    return members.find((m) => m.name === n) ?? members.find((m) => String(m.name).split(" ")[0] === n.split(" ")[0]);
  };
  const clean = [];
  for (const r of parsed.rows) {
    const d = { ...r.data };
    const x = {};
    const inq = d.inquiry_at ? parseInquiry(d.inquiry_at) : null;
    if (d.inquiry_at && !inq) ex(r, `תאריך פניה לא מזוהה: "${d.inquiry_at}" (נשמר כמו שהוא)`);
    x.inquiry_at = inq ?? d.inquiry_at ?? "";
    x.name = d.name ?? "";
    x.phone = d.phone ?? "";
    if (!x.name) ex(r, "בלי שם");
    if (phoneKey(x.phone).length < 9) ex(r, x.phone ? `טלפון קצר: "${x.phone}"` : "בלי טלפון");
    for (const k of ["email", "call_notes", "event_file_url", "preferred_date", "guests_text", "guest_list_status", "liked_locations", "attractions", "notes", "venue_closed", "venue", "venue_min", "fb_status", "questionnaire_status", "khalif_notes"]) {
      if (!empty(d[k])) x[k] = d[k];
    }
    if (d.handling_status) {
      x.handling_status = d.handling_status;
      if (!DEFAULT_LEAD_STATUSES.includes(d.handling_status)) ex(r, `סטאטוס טיפול שלא ברשימה: "${d.handling_status}" (נשמר, אפשר להוסיף בהגדרות)`);
    }
    if (d.assigned_to) {
      const m = memberOf(d.assigned_to);
      if (m) x.assigned_to = m.id;
      else ex(r, `בטיפול של "${d.assigned_to}": אין עובד בשם הזה (לא שויך)`);
    }
    for (const [k, known] of Object.entries(MULTI)) {
      if (!d[k]) continue;
      const { values, unknown } = splitKnown(d[k], known);
      if (unknown.length) ex(r, `${k === "regions" ? "איזור" : "סוג לוקיישן"} לא מוכר: ${unknown.map((u) => `"${u}"`).join(", ")} (נשמר)`);
      x[k] = [...values, ...unknown];
    }
    if (d.event_date) {
      const day = parseDay(d.event_date);
      if (day) x.event_date = day;
      else {
        ex(r, `תאריך חתונה לא מזוהה: "${d.event_date}" (נשמר בתאריך המועדף)`);
        if (!x.preferred_date) x.preferred_date = d.event_date;
      }
    }
    clean.push({ r, x });
  }

  // איחוד: אותם 9 ספרות טלפון = ליד אחד. קודם "טופס שאלון", לפי תאריך הפניה
  const groups = new Map();
  const order = (a, b) => (a.r.tab === b.r.tab ? 0 : a.r.tab === "q" ? -1 : 1) || String(a.x.inquiry_at).localeCompare(String(b.x.inquiry_at)) || a.r.row - b.r.row;
  for (const c of [...clean].sort(order)) {
    const pk = phoneKey(c.x.phone);
    const key = pk.length >= 9 ? "p:" + pk : "n:" + c.x.name + "|" + c.x.inquiry_at + "|" + c.r.tab + c.r.row;
    (groups.get(key) ?? groups.set(key, []).get(key)).push(c);
  }
  const leads = [];
  let merged = 0;
  for (const [key, list] of groups) {
    const lead = { phone_key: key.startsWith("p:") ? key.slice(2) : "" };
    const tabs = new Set(list.map((c) => c.r.tab));
    for (const { r, x } of list) {
      for (const [k, v] of Object.entries(x)) {
        if (empty(v) || (Array.isArray(v) && !v.length)) continue;
        const cur = lead[k];
        if (empty(cur) || (Array.isArray(cur) && !cur.length)) lead[k] = v;
        else if (Array.isArray(cur)) lead[k] = [...new Set([...cur, ...v])];
        else if (String(cur) === String(v)) continue;
        else if (LONG.has(k)) lead[k] = `${cur}\n---\n${v}`; // שתי שורות עם הערות: שתיהן נשמרות
        else if (k === "inquiry_at") continue; // הראשון קובע
        else ex(r, `טלפון כפול עם ערך אחר ב"${labelOf(k)}": "${v}" (נשאר "${cur}")`);
      }
    }
    if (list.length > 1) merged += list.length - 1;
    lead.source = tabs.has("q") ? "שאלון" : "פייסבוק";
    lead.event_type = "חתונה";
    lead.status = statusFromHandling(lead.handling_status);
    lead.name = lead.name || "ללא שם";
    lead.phone = lead.phone || "";
    const firstInq = list.map((c) => c.x.inquiry_at).filter(Boolean).sort()[0] ?? "";
    lead.inquiry_at = firstInq || lead.inquiry_at || "";
    lead.id = "sheet:" + sha((lead.phone_key || "noph:" + lead.name) + "|" + firstInq);
    lead.rows = list.map((c) => `${c.r.tabName}:${c.r.row}`);
    leads.push(lead);
  }
  const dupPhones = [...groups.values()].filter((l) => l.length > 1).length;
  return { leads, exceptions, stats: { rows: parsed.rows.length, leads: leads.length, merged, dupPhones, tabs: parsed.tabs } };
}

const labelOf = (k) => [...SHEET_FIELDS, ...FB_FIELDS].find((f) => f.key === k)?.label ?? k;
const toDb = (k, v) => (Array.isArray(v) ? (v.length ? JSON.stringify(v) : null) : empty(v) ? null : String(v));
/** "YYYY-MM-DD HH:MM" (שעון ישראל) → timestamptz */
function createdAt(inq) {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(inq)) return null;
  const asUtc = new Date(inq.replace(" ", "T") + ":00Z");
  const off = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Jerusalem", timeZoneName: "shortOffset" }).formatToParts(asUtc).find((p) => p.type === "timeZoneName")?.value ?? "GMT+2";
  const h = Number(off.replace("GMT", "") || 0); // ישראל: +2 בחורף, +3 בקיץ
  return new Date(+asUtc - h * 3600000).toISOString();
}

/**
 * השוואה מול מה שכבר במערכת. db.query(sql, params) → {rows} (pg Pool או pglite).
 * מחזיר מה ייכתב: חדשים, ושדות ריקים שיתמלאו בקיימים.
 */
export async function diffWithDb(db, plan) {
  const { rows: existing } = await db.query(`select id, phone, ${COLS.filter((c) => c !== "phone").map((c) => `"${c}"`).join(", ")} from leads`);
  const byId = new Map(existing.map((e) => [e.id, e]));
  const byPhone = new Map();
  for (const e of existing) {
    const pk = phoneKey(e.phone);
    if (pk.length >= 9 && !byPhone.has(pk)) byPhone.set(pk, e);
  }
  const inserts = [], fills = [];
  let same = 0;
  for (const l of plan.leads) {
    const e = byId.get(l.id) ?? (l.phone_key ? byPhone.get(l.phone_key) : undefined);
    if (!e) {
      inserts.push(l);
      continue;
    }
    const set = {};
    for (const c of COLS) {
      if (c === "status" || c === "event_type" || c === "source") continue; // לא משנים לוגיקה של ליד קיים
      const v = toDb(c, l[c]);
      const cur = e[c] instanceof Date ? e[c].toISOString() : e[c];
      if (v !== null && empty(cur)) set[c] = v;
    }
    if (Object.keys(set).length) fills.push({ id: e.id, name: e.name ?? l.name, set });
    else same++;
  }
  return { inserts, fills, same };
}

/** כתיבה: טרנזקציה אחת. חדשים = insert (+ "נקלט מהגיליון" בהיסטוריה); קיימים = רק שדות ריקים */
export async function applyImport(db, diff) {
  await db.query("begin");
  try {
    for (const l of diff.inserts) {
      const cols = ["id", ...COLS, "row_rev", "updated_by", "created_at"];
      const vals = [l.id, ...COLS.map((c) => toDb(c, l[c]) ?? (c === "phone" ? "" : null)), 1, IMPORT_BY, createdAt(l.inquiry_at) ?? new Date().toISOString()];
      await db.query(`insert into leads (${cols.map((c) => `"${c}"`).join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")}) on conflict (id) do nothing`, vals);
      await db.query(`insert into activities (id, lead_id, kind, text, at, by) values ($1, $2, 'created', $3, now(), $4) on conflict (id) do nothing`, ["imp-" + l.id.slice(6), l.id, "נקלט מהגיליון של רבר", IMPORT_BY]);
    }
    for (const f of diff.fills) {
      const cols = Object.keys(f.set).filter((c) => COLS.includes(c));
      if (!cols.length) continue;
      // רק אם עדיין ריק (מישהו אולי מילא בינתיים)
      const sets = cols.map((c, i) => `"${c}" = case when coalesce("${c}"::text, '') = '' then $${i + 2} else "${c}" end`).join(", ");
      await db.query(`update leads set ${sets}, row_rev = coalesce(row_rev, 0) + 1, updated_by = $${cols.length + 2} where id = $1`, [f.id, ...cols.map((c) => f.set[c]), IMPORT_BY]);
    }
    await db.query("commit");
  } catch (e) {
    await db.query("rollback");
    throw e;
  }
  return { inserted: diff.inserts.length, filled: diff.fills.length };
}

/** דוח קצר בעברית */
export function report(plan, diff, applied) {
  const s = plan.stats;
  const lines = [
    `לשוניות: ${s.tabs.map((t) => `${t.name} (${t.rows} שורות)`).join(", ")}`,
    `שורות: ${s.rows} → לידים: ${s.leads} (אוחדו ${s.merged} שורות של ${s.dupPhones} טלפונים כפולים)`,
  ];
  if (diff) lines.push(`במערכת: ${diff.inserts.length} חדשים, ${diff.fills.length} קיימים שיקבלו שדות ריקים, ${diff.same} בלי שינוי`);
  if (applied) lines.push(`נכתב: ${applied.inserted} חדשים, ${applied.filled} עודכנו (רק שדות ריקים)`);
  else lines.push("בדיקה בלבד: שום דבר לא נכתב. להרצה אמיתית: --apply");
  lines.push(`חריגים: ${plan.exceptions.length}`);
  for (const e of plan.exceptions.slice(0, 200)) lines.push(`  · ${e.tab} שורה ${e.row}: ${e.what}`);
  if (plan.exceptions.length > 200) lines.push(`  … ועוד ${plan.exceptions.length - 200}`);
  return lines.join("\n");
}

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith("--"));
  const apply = args.includes("--apply");
  if (!file) {
    console.error("שימוש: node --import tsx scripts/import-sheet.mjs <file.xlsx> [--apply]   (REVER_DB_URL לבדיקה מול המערכת)");
    process.exit(2);
  }
  const parsed = parseBook(readFileSync(file));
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
