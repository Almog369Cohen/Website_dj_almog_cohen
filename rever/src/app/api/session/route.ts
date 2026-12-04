import { NextResponse } from "next/server";
import { adminDb, verifyGoogle } from "@/lib/server/db";
import { cookieOpts, COOKIE, makeSession, validPin } from "@/lib/server/session";
import { currentMember } from "@/lib/server/access";

export const dynamic = "force-dynamic";
import { LOCK_MIN, pinAttempt } from "@/lib/server/pinGuard";

/** מי מחובר עכשיו */
export async function GET() {
  try {
    const me = await currentMember();
    return me ? NextResponse.json({ me }) : NextResponse.json({ me: null }, { status: 401 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

/** כניסת עובד: חשבון גוגל מורשה + בחירת עובד + קוד אישי */
export async function POST(req: Request) {
  try {
    if (!(await verifyGoogle(req))) return NextResponse.json({ error: "החשבון הזה לא מורשה" }, { status: 403 });
    const { staff_id, pin } = await req.json();
    if (typeof staff_id !== "string" || !validPin(pin)) return NextResponse.json({ error: "קוד לא תקין" }, { status: 400 });
    const db = adminDb();
    const { data: m } = await db.from("members").select("id,active,pin_hash,failed_attempts,locked_until,pin_ver").eq("id", staff_id).maybeSingle();
    if (!m || !m.active) return NextResponse.json({ error: "העובד לא נמצא" }, { status: 404 });
    if (m.locked_until && new Date(m.locked_until) > new Date()) {
      return NextResponse.json({ error: `יותר מדי ניסיונות. נסו שוב בעוד ${LOCK_MIN} דקות` }, { status: 429 });
    }
    // אותה בדיקה כמו בהחלפת קוד (pinGuard): הניסיון נשמר ב"השווה והחלף" לפני הבדיקה
    const r = await pinAttempt(m.id, pin);
    if (r === "busy") return NextResponse.json({ error: "נסו שוב בעוד רגע" }, { status: 429 });
    if (r === "locked") return NextResponse.json({ error: `הקוד ננעל ל-${LOCK_MIN} דקות` }, { status: 401 });
    if (r === "wrong") return NextResponse.json({ error: "קוד שגוי" }, { status: 401 });
    await db.from("members").update({ last_login: new Date().toISOString() }).eq("id", m.id);
    const res = NextResponse.json({ ok: true });
    res.cookies.set(COOKIE, makeSession(m.id, m.pin_ver), cookieOpts);
    return res;
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

/** החלפת עובד / יציאה */
export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, "", { ...cookieOpts, maxAge: 0 });
  return res;
}
