// תבנית ל-index.ts שנפרס (loader): טוען חבילה מוצמדת (SHA-256) ומפעיל אותה. לא חלק מהבנייה ולא נבדק ב-Deno כאן;
// מקור לאורקסטרטור. ראו docs/DEPLOY-PRIVATE.md (אפשרות B: Storage פרטי במקום raw.githubusercontent).
//
// העיקר: ה-init נשמר כהבטחה אחת שכל הבקשות במקביל מחכות לה (בלי טעינה כפולה), ואם הוא נכשל (רשת / SHA לא תואם)
// ההבטחה מתאפסת, כך שהבקשה הבאה מנסה שוב במקום להיתקע על כישלון שמור עד שהפונקציה עולה מחדש.
import { createClient } from "npm:@supabase/supabase-js@2.119.0";

// ---- מוצמד בכל פריסה (נוצר מ-dist/deploy/manifest.json) ----
const LIB_PATH = "rever-api/<commit>/api.bundle.js"; // בתוך ה-bucket rever-deploy (אפשרות B)
const LIB_SHA256 = "<sha256 hex>";
const CODE_PATH = "rever-api/<commit>/Code.gs";
const CODE_SHA256 = "<sha256 hex>";

const URL_ = Deno.env.get("SUPABASE_URL")!.replace(/\/$/, "");
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
/** קובץ מה-bucket הפרטי rever-deploy (service key), נבדק מול SHA-256 מוצמד. לא תואם = לא רץ */
async function fetchPinned(path: string, sha: string): Promise<string> {
  const r = await fetch(`${URL_}/storage/v1/object/rever-deploy/${path}`, { headers: { Authorization: `Bearer ${SERVICE}`, apikey: SERVICE } });
  if (!r.ok) throw new Error(`loader: ${path}: ${r.status}`);
  const buf = await r.arrayBuffer();
  const got = hex(await crypto.subtle.digest("SHA-256", buf));
  if (got !== sha) throw new Error(`loader: ${path}: sha256 mismatch`);
  return new TextDecoder().decode(buf);
}

type Handler = (req: Request) => Promise<Response>;
async function init(): Promise<Handler> {
  const [lib, code] = await Promise.all([fetchPinned(LIB_PATH, LIB_SHA256), fetchPinned(CODE_PATH, CODE_SHA256)]);
  const module = { exports: {} as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  new Function("module", "exports", lib)(module, module.exports); // חבילת esbuild (cjs)
  const { makeHandler, makeRealtime } = module.exports;
  const db = createClient(URL_, SERVICE, { auth: { persistSession: false } });
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  return makeHandler(db, code, console.error, {
    realtime: anon ? makeRealtime(URL_, SERVICE, anon) : undefined,
    tokenSecret: Deno.env.get("REVER_TOKEN_SECRET") || undefined,
    mcpEnabled: Deno.env.get("REVER_MCP_ENABLED") === "1",
  });
}

let p: Promise<Handler> | undefined;
const ready = () => (p ??= init().catch((e) => {
  p = undefined; // כישלון לא נשמר: הבקשה הבאה מנסה שוב
  throw e;
}));

Deno.serve(async (req) => {
  let h: Handler;
  try {
    h = await ready();
  } catch (e) {
    console.error(e);
    const origin = req.headers.get("origin");
    const cors: Record<string, string> = origin === "https://rever-app.pages.dev" ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {};
    return new Response(JSON.stringify({ error: "תקלה זמנית. נסו שוב בעוד רגע", code: "net" }), { status: 503, headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
  }
  return h(req);
});
