import "server-only";
import { adminDb } from "./db";
import { checkPin } from "./session";

export const MAX_TRIES = 5;
export const LOCK_MIN = 10;

/**
 * בדיקת קוד אישי, משותפת לכניסה ולהחלפת קוד לעצמי (אותה נעילה).
 * הניסיון נשמר לפני הבדיקה, ב"השווה והחלף" על המונה: בקשות במקביל לא עוקפות את הנעילה.
 * מחזיר "ok" / "wrong" / "locked" / "busy" (מישהו אחר ניסה בדיוק עכשיו).
 */
export async function pinAttempt(staffId: string, pin: unknown): Promise<"ok" | "wrong" | "locked" | "busy"> {
  const db = adminDb();
  const { data: m } = await db.from("members").select("id,pin_hash,failed_attempts,locked_until").eq("id", staffId).maybeSingle();
  if (!m) return "wrong";
  if (m.locked_until && new Date(m.locked_until) > new Date()) return "locked";
  const tries = (m.failed_attempts ?? 0) + 1;
  const lock = tries >= MAX_TRIES;
  const { data: reserved } = await db
    .from("members")
    .update(lock ? { failed_attempts: 0, locked_until: new Date(Date.now() + LOCK_MIN * 60_000).toISOString() } : { failed_attempts: tries })
    .eq("id", m.id)
    .eq("failed_attempts", m.failed_attempts ?? 0)
    .select("id");
  if (!reserved?.length) return "busy";
  if (!checkPin(String(pin ?? ""), m.pin_hash)) return lock ? "locked" : "wrong";
  await db.from("members").update({ failed_attempts: 0, locked_until: null }).eq("id", m.id);
  return "ok";
}
