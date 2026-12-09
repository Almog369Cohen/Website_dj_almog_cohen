// rever-mcp: חיבור ChatGPT למערכת של רבר (MCP על Streamable HTTP). ההזדהות במפתח AI אישי (הגדרות → "🤖 חיבור ל-ChatGPT"),
// לא ב-JWT של Supabase: פריסה עם verify_jwt = false (supabase/config.toml).
// משתמש ב-Code.gs (rever-api/code.ts) ובאותו handler: אחרי שינוי ב-Code.gs צריך לפרוס גם את rever-api וגם את rever-mcp.
import { createClient } from "npm:@supabase/supabase-js@2.119.0";
import source from "../rever-api/code.ts";
import { makeRealtime } from "../rever-api/realtime.ts";
import { makeMcp } from "./mcp.ts";

const url = Deno.env.get("SUPABASE_URL")!, service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(url, service, { auth: { persistSession: false } });
const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
// מפתח רק בכותרת Authorization. REVER_MCP_PATH_KEYS=1: זמני, גם בכתובת (ל-ChatGPT בלי OAuth)
Deno.serve(makeMcp(db, source, { realtime: anon ? makeRealtime(url, service, anon) : undefined, allowPathKey: Deno.env.get("REVER_MCP_PATH_KEYS") === "1", tokenSecret: Deno.env.get("REVER_TOKEN_SECRET") || undefined }));
