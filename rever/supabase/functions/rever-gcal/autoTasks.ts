/**
 * משימות / פולואפ מהיומן → משימות צוות כלליות (נקרא בסוף כל סנכרון של rever-gcal, לא במצב ניסיון).
 * פריט ביומן שהוא משימה / פולואפ (קטגוריית משימות, או "פולואפ" / "משימה" בכותרת או בשם הקטגוריה) → משימת צוות,
 * מקושרת לפריט (cal_item_id, בלי כפילויות). רק פריטים שנוצרו אצלנו אחרי app_config.cal_autotask_since: בפעם הראשונה
 * שהקוד רץ נשמר "עכשיו" ולא ממירים כלום רטרואקטיבית. בלי עמודת created_at (מיגרציה 038) = לא עושים כלום.
 * כותב רק לטבלת tasks שלנו. משימות צוות לא נשלחות לגוגל (gcal.ts).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { autoTaskCandidates, todoToTask } from "../_shared/calTodos.ts";

type Row = Record<string, unknown>;
export interface AutoTaskDeps {
  db: any;
  all(table: string, cols: string): Promise<Row[]>;
  allIn(table: string, cols: string, col: string, values: string[]): Promise<Row[]>;
  setConfig(v: Record<string, string | null>): Promise<void>;
  now(): Date;
}

export async function runAutoTasks(d: AutoTaskDeps, cfg: Record<string, string>): Promise<number> {
  const since = Date.parse(cfg.cal_autotask_since ?? "");
  if (!Number.isFinite(since)) {
    await d.setConfig({ cal_autotask_since: d.now().toISOString() });
    return 0;
  }
  const { data, error } = await d.db.from("calendar_items").select("id,title,start,cat,kind,source,done_at,lead_id,description,created_at").gt("created_at", new Date(since).toISOString()).order("created_at", { ascending: true }).limit(500);
  if (error) return 0; // אין עדיין created_at (038 לא הופעלה)
  const items = (data ?? []) as Row[];
  if (!items.length) return 0;
  // כל פריט נבדק פעם אחת: אחרי הריצה הנקודה מתקדמת לפריט האחרון שנקרא (משימה שנמחקה ידנית לא נוצרת שוב)
  const last = String(items[items.length - 1].created_at);
  const advance = () => d.setConfig({ cal_autotask_since: new Date(last).toISOString() });
  const linked = new Set((await d.allIn("tasks", "id,cal_item_id", "cal_item_id", items.map((i) => String(i.id)))).map((t) => String(t.cal_item_id)));
  const settingsRow = (await d.all("settings", "id,calendar_cats"))[0] ?? {};
  let labels: Record<string, string> = {};
  try {
    const list = JSON.parse(String(settingsRow.calendar_cats || "[]"));
    if (Array.isArray(list)) labels = Object.fromEntries(list.filter((c) => c && c.id).map((c) => [String(c.id), String(c.label ?? "")]));
  } catch {
    /* בלי שמות קטגוריות */
  }
  const cands = autoTaskCandidates(items as never[], linked, since, (id) => labels[id] ?? "") as unknown as Row[];
  if (!cands.length) return void (await advance()), 0;
  const members = (await d.all("members", "id,name,active")).map((m) => ({ id: String(m.id), name: String(m.name), active: m.active !== false }));
  const at = d.now().toISOString();
  const changes = cands.map((c) => {
    const t = todoToTask(c as never, members, { id: "tk_auto_" + String(c.id).slice(0, 80), now: at });
    const values: Row = { ...t, row_rev: 1 };
    for (const k of Object.keys(values)) if (values[k] === undefined) delete values[k];
    return { table: "tasks", op: "insert", id: t.id, values };
  });
  const r = await d.db.rpc("rever_apply", { p_changes: changes, p_order: ["tasks"] });
  if (r.error) {
    if (r.error.code === "RV409") return 0; // ריצה אחרת יצרה בדיוק עכשיו
    throw new Error(`autoTasks: ${r.error.message}`);
  }
  await advance();
  return cands.length;
}
