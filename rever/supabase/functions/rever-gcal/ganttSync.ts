/**
 * גאנט האירוע מהשיטס (אפיון ג): קריאה בלבד מלשונית "גאנט" בתיק האירוע (event_file_url של אירוע סגור), באותו חיבור Google
 * (spreadsheets.readonly). אף פעם לא כותבים לקובץ. העותק לתצוגה: event_plans.gantt + gantt_at (מיגרציה 044).
 * cron: עד GANTT_PER_RUN אירועים בריצה, כל אירוע לכל היותר פעם ב-GANTT_EVERY_MIN דקות. "רענן" באירוע: מיד.
 * סדר המקורות: לשונית "גאנט" / "גנט" בתיק האירוע; אם אין (או שאין תיק), קובץ הגנט הנפרד מ-event_plans.drive_files
 * (kind "gantt", מיגרציה 045): הלשונית שנקראת גאנט / גנט / צ'ק ליסט / משימות, ואם אין, הראשונה.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { GANTT_DRIVE_TAB, GANTT_TAB, parseGantt, parseGanttData, type GanttData } from "../_shared/gantt.ts";
import { driveId } from "../_shared/eventFiles.ts";
import { parseDriveFiles } from "../_shared/driveFiles.ts";
import { linkGantt, type GanttTaskLike, type LinkResult } from "../_shared/ganttTasks.ts";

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
  no_link: "אין גאנט מקושר: חסר קישור לתיק האירוע או לקובץ גנט מהדרייב",
  no_access: "אין הרשאה לקרוא את תיק האירוע (צריך שיהיה בחשבון של רבר או משותף איתו)",
  not_found: "תיק האירוע לא נמצא (הקישור שגוי או שהקובץ נמחק)",
  no_tab: 'בתיק האירוע אין לשונית "גאנט"',
  no_columns: 'בלשונית הגאנט לא נמצאו הכותרות "משימה" (או "פירוט") ו"סטטוס" (או "תאריך יעד" / "תאריך ביצוע")',
  other: "לא הצלחנו לקרוא את הגאנט כרגע. ננסה שוב בעוד כמה דקות",
} as const;
/** שגיאה בקובץ הגנט הנפרד (drive_files): אותן שגיאות, בשם של הקובץ הנכון */
export const GANTT_DRIVE_ERRORS: Partial<Record<keyof typeof GANTT_ERRORS, string>> = {
  no_access: "אין הרשאה לקרוא את קובץ הגנט מהדרייב (צריך שיהיה בחשבון של רבר או משותף איתו)",
  not_found: "קובץ הגנט מהדרייב לא נמצא (הקישור שגוי או שהקובץ נמחק)",
};

