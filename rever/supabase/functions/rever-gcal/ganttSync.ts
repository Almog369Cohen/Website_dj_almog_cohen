/**
 * גאנט האירוע מהשיטס (אפיון ג): קריאה בלבד מלשונית "גאנט" בתיק האירוע (event_file_url של אירוע סגור), באותו חיבור Google
 * (spreadsheets.readonly). אף פעם לא כותבים לקובץ. העותק לתצוגה: event_plans.gantt + gantt_at (מיגרציה 044).
 * cron: עד GANTT_PER_RUN אירועים בריצה, כל אירוע לכל היותר פעם ב-GANTT_EVERY_MIN דקות. "רענן" באירוע: מיד.
 * סדר המקורות: לשונית "גאנט" / "גנט" בתיק האירוע; אם אין (או שאין תיק), קובץ הגנט הנפרד מ-event_plans.drive_files
 * (kind "gantt", מיגרציה 045): הלשונית שנקראת גאנט / גנט / צ'ק ליסט / משימות, ואם אין, הראשונה.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { GANTT_DRIVE_ERRORS, GANTT_DRIVE_TAB, GANTT_ERRORS, GANTT_TAB, parseGantt, parseGanttData, type GanttData } from "../_shared/gantt.ts";
import { driveId } from "../_shared/eventFiles.ts";
import { parseDriveFiles } from "../_shared/driveFiles.ts";
import { cleanRows, mergeSheet, rowsFromSheetItems } from "../_shared/ganttRows.ts";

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

// ההודעות עברו ל-_shared/gantt.ts (גם המסך מזהה את סוג השגיאה). מיוצאות מכאן כמו קודם
export { GANTT_ERRORS, GANTT_DRIVE_ERRORS };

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

  /** כרטיס האירוע. בלי מיגרציה 048 (gantt_rows) / 045 (drive_files): בלעדיהן. rows = null: אין עמודה, לא כותבים גאנט ברבר */
  let rowsCol = true;
  async function planRow(leadId: string) {
    let { data, error } = await d.db.from("event_plans").select("id,gantt,gantt_at,row_rev,drive_files,gantt_rows").eq("id", leadId).maybeSingle();
    rowsCol = !error;
    if (error) ({ data, error } = await d.db.from("event_plans").select("id,gantt,gantt_at,row_rev,drive_files").eq("id", leadId).maybeSingle());
    if (error) ({ data, error } = await d.db.from("event_plans").select("id,gantt,gantt_at,row_rev").eq("id", leadId).maybeSingle());
    if (error) throw new Error(`event_plans: ${error.message}`);
    return (data as Row | null) ?? undefined;
  }

  /**
   * אירוע אחד: קורא מהשיטס ושומר בפעולה אחת (rever_apply, השווה והחלף לפי גרסת הכרטיס):
   * העותק של השיטס ב-event_plans.gantt (מה נקרא, מתי, שגיאה) + המיזוג לגאנט ברבר (event_plans.gantt_rows, ganttRows.ts):
   * שורות חדשות נוספות, שדות שאף אחד לא ערך ברבר מתעדכנים, מה שנערך / נמחק ברבר לא נדרס ולא חוזר.
   * לא יוצרים משימות צוות (הגאנט הוא גאנט). מחזיר את מה שנשמר
   */
  async function syncOne(cfg: Record<string, string>, lead: Row, plan0: Row | undefined): Promise<GanttData> {
    const at = d.now().toISOString();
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
    let plan = plan0 && "gantt_rows" in plan0 ? plan0 : await planRow(String(lead.id));
    for (let attempt = 1; ; attempt++) {
      const prev = parseGanttData(plan?.gantt);
      let data: GanttData;
      let rowsJson: string | null = null;
      if (!sources.length) data = { at, items: [], error: GANTT_ERRORS.no_link, code: "no_link" };
      else if (res.error)
        data = { at, items: prev?.items ?? [], ...(prev?.tab ? { tab: prev.tab } : {}), ...(prev?.src ? { src: prev.src, url: prev.url } : {}), error: (used.src === "drive" && GANTT_DRIVE_ERRORS[res.error]) || GANTT_ERRORS[res.error], code: res.error };
      else {
        data = { at, items: res.items!, tab: res.tab, src: used.src, url: used.url };
        if (plan && "gantt_rows" in plan) {
          // הגאנט ברבר: מה שיש, ואם עוד אין, מהעותק הקודם של השיטס (כולל מה שנערך בגרסה הקודמת)
          const cur = cleanRows(plan.gantt_rows) ?? rowsFromSheetItems(prev?.items, String(lead.id));
          const m = mergeSheet(cur, res.items!, String(lead.id));
          if (m.changed || cleanRows(plan.gantt_rows) === null) rowsJson = JSON.stringify(m.rows);
        } else if (!plan && rowsCol) rowsJson = JSON.stringify(mergeSheet([], res.items!, String(lead.id)).rows);
      }
      const json = JSON.stringify(data);
      const changed = JSON.stringify({ ...prev, at: "" }) !== JSON.stringify({ ...data, at: "" }) || rowsJson !== null;
      if (plan && !changed) {
        const { error } = await d.db.from("event_plans").update({ gantt: json, gantt_at: at }).eq("id", lead.id); // בלי גרסה חדשה (המסכים לא נטענים מחדש)
        if (error) throw new Error(`event_plans: ${error.message}`);
        return data;
      }
      const values: Row = { gantt: json, gantt_at: at, ...(rowsJson !== null ? { gantt_rows: rowsJson } : {}) };
      const planChange = plan
        ? { table: "event_plans", op: "update", id: lead.id, values: { ...values, row_rev: (Number(plan.row_rev) || 0) + 1, updated_at: at }, expect: { row_rev: plan.row_rev ?? null } }
        : { table: "event_plans", op: "insert", id: lead.id, values: { id: lead.id, ...values, row_rev: 1, updated_at: at } };
      const { error } = await d.db.rpc("rever_apply", { p_changes: [planChange], p_order: ["event_plans"] });
      if (!error) {
        d.ping(cfg, ["event_plans"]);
        return data;
      }
      // התנגשות (מישהו שמר את הכרטיס בדיוק עכשיו, או סנכרון אחר): קוראים שוב ומנסים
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
