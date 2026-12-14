/**
 * שרת פיילוט מקומי: אותו rever-api (handler + Code.gs) מעל Postgres אמיתי בזיכרון (pglite, כל המיגרציות).
 * נתונים סינתטיים בלבד. בלי גוגל, בלי Realtime (ההפצה בין עובדים = רענון/חזרה לחלון, כמו בלי Realtime בייצור).
 * הרצה: node --import tsx tests/pilot-server.ts [port]  → http://localhost:PORT/functions/v1/rever-api
 * כתובת /__pilot/seed מחזירה את פרטי הבדיקה (קודים סינתטיים), /__pilot/sql (POST) = שאילתת קריאה לבדיקות.
 */
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const PORT = Number(process.argv[2] ?? 4600);
const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

(async () => {
  const pg = await freshPg();
  const handle = makeHandler(pgSupabase(pg), CODE, (e) => console.error("[server]", e), { devOrigins: true });
  const post = async (body: object): Promise<R> => (await handle(new Request("http://localhost/f", { method: "POST", headers: { "cf-connecting-ip": "10.0.0.1" }, body: JSON.stringify(body) }))).json();

  // ---- זריעה: 4 עובדים, 10 אירועים סגורים ----
  const PIN = { gal: "111111", liel: "222222", arad: "333333", sapir: "444444" };
  const gal = (await post({ action: "setup_first", name: "גל", pin: PIN.gal })).token as string;
  const staff: R[] = [
    { id: "liel", name: "ליאל", role: "admin", can_prices: true, can_finance: true, can_delete: true, can_templates: true },
    { id: "arad", name: "ארד", role: "team" },
    { id: "sapir", name: "ספיר", role: "team", can_prices: true },
  ];
  for (const s of staff) {
    const r = await post({ action: "upsert", token: gal, table: "members", row: { ...s, active: true } });
    if (!r.ok) throw new Error("member " + s.id + ": " + JSON.stringify(r));
    const p = await post({ action: "set_pin", token: gal, staff_id: s.id, pin: (PIN as R)[s.id] });
    if (!p.ok) throw new Error("pin " + s.id + ": " + JSON.stringify(p));
  }
  const events: R[] = [];
  for (let i = 1; i <= 10; i++) {
    const id = "P" + String(i).padStart(2, "0");
    const d = new Date(Date.UTC(2027, 1 + (i % 6), 3 + i)).toISOString().slice(0, 10);
    const row = { id, name: `זוג פיילוט ${i}`, phone: "05000000" + String(i).padStart(2, "0"), email: `pilot${i}@example.com`, status: "won", event_type: "חתונה", event_date: d, venue: `אולם בדיוני ${i}`, guests: 200 + i * 10, price: 40000 + i * 1000, source: "פיילוט", created_at: "2026-11-01T00:00:00Z", notes: `הערה פנימית סודית ${i}` };
    const r = await post({ action: "upsert", token: gal, table: "leads", row });
    if (!r.ok) throw new Error("lead " + id + ": " + JSON.stringify(r));
    events.push({ id, name: row.name, date: d });
  }
  console.log(`[pilot] seeded: 4 staff, ${events.length} events`);

  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
    try {
      if (url.pathname === "/__pilot/seed") {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ pins: PIN, events }));
      }
      if (url.pathname === "/__pilot/sql" && req.method === "POST") {
        const { sql, params } = JSON.parse(body.toString() || "{}");
        const rows = (await pg.query(sql, params ?? [])).rows;
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify(rows));
      }
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
      if (!headers.has("cf-connecting-ip")) headers.set("cf-connecting-ip", req.socket.remoteAddress ?? "127.0.0.1");
      const r = await handle(new Request(url, { method: req.method, headers, body: req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS" ? undefined : body }));
      const out: R = {};
      r.headers.forEach((v, k) => (out[k] = v));
      res.writeHead(r.status, out);
      res.end(Buffer.from(await r.arrayBuffer()));
    } catch (e) {
      console.error("[pilot] request failed", e);
      res.writeHead(500);
      res.end("pilot server error");
    }
  });
  server.listen(PORT, () => console.log(`[pilot] listening http://localhost:${PORT}/functions/v1/rever-api`));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
