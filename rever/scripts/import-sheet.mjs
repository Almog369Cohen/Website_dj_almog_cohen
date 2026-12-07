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
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { readXlsxSheets } from "../src/lib/xlsx.ts";
import {
  FB_FIELDS, LOCATION_TYPES, REGIONS, SHEET_FIELDS, DEFAULT_LEAD_STATUSES, QUESTIONNAIRE,
  normHeader, parseDay, parseInquiry, phoneKey, splitKnown, statusFromHandling,
  dupList, okList, namesCompatible, maybeSameWedding, datesConflict, nameTokens,
} from "../supabase/functions/_shared/leadSheet.ts"; // ישירות מהקוד המשותף (export * ב-src/lib לא עובד ב-ESM של node)

export const IMPORT_BY = "ייבוא מהגיליון";
/** עמודות שהסקריפט כותב (רשימה סגורה: שם עמודה לא מגיע מהקובץ) */
export const COLS = [...new Set([...SHEET_FIELDS.map((f) => f.key), ...FB_FIELDS.map((f) => f.key), "status", "event_type", "contacts"])];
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

const isUrl = (v) => /^https?:\/\/\S+$/i.test(String(v ?? "").trim());
const FILE_LABEL = "לינק לתיק אירוע";

/**
 * מהשורות ללידים.
 * members: [{id, name}] (בטיפול של = שם → מזהה עובד)
 *
 * איחוד: אותו טלפון + שמות מתאימים (אחד ריק / אחד בתוך השני / שם פרטי משותף) + בלי תאריך חתונה סותר = ליד אחד.
 *   השורה המאוחרת קובעת בכל שדה; הערך הקודם נשמר בהיסטוריה של הליד. שם נוסף → אנשי קשר. הערות: כולן נשמרות.
 * אחרת: לידים נפרדים שמסומנים "אולי כפול" (dup_suspect). טלפונים שונים עם שם דומה: מסומנים, לא מאוחדים.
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
    // עמודה F לפי סוג הערך בפועל: בשאלון "לינק לתיק אירוע", בפייסבוק "שאלון"
    if (r.tab === "q" && !empty(d.event_file_url) && !isUrl(d.event_file_url)) {
      const t = String(d.event_file_url).trim();
      delete d.event_file_url;
      let where = "בהערות";
      if (DEFAULT_LEAD_STATUSES.includes(t) && empty(d.handling_status)) (d.handling_status = t), (where = "בסטאטוס טיפול");
      else if (QUESTIONNAIRE.includes(t) && empty(d.questionnaire_status)) (d.questionnaire_status = t), (where = "בשאלון");
      else d.notes = empty(d.notes) ? `${FILE_LABEL}: ${t}` : `${d.notes}\n${FILE_LABEL}: ${t}`;
      ex(r, `"${FILE_LABEL}" עם טקסט ולא קישור (נשמר ${where})`);
    }
    if (r.tab === "fb" && isUrl(d.questionnaire_status)) {
      if (empty(d.event_file_url)) d.event_file_url = String(d.questionnaire_status).trim();
      ex(r, `"שאלון" עם קישור: נשמר ב"${FILE_LABEL}"`);
      delete d.questionnaire_status;
    }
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

  // לפי הזמן: תאריך הפניה, ואז "טופס שאלון" לפני פייסבוק, ואז מספר השורה
  const order = (a, b) => String(a.x.inquiry_at).localeCompare(String(b.x.inquiry_at)) || (a.r.tab === b.r.tab ? 0 : a.r.tab === "q" ? -1 : 1) || a.r.row - b.r.row;
  /** אשכולות: לכל טלפון, שורות עם שם מתאים ובלי תאריך סותר */
  const clusters = [];
  const byPhone = new Map();
  for (const c of [...clean].sort(order)) {
    const pk = phoneKey(c.x.phone);
    if (pk.length < 9) {
      clusters.push({ pk: "", list: [c] });
      continue;
    }
    const mine = byPhone.get(pk) ?? byPhone.set(pk, []).get(pk);
    const hit = mine.find((cl) => cl.list.some((o) => namesCompatible(o.x.name, c.x.name)) && !cl.list.some((o) => datesConflict(o.x.event_date, c.x.event_date)));
    if (hit) hit.list.push(c);
    else {
      const cl = { pk, list: [c] };
      mine.push(cl);
      clusters.push(cl);
    }
  }

  const leads = [];
  let merged = 0;
  for (const cl of clusters) {
    const { list, pk } = cl;
    const lead = { phone_key: pk };
    const history = [];
    const names = [];
    for (const { r, x } of list) {
      if (x.name && !names.includes(x.name)) names.push(x.name);
      for (const [k, v] of Object.entries(x)) {
        if (k === "name") continue;
        if (empty(v) || (Array.isArray(v) && !v.length)) continue;
        const cur = lead[k];
        if (empty(cur) || (Array.isArray(cur) && !cur.length)) lead[k] = v;
        else if (Array.isArray(cur)) lead[k] = [...new Set([...cur, ...v])];
        else if (String(cur) === String(v)) continue;
        else if (LONG.has(k)) lead[k] = `${cur}\n---\n${v}`; // שתי שורות עם הערות: שתיהן נשמרות
        else if (k === "inquiry_at") continue; // הראשון קובע
        else {
          history.push(`${labelOf(k)}: "${cur}" → "${v}" (${r.tabName} שורה ${r.row})`); // המאוחר קובע, הקודם נשמר בהיסטוריה
          lead[k] = v;
        }
      }
    }
    if (list.length > 1) merged += list.length - 1;
    // השם הראשי: המלא ביותר (הכי הרבה מילים; בתיקו הראשון); שאר השמות → אנשי קשר (עם הטלפון)
    const main = [...names].sort((a, b) => nameTokens(b).length - nameTokens(a).length || names.indexOf(a) - names.indexOf(b))[0] ?? "";
    lead.name = main || "ללא שם";
    lead.phone = list.map((c) => c.x.phone).filter(Boolean).at(-1) ?? "";
    const others = names.filter((n) => n !== main);
    if (others.length) lead.contacts = JSON.stringify(others.map((n, i) => ({ id: "imp" + sha(n + "|" + i).slice(0, 8), name: n.slice(0, 80), ...(lead.phone ? { phone: lead.phone } : {}) })));
    const tabs = new Set(list.map((c) => c.r.tab));
    lead.source = tabs.has("q") ? "שאלון" : "פייסבוק";
    lead.event_type = "חתונה";
    lead.status = statusFromHandling(lead.handling_status);
    const firstInq = list.map((c) => c.x.inquiry_at).filter(Boolean).sort()[0] ?? "";
    lead.inquiry_at = firstInq || lead.inquiry_at || "";
    lead.rows = list.map((c) => `${c.r.tabName}:${c.r.row}`);
    lead.history = history;
    cl.firstInq = firstInq;
    cl.lead = lead;
    leads.push(lead);
  }
  // מזהים: האשכול הראשון של כל טלפון = המזהה הקודם (הרצות קודמות), השאר עם השם
  for (const cl of clusters) {
    const l = cl.lead;
    const first = !cl.pk || byPhone.get(cl.pk)[0] === cl;
    l.id = "sheet:" + sha((cl.pk || "noph:" + l.name) + "|" + cl.firstInq + (first ? "" : "|" + l.name));
  }
  // "אולי כפול": אותו טלפון בשני אשכולות; טלפונים שונים עם שם דומה
  const pairs = [];
  const pair = (a, b, reason) => pairs.push({ a: a.id, b: b.id, reason });
  for (const list of byPhone.values()) {
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const A = list[i].lead, B = list[j].lead;
        pair(A, B, datesConflict(A.event_date, B.event_date) && namesCompatible(A.name, B.name) ? "אותו טלפון, תאריך חתונה אחר" : "אותו טלפון, שם אחר");
      }
  }
  for (const [a, b] of similarPairs(leads)) pair(a, b, "שם דומה, טלפון אחר");
  for (const l of leads) {
    const sus = pairs.filter((p) => p.a === l.id || p.b === l.id).map((p) => ({ id: p.a === l.id ? p.b : p.a, reason: p.reason }));
    if (sus.length) l.dup_suspect = sus;
  }
  const dupPhones = [...byPhone.values()].filter((l) => l.length > 1 || l[0].list.length > 1).length;
  return { leads, exceptions, pairs, stats: { rows: parsed.rows.length, leads: leads.length, merged, dupPhones, suspects: pairs.length, tabs: parsed.tabs } };
}

