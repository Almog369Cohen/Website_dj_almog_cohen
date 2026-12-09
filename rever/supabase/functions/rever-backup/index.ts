// rever-backup: גיבוי לילי (backup.ts). פריסה עם verify_jwt = false: הזדהות באסימון מנהל של Code.gs, או בסוד ה-cron (x-cron-secret).
// Secrets: BACKUP_CRON_SECRET. אופציונלי: BACKUP_KEY (הצפנת הגיבוי), REVER_TOKEN_SECRET (מפתח החתימה). מדריך: docs/BACKUP.md
import { createClient } from "npm:@supabase/supabase-js@2.119.0";
import source from "../rever-api/code.ts";
import { makeBackupFn, supabaseStore } from "./backup.ts";

const url = Deno.env.get("SUPABASE_URL")!.replace(/\/$/, ""), service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(url, service, { auth: { persistSession: false } });
const fn = makeBackupFn(db, source, {
  cronSecret: Deno.env.get("BACKUP_CRON_SECRET"),
  store: supabaseStore(db),
  devOrigins: Deno.env.get("REVER_DEV_ORIGINS") === "1",
  tokenSecret: Deno.env.get("REVER_TOKEN_SECRET") || undefined,
  backupKey: Deno.env.get("BACKUP_KEY") || undefined,
});
Deno.serve(fn.handle);
