// rever-api: השרת של רבר על Supabase. מריץ את apps-script/Code.gs כמו שהוא, מול Postgres במקום גוגל שיטס.
// פריסה עם verify_jwt = false: ההזדהות היא של Code.gs עצמו (קוד עובד / קוד זוג, באסימונים חתומים).
// אחרי שינוי ב-Code.gs: npm run edge (מעדכן את code.ts) ואז פריסה מחדש.
import { createClient } from "npm:@supabase/supabase-js@2";
import source from "./code.ts";
import { makeHandler } from "./handler.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
Deno.serve(makeHandler(db, source));
