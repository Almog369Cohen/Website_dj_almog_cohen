// rever-mcp: חיבור ChatGPT (או כל לקוח MCP) למערכת של רבר. MCP על Streamable HTTP, בלי מצב (כל בקשה עומדת בפני עצמה):
// POST עם JSON-RPC, תשובה JSON. GET (זרם SSE) לא נתמך = 405, כמו שהתקן מאפשר.
//
// הזדהות: מפתח AI אישי של מנהל (נוצר בהגדרות, נשמר רק sha256 בטבלה ai_keys), רק בכותרת Authorization: Bearer <key>.
// לא בכתובת (כתובות נשמרות בלוגים / בהיסטוריה). OAuth: בהמשך. בכל בקשה: מפתח פעיל, עובד פעיל ומנהל, וגרסת הקוד האישי לא השתנתה. מגבלת קצב לכל מפתח.
// אחרי זה מונפק אסימון AI קצר (Code.gs makeToken_ עם ai) וכל כלי רץ דרך rever-api באותו תהליך:
// אותן הרשאות (עובד בלי כסף / מחיקה / הגדרות), אותו rever_patch, אותן נקישות Realtime, ו"X (AI)" בכל שינוי.
import { createRuntime, type Store } from "../rever-api/runtime.ts";
import { deps } from "../rever-api/deps.ts";
import { makeHandler, type RealtimeOpts } from "../rever-api/handler.ts";
import { TOOLS, ToolError, runTool } from "./tools.ts";
import { applyTokenSecret } from "../_shared/tokenSecret.ts";

type Row = Record<string, unknown>;
// deno-lint-ignore no-explicit-any
type Client = any; // supabase-js (Deno) / מתאם pglite (בדיקות)
export const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];
export const KEY_RATE = 120; // בקשות לדקה לכל מפתח
export const BAD_KEY_RATE = 30; // ניסיונות עם מפתח שגוי לדקה לכל IP
const INSTRUCTIONS =
  "מערכת הלידים והאירועים של רבר הפקות. כל הפעולות בשם העובד שיצר את המפתח, ומסומנות \"(AI)\". אין כאן מחירים, תשלומים, מחיקה או שליחת הודעות. " +
  "סטאטוס טיפול ושדות הליד בדיוק כמו בגיליון של רבר. לפני עדכון: get_lead, ואז update_lead רק עם השדות שצריך לשנות. " +
  "Rever Productions CRM. Acts as the staff member who created the key (marked \"(AI)\"). No prices, payments, deletion or messaging.";

