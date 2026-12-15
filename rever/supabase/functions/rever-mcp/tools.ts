// כלי חיבור ה-AI (rever-mcp). כל כלי קורא ל-rever-api באותו תהליך, עם אסימון AI של העובד:
// אותה לוגיקה של Code.gs ו-rever_patch, אותן הרשאות (עובד צוות בלי כסף / מחיקה / הגדרות), אותן נקישות Realtime.
// אין כאן כלי מחיקה, ארכיון, כסף, קוד הזוג, שליחת הודעות, PIN, הרשאות או עובדים.
import { diffOps } from "../rever-api/patchOps.ts";
import { FB_FIELDS, H_LOST, SHEET_FIELDS, handlingOf, listOf, statusFromHandling } from "../_shared/leadSheet.ts";

type Row = Record<string, unknown>;
export interface Ctx {
  /** קריאה ל-rever-api (באותו תהליך) עם האסימון של החיבור */
  call(action: string, body?: Row): Promise<Row>;
  me: { id: string; name: string };
  uuid(): string;
  now(): Date;
}
export class ToolError extends Error {}

/** מפתחות כסף / קוד הזוג: לא יוצאים מהחיבור לעולם (גם אם השרת היה מחזיר) */
const SECRET_KEYS = new Set(["price", "sheet_notes", "cost", "cost_paid", "paid", "amount", "deposit", "rever_pct", "fee_type", "fee_value", "fee_vat", "exp_fee_type", "exp_fee_value", "exp_fee_vat", "money_items", "money_plan", "payment_plan", "payments", "portal_code", "portal_token", "portal_code_ver", "contract_url", "contract_note", "pin_hash", "expenses"]);
export function scrub<T>(v: T): T {
  if (Array.isArray(v)) return v.map(scrub) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Row).filter(([k]) => !SECRET_KEYS.has(k)).map(([k, x]) => [k, scrub(x)])) as T;
  return v;
}

const LEAD_TEXT_KEYS = [...SHEET_FIELDS, ...FB_FIELDS].map((f) => f.key).filter((k) => k !== "assigned_to");
/** שדות שאפשר לעדכן בליד (כמו בגיליון + פולואפ). כסף לא ברשימה */
export const UPDATABLE = [...LEAD_TEXT_KEYS, "owner", "event_type", "next_followup", "followup_note"];
const MULTI = new Set(SHEET_FIELDS.filter((f) => f.kind === "multi").map((f) => f.key as string));
const parse = (s: unknown) => {
  try {
    return typeof s === "string" && s ? JSON.parse(s) : s ?? null;
  } catch {
    return null;
  }
};
const dayOf = (s?: unknown) => String(s ?? "").slice(0, 10);
const str = (v: unknown, max = 5000) => (v === undefined || v === null ? "" : String(v)).slice(0, max);

