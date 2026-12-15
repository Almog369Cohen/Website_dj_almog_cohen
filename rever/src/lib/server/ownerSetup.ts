import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { adminDb } from "./db";
import { hashPin, validNewPin } from "./session";

/**
 * קוד הקמה חד-פעמי לבעלים (owner_setup), המקבילה בשרת Next ל-ownerSetup_ ב-apps-script/Code.gs.
 * מנהל פעיל בלי קוד אישי קובע קוד בעצמו עם קוד הקמה שנכתב ישירות במסד (app_config.owner_setup_code).
 * הקוד לא נרשם, לא מוחזר ולא נכנס לגיבוי. טעות = הודעה כללית אחת. הצלחה = הקוד נמחק.
 * הקבועים וההודעות חייבים להתאים ל-OWNER_SETUP_* ב-Code.gs (נבדק ב-tests/owner-setup.test.ts)
 */
export const OWNER_SETUP_KEY = "owner_setup_code";
export const OWNER_SETUP_MIN = 8;
export const OWNER_SETUP_MAX_FAILS = 3;
export const OWNER_SETUP_LOCK_MIN = 60;
export const OWNER_SETUP_ERROR = "קוד ההקמה לא נכון או שפג";
export const OWNER_SETUP_LOG = "קוד הוגדר בקוד הקמה";

export type OwnerSetupResult = { ok: true; id: string; pin_ver: number } | { ok: false; error: string; status: number };

/** השוואה בזמן קבוע: HMAC (מפתח אקראי לכל בדיקה) של שני הצדדים, כך שגם האורך לא דולף */
function sameSecret(a: string, b: string) {
  const k = randomBytes(32);
  return timingSafeEqual(createHmac("sha256", k).update(a).digest(), createHmac("sha256", k).update(b).digest());
}

export async function ownerSetup(staffId: unknown, setup: unknown, pin: unknown): Promise<OwnerSetupResult> {
  const fail = (status = 401): OwnerSetupResult => ({ ok: false, error: OWNER_SETUP_ERROR, status });
  if (!validNewPin(pin)) return { ok: false, error: "קוד חדש: 6-8 ספרות", status: 400 };
  if (typeof staffId !== "string" || !staffId) return fail();
  const db = adminDb();
  const { data: m } = await db.from("members").select("id,active,role,pin_hash,failed_attempts,locked_until,pin_ver,tok_ver").eq("id", staffId).maybeSingle();
  if (!m || !m.active || m.role !== "admin" || m.pin_hash) return fail();
  if (m.locked_until && new Date(m.locked_until) > new Date()) return { ok: false, error: `יותר מדי ניסיונות. נסו שוב בעוד ${OWNER_SETUP_LOCK_MIN} דקות`, status: 429 };
  // הניסיון נספר לפני הבדיקה, ב"השווה והחלף" על המונה (כמו pinGuard): בקשות במקביל לא עוקפות את הנעילה
  const tries = (Number(m.failed_attempts) || 0) + 1;
  const lock = tries >= OWNER_SETUP_MAX_FAILS;
  const { data: reserved } = await db
    .from("members")
    .update(lock ? { failed_attempts: tries, locked_until: new Date(Date.now() + OWNER_SETUP_LOCK_MIN * 60_000).toISOString() } : { failed_attempts: tries })
    .eq("id", m.id)
    .eq("failed_attempts", m.failed_attempts ?? 0)
    .select("id");
  if (!reserved?.length) return { ok: false, error: "נסו שוב בעוד רגע", status: 429 };
  const { data: cfg } = await db.from("app_config").select("key,value").eq("key", OWNER_SETUP_KEY).maybeSingle();
  const stored = String(cfg?.value ?? "");
  const given = typeof setup === "string" ? setup : "";
  const same = sameSecret(given, stored); // תמיד מחושב, גם כשאין קוד
  if (!(same && stored.length >= OWNER_SETUP_MIN && given.length >= OWNER_SETUP_MIN && given.length <= 200)) return fail();
  const ver = (Number(m.pin_ver) || 0) + 1;
  const now = new Date().toISOString();
  // רק אם עדיין אין קוד (שתי בקשות במקביל: רק אחת מצליחה)
  const { data: done, error } = await db
    .from("members")
    .update({ pin_hash: hashPin(pin), failed_attempts: 0, locked_until: null, last_login: now, pin_ver: ver, tok_ver: (Number(m.tok_ver) || 0) + 1 })
    .eq("id", m.id)
    .is("pin_hash", null)
    .select("id");
  if (error) throw error;
  if (!done?.length) return fail();
  const del = await db.from("app_config").delete().eq("key", OWNER_SETUP_KEY); // חד-פעמי
  if (del.error) throw del.error;
  await db.from("app_config").upsert({ key: "owner_setup_log", value: JSON.stringify({ at: now, id: m.id, text: OWNER_SETUP_LOG }) }, { onConflict: "key" });
  return { ok: true, id: m.id, pin_ver: ver };
}