export function makeGanttSync(d: GanttDeps) {
  /** קריאת הגאנט מקובץ אחד. שגיאה = { error } */
  async function read(cfg: Record<string, string>, fileId: string, drive = false): Promise<{ items?: GanttData["items"]; tab?: string; error?: keyof typeof GANTT_ERRORS }> {
    const meta = await d.sheetsGet(cfg, `/spreadsheets/${encodeURIComponent(fileId)}?fields=${encodeURIComponent("sheets.properties(title)")}`);
    if (meta.status === 401 || meta.status === 403) return { error: "no_access" };
    if (meta.status === 404) return { error: "not_found" };
    if (meta.status >= 300) return { error: "other" };
    const titles = (((meta.json.sheets as Row[]) ?? []).map((s) => String((s.properties as Row)?.title ?? "")));
    // תיק האירוע: רק לשונית גאנט. קובץ גנט נפרד: לשונית לפי השם, ואם אין, הראשונה ("גיליון1")
    const tab = titles.find((t) => t.trim() === "גאנט") ?? titles.find((t) => (drive ? GANTT_DRIVE_TAB : GANTT_TAB).test(t)) ?? (drive ? titles.find((t) => t.trim()) : undefined);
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

  /** כל משימות הצוות של האירוע (כולל בארכיון). שגיאה = עוצרים (לא מסמנים "נמחקה" בטעות) */
  async function leadTasks(leadId: string): Promise<GanttTaskLike[]> {
    const cols = "id,title,due,notes,status,stage,who,lead_id,created_by,row_rev";
    let { data, error } = await d.db.from("tasks").select(cols + ",archived_at").eq("lead_id", leadId);
    // מיגרציה 047 (archived_at) עוד לא הורצה: בלי ארכיון
    if (error) ({ data, error } = await d.db.from("tasks").select(cols).eq("lead_id", leadId));
    if (error) throw new Error(`tasks: ${error.message}`);
    return (data ?? []) as GanttTaskLike[];
  }
  async function planRow(leadId: string) {
    let { data, error } = await d.db.from("event_plans").select("id,gantt,gantt_at,row_rev,drive_files").eq("id", leadId).maybeSingle();
    if (error) ({ data, error } = await d.db.from("event_plans").select("id,gantt,gantt_at,row_rev").eq("id", leadId).maybeSingle());
    if (error) throw new Error(`event_plans: ${error.message}`);
    return (data as Row | null) ?? undefined;
  }

  /**
   * אירוע אחד: קורא מהשיטס, מקשר כל שורה למשימת צוות (ganttTasks.ts) ושומר הכל בפעולה אחת (rever_apply):
   * העותק ב-event_plans.gantt + משימות חדשות + שדות שאף אחד לא ערך במערכת. מה שנערך במערכת לא נדרס. מחזיר את מה שנשמר
   */
  async function syncOne(cfg: Record<string, string>, lead: Row, plan0: Row | undefined): Promise<GanttData> {
    const at = d.now().toISOString();
    const today = at.slice(0, 10);
    const sources = ganttSources(lead, plan0);
    let res: Awaited<ReturnType<typeof read>> = { error: "no_columns" };
    let used = sources[0];
    if (sources.length) {
      res = { error: "other" };
      for (const src of sources) {
        used = src;
        try {
          res = await read(cfg, src.id, src.src === "drive");
        } catch (e) {
          d.log(e);
          res = { error: "other" };
        }
        if (!res.error) break; // אין לשונית גאנט בתיק (או שלא נקרא): עוברים לקובץ הגנט מהדרייב, אם יש
      }
    }
    let plan = plan0;
    for (let attempt = 1; ; attempt++) {
      const prev = parseGanttData(plan?.gantt);
      const keep = { ...(prev?.archived?.length ? { archived: prev.archived } : {}), ...(prev?.gone?.length ? { gone: prev.gone } : {}) };
      let data: GanttData;
      let link: LinkResult | null = null;
      if (!sources.length) data = { at, items: [], ...keep, error: GANTT_ERRORS.no_link };
      else if (res.error)
        data = { at, items: prev?.items ?? [], ...(prev?.tab ? { tab: prev.tab } : {}), ...(prev?.src ? { src: prev.src, url: prev.url } : {}), ...keep, error: (used.src === "drive" && GANTT_DRIVE_ERRORS[res.error]) || GANTT_ERRORS[res.error] };
      else {
        const tasks = await leadTasks(String(lead.id));
        const ev = typeof lead.event_date === "string" ? lead.event_date.slice(0, 10) : "";
        link = linkGantt({ leadId: String(lead.id), prev, items: res.items!, tasks, create: !ev || ev >= today, now: at });
        data = { at, items: link.items, tab: res.tab, src: used.src, url: used.url, ...(link.archived.length ? { archived: link.archived } : {}), ...(link.gone.length ? { gone: link.gone } : {}) };
      }
      const json = JSON.stringify(data);
      const changed = JSON.stringify({ ...prev, at: "" }) !== JSON.stringify({ ...data, at: "" });
      const taskChanges = [
        ...(link?.inserts ?? []).map((t) => ({ table: "tasks", op: "insert", id: t.id, values: t })),
        // עדכון בהשווה והחלף: עובד ששמר את המשימה בדיוק עכשיו גובר (ננסה שוב עם מה שהוא שמר)
        ...(link?.updates ?? []).map((u) => ({ table: "tasks", op: "update", id: u.id, values: { ...u.values, row_rev: (Number(u.rev) || 0) + 1 }, expect: { row_rev: u.rev } })),
      ];
      if (plan && !changed && !taskChanges.length) {
        const { error } = await d.db.from("event_plans").update({ gantt: json, gantt_at: at }).eq("id", lead.id); // בלי גרסה חדשה (המסכים לא נטענים מחדש)
        if (error) throw new Error(`event_plans: ${error.message}`);
        return data;
      }
      const planChange = plan
        ? { table: "event_plans", op: "update", id: lead.id, values: { gantt: json, gantt_at: at, row_rev: (Number(plan.row_rev) || 0) + 1, updated_at: at }, expect: { row_rev: plan.row_rev ?? null } }
        : { table: "event_plans", op: "insert", id: lead.id, values: { id: lead.id, gantt: json, gantt_at: at, row_rev: 1, updated_at: at } };
      const { error } = await d.db.rpc("rever_apply", { p_changes: [planChange, ...taskChanges], p_order: ["event_plans", "tasks"] });
      if (!error) {
        d.ping(cfg, taskChanges.length ? ["event_plans", "tasks"] : ["event_plans"]);
        return data;
      }
      // התנגשות (מישהו שמר את הכרטיס / משימה בדיוק עכשיו, או סנכרון אחר): קוראים שוב ומנסים
      if (error.code !== "RV409" || attempt >= 4) throw new Error(`gantt: ${error.message}`);
      plan = await planRow(String(lead.id));
    }
  }

  /** המקורות לפי הסדר: תיק האירוע, ואז קובץ הגנט מהדרייב */
  function ganttSources(lead: Row, plan: Row | undefined) {
    const out: { id: string; src: "event" | "drive"; url: string }[] = [];
    const main = driveId(lead.event_file_url);
    if (main) out.push({ id: main, src: "event", url: String(lead.event_file_url) });
    for (const f of parseDriveFiles(plan?.drive_files)) {
      const id = f.kind === "gantt" && driveId(f.url);
      if (id && !out.some((x) => x.id === id)) out.push({ id, src: "drive", url: f.url });
    }
    return out;
  }

  async function wonLeads(ids?: string[]) {
    let q = d.db.from("leads").select("id,event_file_url,event_date,status,deleted_at").eq("status", "won").is("deleted_at", null);
    if (ids) q = q.in("id", ids);
    const { data, error } = await q;
    if (error) throw new Error(`leads: ${error.message}`);
    return (data ?? []) as Row[];
  }
  async function plansOf(ids: string[]) {
    const out = new Map<string, Row>();
    for (let i = 0; i < ids.length; i += 100) {
      let { data, error } = await d.db.from("event_plans").select("id,gantt,gantt_at,row_rev,drive_files").in("id", ids.slice(i, i + 100));
      // מיגרציה 045 (drive_files) עוד לא הורצה: קוראים בלעדיה, רק מתיק האירוע
      if (error) ({ data, error } = await d.db.from("event_plans").select("id,gantt,gantt_at,row_rev").in("id", ids.slice(i, i + 100)));
      if (error) throw new Error(`event_plans: ${error.message}`);
      for (const p of (data ?? []) as Row[]) out.set(String(p.id), p);
    }
    return out;
  }

  return {
    /** ריצת cron: אירועים סגורים עם קישור (תיק אירוע או קובץ גנט מהדרייב), הכי ישנים קודם (מה שלא נקרא אף פעם ראשון) */
    async step(cfg: Record<string, string>) {
      const won = await wonLeads();
      if (!won.length) return { synced: 0 };
      const plans = await plansOf(won.map((l) => String(l.id)));
      const leads = won.filter((l) => ganttSources(l, plans.get(String(l.id))).length);
      if (!leads.length) return { synced: 0 };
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