async function loadDb(ctx: Ctx): Promise<Record<string, Row[]>> {
  const r = await ctx.call("load");
  if (r.error) throw new ToolError(String(r.error));
  return r.db as Record<string, Row[]>;
}
const leadsOf = (db: Record<string, Row[]>) => (db.leads ?? []).filter((l) => !l.archived_at);
function memberName(db: Record<string, Row[]>, id: unknown) {
  return id ? String((db.members ?? []).find((m) => m.id === id)?.name ?? "") : "";
}
function memberId(db: Record<string, Row[]>, name: unknown): string {
  const n = str(name, 80).trim();
  if (!n) return "";
  const ms = (db.members ?? []).filter((m) => m.active !== false);
  const m = ms.find((x) => x.name === n || x.id === n) ?? ms.find((x) => String(x.name).split(" ")[0] === n.split(" ")[0]);
  if (!m) throw new ToolError(`אין עובד בשם "${n}". עובדים: ${ms.map((x) => x.name).join(", ")}`);
  return String(m.id);
}
function findLead(db: Record<string, Row[]>, id: unknown) {
  const l = leadsOf(db).find((x) => x.id === id);
  if (!l) throw new ToolError(`ליד לא נמצא: ${id}`);
  return l;
}
/** ליד לתצוגה: שדות הגיליון, בטיפול של בשם, רשימות כמערך, בלי כסף */
function leadOut(db: Record<string, Row[]>, l: Row, full = false) {
  const base: Row = {
    id: l.id,
    name: l.name,
    phone: l.phone,
    handling_status: handlingOf(l as never) || null,
    owner: memberName(db, l.assigned_to) || null,
    inquiry_at: l.inquiry_at || dayOf(l.created_at),
    preferred_date: l.preferred_date || null,
    event_date: l.event_date || null,
    guests: l.guests_text || l.guests || null,
    next_followup: l.next_followup || null,
  };
  if (!full) return base;
  const out: Row = { ...base, email: l.email || null, source: l.source, event_type: l.event_type, followup_note: l.followup_note || null, last_contact: l.last_contact || null, created_at: l.created_at, updated_by: l.updated_by || null };
  for (const k of LEAD_TEXT_KEYS) if (!(k in out) && l[k] !== undefined && l[k] !== "") out[k] = MULTI.has(k) ? listOf(String(l[k])) : l[k];
  return scrub(out);
}
function taskOut(db: Record<string, Row[]>, t: Row) {
  const lead = (db.leads ?? []).find((l) => l.id === t.lead_id);
  return { id: t.id, title: t.title, status: t.status, due: t.due || null, assignee: memberName(db, t.assignee) || null, lead_id: t.lead_id || null, lead_name: lead?.name ?? null, notes: t.notes || null };
}
async function note(ctx: Ctx, leadId: string, text: string, kind = "note") {
  await ctx.call("upsert", { table: "activities", row: { id: ctx.uuid(), lead_id: leadId, kind, text: ("🤖 " + text).slice(0, 2000), at: ctx.now().toISOString(), by: ctx.me.id } });
}
const israelDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(d);
const addDays = (day: string, n: number) => new Date(Date.parse(day + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);

/* ---------------- הגדרות הכלים (MCP tools/list) ---------------- */
const S = (props: Row, required: string[] = []) => ({ type: "object", properties: props, required, additionalProperties: false });
const T = (description: string, extra: Row = {}) => ({ type: "string", description, ...extra });
const leadFieldProps: Row = {
  name: T("שם הזוג / Couple name"),
  phone: T("טלפון / Phone"),
  email: T("מייל / Email"),
  handling_status: T('מצב טיפול, כמו בגיליון (למשל "פולו אפ", "נקבעה פגישה", "אירוע נסגר", "לא רלוונטי") / Handling status, exactly as in the sheet'),
  owner: T('בטיפול של: שם עובד (ארד, ליאל, גל, ספיר). "" = בלי / Owner: staff first name, "" to clear'),
  call_notes: T("הערות שיחה / Call notes"),
  event_file_url: T("לינק לתיק אירוע / Event file URL"),
  preferred_date: T('תאריך מועדף (טקסט חופשי: "קיץ 2027") / Preferred date, free text'),
  guests_text: T('כמות מוזמנים ("בין 200-300", "מעל 600") / Guest count range'),
  regions: { type: "array", items: { type: "string" }, description: "איזורים מועדפים לאולם / Preferred regions" },
  location_types: { type: "array", items: { type: "string" }, description: "סוג לוקיישן מועדף / Preferred location types" },
  guest_list_status: T("עשו רשימת מוזמנים? / Guest list done?"),
  liked_locations: T("לוקיישנים ספציפיים שראו ואהבו / Specific liked venues"),
  attractions: T("אטרקציות שרוצים / Wanted attractions"),
  notes: T("הערות / Notes"),
  venue_closed: T('סגרתם אולם ("כן" / "לא") / Venue booked (yes/no)'),
  venue: T("שם האולם / Venue name"),
  event_date: T("תאריך חתונה YYYY-MM-DD / Wedding date", { pattern: "^(\\d{4}-\\d{2}-\\d{2})?$" }),
  venue_min: T("מינימום אולם / Venue minimum"),
  inquiry_at: T('תאריך פניה ("YYYY-MM-DD HH:MM") / Inquiry date'),
  source: T('מקור ("שאלון", "פייסבוק", "המלצה"...) / Source'),
  fb_status: T("סטטוס פייסבוק / Facebook status"),
  questionnaire_status: T("שאלון / Questionnaire status"),
  khalif_notes: T("הערות כליף / Khalif notes"),
  event_type: T("סוג אירוע / Event type"),
  next_followup: T("פולואפ הבא ISO datetime / Next follow-up"),
  followup_note: T("מה לעשות בפולואפ / Follow-up note"),
};
const RO = { readOnlyHint: true, openWorldHint: false };
const RW = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

export const TOOLS = [
  {
    name: "search_leads",
    title: "חיפוש לידים",
    description: 'חיפוש לידים לפי מצב טיפול, בטיפול של, טקסט וטווח תאריכי פניה. ברירת מחדל: בלי "לא רלוונטי". / Search leads by handling status, owner, free text and inquiry-date range (excludes "לא רלוונטי" unless asked). Never returns prices.',
    inputSchema: S({
      status: T('מצב טיפול מדויק, או "חדש" לבלי מצב טיפול / Exact handling status, or "חדש" for none'),
      owner: T('שם עובד, או "none" לבלי מטפל / Staff name, or "none"'),
      text: T("טקסט בשם / טלפון / מייל / הערות / Free text"),
      from: T("מתאריך פניה YYYY-MM-DD / Inquiry from"),
      to: T("עד תאריך פניה YYYY-MM-DD / Inquiry to"),
      include_irrelevant: { type: "boolean", description: 'לכלול "לא רלוונטי" / Include irrelevant leads' },
      limit: { type: "integer", minimum: 1, maximum: 100, description: "עד כמה תוצאות (ברירת מחדל 25) / Max results" },
    }),
    annotations: RO,
  },
  { name: "get_lead", title: "כרטיס ליד", description: "כל שדות הליד (כמו בגיליון), היסטוריה אחרונה ומשימות. בלי מחירים. / Full lead card: all sheet fields, recent history and tasks. No prices.", inputSchema: S({ id: T("מזהה הליד / Lead id") }, ["id"]), annotations: RO },
  {
    name: "list_events",
    title: "אירועים",
    description: 'אירועים סגורים: "upcoming" (ב-N הימים הקרובים), "no_date" (ממתינים לתאריך), "past", "all". / Closed events: upcoming in N days, waiting for a date, past, or all.',
    inputSchema: S({ when: { type: "string", enum: ["upcoming", "no_date", "past", "all"] }, days: { type: "integer", minimum: 1, maximum: 730, description: "לטווח upcoming (ברירת מחדל 60)" } }),
    annotations: RO,
  },
  { name: "get_event", title: "כרטיס אירוע", description: 'כרטיס אירוע: לו"ז, ספקים (בלי מחירים), משימות, צ\'קליסט, מה שסיכמנו. / Event card: timeline, suppliers (no prices), tasks, checklist, agreed requests.', inputSchema: S({ id: T("מזהה האירוע (= מזהה הליד) / Event id (= lead id)") }, ["id"]), annotations: RO },
  {
    name: "list_tasks",
    title: "משימות צוות",
    description: "משימות צוות, לפי אחראי / ליד / סטטוס. / Team tasks filtered by assignee, lead or status.",
    inputSchema: S({ assignee: T("שם עובד / Staff name"), mine: { type: "boolean", description: "רק שלי / Only mine" }, lead_id: T("מזהה ליד / Lead id"), status: { type: "string", enum: ["open", "done", "all"] } }),
    annotations: RO,
  },
  { name: "today_summary", title: "סיכום היום", description: "סיכום היום: פולואפים להיום ובאיחור, אירועים השבוע, משימות להיום, לידים חדשים מ-24 השעות האחרונות. / Today: due follow-ups, this week's events, tasks due, new leads.", inputSchema: S({}), annotations: RO },
  {
    name: "create_lead",
    title: "ליד חדש",
    description: "יצירת ליד חדש עם שדות הגיליון. שם וטלפון חובה. / Create a new lead with sheet fields. Name and phone are required.",
    inputSchema: S(leadFieldProps, ["name", "phone"]),
    annotations: RW,
  },
  {
    name: "update_lead",
    title: "עדכון ליד",
    description: 'עדכון שדות בליד: שדות הגיליון, מצב טיפול, בטיפול של, הערות שיחה, פולואפ. רק השדות שנשלחו משתנים. אין כסף ואין מחיקה. / Update lead fields (sheet fields, handling status, owner, call notes, follow-up). Only the given fields change. No money, no delete.',
    inputSchema: S({ id: T("מזהה הליד / Lead id"), fields: S(leadFieldProps) }, ["id", "fields"]),
    annotations: RW,
  },
  {
    name: "add_task",
    title: "משימה חדשה",
    description: "הוספת משימת צוות (אפשר לשייך לליד / אירוע). / Add a team task, optionally linked to a lead/event.",
    inputSchema: S({ title: T("המשימה / Task"), lead_id: T("מזהה ליד / Lead id"), due: T("עד מתי YYYY-MM-DD / Due date", { pattern: "^(\\d{4}-\\d{2}-\\d{2})?$" }), assignee: T("שם עובד אחראי / Assignee name"), notes: T("הערות / Notes") }, ["title"]),
    annotations: RW,
  },
  { name: "complete_task", title: "סימון משימה כבוצעה", description: "סימון משימת צוות כבוצעה. / Mark a team task as done.", inputSchema: S({ id: T("מזהה המשימה / Task id") }, ["id"]), annotations: RW },
  {
    name: "add_timeline_row",
    title: 'שורה בלו"ז',
    description: 'הוספת שורה ללו"ז הערב בכרטיס האירוע. / Add a row to the event-night timeline.',
    inputSchema: S({ lead_id: T("מזהה האירוע / Event id"), time: T("שעה HH:MM / Time", { pattern: "^\\d{1,2}:\\d{2}$" }), title: T("מה קורה / What happens"), who: T("מי אחראי / Who") }, ["lead_id", "time", "title"]),
    annotations: RW,
  },
  { name: "add_note", title: "הערה בהיסטוריה", description: "הוספת הערה להיסטוריה של ליד / אירוע. / Add a note to a lead/event history.", inputSchema: S({ lead_id: T("מזהה ליד / Lead id"), text: T("ההערה / Note text") }, ["lead_id", "text"]), annotations: RW },
] as const;

/* ---------------- הביצוע ---------------- */
function leadPatch(db: Record<string, Row[]>, input: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(input ?? {})) {
    if (!UPDATABLE.includes(k)) throw new ToolError(`שדה לא מורשה בחיבור ה-AI: ${k}`);
    if (k === "owner") out.assigned_to = v === "" || v === "none" ? null : memberId(db, v);
    else if (MULTI.has(k)) out[k] = Array.isArray(v) && v.length ? JSON.stringify(v.map((x) => str(x, 200))) : null;
    else out[k] = v === "" || v === null ? null : str(v);
  }
  if ("handling_status" in out) out.status = statusFromHandling(String(out.handling_status ?? ""));
  if (typeof out.event_date === "string" && !/^\d{4}-\d{2}-\d{2}$/.test(out.event_date)) throw new ToolError("event_date: YYYY-MM-DD");
  return out;
}
const labelOf = (k: string) => (k === "assigned_to" ? "בטיפול של" : [...SHEET_FIELDS, ...FB_FIELDS].find((f) => f.key === k)?.label ?? k);