export function makeMcp(db: Client, source: string, opts: { realtime?: RealtimeOpts; log?: (e: unknown) => void; now?: () => Date; /** זמני, עד OAuth: מפתח גם בכתובת (REVER_MCP_PATH_KEYS=1). ברירת מחדל: רק בכותרת */ allowPathKey?: boolean; /** REVER_TOKEN_SECRET */ tokenSecret?: string } = {}) {
  const log = opts.log ?? console.error;
  const api = makeHandler(db, source, log, { realtime: opts.realtime, internal: true, tokenSecret: opts.tokenSecret, mcpEnabled: true });
  const rt = createRuntime(source, deps);
  const now = opts.now ?? (() => new Date());
  const hex = (b: number[]) => b.map((x) => x.toString(16).padStart(2, "0")).join("");

  async function hit(key: string, limit: number) {
    const { data, error } = await db.rpc("rever_hit", { p_key: `${key}:${Math.floor(Date.now() / 60000)}`, p_limit: limit });
    if (error) {
      log(error);
      return true; // תקלה במונה לא חוסמת
    }
    return data !== false;
  }

  /** מפתח → עובד + אסימון AI קצר. null = לא מורשה (401) */
  async function authenticate(key: string): Promise<{ me: { id: string; name: string }; token: string; keyId: string } | null> {
    if (!/^rvr_[A-Za-z0-9_-]{30,}$/.test(key)) return null;
    const hash = hex(deps.sha256(key));
    const { data: k, error } = await db.from("ai_keys").select("id,member_id,pin_ver,revoked").eq("hash", hash).maybeSingle();
    if (error) throw new Error(`ai_keys: ${error.message}`);
    const row = k as Row | null;
    if (!row || row.revoked) return null;
    const cols = rt.columns("members").join(",");
    const [{ data: m, error: e2 }, { data: cfg, error: e3 }] = await Promise.all([
      db.from("members").select(cols).eq("id", String(row.member_id)).maybeSingle(),
      db.from("app_config").select("key,value"),
    ]);
    if (e2 || e3) throw new Error(`auth: ${(e2 ?? e3)!.message}`);
    const member = m as Row | null;
    // עובד מושבת / לא מנהל / הקוד האישי הוחלף מאז שהמפתח נוצר = המפתח מת
    if (!member || member.active === false || member.role !== "admin" || (Number(member.pin_ver) || 0) !== (Number(row.pin_ver) || 0)) return null;
    const config = applyTokenSecret(Object.fromEntries(((cfg ?? []) as { key: string; value: string }[]).map((r) => [r.key, r.value])), opts.tokenSecret).cfg;
    if (!config.SECRET) return null;
    const store: Store = { tables: rt.normalize({ members: [member] }), config };
    const token = rt.invoke(store, "makeToken_", [member.id, member.pin_ver, false, true]).result as string;
    db.from("ai_keys").update({ last_used: now().toISOString() }).eq("id", String(row.id)).then(({ error: e }: { error: unknown }) => e && log(e), log);
    return { me: { id: String(member.id), name: String(member.name) + " (AI)" }, token, keyId: String(row.id) };
  }

  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS, DELETE",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Accept",
    "Access-Control-Expose-Headers": "Mcp-Session-Id",
  };
  const reply = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
    new Response(body === null ? null : JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra } });
  const rpcErr = (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

  async function dispatch(msg: Row, auth: { me: { id: string; name: string }; token: string }): Promise<Row | null> {
    const id = msg.id, method = String(msg.method ?? "");
    const isNote = id === undefined || id === null;
    if (msg.jsonrpc !== "2.0" || !method) return isNote ? null : rpcErr(id, -32600, "Invalid Request");
    if (isNote) return null; // notifications/initialized וכד'
    const params = (msg.params ?? {}) as Row;
    if (method === "initialize") {
      const asked = String(params.protocolVersion ?? "");
      return { jsonrpc: "2.0", id, result: { protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: "rever", title: "Rever CRM", version: "1.0.0" }, instructions: INSTRUCTIONS } };
    }
    if (method === "ping") return { jsonrpc: "2.0", id, result: {} };
    if (method === "tools/list") return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
    if (method === "tools/call") {
      const name = String(params.name ?? "");
      if (!TOOLS.some((t) => t.name === name)) return rpcErr(id, -32602, `Unknown tool: ${name}`);
      const call = async (action: string, body: Row = {}) => {
        const res = await api(new Request("http://internal/rever-api", { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ ...body, action, token: auth.token }) }));
        return (await res.json()) as Row;
      };
      try {
        const out = await runTool({ call, me: auth.me, uuid: deps.uuid, now }, name, (params.arguments ?? {}) as Row);
        return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out, isError: false } };
      } catch (e) {
        if (!(e instanceof ToolError)) log(e);
        const message = e instanceof ToolError ? e.message : "תקלה זמנית. נסו שוב בעוד רגע";
        return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: message }], isError: true } };
      }
    }
    return rpcErr(id, -32601, `Method not found: ${method}`);
  }

  return async function handle(req: Request): Promise<Response> {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const url = new URL(req.url);
    // מפתח בכתובת (הדרך הישנה): נדחה, בלי לבדוק אותו
    const pathKey = url.pathname.match(/\/rever-mcp\/(rvr_[A-Za-z0-9_-]+)\/?$/)?.[1];
    const inPath = !!pathKey && !opts.allowPathKey;
    const key = inPath ? "" : (pathKey ?? req.headers.get("authorization")?.match(/^Bearer\s+(rvr_[A-Za-z0-9_-]+)$/i)?.[1] ?? "");
    const ip = (req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || "?").slice(0, 64);
    const unauthorized = () => reply(rpcErr(null, -32001, "Unauthorized: המפתח לא פעיל (בוטל, העובד הושבת או שהקוד האישי הוחלף). צרו מפתח חדש בהגדרות"), 401, { "WWW-Authenticate": 'Bearer realm="rever"' });
    try {
      if (inPath) return reply(rpcErr(null, -32001, "Unauthorized: המפתח עובר רק בכותרת Authorization: Bearer (לא בכתובת). צרו מפתח חדש בהגדרות"), 401, { "WWW-Authenticate": 'Bearer realm="rever"' });
      if (!key) return unauthorized();
      const auth = await authenticate(key);
      if (!auth) {
        await hit(`mcp-bad:${ip}`, BAD_KEY_RATE);
        return unauthorized();
      }
      if (!(await hit(`mcp:${auth.keyId}`, KEY_RATE))) return reply(rpcErr(null, -32002, "יותר מדי בקשות כרגע. נסו שוב בעוד דקה"), 429, { "Retry-After": "60" });
      if (req.method === "GET" || req.method === "DELETE") return new Response(null, { status: 405, headers: { ...cors, Allow: "POST, OPTIONS" } }); // בלי זרם SSE / סשן
      if (req.method !== "POST") return reply(rpcErr(null, -32600, "Method not allowed"), 405);
      let body: unknown;
      try {
        body = JSON.parse(await req.text());
      } catch {
        return reply(rpcErr(null, -32700, "Parse error"), 400);
      }
      const batch = Array.isArray(body);
      const msgs = (batch ? body : [body]) as Row[];
      if (!msgs.length || msgs.length > 20) return reply(rpcErr(null, -32600, "Invalid Request"), 400);
      const out: Row[] = [];
      for (const m of msgs) {
        const r = await dispatch(m && typeof m === "object" ? m : {}, auth);
        if (r) out.push(r);
      }
      if (!out.length) return new Response(null, { status: 202, headers: cors });
      return reply(batch ? out : out[0]);
    } catch (e) {
      log(e);
      return reply(rpcErr(null, -32603, "תקלה זמנית. נסו שוב בעוד רגע"), 500);
    }
  };
}
