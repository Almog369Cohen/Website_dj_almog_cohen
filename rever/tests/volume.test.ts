/**
 * נפח אמיתי מול Postgres אמיתי (REVER_PG_URL): 1,100 לידים (~3KB), 60 אירועים, 15,000 מוזמנים, 20,000 שורות היסטוריה.
 * מודד p50 / p95 לכל פעולה דרך ה-Edge (handler) כמו בייצור. יעד: p95 < 2 שניות. נתונים סינתטיים בלבד.
 * REVER_LAT=ms: עיכוב לכל שאילתה (כמו Edge ↔ מסד ב-Supabase). REVER_VOL_JSON=קובץ: כותב את המספרים.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import pg from "pg";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { pgSupabase } from "./pg-supabase";

const URL0 = process.env.REVER_PG_URL;
if (!URL0) {
  console.log("דילוג: REVER_PG_URL לא מוגדר (בדיקת הנפח רצה מול Postgres אמיתי)");
  process.exit(0);
}
const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
const LAT = Number(process.env.REVER_LAT || 0);
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))];

(async () => {
  const pool = new pg.Pool({ connectionString: URL0, max: 20 });
  await pool.query(`drop schema if exists public cascade; create schema public; drop schema if exists storage cascade; create schema storage;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);`);
  for (const r of ["anon", "authenticated", "service_role"]) await pool.query(`do $$ begin create role ${r}; exception when duplicate_object then null; end $$;`);
  const dir = new URL("../supabase/migrations/", import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await pool.query(readFileSync(new URL(f, dir), "utf8"));

  // עיכוב לכל שאילתה (כמו ברשת)
  let queries = 0;
  const q0 = pool.query.bind(pool);
  const slow = Object.assign(Object.create(pool), {
    query: async (...a: unknown[]) => {
      queries++;
      if (LAT) await new Promise((r) => setTimeout(r, LAT));
      return (q0 as (...x: unknown[]) => Promise<unknown>)(...a);
    },
  });
  const handle = makeHandler(pgSupabase(slow), CODE, () => {});
  const post = async (body: object) => (await handle(new Request("https://x/f", { method: "POST", headers: { "cf-connecting-ip": "9.9.9." + Math.floor(Math.random() * 200) }, body: JSON.stringify(body) }))).json();

  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
  await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true, can_prices: true, can_delete: true } });
  await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" });
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token;

  // ---- זריעה ישירה (מהירה) ----
  const t0 = Date.now();
  const pad = "ט".repeat(1400); // ~3KB לליד (UTF-8)
  await pool.query(`insert into leads (id, name, phone, email, status, event_type, source, created_at, notes, call_notes, row_rev)
    select 'L' || g, 'זוג סינתטי ' || g, '05' || lpad(g::text, 8, '0'), 'x' || g || '@example.com',
      case when g <= 60 then 'won' else (array['new','talk','meeting','quote','lost'])[1 + g % 5] end, 'חתונה', 'שאלון', now() - (g || ' hours')::interval,
      $1, $1, 1 from generate_series(1, 1100) g`, [pad]);
  await pool.query(`update leads set event_date = (current_date + (g || ' days')::interval)::date from generate_series(1, 60) g where id = 'L' || g`);
  await pool.query(`insert into event_plans (id, timeline, suppliers, row_rev) select 'L' || g, $1, $2, 1 from generate_series(1, 60) g`, [
    JSON.stringify(Array.from({ length: 10 }, (_, i) => ({ id: "t" + i, time: "20:00", title: "שלב " + i }))),
    JSON.stringify(Array.from({ length: 8 }, (_, i) => ({ id: "s" + i, role: "ספק", name: "ספק " + i, category: "dj" }))),
  ]);
  await pool.query(`insert into guests (id, lead_id, name, phone, count, rsvp, rev) select 'g' || g, 'L' || (1 + g % 60), 'אורח ' || g, '052' || lpad(g::text, 7, '0'), 2, 'pending', 0 from generate_series(1, 15000) g`);
  await pool.query(`insert into activities (id, lead_id, kind, text, at) select 'a' || g, 'L' || (1 + g % 1100), 'note', 'שיחה סינתטית מספר ' || g, now() - (g || ' minutes')::interval from generate_series(1, 20000) g`);
  await pool.query(`insert into tasks (id, title, status, lead_id, created_by, row_rev) select 'tk' || g, 'משימה ' || g, 'open', 'L' || (1 + g % 60), 'arad', 1 from generate_series(1, 200) g`);
  await pool.query(`insert into calendar_items (id, kind, title, start, row_rev) select 'c' || g, 'meeting', 'פגישה ' || g, now() + (g || ' hours')::interval, 1 from generate_series(1, 500) g`);
  await pool.query(`insert into suppliers (id, category, name, row_rev) select 'sp' || g, 'dj', 'ספק ' || g, 1 from generate_series(1, 80) g`);
  await pool.query(`update event_plans set portal_token = 'tok_volume' || lpad(id, 20, 'x'), portal_enabled = true, portal_code = '482913', portal_code_ver = 1 where id = 'L1'`);
  // הזריעה "ישנה" (לפני שעה), כמו במצב רגיל: הרענון המצטבר רואה רק מה שהשתנה עכשיו
  for (const t of ["members", "leads", "activities", "calendar_items", "templates", "payments", "expenses", "docs", "settings", "event_plans", "suppliers", "tasks", "files", "guests"])
    await pool.query(`alter table ${t} disable trigger rever_sync; update ${t} set sync_at = now() - interval '1 hour'; alter table ${t} enable trigger rever_sync;`);
  const seedMs = Date.now() - t0;
  const size = (await pool.query(`select pg_size_pretty(pg_database_size(current_database())) s`)).rows[0].s;

  // ---- מדידה ----
  const results: Record<string, { p50: number; p95: number; n: number; queries: number }> = {};
  const measure = async (name: string, n: number, fn: (i: number) => Promise<unknown>) => {
    const xs: number[] = [];
    const q = queries;
    for (let i = 0; i < n; i++) {
      const s = performance.now();
      await fn(i);
      xs.push(performance.now() - s);
    }
    results[name] = { p50: Math.round(pct(xs, 50)), p95: Math.round(pct(xs, 95)), n, queries: Math.round((queries - q) / n) };
  };
  let rev = 1;
  await measure("load", 10, async () => {
    const r = await post({ action: "load", token: arad });
    assert.ok(r.db, JSON.stringify(r).slice(0, 200));
  });
  // רענון ברקע (כל 15-60 שניות): רק מה שהשתנה מאז הטעינה הקודמת
  let last = await post({ action: "load", token: arad });
  await measure("load (delta)", 10, async (i) => {
    await pool.query(`update leads set notes = 'רקע ' || $1 where id = 'L700'`, [String(i)]);
    const r = await post({ action: "load", token: arad, since: last.since, pk: last.pk });
    assert.ok(r.delta && r.db.leads.some((l: { id: string }) => l.id === "L700"), JSON.stringify(r).slice(0, 200));
    last = r;
  });
  await measure("load_card (250 guests)", 10, async () => {
    const r = await post({ action: "load_card", token: arad, id: "L2" });
    assert.ok(r.guests.length >= 200, JSON.stringify(r).slice(0, 200));
  });
  await measure("upsert (lead)", 20, async (i) => {
    const L = (await pool.query(`select * from leads where id = 'L500'`)).rows[0];
    const r = await post({ action: "upsert", token: arad, table: "leads", row: { ...L, created_at: L.created_at.toISOString(), notes: "עדכון " + i }, base: { ...L, created_at: L.created_at.toISOString() } });
    assert.ok(r.ok, JSON.stringify(r));
  });
  await measure("patch (lead field)", 20, async (i) => {
    const r = await post({ action: "patch", token: arad, table: "leads", id: "L501", ops: [{ op: "field", col: "notes", value: "p" + i, base: i ? "p" + (i - 1) : pad }] });
    assert.ok(r.ok, JSON.stringify(r));
  });
  const session = (await post({ action: "portal_login", portal_token: "tok_volume" + "L1".padStart(20, "x"), code: "482913" })).session;
  assert.ok(session);
  await measure("portal_view", 20, async () => {
    const r = await post({ action: "portal_view", session });
    assert.ok(r.view, JSON.stringify(r).slice(0, 200));
  });
  await measure("guests_save (1 of 250)", 20, async (i) => {
    const g = (await pool.query(`select * from guests where id = 'g60'`)).rows[0];
    const r = await post({ action: "guests_save", token: arad, lead_id: g.lead_id, upserts: [{ ...g, notes: "n" + i, rev: Number(g.rev) + 1 }], deletes: [] });
    assert.ok(r.ok, JSON.stringify(r));
    rev++;
  });
  await measure("lead_merge", 10, async (i) => {
    const a = 200 + i * 2, b = a + 1;
    const r = await post({ action: "lead_merge", token: gal, keep: "L" + a, other: "L" + b, role: "החתן" });
    assert.ok(r.ok, JSON.stringify(r));
  });
  await measure("login", 10, async () => {
    const r = await post({ action: "login", staff_id: "arad", pin: "333333" });
    assert.ok(r.token, JSON.stringify(r));
  });
  await measure("staff (לפני כניסה)", 10, async () => {
    assert.ok((await post({ action: "staff" })).staff);
  });

  console.log(`נפח: 1,100 לידים · 60 אירועים · 15,000 מוזמנים · 20,000 היסטוריה (${size}, זריעה ${seedMs}ms)${LAT ? ` · עיכוב ${LAT}ms לשאילתה` : ""}`);
  for (const [k, v] of Object.entries(results)) console.log(`  ${k.padEnd(24)} p50 ${String(v.p50).padStart(5)}ms  p95 ${String(v.p95).padStart(5)}ms  (${v.queries} שאילתות לפעולה)`);
  if (process.env.REVER_VOL_JSON) writeFileSync(process.env.REVER_VOL_JSON, JSON.stringify({ lat: LAT, size, results }, null, 2));
  const slowOnes = Object.entries(results).filter(([, v]) => v.p95 >= 2000);
  await pool.end();
  if (process.env.REVER_VOL_STRICT === "1") assert.deepEqual(slowOnes.map(([k]) => k), [], "p95 מעל 2 שניות");
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