/** זוגות לידים עם טלפונים שונים ושם דומה (אינדקס לפי מילה, לא כל זוג מול כל זוג) */
function similarPairs(leads, against = null) {
  const idx = new Map();
  const pool = against ?? leads;
  for (const l of pool) for (const w of nameTokens(l.name)) (idx.get(w) ?? idx.set(w, []).get(w)).push(l);
  const out = [], seen = new Set();
  for (const a of leads) {
    const cands = new Set(nameTokens(a.name).flatMap((w) => idx.get(w) ?? []));
    for (const b of cands) {
      if (a === b || a.id === b.id) continue;
      const pa = a.phone_key ?? phoneKey(a.phone), pb = b.phone_key ?? phoneKey(b.phone);
      if (pa && pb && pa === pb) continue;
      const key = [a.id, b.id].sort().join("|");
      if (seen.has(key)) continue;
      if (!maybeSameWedding(a, b)) continue;
      seen.add(key);
      out.push([a, b]);
    }
  }
  return out;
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

/** השאילתה שמוציאה את הלידים הקיימים (למצב --sql, דרך execute_sql) */
export const EXPORT_SQL = `select coalesce(json_agg(t), '[]'::json) as leads from (select id, phone, name, dup_suspect, dup_ok, ${COLS.filter((c) => !["phone", "name"].includes(c)).map((c) => `"${c}"`).join(", ")} from leads) t;`;

/**
 * השוואה מול מה שכבר במערכת. db.query(sql, params) → {rows} (pg Pool או pglite), או existing = מערך לידים (מצב --sql).
 * מחזיר: חדשים, שדות ריקים שיתמלאו בקיימים, וסימוני "אולי כפול" לקיימים.
 */
export async function diffWithDb(db, plan, existingRows) {
  const existing = existingRows ?? (await db.query(`select id, phone, name, dup_suspect, dup_ok, ${COLS.filter((c) => !["phone", "name"].includes(c)).map((c) => `"${c}"`).join(", ")} from leads`)).rows;
  const byId = new Map(existing.map((e) => [e.id, e]));
  const byPhone = new Map();
  for (const e of existing) {
    const pk = phoneKey(e.phone);
    if (pk.length >= 9) (byPhone.get(pk) ?? byPhone.set(pk, []).get(pk)).push(e);
  }
  // אוחד במערכת: "=<מזהה>" ב-dup_ok של הכרטיס שנשאר
  const mergedInto = new Map();
  for (const e of existing) for (const x of okList(e.dup_ok)) if (x.startsWith("=")) mergedInto.set(x.slice(1), e);
  // "חתונות שונות" שסומן במערכת (שני הכיוונים)
  const resolved = new Set();
  for (const e of existing) for (const x of okList(e.dup_ok)) if (!x.startsWith("=")) resolved.add([e.id, x].sort().join("|"));
  const target = new Map(); // מזהה בתוכנית → מזהה במערכת
  const inserts = [], fills = [];
  const newPairs = [];
  let same = 0;
  for (const l of plan.leads) {
    let e = byId.get(l.id) ?? mergedInto.get(l.id);
    if (!e && l.phone_key) {
      const cands = byPhone.get(l.phone_key) ?? [];
      e = cands.find((c) => namesCompatible(c.name, l.name) && !datesConflict(c.event_date, l.event_date));
      if (!e) for (const c of cands) newPairs.push({ a: l.id, b: c.id, reason: "אותו טלפון, שם אחר" });
    }
    if (!e) {
      inserts.push(l);
      target.set(l.id, l.id);
      continue;
    }
    target.set(l.id, e.id);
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
  // חדשים מול קיימים: טלפון אחר, שם דומה
  const exLeads = existing.map((e) => ({ ...e, phone_key: phoneKey(e.phone) }));
  for (const [a, b] of similarPairs(inserts, exLeads)) newPairs.push({ a: a.id, b: b.id, reason: "שם דומה, טלפון אחר" });
  // כל הזוגות, במזהים של המערכת, בלי מה שכבר סומן / נפתר
  const all = new Map();
  for (const p of [...plan.pairs, ...newPairs]) {
    const a = target.get(p.a) ?? p.a, b = target.get(p.b) ?? p.b;
    if (a === b) continue;
    const key = [a, b].sort().join("|");
    if (resolved.has(key) || all.has(key)) continue;
    all.set(key, { a, b, reason: p.reason });
  }
  const sus = new Map(); // מזהה → [{id, reason}] חדשים
  const known = (id) => new Set(dupList(byId.get(id)?.dup_suspect).map((d) => d.id));
  for (const { a, b, reason } of all.values()) {
    for (const [x, y] of [[a, b], [b, a]]) {
      if (known(x).has(y)) continue;
      (sus.get(x) ?? sus.set(x, []).get(x)).push({ id: y, reason });
    }
  }
  for (const l of inserts) l.dup_suspect = sus.get(l.id) ?? [];
  const flags = [...sus].filter(([id]) => byId.has(id)).map(([id, add]) => ({ id, add }));
  return { inserts, fills, same, flags, suspects: all.size };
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
