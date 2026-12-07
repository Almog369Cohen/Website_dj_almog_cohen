/**
 * טעינה לפי צורך (Edge מול Postgres אמיתי, pglite): הטעינה הכללית בלי מוזמנים / היסטוריה (באים בכרטיס),
 * רענון מצטבר (רק מה שהשתנה + מה שנמחק), הרשאות שהשתנו = טעינה מלאה, וגוף בקשה גדול מדי נדחה.
 * נתונים סינתטיים בלבד.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler, MAX_BODY } from "../supabase/functions/rever-api/handler.ts";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown>) => (await fn(), console.log(`✓ ${++n}. ${name}`));
const tick = () => new Promise((r) => setTimeout(r, 15));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

(async () => {
  const pg = await freshPg();
  const handle = makeHandler(pgSupabase(pg), CODE, (e) => console.error("api:", e), { syncOverlapMs: 0 });
  const post = async (body: object): Promise<R> => (await handle(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  assert.ok(gal);
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
  const lead = (id: string, extra: R = {}) => post({ action: "upsert", token: gal, table: "leads", row: { id, name: "ליד " + id, phone: "050000000" + id.slice(-1), status: "new", event_type: "חתונה", source: "אתר", created_at: "2026-01-01T00:00:00Z", ...extra } });
  for (const id of ["S1", "S2", "S3"]) assert.ok((await lead(id)).ok);
  assert.ok((await post({ action: "guests_save", token: gal, lead_id: "S1", upserts: [{ id: "g1", lead_id: "S1", name: "אורח א" }, { id: "g2", lead_id: "S1", name: "אורח ב" }], deletes: [] })).ok);
  assert.ok((await post({ action: "upsert", token: gal, table: "activities", row: { id: "a1", lead_id: "S1", kind: "note", text: "שיחה ראשונה" } })).ok);

  await ok("טעינה כללית: בלי מוזמנים והיסטוריה של כרטיסים פעילים (מסומנים כחלקיים); הכרטיס מביא אותם", async () => {
    const l = await post({ action: "load", token: gal });
    assert.equal(l.db.leads.length, 3);
    assert.equal(l.db.guests.length, 0);
    assert.equal(l.db.activities.length, 0);
    assert.deepEqual(l.partial, ["guests", "activities"]);
    assert.ok(l.since && l.pk);
    const c = await post({ action: "load_card", token: gal, id: "S1" });
    assert.deepEqual(c.guests.map((g: R) => g.id).sort(), ["g1", "g2"]);
    assert.ok(c.activities.some((a: R) => a.id === "a1"));
  });

  await ok("ארכיון: המוזמנים וההיסטוריה של לידים בארכיון כן באים (מסך הארכיון סופר אותם)", async () => {
    assert.ok((await lead("S3", { archived_at: "2026-02-01T00:00:00Z" })).ok);
    assert.ok((await post({ action: "upsert", token: gal, table: "activities", row: { id: "a3", lead_id: "S3", kind: "note", text: "בארכיון" } })).ok);
    const l = await post({ action: "load", token: gal });
    assert.ok(l.db.activities.some((a: R) => a.id === "a3"));
    assert.ok(!l.db.activities.some((a: R) => a.id === "a1"));
  });

  await ok("רענון מצטבר: רק מה שהשתנה מאז, ומה שנמחק חוזר ברשימת המחיקות; הצוות תמיד מלא", async () => {
    const first = await post({ action: "load", token: gal });
    await tick();
    assert.ok((await lead("S1", { name: "ליד S1 עודכן" })).ok);
    { assert.ok((await lead("S2", { archived_at: "2026-02-01T00:00:00Z" })).ok); const r = await post({ action: "remove", token: gal, table: "leads", id: "S2" }); assert.ok(r.ok, JSON.stringify(r)); }
    assert.ok((await post({ action: "guests_save", token: gal, lead_id: "S1", upserts: [], deletes: ["g2"] })).ok);
    const d = await post({ action: "load", token: gal, since: first.since, pk: first.pk });
    assert.equal(d.delta, true, JSON.stringify({ s: first.since, pk: first.pk, dpk: d.pk, d: String(JSON.stringify(d)).slice(0, 300), now: new Date().toISOString() }));
    assert.deepEqual(d.db.leads.map((r: R) => r.id), ["S1"]);
    assert.equal(d.db.leads[0].name, "ליד S1 עודכן");
    assert.ok(d.deleted.leads.includes("S2"));
    assert.ok(d.deleted.guests.includes("g2"));
    assert.equal(d.db.members.length, 2);
    assert.ok(d.partial.includes("leads") && !d.partial.includes("members"));
    // ומיד אחרי: אין כלום חדש
    await tick();
    const e = await post({ action: "load", token: gal, since: d.since, pk: d.pk });
    assert.equal(e.db.leads.length, 0);
    assert.deepEqual(e.deleted, {});
  });

  await ok("רענון מצטבר והרשאות העובד השתנו (קיבל מחירים): טעינה מלאה, כדי שמה שנחשף ייטען", async () => {
    assert.ok((await lead("S1", { price: 12345 })).ok);
    const a = await post({ action: "load", token: arad });
    assert.equal(a.db.leads.find((r: R) => r.id === "S1").price, undefined);
    assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true, can_prices: true } })).ok);
    await tick();
    const b = await post({ action: "load", token: arad, since: a.since, pk: a.pk });
    assert.notEqual(b.delta, true);
    assert.equal(b.db.leads.find((r: R) => r.id === "S1").price, 12345);
    assert.notEqual(b.pk, a.pk);
  });

  await ok("נקודת התחלה ישנה / עתידית / לא תקינה = טעינה מלאה", async () => {
    for (const since of ["2020-01-01T00:00:00Z", new Date(Date.now() + 3_600_000).toISOString(), "לא תאריך"]) {
      const l = await post({ action: "load", token: gal, since, pk: "x" });
      assert.notEqual(l.delta, true, since);
      assert.ok(l.db.leads.length >= 2);
    }
  });

  await ok("גוף בקשה מעל 1MB נדחה (413) בלי לגעת במסד", async () => {
    const big = "א".repeat(MAX_BODY + 10);
    const r = await handle(new Request("https://x/f", { method: "POST", body: JSON.stringify({ action: "upsert", token: gal, table: "leads", row: { id: "S9", name: "x", notes: big } }) }));
    assert.equal(r.status, 413);
    assert.equal((await pg.query("select 1 from leads where id = 'S9'")).rows.length, 0);
  });

  console.log(`כל ${n} בדיקות הטעינה לפי צורך עברו`);
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
