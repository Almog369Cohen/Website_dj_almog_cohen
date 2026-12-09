/**
 * rever-mcp (חיבור ChatGPT) מול Postgres אמיתי (pglite): מפתחות, כל כלי, ואבטחה.
 * כל כלי עובר דרך rever-api באותו תהליך (Code.gs + rever_patch), עם אסימון AI = עובד בלי כסף / מחיקה / הגדרות.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { createRuntime } from "../supabase/functions/rever-api/runtime.ts";
import { deps } from "../supabase/functions/rever-api/deps.ts";
import { makeMcp, KEY_RATE } from "../supabase/functions/rever-mcp/mcp.ts";
import { TOOLS } from "../supabase/functions/rever-mcp/tools.ts";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown>) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const MONEY = /"(price|cost|cost_paid|paid|amount|money_items|money_plan|payment_plan|portal_code|portal_token|contract_url)"/;

(async () => {
  const pg = await freshPg();
  const pings: { topic: string; payload: R }[] = [];
  const realtime = { url: "https://rt.test", anonKey: "anon", broadcast: async (topic: string, _e: string, payload: R) => void pings.push({ topic, payload }) };
  const MCP_URL = "https://p.test/functions/v1/rever-mcp";
  const api = makeHandler(pgSupabase(pg), CODE, (e) => console.error("api:", e), { realtime, mcpUrl: MCP_URL, mcpEnabled: true });
  const errors: unknown[] = [];
  const mcp = makeMcp(pgSupabase(pg), CODE, { realtime, log: (e) => errors.push(e) });
  const post = async (body: object) => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;

  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
  for (const [id, name, role, pin] of [["liel", "ליאל", "admin", "222222"], ["arad", "ארד", "team", "333333"]]) {
    assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id, name, role, active: true } })).ok);
    assert.ok((await post({ action: "set_pin", token: gal, staff_id: id, pin })).ok);
  }
  const liel = (await post({ action: "login", staff_id: "liel", pin: "222222" })).token;
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token;
  const now = new Date();
  const day = (d: number) => new Date(now.getTime() + d * 86400000).toISOString().slice(0, 10);
  const gam = (await post({ action: "admin_mode_unlock", token: gal, pin: "111111" })).am; // מצב מנהל: כדי לשמור עלויות לבדיקה
  const lead = (row: R) => post({ action: "upsert", token: gal, am: gam, table: "leads", row: { event_type: "חתונה", source: "שאלון", created_at: now.toISOString(), ...row } });
  assert.ok((await lead({ id: "L1", name: "דנה ויוסי", phone: "050-1111111", status: "won", handling_status: "אירוע נסגר", event_date: day(10), price: 45000, money_items: JSON.stringify([{ id: "m1", service: "הפקה", price: 45000, cost: 30000 }]), assigned_to: "liel" })).ok);
  assert.ok((await lead({ id: "L2", name: "מאיה ורון", phone: "050-2222222", status: "talk", handling_status: "פולו אפ", inquiry_at: "2026-11-01 10:00", next_followup: new Date(now.getTime() - 3600000).toISOString(), call_notes: "לחזור אחרי החגים" })).ok);
  assert.ok((await lead({ id: "L3", name: "לא רלוונטי בדיקה", phone: "050-3333333", status: "lost", handling_status: "לא רלוונטי" })).ok);
  assert.ok((await post({ action: "patch", token: gal, am: gam, table: "event_plans", id: "L1", ops: [{ op: "add", col: "suppliers", item: { id: "s1", role: "צלם", name: "סטודיו", cost: 9000, contract_url: "https://x/c.pdf" } }] })).ok);

  // ---- מפתחות ----
  let KEY = "";
  await ok("מפתח: מנהל יוצר (מוחזר פעם אחת עם הכתובת), נשמר רק sha256; עובד צוות לא יכול", async () => {
    const r = await post({ action: "ai_key_create", token: liel, label: "ChatGPT של ליאל" });
    assert.ok(r.ok && /^rvr_[A-Za-z0-9_-]{40,}$/.test(r.key), JSON.stringify(r));
    assert.equal(r.url, MCP_URL); // המפתח לא בכתובת
    KEY = r.key;
    const rows = await q("select * from ai_keys");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].hash, createHashHex(KEY));
    assert.ok(!JSON.stringify(rows).includes(KEY.slice(4)));
    const list = await post({ action: "ai_keys", token: liel });
    assert.equal(list.keys.length, 1);
    assert.ok(!JSON.stringify(list).includes(KEY.slice(4)) && !JSON.stringify(list).includes(rows[0].hash)); // הרשימה בלי המפתח ובלי ה-hash
    assert.match((await post({ action: "ai_key_create", token: arad })).error, /רק מנהלים/);
    assert.equal((await post({ action: "ai_keys", token: "bad" })).code, "auth");
  });

  const rpc = async (body: unknown, key = KEY, init: RequestInit = {}) => {
    const res = await mcp(new Request(MCP_URL, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify(body), ...init }));
    return { status: res.status, body: res.status === 202 || res.status === 405 ? null : await res.json() };
  };
  let seq = 0;
  const tool = async (name: string, args: R = {}) => {
    const r = await rpc({ jsonrpc: "2.0", id: ++seq, method: "tools/call", params: { name, arguments: args } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.result as { isError: boolean; structuredContent: R; content: { text: string }[] };
  };

  await ok("initialize + tools/list: 12 כלים, תיאור בעברית ובאנגלית, schema מדויק; אין כלי מחיקה / כסף / PIN / עובדים / הודעות", async () => {
    const init = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
    assert.equal(init.body.result.protocolVersion, "2025-06-18");
    assert.ok(init.body.result.capabilities.tools);
    assert.equal((await rpc({ jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
    const list = (await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" })).body.result.tools as R[];
    assert.deepEqual(list.map((t) => t.name), ["search_leads", "get_lead", "list_events", "get_event", "list_tasks", "today_summary", "create_lead", "update_lead", "add_task", "complete_task", "add_timeline_row", "add_note"]);
    for (const t of list) {
      assert.match(t.description, /[א-ת]/, t.name);
      assert.match(t.description, /[A-Za-z]{4}/, t.name);
      assert.equal(t.inputSchema.type, "object");
      assert.equal(t.inputSchema.additionalProperties, false);
      assert.equal(typeof t.annotations.readOnlyHint, "boolean");
      assert.doesNotMatch(t.name, /delete|remove|archive|price|pay|money|pin|member|send|portal/);
    }
    const props = JSON.stringify(list.map((t) => t.inputSchema));
    assert.doesNotMatch(props, /"(price|cost|paid|amount|money_items|portal_code|archived_at|pin)"/);
    assert.equal(list.filter((t) => t.annotations.readOnlyHint).length, 6);
    assert.equal(TOOLS.length, 12);
  });

  await ok("search_leads: ברירת מחדל בלי \"לא רלוונטי\"; סינון לפי סטאטוס / מטפל / טקסט / תאריך; בלי כסף", async () => {
    const all = (await tool("search_leads")).structuredContent;
    assert.deepEqual(all.leads.map((l: R) => l.id).sort(), ["L1", "L2"]);
    assert.deepEqual((await tool("search_leads", { status: "לא רלוונטי" })).structuredContent.leads.map((l: R) => l.id), ["L3"]);
    assert.deepEqual((await tool("search_leads", { owner: "ליאל" })).structuredContent.leads.map((l: R) => l.id), ["L1"]);
    assert.deepEqual((await tool("search_leads", { text: "החגים" })).structuredContent.leads.map((l: R) => l.id), ["L2"]);
    assert.deepEqual((await tool("search_leads", { from: "2026-10-01", to: "2026-11-30" })).structuredContent.leads.map((l: R) => l.id), ["L2"]);
    assert.equal(all.leads.find((l: R) => l.id === "L1").owner, "ליאל");
    assert.doesNotMatch(JSON.stringify(all), MONEY);
    assert.ok((await tool("search_leads", { owner: "מישהו" })).isError);
  });

  await ok("get_lead / get_event / list_events: כל השדות, לו\"ז וספקים, אבל אף מחיר / עלות / חוזה / קוד", async () => {
    const l = (await tool("get_lead", { id: "L1" })).structuredContent;
    assert.equal(l.lead.handling_status, "אירוע נסגר");
    const e = (await tool("get_event", { id: "L1" })).structuredContent;
    assert.deepEqual(e.suppliers, [{ role: "צלם", name: "סטודיו", phone: null, category: null }]);
    for (const out of [l, e]) {
      assert.doesNotMatch(JSON.stringify(out), MONEY);
      assert.ok(!JSON.stringify(out).includes("45000") && !JSON.stringify(out).includes("9000") && !JSON.stringify(out).includes("c.pdf"));
    }
    assert.deepEqual((await tool("list_events")).structuredContent.events.map((x: R) => x.id), ["L1"]);
    assert.equal((await tool("list_events", { when: "no_date" })).structuredContent.count, 0);
    assert.ok((await tool("get_lead", { id: "NOPE" })).isError);
  });

  await ok("update_lead: סטאטוס טיפול + הערות שיחה + מטפל + איזורים; סטאטוס פנימי מתעדכן; \"ליאל (AI)\" ב-updated_by ובהיסטוריה; נקישה לכרטיס", async () => {
    pings.length = 0;
    const r = (await tool("update_lead", { id: "L2", fields: { handling_status: "נקבעה פגישה", call_notes: "נקבעה פגישה ליום ראשון", owner: "ליאל", regions: ["צפון", "ירושלים"] } })).structuredContent;
    assert.ok(r.ok, JSON.stringify(r));
    const row = (await q("select * from leads where id = 'L2'"))[0];
    assert.deepEqual([row.handling_status, row.status, row.call_notes, row.assigned_to, JSON.parse(row.regions)], ["נקבעה פגישה", "meeting", "נקבעה פגישה ליום ראשון", "liel", ["צפון", "ירושלים"]]);
    assert.equal(row.updated_by, "ליאל (AI)");
    const acts = await q("select * from activities where lead_id = 'L2' order by at");
    assert.ok(acts.some((a) => /^🤖 ליאל \(AI\) עדכן דרך ChatGPT: .*סטאטוס טיפול → נקבעה פגישה/.test(a.text) && a.by === "liel"), JSON.stringify(acts.map((a) => a.text)));
    assert.ok(pings.some((p) => p.topic.startsWith("card:") && p.payload.by === "ליאל (AI)"));
  });

  await ok("כסף חסום: update_lead עם price = שגיאה; אסימון AI ישירות ל-rever-api: מחיר / עלות / ארכיון / מחיקה / PIN / עובדים / קוד הזוג נחסמים", async () => {
    const bad = await tool("update_lead", { id: "L1", fields: { price: 1 } as R });
    assert.ok(bad.isError && /לא מורשה.*price/.test(bad.content[0].text));
    const ai = await aiToken("liel");
    const load = await post({ action: "load", token: ai });
    assert.ok(load.db && !load.renew);
    assert.doesNotMatch(JSON.stringify(load.db.leads), /"price"|money_items|45000/);
    const L1 = load.db.leads.find((x: R) => x.id === "L1");
    assert.ok((await post({ action: "upsert", token: ai, table: "leads", row: { ...L1, price: 1, money_items: "[]" }, base: L1 })).ok);
    const row = (await q("select price, money_items from leads where id = 'L1'"))[0];
    assert.equal(Number(row.price), 45000);
    assert.match(row.money_items, /30000/);
    const p = await post({ action: "patch", token: ai, table: "leads", id: "L1", ops: [{ op: "field", col: "archived_at", value: now.toISOString() }, { op: "field", col: "price", value: 2 }] });
    assert.deepEqual(p.results.map((x: R) => x.status), ["denied", "denied"]);
    const pp = await post({ action: "patch", token: ai, table: "event_plans", id: "L1", ops: [{ op: "field", col: "requests", value: "x" }, { op: "set", col: "suppliers", id: "s1", fields: { cost: 1 } }, { op: "field", col: "portal_code", value: "123456" }] });
    assert.deepEqual(pp.results.map((x: R) => x.status), ["denied", "denied", "denied"]);
    assert.match((await post({ action: "admin_mode_unlock", token: ai, pin: "222222" })).error, /לא זמין|אין הרשאה/); // AI: אף פעם מצב מנהל
    await q("update leads set exp_fee_type = 'fixed', exp_fee_value = 7777, exp_fee_vat = 'excl' where id = 'L1'");
    assert.doesNotMatch(JSON.stringify((await post({ action: "load", token: ai, am: gam })).db.leads), /30000|fee_|7777/); // גם עם אסימון של מישהו אחר; גם שכר הפקה צפוי
    const pf = await post({ action: "patch", token: ai, table: "leads", id: "L1", ops: [{ op: "field", col: "exp_fee_value", value: 1 }] });
    assert.deepEqual(pf.results.map((x: R) => x.status), ["denied"]);
    for (const b of [{ action: "remove", table: "tasks", id: "x" }, { action: "set_pin", staff_id: "liel", pin: "999999" }, { action: "upsert", table: "members", row: { id: "liel", name: "x", role: "admin", active: true } }, { action: "upsert", table: "settings", row: { id: "main" } }, { action: "upsert", table: "payments", row: { id: "p1", lead_id: "L1", amount: 1 } }, { action: "portal_preview", portal_token: "x" }, { action: "ai_key_create" }]) {
      const r = await post({ ...b, token: ai });
      assert.ok(r.error, JSON.stringify(b));
    }
    assert.equal((await q("select count(*)::int c from ai_keys"))[0].c, 1);
  });

  await ok("add_task → במשימות + בכרטיס (נקישה לערוץ המשרד); list_tasks; complete_task", async () => {
    pings.length = 0;
    const r = (await tool("add_task", { title: "לשלוח לו\"ז לזוג", lead_id: "L1", assignee: "גל", due: day(1) })).structuredContent;
    assert.ok(r.ok);
    // L1 הוא אירוע נסגר עם תאריך עתידי: יש לו גם משימות מהתבנית (מיגרציה 023), בלי אחראי
    const t = (await q("select * from tasks where template_id is null"))[0];
    assert.deepEqual([t.title, t.lead_id, t.assignee, t.status, t.created_by], ['לשלוח לו"ז לזוג', "L1", (await q("select id from members where name = 'גל'"))[0].id, "open", "liel"]);
    assert.ok(pings.some((p) => p.topic.startsWith("office:") && p.payload.tables?.includes("tasks")));
    const list = (await tool("list_tasks", { lead_id: "L1", assignee: "גל" })).structuredContent;
    assert.deepEqual([list.count, list.tasks[0].assignee, list.tasks[0].lead_name], [1, "גל", "דנה ויוסי"]);
    assert.ok((await tool("complete_task", { id: t.id })).structuredContent.ok);
    assert.equal((await q("select status from tasks where id = $1", [t.id]))[0].status, "done");
    assert.equal((await tool("list_tasks", { assignee: "גל" })).structuredContent.count, 0);
  });

  await ok("add_timeline_row + add_note + create_lead: נשמר, מסומן (AI), ונקישה לכרטיס", async () => {
    pings.length = 0;
    assert.ok((await tool("add_timeline_row", { lead_id: "L1", time: "19:30", title: "קבלת פנים", who: "גל" })).structuredContent.ok);
    const tl = JSON.parse((await q("select timeline from event_plans where id = 'L1'"))[0].timeline);
    assert.deepEqual(tl.map((x: R) => [x.time, x.title, x.who]), [["19:30", "קבלת פנים", "גל"]]);
    assert.equal((await q("select updated_by from event_plans where id = 'L1'"))[0].updated_by, "ליאל (AI)");
    assert.ok(pings.some((p) => p.topic.startsWith("card:")));
    assert.ok((await tool("add_timeline_row", { lead_id: "L1", time: "בערב", title: "x" })).isError);
    assert.ok((await tool("add_note", { lead_id: "L1", text: "הזוג ביקשו שיר כניסה" })).structuredContent.ok);
    assert.ok((await q("select text from activities where lead_id = 'L1'")).some((a) => a.text === "🤖 ליאל (AI): הזוג ביקשו שיר כניסה"));
    const c = (await tool("create_lead", { name: "נועה ועידו", phone: "052-7777777", handling_status: "פולו אפ", preferred_date: "קיץ 2027", regions: ["מרכז (רחובות עד הרצליה)"], source: "פייסבוק" })).structuredContent;
    const row = (await q("select * from leads where id = $1", [c.id]))[0];
    assert.deepEqual([row.name, row.status, row.handling_status, row.preferred_date, row.source, row.updated_by], ["נועה ועידו", "talk", "פולו אפ", "קיץ 2027", "פייסבוק", "ליאל (AI)"]);
    assert.ok((await tool("create_lead", { name: "בלי טלפון", phone: "" })).isError);
  });

  await ok("today_summary: פולואפ שהגיע, אירוע השבוע? (בעוד 10 ימים: לא), לידים חדשים", async () => {
    const s = (await tool("today_summary")).structuredContent;
    assert.ok(s.date && Array.isArray(s.followups_due) && Array.isArray(s.tasks_due));
    assert.ok(s.new_leads_24h.some((l: R) => l.name === "נועה ועידו"));
    assert.equal(s.events_this_week.length, 0);
    assert.doesNotMatch(JSON.stringify(s), MONEY);
  });

  await ok("פרוטוקול: GET = 405, שיטה לא מוכרת = -32601, כלי לא מוכר = -32602, batch, JSON שבור = -32700, Bearer עובד גם", async () => {
    assert.equal((await mcp(new Request(MCP_URL, { method: "GET", headers: { Authorization: `Bearer ${KEY}` } }))).status, 405);
    assert.equal((await rpc({ jsonrpc: "2.0", id: 9, method: "resources/list" })).body.error.code, -32601);
    assert.equal((await rpc({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "delete_lead", arguments: {} } })).body.error.code, -32602);
    const b = await rpc([{ jsonrpc: "2.0", id: 1, method: "ping" }, { jsonrpc: "2.0", method: "notifications/x" }, { jsonrpc: "2.0", id: 2, method: "ping" }]);
    assert.deepEqual(b.body.map((x: R) => x.id), [1, 2]);
    const broken = await mcp(new Request(MCP_URL, { method: "POST", headers: { Authorization: `Bearer ${KEY}` }, body: "{" }));
    assert.equal((await broken.json()).error.code, -32700);
    const bearer = await mcp(new Request(MCP_URL, { method: "POST", headers: { Authorization: `Bearer ${KEY}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) }));
    assert.equal(bearer.status, 200);
    // מפתח בכתובת (הדרך הישנה): נדחה, גם מפתח תקין
    const inPath = await mcp(new Request(`${MCP_URL}/${KEY}`, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) }));
    assert.equal(inPath.status, 401);
    assert.match((await inPath.json()).error.message, /רק בכותרת Authorization/);
    // מצב זמני (REVER_MCP_PATH_KEYS=1, עד OAuth): גם בכתובת
    const legacy = makeMcp(pgSupabase(pg), CODE, { allowPathKey: true });
    assert.equal((await legacy(new Request(`${MCP_URL}/${KEY}`, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) }))).status, 200);
  });

  await ok("אבטחה: בלי מפתח / מפתח מזויף / מבוטל / עובד מושבת / לא מנהל / קוד אישי הוחלף = 401", async () => {
    const st = async (key: string) => (await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, key)).status;
    assert.equal((await mcp(new Request(MCP_URL, { method: "POST", body: "{}" }))).status, 401);
    assert.equal(await st("rvr_" + "A".repeat(43)), 401);
    assert.equal(await st("nonsense"), 401);
    assert.equal(await st(KEY), 200);
    // עובד מושבת
    await q("update members set active = false where id = 'liel'");
    assert.equal(await st(KEY), 401);
    await q("update members set active = true where id = 'liel'");
    // לא מנהל
    await q("update members set role = 'team' where id = 'liel'");
    assert.equal(await st(KEY), 401);
    await q("update members set role = 'admin' where id = 'liel'");
    assert.equal(await st(KEY), 200);
    // החלפת קוד אישי מבטלת
    assert.ok((await post({ action: "set_pin", token: gal, staff_id: "liel", pin: "555555" })).ok);
    assert.equal(await st(KEY), 401);
    const liel2 = (await post({ action: "login", staff_id: "liel", pin: "555555" })).token;
    const k2 = (await post({ action: "ai_key_create", token: liel2 })).key;
    assert.equal(await st(k2), 200);
    // ביטול
    const id2 = (await post({ action: "ai_keys", token: liel2 })).keys.find((k: R) => !k.revoked).id;
    assert.ok((await post({ action: "ai_key_revoke", token: liel2, id: id2 })).ok);
    assert.equal(await st(k2), 401);
    // הודעת 401 ברורה + WWW-Authenticate
    const res = await mcp(new Request(MCP_URL, { method: "POST", headers: { Authorization: `Bearer ${k2}` }, body: "{}" }));
    assert.equal(res.headers.get("www-authenticate"), 'Bearer realm="rever"');
    assert.match((await res.json()).error.message, /Unauthorized/);
    KEY = (await post({ action: "ai_key_create", token: liel2 })).key;
  });

  await ok(`מגבלת קצב לכל מפתח: ${KEY_RATE} בדקה, ואז 429`, async () => {
    let last = 200;
    for (let i = 0; i <= KEY_RATE + 1 && last === 200; i++) last = (await rpc({ jsonrpc: "2.0", id: i, method: "ping" })).status;
    assert.equal(last, 429);
  });

  assert.deepEqual(errors, []);
  console.log(`כל ${n} בדיקות חיבור ה-AI (rever-mcp) עברו`);

  async function aiToken(member: string) {
    const rt = createRuntime(CODE, deps);
    const config = Object.fromEntries((await q("select key, value from app_config")).map((r) => [r.key, r.value]));
    const m = (await q("select * from members where id = $1", [member]))[0];
    return rt.invoke({ tables: rt.normalize({ members: [m] }), config }, "makeToken_", [m.id, m.pin_ver, false, true]).result as string;
  }
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});

function createHashHex(s: string) {
  return deps.sha256(s).map((b) => b.toString(16).padStart(2, "0")).join("");
}
