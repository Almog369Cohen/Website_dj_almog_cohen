import { NextResponse } from "next/server";
import { DbUserError } from "@/lib/pgError";
import { Conflict, currentMember, deleteRow, Forbidden, Gone, isTable, readAll, staffGuestsSave, staffTasksSave, writeRow } from "@/lib/server/access";

export const dynamic = "force-dynamic";

const fail = (e: unknown) =>
  NextResponse.json({ error: e instanceof Error ? e.message : String(e), code: e instanceof Conflict ? "conflict" : e instanceof Gone ? "gone" : undefined }, { status: e instanceof Conflict ? 409 : e instanceof Forbidden ? 403 : e instanceof DbUserError ? 400 : 500 });

export async function GET() {
  try {
    const me = await currentMember();
    if (!me) return NextResponse.json({ error: "לא מחובר" }, { status: 401 });
    return NextResponse.json(await readAll(me));
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  try {
    const me = await currentMember();
    if (!me) return NextResponse.json({ error: "לא מחובר" }, { status: 401 });
    const body = await req.json();
    if (body?.action === "tasks") {
      if (typeof body.id !== "string" || !body.id) return NextResponse.json({ error: "חסר id" }, { status: 400 });
      return NextResponse.json(await staffTasksSave(me, body.id, { tasks: body.tasks, dismissed: body.dismissed, rev: body.rev }));
    }
    if (body?.action === "guests") return NextResponse.json(await staffGuestsSave(me, body.lead_id, { upserts: body.upserts, deletes: body.deletes }));
    const { table, row, base } = body;
    if (!isTable(table)) return NextResponse.json({ error: "משהו השתבש בשמירה. רעננו ונסו שוב" }, { status: 400 });
    const r = await writeRow(me, table, row, base && typeof base === "object" ? base : null); // base: רק מה שהשתנה נכתב
    return NextResponse.json({ ok: true, notice: r?.notice });
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(req: Request) {
  try {
    const me = await currentMember();
    if (!me) return NextResponse.json({ error: "לא מחובר" }, { status: 401 });
    const u = new URL(req.url);
    const table = u.searchParams.get("table");
    const id = u.searchParams.get("id");
    if (!isTable(table) || !id) return NextResponse.json({ error: "בקשה לא תקינה" }, { status: 400 });
    await deleteRow(me, table, id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
