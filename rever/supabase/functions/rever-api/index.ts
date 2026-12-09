// rever-api: השרת של רבר על Supabase. מריץ את apps-script/Code.gs כמו שהוא, מול Postgres במקום גוגל שיטס.
// פריסה עם verify_jwt = false: ההזדהות היא של Code.gs עצמו (קוד עובד / קוד זוג, באסימונים חתומים).
// אחרי שינוי ב-Code.gs: npm run edge (מעדכן את code.ts) ואז פריסה מחדש.
import { createClient } from "npm:@supabase/supabase-js@2.119.0";
import source from "./code.ts";
import { makeHandler } from "./handler.ts";
import { makeRealtime } from "./realtime.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
// localhost מורשה רק כשמגדירים REVER_DEV_ORIGINS=1 (פיתוח). בייצור: רק האתר
// Realtime: "נקישה" לערוץ של כרטיס אחרי שמירה (realtime.ts). בלי SUPABASE_ANON_KEY: בלי Realtime (הרענון הרגיל נשאר)
const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const realtime = anon ? makeRealtime(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, anon) : undefined;
// כתובת חיבור ה-AI (rever-mcp), להצגה למנהל כשהוא יוצר מפתח
const mcpUrl = Deno.env.get("SUPABASE_URL")!.replace(/\/$/, "") + "/functions/v1/rever-mcp";
// REVER_TOKEN_SECRET (אופציונלי): מפתח החתימה מ-Edge secrets במקום app_config.SECRET. REVER_MCP_ENABLED=1: מפתחות חיבור ה-AI זמינים
Deno.serve(
  makeHandler(db, source, console.error, {
    devOrigins: Deno.env.get("REVER_DEV_ORIGINS") === "1",
    realtime,
    mcpUrl,
    mcpPathKeys: Deno.env.get("REVER_MCP_PATH_KEYS") === "1",
    tokenSecret: Deno.env.get("REVER_TOKEN_SECRET") || undefined,
    mcpEnabled: Deno.env.get("REVER_MCP_ENABLED") === "1",
  }),
);
