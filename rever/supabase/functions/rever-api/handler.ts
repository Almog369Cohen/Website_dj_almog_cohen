// הטיפול בבקשה: טעינה מ-Postgres → Code.gs → שמירה. בלי Deno/Node: מקבל לקוח supabase מוזרק,
// כך שאותו קוד רץ ב-Edge Function (index.ts) ובבדיקות.
import { createRuntime, type Row, type Store } from "./runtime.ts";
import { CasConflict, conflictBody, persist } from "./persist.ts";
import { deps } from "./deps.ts";

const PAGE = 1000;
export const ALLOWED_ORIGINS = [/^https:\/\/almog369cohen\.github\.io$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];

export function corsHeaders(origin: string | null): Record<string, string> {
  const h: Record<string, string> = { Vary: "Origin" };
  if (origin && ALLOWED_ORIGINS.some((r) => r.test(origin))) {
    h["Access-Control-Allow-Origin"] = origin;
    h["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    h["Access-Control-Allow-Headers"] = "content-type, authorization, apikey, x-client-info";
    h["Access-Control-Max-Age"] = "86400";
  }
  return h;
}

// deno-lint-ignore no-explicit-any
type Client = any;

export function makeHandler(db: Client, source: string, log: (e: unknown) => void = console.error) {
  const rt = createRuntime(source, deps);
  const TABLE_ORDER = rt.tables();

  /** כל הטבלאות ש-Code.gs מכיר, רק העמודות שלו, בדפים של 1000 */
  async function loadTables(): Promise<Record<string, Row[]>> {
    const out: Record<string, Row[]> = {};
    await Promise.all(
      TABLE_ORDER.map(async (t) => {
        const rows: Row[] = [];
        for (let from = 0; ; from += PAGE) {
          const { data, error } = await db.from(t).select(rt.columns(t).join(",")).range(from, from + PAGE - 1);
          if (error) throw new Error(`${t}: ${error.message}`);
          rows.push(...((data ?? []) as Row[]));
          if (!data || data.length < PAGE) break;
        }
        out[t] = rows;
      }),
    );
    return rt.normalize(out);
  }

  /** PropertiesService של Code.gs: הסוד לחתימת אסימונים, בטבלה app_config. נוצר פעם אחת, בלי מרוץ */
  async function loadConfig(): Promise<Record<string, string>> {
    const read = async () => {
      const { data, error } = await db.from("app_config").select("key,value");
      if (error) throw new Error(`app_config: ${error.message}`);
      return Object.fromEntries(((data ?? []) as { key: string; value: string }[]).map((r) => [r.key, r.value]));
    };
    let cfg = await read();
    if (!cfg.SECRET) {
      const { error } = await db.from("app_config").upsert({ key: "SECRET", value: deps.uuid() + deps.uuid() }, { onConflict: "key", ignoreDuplicates: true });
      if (error) throw new Error(`app_config: ${error.message}`);
      cfg = await read(); // שתי בקשות ראשונות במקביל מקבלות את אותו סוד
    }
    return cfg;
  }

  return async function handle(req: Request): Promise<Response> {
    const cors = corsHeaders(req.headers.get("origin"));
    const json = (body: string, status = 200) => new Response(body, { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (req.method === "GET") return json(rt.get());
    if (req.method !== "POST") return json(JSON.stringify({ error: "בקשה לא תקינה" }), 405);
    try {
      const body = await req.text();
      const [tables, config] = await Promise.all([loadTables(), loadConfig()]);
      const store: Store = { tables, config };
      const r = rt.post(store, body);
      try {
        await persist(db, r.changes, TABLE_ORDER);
      } catch (e) {
        if (e instanceof CasConflict) return json(conflictBody(e));
        throw e;
      }
      for (const k of r.configChanged) {
        const { error } = await db.from("app_config").upsert({ key: k, value: r.config[k] }, { onConflict: "key" });
        if (error) throw new Error(`app_config: ${error.message}`);
      }
      return json(r.body);
    } catch (e) {
      log(e);
      return json(JSON.stringify({ error: "תקלה זמנית בשרת. נסו שוב", code: "net" }));
    }
  };
}
