import { NextResponse } from "next/server";
import { verifyGoogle } from "@/lib/server/db";
import { cookieOpts, COOKIE, makeSession } from "@/lib/server/session";
import { ownerSetup } from "@/lib/server/ownerSetup";

export const dynamic = "force-dynamic";

/** קוד הקמה חד-פעמי לבעלים (owner_setup): קובע קוד אישי ונכנס ישר. מקבילה ל-ownerSetup_ ב-Code.gs */
export async function POST(req: Request) {
  try {
    if (!(await verifyGoogle(req))) return NextResponse.json({ error: "החשבון הזה לא מורשה" }, { status: 403 });
    const b = await req.json().catch(() => ({}));
    const r = await ownerSetup(b?.staff_id, b?.setup, b?.pin);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    const res = NextResponse.json({ ok: true, id: r.id });
    res.cookies.set(COOKIE, makeSession(r.id, r.pin_ver), cookieOpts);
    return res;
  } catch {
    return NextResponse.json({ error: "תקלה זמנית. נסו שוב בעוד רגע" }, { status: 500 }); // בלי פרטים פנימיים (ובלי הקוד)
  }
}
