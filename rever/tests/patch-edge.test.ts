/** פעולת patch ב-Edge מול Postgres אמיתי (pglite): הרשאות של Code.gs נשמרות, ואף שינוי לא נעלם גם במקביל */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown>) => (await fn(), console.log(`✓ ${++n}. ${name}`));

(async () => {
  const pg = await freshPg();
  const pings: { topic: string; event: string; payload: Record<string, unknown> }[] = [];
  const realtime = { url: "https://rt.test", anonKey: "anon-key", broadcast: async (topic: string, event: string, payload: Record<string, unknown>) => void pings.push({ topic, event, payload }) };
  const handle = makeHandler(pgSupabase(pg), CODE, () => {}, { realtime });
  const post = async (body: object) => (await handle(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
  assert.ok(gal);
  for (const [id, name, pin, extra] of [["arad", "ארד", "333333", {}], ["sapir", "ספיר", "444444", { can_prices: true }], ["liel", "ליאל", "222222", { can_prices: true, can_finance: true, can_delete: true }]] as const) {
    assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id, name, role: "team", active: true, ...extra } })).ok);
    assert.ok((await post({ action: "set_pin", token: gal, staff_id: id, pin })).ok);
  }
  const tok = async (id: string, pin: string) => (await post({ action: "login", staff_id: id, pin })).token as string;
  const T = { gal, arad: await tok("arad", "333333"), sapir: await tok("sapir", "444444"), liel: await tok("liel", "222222") };
  assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { id: "L1", name: "דנה", phone: "050", status: "won", event_type: "חתונה", source: "אתר", created_at: "2026-01-01T00:00:00Z" } })).ok);
  const patch = (token: string, table: string, ops: object[], am?: string) => post({ action: "patch", token, table, id: "L1", ops, am });
  const amOf = async (token: string, pin: string) => (await post({ action: "admin_mode_unlock", token, pin })).am as string; // מצב מנהל
  const row = async (t: string) => (await pg.query<Record<string, unknown>>(`select * from ${t} where id = 'L1'`)).rows[0];
  const list = async (t: string, col: string) => JSON.parse(String((await row(t))[col] ?? "[]")) as Record<string, unknown>[];

  await ok("כרטיס חדש: 4 עובדים במקביל, כל אחד מוסיף שורה ואז כותרת (Promise.all) = 4 שורות עם 4 כותרות", async () => {
    const who = [["gal", T.gal], ["arad", T.arad], ["sapir", T.sapir], ["liel", T.liel]] as const;
    await Promise.all(who.map(async ([w, t]) => {
      const a = await patch(t, "event_plans", [{ op: "add", col: "timeline", item: { id: "r-" + w, time: "", title: "" } }]);
      assert.ok(a.ok, JSON.stringify(a));
      const b = await patch(t, "event_plans", [{ op: "set", col: "timeline", id: "r-" + w, fields: { title: "כותרת " + w }, was: { title: "" } }]);
      assert.equal(b.results[0].status, "ok", JSON.stringify(b));
    }));
    assert.deepEqual((await list("event_plans", "timeline")).map((x) => x.id + "=" + x.title).sort(), who.map(([w]) => "r-" + w + "=כותרת " + w).sort());
  });

  await ok("הרשאות כמו Code.gs: עלות ספק בלי כספים לא נשמרת (השם כן); סכומים בלי מחירים נדחים; ארכיון בלי הרשאה נדחה", async () => {
    const r = await patch(T.arad, "event_plans", [{ op: "add", col: "suppliers", item: { id: "s1", role: "צלם", name: "דני", cost: 9000 } }]);
    assert.equal(r.results[0].status, "ok");
    const s = (await list("event_plans", "suppliers"))[0];
    assert.deepEqual([s.name, s.cost], ["דני", undefined]);
    await patch(T.liel, "event_plans", [{ op: "set", col: "suppliers", id: "s1", fields: { cost: 8000 } }]); // בלי מצב מנהל: לא נשמר
    assert.equal((await list("event_plans", "suppliers"))[0].cost, undefined);
    await patch(T.liel, "event_plans", [{ op: "set", col: "suppliers", id: "s1", fields: { cost: 8000 } }], await amOf(T.liel, "222222"));
    const r2 = await patch(T.arad, "event_plans", [{ op: "set", col: "suppliers", id: "s1", fields: { name: "דני כהן", cost: 1 } }]);
    assert.equal(r2.results[0].status, "ok");
    assert.deepEqual([(await list("event_plans", "suppliers"))[0].name, (await list("event_plans", "suppliers"))[0].cost], ["דני כהן", 8000]);
    const m = await patch(T.arad, "leads", [{ op: "add", col: "money_items", item: { id: "m1", service: "די ג'יי", price: 5000 } }]);
    assert.equal(m.results[0].status, "denied");
    assert.equal((await row("leads")).money_items, null);
    const ar = await patch(T.arad, "leads", [{ op: "field", col: "archived_at", value: "2027-01-01T00:00:00Z" }]);
    assert.match(ar.results[0].error, /ארכיון/);
    const ok2 = await patch(T.sapir, "leads", [{ op: "add", col: "money_items", item: { id: "m1", service: "די ג'יי", price: 5000, cost: 3000 } }]);
    assert.equal(ok2.results[0].status, "ok"); // מחירים בלי כספים: המחיר נשמר, העלות לא
    assert.deepEqual([(await list("leads", "money_items"))[0].price, (await list("leads", "money_items"))[0].cost], [5000, undefined]);
  });

  await ok("קוד הזוג, משימות הזוג וטקסט ארוך מדי לא עוברים; אסימון לא תקף = auth", async () => {
    for (const col of ["portal_code", "client_tasks"]) assert.equal((await patch(T.gal, "event_plans", [{ op: "field", col, value: "123456" }])).results[0].status, "denied");
    assert.match((await patch(T.gal, "event_plans", [{ op: "field", col: "requests", value: "x".repeat(5001) }])).results[0].error, /ארוך/);
    assert.equal((await patch("bad", "event_plans", [{ op: "field", col: "requests", value: "x" }])).code, "auth");
  });

  await ok("אותו שדה: האחרון קובע עם overwrote + מי; מחיקה של פריט שנערך = deleted_edited, בלי עלות למי שאין לו כספים", async () => {
    await patch(T.gal, "event_plans", [{ op: "set", col: "timeline", id: "r-arad", fields: { title: "של גל" }, was: { title: "כותרת arad" } }]);
    const r = await patch(T.arad, "event_plans", [{ op: "set", col: "timeline", id: "r-arad", fields: { title: "של ארד" }, was: { title: "כותרת arad" } }]);
    assert.deepEqual([r.results[0].status, r.results[0].by, r.results[0].prev], ["overwrote", "גל", { title: "של גל" }]);
    await patch(T.liel, "event_plans", [{ op: "set", col: "suppliers", id: "s1", fields: { phone: "050" } }]);
    const d = await patch(T.arad, "event_plans", [{ op: "del", col: "suppliers", id: "s1", was_rev: 0 }]);
    assert.equal(d.results[0].status, "deleted_edited");
    assert.equal(d.results[0].item.cost, undefined);
    assert.equal(d.results[0].item.phone, "050");
  });

  await ok("CAS בטבלאות שנערכות (משימה, ספק בקטלוג, יומן, תשלום): שני עובדים משנים שדות שונים באותה שורה במקביל = שניהם נשמרים", async () => {
    const rows: [string, Record<string, unknown>, Record<string, unknown>, Record<string, unknown>][] = [
      ["tasks", { id: "K1", title: "להזמין", status: "open" }, { title: "להזמין פרחים" }, { assignee: "arad" }],
      ["suppliers", { id: "SP1", category: "photo", name: "סטודיו", active: true }, { name: "סטודיו אור" }, { instagram: "or" }],
      ["calendar_items", { id: "C1", kind: "meeting", title: "פגישה", start: "2027-01-01T10:00:00.000Z" }, { title: "פגישת היכרות" }, { location: "משרד" }],
      ["payments", { id: "P1", lead_id: "L1", kind: "payment", amount: 1000, date: "2027-01-01", method: "ביט" }, { amount: 1500 }, { note: "מקדמה" }],
    ];
    for (const [t, r0, a, b] of rows) {
      assert.ok((await post({ action: "upsert", token: T.liel, table: t, row: r0 })).ok, t);
      const base = (await post({ action: "load", token: T.liel })).db[t].find((x: { id: string }) => x.id === r0.id);
      const [x, y] = await Promise.all([post({ action: "upsert", token: T.liel, table: t, row: { ...base, ...a }, base }), post({ action: "upsert", token: T.gal, table: t, row: { ...base, ...b }, base })]);
      assert.ok(x.ok && y.ok, t + JSON.stringify([x, y]));
      const now = (await pg.query<Record<string, unknown>>(`select * from ${t} where id = $1`, [r0.id])).rows[0];
      for (const [k, v] of Object.entries({ ...a, ...b })) assert.equal(String(now[k]), String(v), `${t}.${k}`);
      assert.equal(now.row_rev, 3, t);
    }
  });

  await ok("load_card: כרטיס אחד, מסונן כמו הטעינה הרגילה (בלי עלות למי שאין לו כספים) + ערוץ עם שם שאי אפשר לנחש; כל שמירה שולחת נקישה בלי נתונים", async () => {
    const c = await post({ action: "load_card", token: T.arad, id: "L1" });
    assert.equal(c.lead.id, "L1");
    assert.ok(!JSON.stringify(c.plan.suppliers ?? "").includes('"cost"'), "עלות דלפה ב-load_card");
    assert.deepEqual([c.rt.url, c.rt.key], ["https://rt.test", "anon-key"]);
    assert.match(c.rt.topic, /^card:[0-9a-f]{24}$/);
    assert.ok(!c.rt.topic.includes("L1"));
    assert.equal((await post({ action: "load_card", token: T.gal, id: "L1" })).rt.topic, c.rt.topic);
    assert.equal((await post({ action: "load_card", token: "bad", id: "L1" })).code, "auth");
    pings.length = 0;
    await patch(T.arad, "event_plans", [{ op: "field", col: "requests", value: "בלי עשן" }]);
    assert.equal(pings.length, 1);
    assert.equal(pings[0].topic, c.rt.topic);
    assert.deepEqual(Object.keys(pings[0].payload).sort(), ["by", "fields", "rev"]); // רק גרסה, שם ושמות השדות (בלי ערכים)
    assert.deepEqual(pings[0].payload.fields, ["requests"]);
    pings.length = 0;
    const base = (await post({ action: "load", token: T.gal })).db.event_plans[0];
    await post({ action: "upsert", token: T.gal, table: "event_plans", row: { ...base, partner_a: "דנה" }, base });
    assert.deepEqual(pings.map((p) => p.topic), [c.rt.topic]); // גם שמירה רגילה של הכרטיס
    assert.deepEqual(pings[0].payload.fields, ["partner_a"]);
  });

  await ok("ערוץ המשרד: הטעינה של עובד מחזירה אותו; שמירה ברשימה (משימה / ליד) = נקישה עם שמות טבלאות בלבד; כרטיס אירוע לא מקיש לכולם", async () => {
    const l = await post({ action: "load", token: T.arad });
    assert.match(l.rt.topic, /^office:[0-9a-f]{24}$/);
    assert.equal((await post({ action: "load", token: "bad" })).rt, undefined);
    const office = l.rt.topic;
    pings.length = 0;
    await post({ action: "upsert", token: T.gal, table: "tasks", row: { id: "KO", title: "משימה", status: "open" } });
    assert.deepEqual(pings.filter((p) => p.topic === office).map((p) => p.payload), [{ tables: ["tasks"] }]);
    pings.length = 0;
    await patch(T.gal, "leads", [{ op: "field", col: "venue", value: "אולם" }]);
    assert.deepEqual(pings.filter((p) => p.topic === office).map((p) => p.payload), [{ tables: ["leads"] }]);
    pings.length = 0;
    await patch(T.gal, "event_plans", [{ op: "field", col: "notes", value: "x" }]);
    assert.equal(pings.filter((p) => p.topic === office).length, 0); // יש לו ערוץ כרטיס
    assert.equal(pings.filter((p) => p.topic !== office).length, 1);
  });

  await ok("הטעינה הרגילה עובדת מול Postgres אמיתי ומחזירה את מה שנשמר בפעולות", async () => {
    const db = (await post({ action: "load", token: T.gal })).db;
    assert.ok(db.event_plans[0].timeline.includes("של ארד"));
  });

  console.log(`\nכל ${n} בדיקות patch ב-Edge (Postgres) עברו`);
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
