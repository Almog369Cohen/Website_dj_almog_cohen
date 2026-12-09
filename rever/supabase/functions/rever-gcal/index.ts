// rever-gcal: קריאה מיומן Google (gcal.ts), קריאה בלבד: אף פעם לא כותב לגוגל. פריסה עם verify_jwt = false: הזדהות באסימון עובד של Code.gs
// (מנהל), ב-state חתום (החזרה מגוגל), ובסוד של ה-cron (x-cron-secret). מדריך: docs/GOOGLE-CALENDAR.md
// Secrets: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GCAL_CRON_SECRET, ואופציונלי SITE_URL (ברירת מחדל: rever-app.pages.dev),
// REVER_TOKEN_SECRET (מפתח החתימה), ALLOWED_GOOGLE_EMAILS (רשימת חשבונות Google מותרים, מופרדים בפסיק)
import { createClient } from "npm:@supabase/supabase-js@2.119.0";
import source from "../rever-api/code.ts";
import { makeRealtime } from "../rever-api/realtime.ts";
import { makeGcal } from "./gcal.ts";

const url = Deno.env.get("SUPABASE_URL")!.replace(/\/$/, ""), service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(url, service, { auth: { persistSession: false } });
const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const gcal = makeGcal(db, source, {
  clientId: Deno.env.get("GOOGLE_CLIENT_ID"),
  clientSecret: Deno.env.get("GOOGLE_CLIENT_SECRET"),
  cronSecret: Deno.env.get("GCAL_CRON_SECRET"),
  siteUrl: Deno.env.get("SITE_URL") ?? "https://rever-app.pages.dev",
  selfUrl: url + "/functions/v1/rever-gcal",
  realtime: anon ? makeRealtime(url, service, anon) : undefined,
  devOrigins: Deno.env.get("REVER_DEV_ORIGINS") === "1",
  tokenKey: Deno.env.get("GCAL_TOKEN_KEY") || undefined,
  tokenKeyOld: Deno.env.get("GCAL_TOKEN_KEY_OLD") || undefined,
  tokenSecret: Deno.env.get("REVER_TOKEN_SECRET") || undefined,
  allowedEmails: Deno.env.get("ALLOWED_GOOGLE_EMAILS") || undefined,
});
Deno.serve(gcal.handle);
