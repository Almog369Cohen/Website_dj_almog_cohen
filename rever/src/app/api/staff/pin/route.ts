import { NextResponse } from "next/server";
import { adminDb } from "@/lib/server/db";
import { currentMember } from "@/lib/server/access";
import { cookieOpts, COOKIE, hashPin, makeSession, validNewPin as validPin } from "@/lib/server/session";
import { LOCK_MIN, pinAttempt } from "@/lib/server/pinGuard";

export const dynamic = "force-dynamic";

/**
 * קביעת / איפוס קוד לעובד. מנהלים לכל אחד; עובד רק לעצמו.
 * קוד לעצמי דורש את הקוד הנוכחי. כל החלפה מעלה את pin_ver ומנתקת אסימונים קודמים (לעצמי: מקבלים חדש).
 */
export async function POST(req: Request) {
  try {
    const me = await currentMember();
    if (!me) return NextResponse.json({ error: "לא מחובר" }, { status: 401 });
    const { staff_id, pin, old_pin } = await req.json();
    if (typeof staff_id !== "string" || !validPin(pin)) return NextResponse.json({ error: "קוד של 6-8 ספרות" }, { status: 400 });
    if (me.role !== "admin" && staff_id !== me.id) return NextResponse.json({ error: "רק מנהלים יכולים לעשות את זה. אפשר לבקש ממנהל" }, { status: 403 });
    const db = adminDb();
    const { data: m } = await db.from("members").select("id,pin_hash,pin_ver").eq("id", staff_id).maybeSingle();
    if (!m) return NextResponse.json({ error: "העובד לא נמצא" }, { status: 404 });
    const self = staff_id === me.id;
    if (self && m.pin_hash) {
      // ניסיון שגוי נספר באותה נעילה של הכניסה: טוקן גנוב לא יכול לנחש את הקוד דרך החלפה
      const r = await pinAttempt(staff_id, old_pin);
      if (r === "locked") return NextResponse.json({ error: `יותר מדי ניסיונות. נסו שוב בעוד ${LOCK_MIN} דקות` }, { status: 429 });
      if (r === "busy") return NextResponse.json({ error: "נסו שוב בעוד רגע" }, { status: 429 });
      if (r !== "ok") return NextResponse.json({ error: "הקוד הנוכחי שגוי" }, { status: 403 });
    }
    const ver = (Number(m.pin_ver) || 0) + 1;
    const { error } = await db.from("members").update({ pin_hash: hashPin(pin), failed_attempts: 0, locked_until: null, pin_ver: ver }).eq("id", staff_id);
    if (error) throw error;
    const res = NextResponse.json({ ok: true });
    if (self) res.cookies.set(COOKIE, makeSession(staff_id, ver), cookieOpts);
    return res;
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
