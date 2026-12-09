// @ts-nocheck: הועבר כמו שהוא מ-scripts/import-sheet.mjs (JS, מכוסה ב-tests/import-sheet + import-dupes). הממשק החיצוני מוקלד למטה
/**
 * ליד מהגיליון של רבר → ליד במערכת: קריאת הכותרות, ניקוי, איחוד לפי טלפון + שם, מזהה יציב, "אולי כפול", והשוואה מול הקיימים.
 * גרסה אחת בלבד של הכללים: משמשת את scripts/import-sheet.mjs (ייבוא חד-פעמי) ואת הקליטה האוטומטית (rever-gcal, intake).
 * בלי node / דפדפן: רק deps (sha256).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { deps } from "../rever-api/deps.ts";
import {
  FB_FIELDS, LOCATION_TYPES, REGIONS, SHEET_FIELDS, DEFAULT_LEAD_STATUSES, QUESTIONNAIRE,
  normHeader, parseDay, parseInquiry, phoneKey, splitKnown, statusFromHandling,
  dupList, okList, normHandling, namesCompatible, maybeSameWedding, sameWeddingReason, datesConflict, nameTokens, emailKey, dayKey,
} from "./leadSheet.ts";
import { parsePreferred } from "./preferredDate.ts";

export interface ParsedRow { tab: "q" | "fb"; tabName: string; row: number; data: Record<string, string> }
export interface Parsed { rows: ParsedRow[]; tabs: { name: string; kind: string; rows: number }[]; exceptions: { tab: string; row: number; what: string }[] }

export const IMPORT_BY = "ייבוא מהגיליון";
/** עמודות שהסקריפט כותב (רשימה סגורה: שם עמודה לא מגיע מהקובץ) */
export const COLS = [...new Set([...SHEET_FIELDS.map((f) => f.key), ...FB_FIELDS.map((f) => f.key), "status", "event_type", "contacts"])];
const LONG = new Set(["call_notes", "notes", "liked_locations", "attractions", "khalif_notes"]);
const MULTI = { regions: REGIONS, location_types: LOCATION_TYPES };