export async function runTool(ctx: Ctx, name: string, a: Row): Promise<unknown> {
  a = a ?? {};
  switch (name) {
    case "search_leads": {
      const db = await loadDb(ctx);
      const owner = a.owner === "none" ? "-" : a.owner ? memberId(db, a.owner) : "";
      const text = str(a.text, 200).trim();
      const st = a.status === "חדש" ? "" : a.status;
      let rows = leadsOf(db).filter((l) => {
        const h = handlingOf(l as never);
        if (st !== undefined ? h !== st : !a.include_irrelevant && h === H_LOST) return false;
        if (owner && (owner === "-" ? !!l.assigned_to : l.assigned_to !== owner)) return false;
        const day = dayOf(l.inquiry_at || l.created_at);
        if (a.from && day < String(a.from)) return false;
        if (a.to && day > String(a.to)) return false;
        // כמה מילים = כל המילים (בכל סדר), לא רק הביטוי כולו כמו שהוא
        if (text) {
          const hay = [l.name, l.phone, l.email, l.notes, l.call_notes, l.venue, l.preferred_date].join(" ").toLowerCase();
          if (!hay.includes(text.toLowerCase()) && !text.toLowerCase().split(/\s+/).every((w) => hay.includes(w))) return false;
        }
        return true;
      });
      rows = rows.sort((x, y) => String(y.inquiry_at || y.created_at).localeCompare(String(x.inquiry_at || x.created_at)));
      const limit = Math.min(Number(a.limit) || 25, 100);
      return { count: rows.length, leads: rows.slice(0, limit).map((l) => leadOut(db, l)) };
    }
    case "get_lead": {
      const db = await loadDb(ctx);
      const l = findLead(db, a.id);
      const acts = (db.activities ?? []).filter((x) => x.lead_id === l.id).sort((x, y) => String(y.at).localeCompare(String(x.at))).slice(0, 15);
      return {
        lead: leadOut(db, l, true),
        history: acts.map((x) => ({ at: x.at, kind: x.kind, text: x.text, by: memberName(db, x.by) || null })),
        tasks: (db.tasks ?? []).filter((t) => t.lead_id === l.id).map((t) => taskOut(db, t)),
      };
    }
    case "list_events": {
      const db = await loadDb(ctx);
      const today = israelDay(ctx.now());
      const when = String(a.when ?? "upcoming"), until = addDays(today, Number(a.days) || 60);
      const won = leadsOf(db).filter((l) => l.status === "won");
      const pick = won.filter((l) => {
        const d = dayOf(l.event_date);
        return when === "no_date" ? !d : when === "past" ? !!d && d < today : when === "all" ? true : !!d && d >= today && d <= until;
      });
      pick.sort((x, y) => (when === "past" ? -1 : 1) * String(x.event_date || "9").localeCompare(String(y.event_date || "9")));
      return { count: pick.length, events: pick.slice(0, 100).map((l) => ({ id: l.id, name: l.name, event_date: l.event_date || null, venue: l.venue || null, owner: memberName(db, l.assigned_to) || null, guests: l.guests_text || l.guests || null })) };
    }
    case "get_event": {
      const db = await loadDb(ctx);
      const l = findLead(db, a.id);
      const p = (db.event_plans ?? []).find((x) => x.id === l.id) ?? {};
      const timeline = ((parse(p.timeline) as Row[]) ?? []).map((t) => ({ id: t.id, time: t.time, title: t.title, who: t.who || null }));
      const suppliers = ((parse(p.suppliers) as Row[]) ?? []).map((s) => ({ role: s.role, name: s.name || null, phone: s.phone || null, category: s.category || null }));
      const checklist = parse(p.checklist) as Record<string, boolean> | null;
      return scrub({
        event: { id: l.id, name: l.name, event_date: l.event_date || null, venue: l.venue || null, owner: memberName(db, l.assigned_to) || null, guests: l.guests_text || l.guests || null, status: l.status },
        contact: { name: p.contact_name || null, phone: p.contact_phone || null, partners: [p.partner_a, p.partner_b].filter(Boolean) },
        requests: p.requests || null,
        internal_notes: p.internal_notes || null,
        timeline,
        suppliers,
        checklist: { done: Object.keys(checklist ?? {}).filter((k) => checklist![k]), extra: (parse(p.extra_checks) as string[]) ?? [] },
        tasks: (db.tasks ?? []).filter((t) => t.lead_id === l.id).map((t) => taskOut(db, t)),
      });
    }
    case "list_tasks": {
      const db = await loadDb(ctx);
      const who = a.mine ? ctx.me.id : a.assignee ? memberId(db, a.assignee) : "";
      const st = String(a.status ?? "open");
      const rows = (db.tasks ?? []).filter((t) => (st === "all" || t.status === st) && (!who || t.assignee === who) && (!a.lead_id || t.lead_id === a.lead_id));
      rows.sort((x, y) => String(x.due || "9").localeCompare(String(y.due || "9")));
      return { count: rows.length, tasks: rows.slice(0, 200).map((t) => taskOut(db, t)) };
    }
    case "today_summary": {
      const db = await loadDb(ctx);
      const now = ctx.now(), today = israelDay(now), week = addDays(today, 7);
      const open = leadsOf(db).filter((l) => !["won", "lost"].includes(String(l.status)));
      const due = open.filter((l) => l.next_followup && israelDay(new Date(String(l.next_followup))) <= today);
      const events = leadsOf(db).filter((l) => l.status === "won" && l.event_date && dayOf(l.event_date) >= today && dayOf(l.event_date) <= week);
      const tasks = (db.tasks ?? []).filter((t) => t.status === "open" && t.due && dayOf(t.due) <= today);
      const fresh = leadsOf(db).filter((l) => now.getTime() - Date.parse(String(l.created_at)) < 86400000);
      return {
        date: today,
        followups_due: due.map((l) => ({ ...leadOut(db, l), overdue: israelDay(new Date(String(l.next_followup))) < today, followup_note: l.followup_note || null })),
        events_this_week: events.map((l) => ({ id: l.id, name: l.name, event_date: l.event_date, venue: l.venue || null })),
        tasks_due: tasks.map((t) => taskOut(db, t)),
        new_leads_24h: fresh.map((l) => leadOut(db, l)),
      };
    }
    case "create_lead": {
      const db = await loadDb(ctx);
      if (!str(a.name).trim() || !str(a.phone).trim()) throw new ToolError("שם וטלפון חובה");
      const fields = leadPatch(db, a);
      const id = ctx.uuid();
      const row: Row = { id, event_type: "חתונה", source: "אחר", status: "new", created_at: ctx.now().toISOString(), ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null)) };
      const r = await ctx.call("upsert", { table: "leads", row });
      if (r.error) throw new ToolError(String(r.error));
      await note(ctx, id, `${ctx.me.name} יצר את הליד דרך ChatGPT`, "created");
      return { ok: true, id, lead: leadOut(await loadDb(ctx), { ...row }, true) };
    }
    case "update_lead": {
      const db = await loadDb(ctx);
      const l = findLead(db, a.id);
      const fields = leadPatch(db, (a.fields as Row) ?? {});
      if (!Object.keys(fields).length) throw new ToolError("לא נשלחו שדות לעדכון");
      const next = { ...l, ...fields };
      const { ops, rest } = diffOps("leads", l, next);
      if (rest.length) throw new ToolError(`שדה לא מורשה: ${rest.join(", ")}`);
      if (!ops.length) return { ok: true, changed: [] };
      const r = await ctx.call("patch", { table: "leads", id: l.id, ops });
      if (r.error) throw new ToolError(String(r.error));
      const results = (r.results as Row[]) ?? [];
      const denied = results.map((x, i) => (x.status === "denied" ? `${(ops[i] as Row).col}: ${x.error}` : "")).filter(Boolean);
      const changed = ops.map((o, i) => (results[i]?.status === "denied" ? "" : String((o as Row).col))).filter((c) => c && c !== "status");
      if (changed.length) await note(ctx, String(l.id), `${ctx.me.name} עדכן דרך ChatGPT: ${changed.map((c) => `${labelOf(c)} → ${str(fields[c] === null ? "(ריק)" : c === "assigned_to" ? memberName(db, fields[c]) : fields[c], 80)}`).join(" · ")}`);
      return { ok: denied.length === 0, changed, denied };
    }
    case "add_task": {
      const db = await loadDb(ctx);
      const title = str(a.title, 300).trim();
      if (!title) throw new ToolError("חסרה כותרת למשימה");
      if (a.lead_id) findLead(db, a.lead_id);
      const row: Row = { id: ctx.uuid(), title, status: "open", due: a.due || "", assignee: a.assignee ? memberId(db, a.assignee) : "", lead_id: a.lead_id || "", notes: str(a.notes, 2000), created_at: ctx.now().toISOString() };
      const r = await ctx.call("upsert", { table: "tasks", row });
      if (r.error) throw new ToolError(String(r.error));
      if (a.lead_id) await note(ctx, String(a.lead_id), `${ctx.me.name} הוסיף משימה דרך ChatGPT: ${title}`);
      return { ok: true, task: taskOut(db, row) };
    }
    case "complete_task": {
      const db = await loadDb(ctx);
      const t = (db.tasks ?? []).find((x) => x.id === a.id);
      if (!t) throw new ToolError(`משימה לא נמצאה: ${a.id}`);
      if (t.status === "done") return { ok: true, already: true };
      const r = await ctx.call("upsert", { table: "tasks", row: { ...t, status: "done" }, base: t });
      if (r.error) throw new ToolError(String(r.error));
      if (t.lead_id) await note(ctx, String(t.lead_id), `${ctx.me.name} סימן משימה כבוצעה דרך ChatGPT: ${t.title}`);
      return { ok: true };
    }
    case "add_timeline_row": {
      const db = await loadDb(ctx);
      const l = findLead(db, a.lead_id);
      if (!/^\d{1,2}:\d{2}$/.test(String(a.time ?? ""))) throw new ToolError("time: HH:MM");
      const item: Row = { id: ctx.uuid(), time: String(a.time).padStart(5, "0"), title: str(a.title, 200), who: str(a.who, 80) };
      const r = await ctx.call("patch", { table: "event_plans", id: l.id, ops: [{ op: "add", col: "timeline", item }] });
      if (r.error) throw new ToolError(String(r.error));
      const res = ((r.results as Row[]) ?? [])[0];
      if (res?.status === "denied") throw new ToolError(String(res.error));
      await note(ctx, String(l.id), `${ctx.me.name} הוסיף ללו"ז דרך ChatGPT: ${item.time} ${item.title}`);
      return { ok: true, item };
    }
    case "add_note": {
      const db = await loadDb(ctx);
      const l = findLead(db, a.lead_id);
      const text = str(a.text, 1900).trim();
      if (!text) throw new ToolError("ההערה ריקה");
      await note(ctx, String(l.id), `${ctx.me.name}: ${text}`);
      return { ok: true };
    }
  }
  throw new ToolError(`כלי לא מוכר: ${name}`);
}
