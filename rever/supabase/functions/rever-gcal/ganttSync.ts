/**
 * גאנט האירוע מהשיטס (אפיון ג): קריאה בלבד מלשונית "גאנט" בתיק האירוע (event_file_url של אירוע סגור), באותו חיבור Google
 * (spreadsheets.readonly). אף פעם לא כותבים לקובץ. העותק לתצוגה: event_plans.gantt + gantt_at (מיגרציה 044).
 * cron: עד GANTT_PER_RUN אירועים בריצה, כל אירוע לכל היותר פעם ב-GANTT_EVERY_MIN דקות. "רענן" באירוע: מיד.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { GANTT_TAB, parseGantt, parseGanttData, type GanttData } from "../_shared/gantt.ts";
import { driveId } from "../_shared/eventFiles.ts";

type Row = Record<string, unknown>;
export const GANTT_PER_RUN = 8;
export const GANTT_EVERY_MIN = 30;

export interface GanttDeps {
  db: any;
  sheetsGet(cfg: Record<string, string>, path: string): Promise<{ status: number; json: Row }>;
  now(): Date;
  log(e: unknown): void;
  ping(cfg: Record<string, string>, tables: string[]): void;
}

export const GANTT_ERRORS = {
  no_link: "אין גאנט מקושר: חסר קישור לתיק האירוע",
  no_access: "אין הרשאה לקרוא את תיק האירוע (צריך שיהיה בחשבון של רבר או משותף איתו)",
  not_found: "תיק האירוע לא נמצא (הקישור שגוי או שהקובץ נמחק)",
  no_tab: 'בתיק האירוע אין לשונית "גאנט"',
  no_columns: 'בלשונית "גאנט" לא נמצאו הכותרות "משימה" ו"סטטוס"',
  other: "לא הצלחנו לקרוא את הגאנט כרגע. ננסה שוב בעוד כמה דקות",
} as const;

export function makeGanttSync(d: GanttDeps) {
  /** קריאת הגאנט מקובץ אחד. שגיאה = { error } */
  async function read(cfg: Record<string, string>, fileId: string): Promise<{ items?: GanttData["items"]; tab?: string; error?: keyof typeof GANTT_ERRORS }> {
    const meta = await d.sheetsGet(cfg, `/spreadsheets/${encodeURIComponent(fileId)}?fields=${encodeURIComponent("sheets.properties(title)")}`);
    if (meta.status === 401 || meta.status === 403) return { error: "no_access" };
    if (meta.status === 404) return { error: "not_found" };
    if (meta.status >= 300) return { error: "other" };
    const titles = (((meta.json.sheets as Row[]) ?? []).map((s) => String((s.properties as Row)?.title ?? "")));
    const tab = titles.find((t) => t.trim() === "גאנט") ?? titles.find((t) => GANTT_TAB.test(t));
    if (!tab) return { error: "no_tab" };
    const q = new URLSearchParams({ valueRenderOption: "FORMATTED_VALUE", dateTimeRenderOption: "FORMATTED_STRING" });
    const r = await d.sheetsGet(cfg, `/spreadsheets/${encodeURIComponent(fileId)}/values/${encodeURIComponent(`'${tab.replace(/'/g, "''")}'`)}?${q}`);
    if (r.status === 401 || r.status === 403) return { error: "no_access" };
    if (r.status >= 300) return { error: "other" };
    const rows = ((r.json.values as unknown[][]) ?? []).map((row) => row.map((c) => String(c ?? "")));
    const items = parseGantt(rows);
    if (!items) return { error: "no_columns" };
    return { items, tab };
  }

  /** אירוע אחד: קורא ושומר. מחזיר את מה שנשמר */
  async function syncOne(cfg: Record<string, string>, lead: Row, plan: Row | undefined): Promise<GanttData> {
    const at = d.now().toISOString();
    const prev = parseGanttData(plan?.gantt);
    const fileId = driveId(lead.event_file_url);
    let data: GanttData;
    if (!fileId) data = { at, items: [], error: GANTT_ERRORS.no_link };
    else {
      let res: Awaited<ReturnType<typeof read>>;
      try {
        res = await read(cfg, fileId);
      } catch (e) {
        d.log(e);
        res = { error: "other" };
      }
      data = res.error ? { at, items: prev?.items ?? [], ...(prev?.tab ? { tab: prev.tab } : {}), error: GANTT_ERRORS[res.error] } : { at, items: res.items!, tab: res.tab };
    }
    const json = JSON.stringify(data);
    const changed = JSON.stringify({ ...prev, at: "" }) !== JSON.stringify({ ...data, at: "" });
    if (plan) {
      const values: Row = { gantt: json, gantt_at: at };
      if (changed) Object.assign(values, { row_rev: (Number(plan.row_rev) || 0) + 1, updated_at: at });
      const { error } = await d.db.from("event_plans").update(values).eq("id", lead.id);
      if (error) throw new Error(`event_plans: ${error.message}`);
    } else {
      const { error } = await d.db.from("event_plans").insert({ id: lead.id, gantt: json, gantt_at: at, row_rev: 1, updated_at: at });
      if (error && error.code !== "23505") throw new Error(`event_plans: ${error.message}`);
    }
    if (changed) d.ping(cfg, ["event_plans"]);
    return data;
  }

  async function wonLeads(ids?: string[]) {
    let q = d.db.from("leads").select("id,event_file_url,status,deleted_at").eq("status", "won").is("deleted_at", null);
    if (ids) q = q.in("id", ids);
    const { data, error } = await q;
    if (error) throw new Error(`leads: ${error.message}`);
    return (data ?? []) as Row[];
  }
  async function plansOf(ids: string[]) {
    const out = new Map<string, Row>();
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await d.db.from("event_plans").select("id,gantt,gantt_at,row_rev").in("id", ids.slice(i, i + 100));
      if (error) throw new Error(`event_plans: ${error.message}`);
      for (const p of (data ?? []) as Row[]) out.set(String(p.id), p);
    }
    return out;
  }

  return {
    /** ריצת cron: אירועים סגורים עם קישור, הכי ישנים קודם (מה שלא נקרא אף פעם ראשון) */
    async step(cfg: Record<string, string>) {
      const leads = (await wonLeads()).filter((l) => driveId(l.event_file_url));
      if (!leads.length) return { synced: 0 };
      const plans = await plansOf(leads.map((l) => String(l.id)));
      const cutoff = d.now().getTime() - GANTT_EVERY_MIN * 60000;
      const due = leads
        .map((l) => ({ l, at: Date.parse(String(plans.get(String(l.id))?.gantt_at ?? "")) || 0 }))
        .filter((x) => x.at < cutoff)
        .sort((a, b) => a.at - b.at)
        .slice(0, GANTT_PER_RUN);
      let errors = 0;
      for (const { l } of due) {
        const r = await syncOne(cfg, l, plans.get(String(l.id)));
        if (r.error) errors++;
      }
      return { synced: due.length, errors };
    },
    /** "🔄 רענן" באירוע אחד (כל עובד מחובר) */
    async refresh(cfg: Record<string, string>, leadId: string) {
      const [l] = await wonLeads([leadId]);
      if (!l) return { error: "האירוע לא נמצא (או שעוד לא נסגר)" };
      const plans = await plansOf([leadId]);
      return { ok: true, gantt: await syncOne(cfg, l, plans.get(leadId)) };
    },
  };
}