/** השוואת כותרות: בלי רווחים, שורות חדשות, סימני פיסוק וגרשיים */
const hkey = (h) => normHeader(h).toLowerCase().replace(/[\s"'״׳?!.:()\-–_]/g, "");
/** עמודת פולואפ בגיליון (קריאה בלבד; ליאל מוסיפה, השם הסופי עוד לא ידוע): כל הכינויים → sheet_followup */
// בלי רווחים / פיסוק / אותיות גדולות (hkey): "פולואפ" תופס גם את הכתיב עם רווח, ו"follow up" גם Follow-Up
export const FOLLOW_HEADERS = ["פולואפ", "תאריך פולואפ", "פולואפ הבא", "follow up"];
const Q_HEADERS = new Map([...SHEET_FIELDS.flatMap((f) => [[hkey(f.label), f.key], ...(f.sheet ? [[hkey(f.sheet), f.key]] : [])]), ...FOLLOW_HEADERS.map((h) => [hkey(h), "sheet_followup"])]);
const FB_HEADERS = new Map([
  ["שם", "name"], ["שםהזוג", "name"], ["טלפון", "phone"], ["מייל", "email"], ["אימייל", "email"],
  ["תאריך", "inquiry_at"], ["תאריךפניה", "inquiry_at"], ["סטאטוס", "fb_status"], ["סטטוס", "fb_status"],
  ["שאלון", "questionnaire_status"], ["הערותכליף", "khalif_notes"],
  ...FOLLOW_HEADERS.map((h) => [h, "sheet_followup"]),
].map(([k, v]) => [hkey(k), v]));
/** כותרת → שדה (לבדיקות): "q" שאלון / "fb" פייסבוק */
export const headerKey = (h: string, tab: "q" | "fb" = "q") => (tab === "fb" ? FB_HEADERS : Q_HEADERS).get(hkey(h));

/** קריאת הקובץ: שורות מכל לשונית, עם מפתחות שדה. כותרת לא מוכרת = חריג (לא נבלעת בשקט) */
export function parseTabs(sheets: { name: string; rows: unknown[][] }[]) {
  const out: Parsed = { rows: [], tabs: [], exceptions: [] };
  for (const sheet of sheets) {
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
const sha = (s: string) => deps.sha256(s).map((b: number) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);

/** קישור שנשמר במערכת: רק https:// (כמו HTTPS_URL ב-Code.gs) */
const isUrl = (v) => /^https:\/\/\S+$/i.test(String(v ?? "").trim());
const FILE_LABEL = "לינק לתיק אירוע";

/**
 * מהשורות ללידים.
 * members: [{id, name}] (בטיפול של = שם → מזהה עובד)
 *
 * איחוד: אותו טלפון + שמות מתאימים (אחד ריק / אחד בתוך השני / שם פרטי משותף) + בלי תאריך חתונה סותר = ליד אחד.
 *   השורה המאוחרת קובעת בכל שדה; הערך הקודם נשמר בהיסטוריה של הליד. שם נוסף → אנשי קשר. הערות: כולן נשמרות.
 * אחרת: לידים נפרדים שמסומנים "אולי כפול" (dup_suspect). טלפונים שונים עם שם דומה: מסומנים, לא מאוחדים.
 */
export function planLeads(parsed: Parsed, members: { id?: unknown; name?: unknown }[] = []): any {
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
      if (DEFAULT_LEAD_STATUSES.includes(t) && empty(d.handling_status)) (d.handling_status = t), (where = "במצב טיפול");
      else if (QUESTIONNAIRE.includes(t) && empty(d.questionnaire_status)) (d.questionnaire_status = t), (where = "בשאלון");
      else d.notes = empty(d.notes) ? `${FILE_LABEL}: ${t}` : `${d.notes}\n${FILE_LABEL}: ${t}`;
      ex(r, `"${FILE_LABEL}" עם טקסט ולא קישור (נשמר ${where})`);
    }
    if (r.tab === "fb" && isUrl(d.questionnaire_status)) {
      if (empty(d.event_file_url)) d.event_file_url = String(d.questionnaire_status).trim();
      ex(r, `"שאלון" עם קישור: נשמר ב"${FILE_LABEL}"`);
      delete d.questionnaire_status;
    }
    // כל שדה קישור (*_url): רק https://. אחר (http://, טקסט) לא נשמר כקישור: עובר להערות + חריג בדוח
    for (const k of Object.keys(d).filter((k) => k.endsWith("_url"))) {
      if (empty(d[k]) || isUrl(d[k])) continue;
      const t = String(d[k]).trim();
      delete d[k];
      d.notes = empty(d.notes) ? `${FILE_LABEL}: ${t}` : `${d.notes}\n${FILE_LABEL}: ${t}`;
      ex(r, `קישור לא תקין (צריך להתחיל ב-https://): נשמר בהערות`);
    }
    for (const k of ["email", "call_notes", "event_file_url", "preferred_date", "guests_text", "guest_list_status", "liked_locations", "attractions", "notes", "venue_closed", "venue", "venue_min", "fb_status", "questionnaire_status", "khalif_notes"]) {
      if (!empty(d[k])) x[k] = d[k];
    }
    if (d.handling_status) d.handling_status = normHandling(d.handling_status);
    if (d.handling_status) {
      x.handling_status = d.handling_status;
      if (!DEFAULT_LEAD_STATUSES.includes(d.handling_status)) ex(r, `מצב טיפול שלא ברשימה: "${d.handling_status}" (נשמר, אפשר להוסיף בהגדרות)`);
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
  for (const [a, b, reason] of similarPairs(leads)) pair(a, b, reason);
  for (const l of leads) {
    const sus = pairs.filter((p) => p.a === l.id || p.b === l.id).map((p) => ({ id: p.a === l.id ? p.b : p.a, reason: p.reason }));
    if (sus.length) l.dup_suspect = sus;
  }
  const dupPhones = [...byPhone.values()].filter((l) => l.length > 1 || l[0].list.length > 1).length;
  return { leads, exceptions, pairs, stats: { rows: parsed.rows.length, leads: leads.length, merged, dupPhones, suspects: pairs.length, tabs: parsed.tabs } };
}

/** מפתחות לחיפוש מועמדים: מילים בשם, מייל, תאריך חתונה (לא כל זוג מול כל זוג) */
const candKeys = (l) => [...nameTokens(l.name).map((w) => "n:" + w), ...(emailKey(l.email) ? ["e:" + emailKey(l.email)] : []), ...(dayKey(l.event_date) ? ["d:" + dayKey(l.event_date)] : [])];
/** זוגות לידים עם טלפונים שונים שאולי אותה חתונה (maybeSameWedding) */
export function similarPairs(leads, against = null, o = {}) {
  const idx = new Map();
  const pool = against ?? leads;
  for (const l of pool) for (const w of candKeys(l)) (idx.get(w) ?? idx.set(w, []).get(w)).push(l);
  const out = [], seen = new Set();
  for (const a of leads) {
    const cands = new Set(candKeys(a).flatMap((w) => idx.get(w) ?? []));
    for (const b of cands) {
      if (a === b || a.id === b.id) continue;
      const pa = a.phone_key ?? phoneKey(a.phone), pb = b.phone_key ?? phoneKey(b.phone);
      if (pa && pb && pa === pb) continue;
      const key = [a.id, b.id].sort().join("|");
      if (seen.has(key)) continue;
      const reason = sameWeddingReason(a, b, o);
      if (!reason) continue;
      seen.add(key);
      out.push([a, b, reason]);
    }
  }
  return out;
}

const labelOf = (k) => [...SHEET_FIELDS, ...FB_FIELDS].find((f) => f.key === k)?.label ?? k;
export const toDb = (k: string, v: any) => (Array.isArray(v) ? (v.length ? JSON.stringify(v) : null) : empty(v) ? null : String(v));
/** "YYYY-MM-DD HH:MM" (שעון ישראל) → timestamptz */
export function createdAt(inq: string) {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(inq)) return null;
  const asUtc = new Date(inq.replace(" ", "T") + ":00Z");
  const off = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Jerusalem", timeZoneName: "shortOffset" }).formatToParts(asUtc).find((p) => p.type === "timeZoneName")?.value ?? "GMT+2";
  const h = Number(off.replace("GMT", "") || 0); // ישראל: +2 בחורף, +3 בקיץ
  return new Date(+asUtc - h * 3600000).toISOString();
}


export function diffLeads(plan: any, existing: any[]) {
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
  for (const [a, b, reason] of similarPairs(inserts, exLeads)) newPairs.push({ a: a.id, b: b.id, reason });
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
  // target: מזהה בתוכנית → מזהה במערכת (חדש = אותו מזהה; קיים = הליד שאליו התאחד)
  return { inserts, fills, same, flags, suspects: all.size, target: Object.fromEntries(target) as Record<string, string> };
}


/** טביעת אצבע של שורה בגיליון (לא מספר שורה: שורות זזות ונממיינות): לשונית + זמן הפניה + טלפון + שם, מנורמלים */
export function rowFingerprint(r: ParsedRow): string {
  const d = r.data ?? {};
  const inq = (d.inquiry_at ? parseInquiry(d.inquiry_at) : null) ?? String(d.inquiry_at ?? "").trim();
  const name = String(d.name ?? "").trim().replace(/\s+/g, " ");
  return "v1:" + sha([r.tab, inq, phoneKey(String(d.phone ?? "")), name].join("|"));
}


/* ───────── פולואפ מהגיליון (קריאה בלבד: לא כותבים לגוגל) ─────────
 * ערך בעמודת הפולואפ → next_followup, רק כשהוא יום מדויק ("12/12/26", "12.12.2026 16:30", ISO, מספר סידורי של גוגל).
 * בלי שעה (או 00:00) → 10:00 שעון ישראל. חודש / עונה / טקסט = לא נכתב (חריג בדוח).
 * מה שנשמר לכל ליד (sheet_followup, JSON): v = הערך האחרון בגיליון, r = הפולואפ ברבר אחרי המשיכה.
 * כותבים רק כש: אין פולואפ ברבר, או שהערך בגיליון השתנה מאז המשיכה הקודמת והפולואפ ברבר לא שונה מאז (r).
 * פולואפ שנקבע ברבר אחרי הערך בגיליון לא נדרס לעולם.
 */
const pad2 = (n) => String(n).padStart(2, "0");
export function sheetFollowupAt(raw: unknown): { at?: string; error?: string } {
  const s = String(raw ?? "").trim().replace(/\s+/g, " ");
  if (!s) return {};
  let local = parseInquiry(s); // "YYYY-MM-DD HH:MM" (ישראל), עם שעה אם יש
  if (!local) {
    const p = parsePreferred(s.replace(/\b\d{1,2}:\d{2}\b/, "").trim());
    if (p.precision !== "day" || !p.from) return { error: `פולואפ בגיליון לא מזוהה (צריך יום מדויק): "${s.slice(0, 40)}"` };
    const t = /\b(\d{1,2}):(\d{2})\b/.exec(s);
    local = `${p.from} ${t ? `${pad2(+t[1])}:${t[2]}` : "00:00"}`;
  }
  const day = local.slice(0, 10);
  if (new Date(day + "T12:00:00Z").toISOString().slice(0, 10) !== day) return { error: `פולואפ בגיליון: תאריך לא קיים "${s.slice(0, 40)}"` };
  if (local.endsWith(" 00:00")) local = local.slice(0, 11) + "10:00";
  const at = createdAt(local);
  return at ? { at } : { error: `פולואפ בגיליון לא מזוהה: "${s.slice(0, 40)}"` };
}
const sameAt = (a, b) => (!a && !b) || (!!a && !!b && Date.parse(a) === Date.parse(b));
const iso0 = (v) => (v instanceof Date ? v.toISOString() : v ? String(v) : null);
export function followupFromSheet(
  lead: { next_followup?: unknown; sheet_followup?: unknown },
  raw: unknown,
): null | { store: string; write?: string; kept?: boolean; error?: string } {
  const v = String(raw ?? "").trim().replace(/\s+/g, " ");
  let prev: { v?: string; r?: string | null } | null = null;
  try {
    prev = lead.sheet_followup ? JSON.parse(String(lead.sheet_followup)) : null;
  } catch {
    prev = null;
  }
  if (prev && prev.v === v) return null; // לא השתנה בגיליון
  if (!prev && !v) return null;
  const cur = iso0(lead.next_followup);
  const { at, error } = sheetFollowupAt(v);
  const free = !cur || (!!prev && sameAt(cur, prev.r ?? null)); // אין ברבר, או שלא נגעו בו ברבר מאז המשיכה הקודמת
  if (at && free && !sameAt(cur, at)) return { store: JSON.stringify({ v, r: at }), write: at };
  return { store: JSON.stringify({ v, r: cur }), kept: !!at && !free, error };
}
