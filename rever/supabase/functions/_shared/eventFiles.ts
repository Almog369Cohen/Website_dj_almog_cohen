/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * "תיק אירוע" (Google Sheets של רבר) → מה שנכנס לכרטיס: קריאת הלשוניות ותוכנית ייבוא.
 * משותף לסקריפט scripts/import-event-files.mjs (קבצי xlsx) ולייבוא בשרת (rever-gcal/eventImport.ts, Sheets API קריאה בלבד),
 * כדי ששניהם יריצו את אותו קוד בדיוק (אותם מזהים, אותם כללים). בלי שום כתיבה כאן.
 */
import { deps } from "../rever-api/deps.ts";
import { buildGuests } from "./guestImport.ts";
import { H_WON, dupList, maybeSameWedding, nameTokens, namesCompatible, okList, parseDay } from "./leadSheet.ts";
import { parseTaskTemplate } from "./taskTemplate.ts";
import { DRIVE_IMPORT_TAB, DRIVE_KIND_TAB, type DriveKind } from "./driveFiles.ts";

export interface Sheet { name: string; rows: string[][] }

export const IMPORT_BY = "ייבוא מתיק אירוע";
const sha = (s: string) => deps.sha256(s).map((b: any) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
const empty = (v: any) => v === undefined || v === null || String(v).trim() === "";
const emptyJson = (v: any) => empty(v) || ["[]", "{}"].includes(String(v).trim());
/** כותרת להשוואה: בלי רווחים, גרשיים ופיסוק */
const hkey = (h: any) => String(h ?? "").replace(/\s+/g, " ").trim().replace(/[\s"'״׳?!.:()\-–_/\\₪%]/g, "");
/** מזהה קובץ Drive מתוך קישור */
export const driveId = (url: any) => String(url ?? "").match(/\/d\/([A-Za-z0-9_-]{15,})/)?.[1] ?? (/^[A-Za-z0-9_-]{15,}$/.test(String(url ?? "").trim()) ? String(url).trim() : null);

/* ───────── קריאת הקובץ ───────── */
const TAB = { expenses: /הוצאות|תשלומים/, gantt: /גאנט|gantt/i, guests: /מוזמנים/, options: /^ספקים$/, venues: /אולמות/, contacts: /אנשי\s*קשר|פרטי\s*(ה)?זוג|^פרטים$/, supplierList: /^רשימת\s*ספקים/ };
/** "רשימת ספקים…" (למשל "רשימת ספקים Dream Plan Rever"): ספקי האירוע, שורה לכל ספק */
// 16.12: גם הלשונית "ספקים" של התבנית (כותרת עליונה "רשימת ספקים…", עמודות: סוג שירות / שם ספק / פירוט / לינק לתמונות\אתר / לינק לוואטסאפ\מספר ליצירת קשר)
const SUPLIST_COLS = {
  service: ["סוגשירות", "סוגהשירות", "שירות", "סוג", "קטגוריה", "תחום"],
  name: ["שםספק", "שםהספק", "ספק", "שם"],
  details: ["פירוט", "פרטים", "תיאור", "מהכולל", "כולל", "פירוטנוסף"],
  link: ["לינק", "קישור", "אתר", "אינסטגרם", "instagram", "עמוד", "לינקלתמונותאתר", "לינקלתמונות", "תמונות"],
  phone: ["לינקלוואטסאפמספרליצירתקשר", "לינקלוואטסאפ", "קישורלוואטסאפ", "וואטסאפ", "טלפון", "מספרליצירתקשר"],
  price: ["מחיר", "מחירללקוח"],
};
/** לינק לספק: רק https/http, או handle של אינסטגרם → https://instagram.com/<handle>. אחר = כלום */
export function supplierLink(v: any): string | undefined {
  const s = String(v ?? "").trim();
  if (!s) return undefined;
  if (/^https?:\/\/[^\s<>"']+$/i.test(s)) return s.slice(0, 300);
  if (/^www\.[^\s<>"']+$/i.test(s)) return ("https://" + s).slice(0, 300);
  const h = s.match(/^@?([A-Za-z0-9._]{2,30})$/)?.[1];
  return h ? `https://instagram.com/${h}` : undefined;
}
/** הזוג ואנשי הקשר (לשונית "אנשי קשר" / "פרטי הזוג"). הפורמט בתיקים האמיתיים לא ידוע: לפי כותרות, ואם אין, לא נכנס כלום */
const CONTACT_COLS = { name: ["שם", "שםמלא", "איששקשר"], role: ["תפקיד", "קרבה", "קשר", "מי", "תיאור"], phone: ["טלפון", "נייד", "פלאפון", "מספרטלפון"] };
const EXP_COLS = {
  service: ["שירות", "סוגשירות", "שירותים"],
  details: ["פרטים", "פירוט", "תיאור", "ספקופירוט"], // "ספק ופירוט" (טבלת הוצאות נפרדת): טקסט חופשי, נשמר בהערה
  supplier: ["ספק", "שםהספק", "ספקים", "שםספק"], // "שם ספק": 17 תיקים עם עמודה נפרדת (16.12)
  price: ["מחיר", "מחירללקוח", "סכום", "עלותללקוח"],
  per_head: ["מחירלמנה", "מחירלאורח", "למנה", "מחירלראש", "לראש"], // "מחיר לראש": עמודה בתבנית (16.12)
  paid: ["שולם", "שולםמקדמה", "מקדמה"],
  remaining: ["נותר", "נותרלתשלום", "יתרה"],
  method: ["אמצעיתשלום", "שיטתתשלום", "אופןתשלום"],
  due: ["תאריךתשלום", "מועדתשלום", "תאריך"],
  cost: ["עלות", "עלותלרבר", "עלותספק"],
  profit: ["רווח", "רווחרבר"],
};
const GANTT_COLS = {
  title: ["משימה", "שםהמשימה", "פעולה", "משימות"],
  status: ["סטטוס", "סטאטוס", "מצב"],
  due: ["תאריךיעד", "תאריךסיום", "עדתאריך", "דדליין", "תאריך"],
  owner: ["אחראי", "באחריות"],
  note: ["הערות", "הערה"],
};
const OPT_COLS = { name: ["שם", "שםהספק", "ספק"], category: ["קטגוריה", "תחום", "סוג", "שירות"], phone: ["טלפון", "נייד"], instagram: ["אינסטגרם", "instagram", "קישור"], notes: ["הערות", "מחיר", "הצעתמחיר"] };

/** שורת הכותרת (ב-10 השורות הראשונות): הכי הרבה כותרות מוכרות, לפחות min */
function headerOf(rows: any, cols: any, min: any = 2) {
  let best: any = { at: -1, map: {}, hits: 0 };
  rows.slice(0, 10).forEach((r: any, at: any) => {
    const keys = r.map(hkey);
    const map: any = {};
    for (const [k, names] of Object.entries(cols as Record<string, string[]>)) {
      const i = keys.findIndex((h: any) => h && names.includes(h));
      if (i >= 0) map[k] = i;
    }
    const hits = Object.keys(map).length;
    if (hits > best.hits) best = { at, map, hits };
  });
  return best.hits >= min ? best : null;
}
/** מספר מתא: "₪12,500", "12500.00", "12,500 ₪". לא מספר = undefined */
export function num(v: any) {
  const s = String(v ?? "").replace(/[₪,\s]/g, "").replace(/ש"ח|שח/g, "");
  if (!s || s === "-") return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : undefined;
}
const METHODS: [RegExp, string][] = [[/העבר|בנק/, "transfer"], [/מזומן/, "cash"], [/צ.?ק|שיק|המחא/, "check"], [/ביט|bit|פייבוקס|paybox/i, "bit"], [/אשראי|כרטיס/, "credit"]];
const methodOf = (v: any) => (empty(v) ? undefined : (METHODS.find(([re]) => re.test(String(v)))?.[1] ?? "other"));
const CATS: [RegExp, string][] = [[/אולם|גן אירועים|מקום|לוקיישן/, "venue"], [/קייטרינג|אוכל|שף/, "catering"], [/עיצוב|פרחים|מעצב/, "design"], [/צלם|צילום|וידאו|מגנטים/, "photo"], [/די.?ג.?יי|dj|תקליטן/i, "dj"], [/תאורה|הגברה|סאונד/, "light"], [/אטרקצי|זיקוקים|בר |עמדת/, "attraction"]];
const catOf = (...t: any[]) => CATS.find(([re]) => t.some((x: any) => re.test(String(x ?? ""))))?.[1] ?? "other";
const isTotal = (s: any) => /סה.?כ|total|סיכום/i.test(String(s ?? ""));

/**
 * קובץ נפרד מהדרייב (event_plans.drive_files, kind expenses / guests / suppliers): הלשונית של הסוג (לפי השם, ואם אין, הראשונה)
 * בשם הקנוני שלה ("הוצאות ותשלומים" / "מוזמנים" / "רשימת ספקים"), ורק היא. כך parseSheets קורא אותה כמו בתיק האירוע
 */
export function driveKindSheets(sheets: Sheet[], kind: DriveKind): Sheet[] {
  const name = DRIVE_IMPORT_TAB[kind];
  if (!name) return [];
  const tab = sheets.find((s) => s.name.trim() === name) ?? sheets.find((s) => DRIVE_KIND_TAB[kind].test(s.name)) ?? sheets[0];
  return tab ? [{ name, rows: tab.rows }] : [];
}

/** קובץ אחד → מה שנמצא בו (בלי לגעת במערכת). opts.kind: קובץ נפרד מהדרייב (לשונית אחת, בלי "חסרה לשונית" ובלי "תבנית ישנה") */
export function parseSheets(sheets: Sheet[], fileId: string, opts: { kind?: DriveKind } = {}) {
  const ex: any[] = [];
  const find = (re: any) => sheets.find((s: any) => re.test(s.name.trim()));
  const tabs: any = { expenses: find(TAB.expenses), gantt: find(TAB.gantt), guests: find(TAB.guests), options: find(TAB.options), venues: find(TAB.venues), contacts: find(TAB.contacts), supplierList: find(TAB.supplierList) };
  // לשונית "ספקים" שבנויה כרשימת ספקי האירוע (סוג שירות + שם ספק): היא רשימת הספקים, לא "אפשרויות" (שם לא נקלט כלום, 16.12)
  if (!tabs.supplierList && tabs.options) {
    const h = headerOf(tabs.options.rows, SUPLIST_COLS, 2);
    const hk = h ? tabs.options.rows[h.at].map(hkey) : [];
    if (h && ["שםספק", "שםהספק"].includes(hk[h.map.name]) && ["סוגשירות", "סוגהשירות"].includes(hk[h.map.service])) (tabs.supplierList = tabs.options), (tabs.options = undefined);
  }
  const template = opts.kind || tabs.expenses || tabs.gantt ? "A" : "B";
  const out: any = { fileId, template, money: [], gantt: [], guestsRows: null, options: [], supplierList: [], ex, tabs: sheets.map((s: any) => s.name) };
  const X = (tab: any, row: any, what: any) => ex.push({ file: fileId, tab, row, what });
  // 16.12: כותרת שלא מוכרת לייבוא = עמודה שלא נקלטת. מדווח (כמו בייבוא הלידים) ולא נבלע בשקט
  const unknownCols = (tab: any, h: any, cols: any) => {
    const known = new Set(Object.values(cols as Record<string, string[]>).flat());
    for (const c of tab.rows[h.at] ?? []) {
      const k = hkey(c);
      if (k && !known.has(k) && !/^(Column\d+|עמודה\d+|\d+)$/i.test(k)) X(tab.name, h.at + 1, `עמודה לא מוכרת: "${String(c).trim().slice(0, 40)}" (לא יובאה)`);
    }
  };
  if (template === "A") {
    if (!opts.kind) for (const k of ["expenses", "gantt", "guests"]) if (!tabs[k]) X(k, 0, `חסרה לשונית "${{ expenses: "הוצאות ותשלומים", gantt: "גאנט", guests: "מוזמנים" }[k]}"`);
    // הוצאות ותשלומים
    if (tabs.expenses) {
      const h = headerOf(tabs.expenses.rows, EXP_COLS, 3);
      if (!h || h.map.service === undefined) X(tabs.expenses.name, 1, "לא נמצאו כותרות (שירות / ספק / מחיר)");
      else {
        unknownCols(tabs.expenses, h, EXP_COLS);
        const m = h.map, cell = (r: any, k: any) => (m[k] === undefined ? "" : String(r[m[k]] ?? "").trim());
        tabs.expenses.rows.slice(h.at + 1).forEach((r: any, i: any) => {
          const row = h.at + 2 + i;
          const service = cell(r, "service"), supplier = cell(r, "supplier");
          if (!service && !supplier) return;
          if (isTotal(service) || isTotal(supplier)) return;
          const price = num(cell(r, "price")), perHead = num(cell(r, "per_head")), paid = num(cell(r, "paid")), rem = num(cell(r, "remaining"));
          const it: any = { id: "mf_" + sha(fileId + "|" + row + "|" + service + "|" + supplier).slice(0, 10), service: (service || supplier).slice(0, 120), price: price ?? 0, show_client: false };
          if (supplier) it.supplier = supplier.slice(0, 120);
          if (paid) it.deposit = paid;
          const meth = cell(r, "method");
          if (meth) {
            it.method = methodOf(meth);
            if (it.method === "other") X(tabs.expenses.name, row, `אמצעי תשלום לא מוכר (נשמר "אחר", המילים בהערה)`);
          }
          const due = cell(r, "due");
          if (due) {
            const d = parseDay(due);
            if (d) it.due = d;
            else X(tabs.expenses.name, row, "תאריך תשלום לא מזוהה (לא נשמר)");
          }
          const notes = [cell(r, "details"), perHead !== undefined ? `מחיר לראש: ${perHead}` : "", it.method === "other" ? `שיטת תשלום: ${meth}` : ""].filter(Boolean);
          if (notes.length) it.note = notes.join(" · ").slice(0, 500);
          if (price === undefined) X(tabs.expenses.name, row, perHead !== undefined ? "רק מחיר למנה, בלי מחיר כולל (המחיר 0; מחיר למנה בהערה)" : "בלי מחיר (נשמר 0)");
          if (rem !== undefined && price !== undefined && Math.abs(price - (paid ?? 0) - rem) > 1) X(tabs.expenses.name, row, `"נותר" בקובץ (${rem}) לא תואם מחיר פחות שולם (${price - (paid ?? 0)}). חושב מחדש`);
          const cost = num(cell(r, "cost")), profit = num(cell(r, "profit"));
          if (cost !== undefined) it.cost = cost;
          else if (profit !== undefined && price !== undefined) it.cost = Math.round((price - profit) * 100) / 100;
          out.money.push(it);
        });
      }
    }
    // גאנט
    if (tabs.gantt) {
      const h = headerOf(tabs.gantt.rows, GANTT_COLS, 2);
      if (!h || h.map.title === undefined) X(tabs.gantt.name, 1, "לא נמצאו כותרות (משימה / סטטוס)");
      else {
        unknownCols(tabs.gantt, h, GANTT_COLS);
        const m = h.map, cell = (r: any, k: any) => (m[k] === undefined ? "" : String(r[m[k]] ?? "").trim());
        tabs.gantt.rows.slice(h.at + 1).forEach((r: any, i: any) => {
          const row = h.at + 2 + i;
          const title = cell(r, "title");
          if (!title) return;
          const st = cell(r, "status");
          const done = /הושלמ|בוצע|done/i.test(st);
          const doing = /בעבודה|בתהליך/.test(st);
          if (st && !done && !doing && !/לא התחיל|טרם/.test(st)) X(tabs.gantt.name, row, "סטטוס לא מוכר (נשמר כלא בוצע)");
          const t: any = { id: "g_" + sha(fileId + "|" + row + "|" + title).slice(0, 12), label: title.slice(0, 120), done };
          const due = cell(r, "due");
          if (due) {
            const d = parseDay(due);
            if (d) t.due = d;
            else X(tabs.gantt.name, row, "תאריך לא מזוהה (לא נשמר)");
          }
          const note = [doing ? "בעבודה" : "", cell(r, "owner") ? `אחראי: ${cell(r, "owner")}` : "", cell(r, "note")].filter(Boolean).join(" · ");
          if (note) t.note = note.slice(0, 500);
          if (cell(r, "owner")) t.owner = cell(r, "owner").slice(0, 60);
          out.gantt.push(t);
        });
      }
    }
    // ספקים (אפשרויות)
    if (tabs.options) {
      const h = headerOf(tabs.options.rows, OPT_COLS, 1);
      if (h && h.map.name !== undefined) {
        const m = h.map, cell = (r: any, k: any) => (m[k] === undefined ? "" : String(r[m[k]] ?? "").trim());
        for (const r of tabs.options.rows.slice(h.at + 1)) {
          const name = cell(r, "name");
          if (!name || isTotal(name)) continue;
          const ig = cell(r, "instagram").match(/instagram\.com\/([A-Za-z0-9._]{1,30})/)?.[1] ?? (/^@?[A-Za-z0-9._]{2,30}$/.test(cell(r, "instagram")) ? cell(r, "instagram").replace(/^@/, "") : undefined);
          out.options.push({ name: name.slice(0, 120), category: catOf(cell(r, "category"), name), phone: cell(r, "phone") || undefined, instagram: ig, notes: cell(r, "notes") || undefined });
        }
      }
    }
  } else {
    X("", 0, `תבנית ישנה (${sheets.length} לשוניות, בלי "הוצאות ותשלומים"): לבדיקה ידנית`);
  }
  // "רשימת ספקים…": סוג שירות, שם, פירוט, לינק (בכל תבנית; קריאה בלבד)
  if (tabs.supplierList) {
    const h = headerOf(tabs.supplierList.rows, SUPLIST_COLS, 2);
    if (!h || h.map.name === undefined) X(tabs.supplierList.name, 1, "רשימת ספקים: לא נמצאו כותרות (שם ספק / סוג שירות)");
    else {
      unknownCols(tabs.supplierList, h, SUPLIST_COLS);
      const m = h.map, cell = (r: any, k: any) => (m[k] === undefined ? "" : String(r[m[k]] ?? "").trim());
      tabs.supplierList.rows.slice(h.at + 1).forEach((r: any, i: any) => {
        const name = cell(r, "name"), service = cell(r, "service");
        if (!name || isTotal(name) || isTotal(service)) return;
        const raw = cell(r, "link"), link = supplierLink(raw);
        if (raw && !link) X(tabs.supplierList.name, h.at + 2 + i, "לינק לא תקין (לא נשמר)");
        const rawPhone = cell(r, "phone"), wa = rawPhone.match(/wa\.me\/(\d{9,15})/)?.[1];
        const phone = (wa ? (wa.startsWith("972") ? "0" + wa.slice(3) : wa) : rawPhone.replace(/[^\d+\-\s]/g, "").trim()).slice(0, 30) || undefined;
        const price = cell(r, "price");
        const details = [cell(r, "details"), price ? `מחיר: ${price}` : ""].filter(Boolean).join(" · ").slice(0, 300) || undefined;
        out.supplierList.push({ name: name.slice(0, 120), service: service.slice(0, 120), details, link, ...(phone && /\d{7,}/.test(phone.replace(/\D/g, "")) ? { phone } : {}) });
      });
    }
  }
  if (tabs.guests) out.guestsRows = tabs.guests.rows;
  out.contacts = [];
  if (tabs.contacts) {
    const h = headerOf(tabs.contacts.rows, CONTACT_COLS, 2);
    if (!h || h.map.name === undefined) X(tabs.contacts.name, 1, 'אנשי קשר: לא נמצאו כותרות (שם / טלפון)');
    else {
      const m = h.map, cell = (r: any, k: any) => (m[k] === undefined ? "" : String(r[m[k]] ?? "").trim());
      tabs.contacts.rows.slice(h.at + 1).forEach((r: any, i: any) => {
        const name = cell(r, "name");
        if (!name || out.contacts.length >= 20) return;
        const c: any = { id: "cf_" + sha(fileId + "|" + (h.at + 2 + i) + "|" + name).slice(0, 10), name: name.slice(0, 80) };
        if (cell(r, "role")) c.role = cell(r, "role").slice(0, 40);
        const ph = cell(r, "phone").replace(/[^\d+\- ]/g, "").slice(0, 20);
        if (ph) c.phone = ph;
        out.contacts.push(c);
      });
    }
  }
  return out;
}

/* ───────── תוכנית: מה ייכתב ───────── */
const norm = (s: any) => nameTokens(s).join(" ");
/** שם זוג משם הקובץ: בלי "תיק אירוע" ובלי תאריך */
export function nameFromTitle(t: any) {
  return String(t ?? "")
    .replace(/תיק\s*(ה)?אירוע/g, "")
    .replace(/מפיק\s*בקליק|\bפורמט\b|\(?\s*(העתק|עותק)\s*(של)?\s*\)?|copy of/gi, "")
    .replace(/\s+-\s+-\s+/g, " - ")
    .replace(/\d{1,2}[./]\d{1,2}[./]\d{2,4}/g, "")
    .replace(/^[\s\-–:|]+|[\s\-–:|]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
export const dateFromTitle = (t: any) => {
  const m = String(t ?? "").match(/(\d{1,2})[./](\d{1,2})[./](\d{2,4})/);
  return m ? parseDay(`${m[1]}/${m[2]}/${m[3]}`) : null;
};

/**
 * files: [{fileId, parsed}]. opts: { names: {id: title}, past: Set<id>, catalog: boolean,
 *   fileLead: {fileId: leadId} (קבצים נפרדים מהדרייב: הליד לפי drive_files ולא לפי event_file_url; ליד שלא נמצא = הקובץ מדולג, בלי ליד חדש) }
 * מחזיר פעולות (ממלאות רק ריק) + דוח.
 */
export function planImport(files: any[], existing: any, opts: any = {}) {
  const names = opts.names ?? {}, past = opts.past ?? new Set();
  const ex = files.flatMap((f: any) => f.parsed.ex);
  const X = (fileId: any, what: any) => ex.push({ file: fileId, tab: "", row: 0, what });
  const leadByFile = new Map();
  for (const l of existing.leads) {
    const id = driveId(l.event_file_url);
    if (id && !leadByFile.has(id)) leadByFile.set(id, l);
  }
  const byId = new Map(existing.leads.map((l: any) => [l.id, l]));
  const plans = new Map<string, any>(existing.plans.map((p: any) => [p.id, p]));
  const catalog = [...existing.catalog];
  const catByName = () => new Map(catalog.map((c: any) => [norm(c.name), c]));
  const ops: any = { newLeads: [], money: [], suppliers: [], tasks: [], guests: [], contacts: [], catalog: [], flags: [], notes: [], files: [], ensurePlans: new Set() };
  const stats: any = { files: files.length, linked: 0, created: 0, templateB: 0, past: 0, pastNoDate: 0, money: 0, suppliers: 0, tasks: 0, tasksTpl: 0, guests: 0, contacts: 0, catalog: 0, pastEvents: 0, skipped: { money: 0, suppliers: 0, checklist: 0, guests: 0, pastTasks: 0, contacts: 0 } };
  // גאנט → משימות (מקור אחד: טבלת tasks). שורה ששמה (מנורמל) תואם פריט בתבנית = משימת התבנית tpl:<ליד>:<פריט>
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const tplByKey = new Map();
  for (const it of parseTaskTemplate(existing.task_template)) if (norm(it.label) && !tplByKey.has(norm(it.label))) tplByKey.set(norm(it.label), it);
  const memberByName = new Map((existing.members ?? []).map((m: any) => [norm(m.name), m.id]));
  const flagPairs = new Map();
  const fileLead: Record<string, string> = opts.fileLead ?? {};
  for (const { fileId, parsed } of files) {
    let lead = fileLead[fileId] ? byId.get(fileLead[fileId]) : leadByFile.get(fileId);
    if (fileLead[fileId] && !lead) {
      X(fileId, "קובץ מהדרייב של אירוע שלא נמצא (נמחק?): לא יובא");
      continue;
    }
    if (lead) stats.linked++;
    else {
      const id = "file:" + sha("drive:" + fileId);
      lead = byId.get(id);
      if (!lead) {
        const title = names[fileId];
        const nm = nameFromTitle(title) || `תיק אירוע ${fileId.slice(0, 8)}`;
        if (!title) X(fileId, "קובץ בלי ליד ובלי שם (--names): נוצר ליד עם שם זמני");
        else X(fileId, "קובץ בלי ליד: נוצר ליד \"נסגר\" חדש");
        const ev = dateFromTitle(title);
        lead = { id, name: nm.slice(0, 200), phone: "", status: "won", handling_status: H_WON, event_type: "חתונה", source: "תיק אירוע", event_file_url: `https://docs.google.com/spreadsheets/d/${fileId}`, ...(ev ? { event_date: ev } : {}), _new: true };
        ops.newLeads.push(lead);
        stats.created++;
        // "⚠️ אולי כפול" מול לידים עם שם דומה
        for (const o of existing.leads) {
          if (o.id === id) continue;
          if (!(maybeSameWedding(lead, o) || (nameTokens(lead.name).length >= 2 && namesCompatible(lead.name, o.name) && norm(o.name) && (norm(o.name).includes(norm(lead.name)) || norm(lead.name).includes(norm(o.name)))))) continue;
          if (okList(o.dup_ok).includes(id)) continue;
          const key = [id, o.id].sort().join("|");
          if (!flagPairs.has(key)) flagPairs.set(key, { a: id, b: o.id, reason: "תיק אירוע בלי ליד, שם דומה" });
        }
      } else stats.linked++;
    }
    if (parsed.template === "B") stats.templateB++;
    ops.files.push({ file: fileId, lead: lead.id, template: parsed.template });
    if (lead.event_date && String(lead.event_date).slice(0, 10) < today) stats.pastEvents++; // אירוע שעבר: ב"📁 עברו" ממילא (לפי התאריך)
    // הזוג ואנשי הקשר: רק אם לליד עוד אין
    if (parsed.contacts?.length) {
      if (emptyJson(lead.contacts)) {
        ops.contacts.push({ id: lead.id, contacts: parsed.contacts });
        stats.contacts += parsed.contacts.length;
      } else stats.skipped.contacts++;
    }
    if (past.has(fileId)) {
      stats.past++;
      if (!lead.event_date) {
        stats.pastNoDate++;
        X(fileId, 'מ"אירועים שהתקיימו" בלי תאריך אירוע: לא יופיע ב"📁 עברו" עד שיוזן תאריך');
      }
    }
    const plan = plans.get(lead.id);
    // שורות הכסף: רק אם הליד עוד בלי
    if (parsed.money.length) {
      if (emptyJson(lead.money_items)) {
        ops.money.push({ id: lead.id, items: parsed.money });
        stats.money += parsed.money.length;
      } else stats.skipped.money++;
    }
    // ספקי האירוע: מי שמופיע בשורות הכסף
    const sup = [];
    const seen = new Set();
    const byName = catByName();
    for (const it of parsed.money) {
      if (!it.supplier || seen.has(norm(it.supplier))) continue;
      seen.add(norm(it.supplier));
      const c = byName.get(norm(it.supplier));
      sup.push({ id: "sf_" + sha(lead.id + "|" + it.supplier).slice(0, 10), role: it.service, name: it.supplier, category: c?.category ?? catOf(it.service, it.supplier), confirmed: true, show_client: false, ...(c ? { supplier_id: c.id } : {}) });
    }
    // + "רשימת ספקים…": ספק שכבר נבנה מההוצאות (אותו שם) רק מקבל פירוט / לינק אם חסרים. אחר = ספק חדש (לא מאושר)
    for (const x of parsed.supplierList ?? []) {
      const k = norm(x.name);
      if (!k) continue;
      const had = sup.find((s: any) => norm(s.name) === k);
      if (had) {
        if (x.details && !had.details) had.details = x.details;
        if (x.link && !had.link) had.link = x.link;
        if (x.service && !had.role) had.role = x.service;
        if (x.phone && !had.phone) had.phone = x.phone;
        continue;
      }
      seen.add(k);
      const c = byName.get(k);
      sup.push({ id: "sl_" + sha(lead.id + "|" + x.name).slice(0, 10), role: x.service || "", name: x.name, category: c?.category ?? catOf(x.service, x.name), confirmed: false, show_client: false, ...(x.details ? { details: x.details } : {}), ...(x.link ? { link: x.link } : {}), ...(x.phone ? { phone: x.phone } : {}), ...(c ? { supplier_id: c.id } : {}) });
    }
    if (sup.length) {
      if (emptyJson(plan?.suppliers)) {
        ops.suppliers.push({ id: lead.id, suppliers: sup });
        ops.ensurePlans.add(lead.id);
        stats.suppliers += sup.length;
      } else stats.skipped.suppliers++;
    }
    // גאנט → משימות. אירוע שעבר: לא (כמו המשימות מהתבנית, כדי לא למלא את היומן במשימות היסטוריות).
    // אירוע שהגאנט שלו כבר יובא בעבר לצ'קליסט (g_…): לא שוב, כדי שיהיה מקור אחד
    if (parsed.gantt.length) {
      const ev = lead.event_date ? String(lead.event_date).slice(0, 10) : "";
      const oldChecks = (() => {
        try {
          return (JSON.parse(plan?.extra_checks || "[]") || []).some((x: any) => String(x).startsWith("g_"));
        } catch {
          return false;
        }
      })();
      if (ev && ev < today) stats.skipped.pastTasks++;
      else if (oldChecks) stats.skipped.checklist++;
      else {
        const used = new Set();
        for (const t of parsed.gantt.slice(0, 300)) {
          const ti = tplByKey.get(norm(t.label));
          const tid = ti?.id;
          const tpl = tid && !used.has(tid);
          if (tpl) used.add(tid);
          ops.tasks.push({
            id: tpl ? `tpl:${lead.id}:${tid}` : "gt_" + sha(lead.id + "|" + t.id).slice(0, 14),
            lead_id: lead.id,
            title: t.label,
            due: t.due ?? null,
            status: t.done ? "done" : "open",
            notes: t.note ?? null,
            assignee: (t.owner && memberByName.get(norm(t.owner))) || null,
            template_id: tpl ? tid : null,
            who: tpl ? ti.who : null,
          });
          stats.tasks++;
          if (tpl) stats.tasksTpl++;
        }
        if (parsed.gantt.length > 300) X(fileId, `גאנט: ${parsed.gantt.length} משימות, נכנסו 300 הראשונות`);
      }
    }
    // מוזמנים: רק אם לאירוע עוד אין
    if (parsed.guestsRows) {
      let k = 0;
      const r = buildGuests(parsed.guestsRows, [], () => "gf_" + sha(fileId + "|" + k++).slice(0, 14));
      if (r.missingName) X(fileId, 'מוזמנים: לא נמצאה עמודת "שם"');
      else if (r.add.length) {
        if (!(existing.guests[lead.id] > 0)) {
          ops.guests.push({ id: lead.id, guests: r.add });
          stats.guests += r.add.length;
        } else stats.skipped.guests++;
      }
    }
    // קטלוג (--catalog): אפשרויות מ"ספקים", בלי כפילויות לפי שם
    if (opts.catalog) {
      for (const o of parsed.options) {
        if (catByName().has(norm(o.name)) || !norm(o.name)) continue;
        const row = { id: "cat_" + sha("cat:" + norm(o.name)).slice(0, 12), ...o };
        catalog.push(row);
        ops.catalog.push(row);
        stats.catalog++;
      }
    }
    if (parsed.template === "B") ops.notes.push({ id: "efb-" + sha(lead.id + "|" + fileId), lead_id: lead.id, text: "📁 תיק אירוע בתבנית הישנה (לשונית לכל אולם): לא יובאו כספים / ספקים. לבדוק ידנית" });
    else if (ops.money.some((m: any) => m.id === lead.id) || ops.tasks.some((m: any) => m.lead_id === lead.id) || ops.guests.some((m: any) => m.id === lead.id)) ops.notes.push({ id: "efa-" + sha(lead.id + "|" + fileId), lead_id: lead.id, text: "📁 יובא מתיק האירוע (Google Sheets)" });
  }
  // "אולי כפול": לידים חדשים מקבצים + הלידים הקיימים
  const known = (id: any) => new Set(dupList((byId.get(id) ?? ops.newLeads.find((l: any) => l.id === id))?.dup_suspect).map((d: any) => d.id));
  const add = new Map();
  for (const { a, b, reason } of flagPairs.values())
    for (const [x, y] of [[a, b], [b, a]]) if (!known(x).has(y)) (add.get(x) ?? add.set(x, []).get(x)).push({ id: y, reason });
  for (const l of ops.newLeads) l.dup_suspect = add.get(l.id) ?? [];
  ops.flags = [...add].filter(([id]) => byId.has(id)).map(([id, a]) => ({ id, add: a }));
  stats.suspects = flagPairs.size;
  return { ops, stats, exceptions: ex };
}

