/**
 * בדיקת עומס מול Postgres אמיתי (לא pglite): 5 לקוחות (4 עובדים + טאב שני של גל) × 50 פעולות במקביל על אותו כרטיס,
 * דרך ה-Edge (handler) עם Pool של חיבורים, כלומר במקביל באמת, עם נעילות אמיתיות.
 * כולל: שורות משלי, אותו שדה שכולם משנים, מחיקה מול עריכה, צ'קליסט ורשימת ערכים. תנאי: אפס אובדנים.
 * רץ רק כש-REVER_PG_URL מוגדר (למשל postgres://rever:rever@localhost/rever_test). מוחק ובונה את הסכמה מחדש.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import pg from "pg";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { pgSupabase } from "./pg-supabase";

const URL0 = process.env.REVER_PG_URL;
if (!URL0) {
  console.log("דילוג: REVER_PG_URL לא מוגדר (בדיקת העומס רצה מול Postgres אמיתי)");
  process.exit(0);
}
const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");

(async () => {
  const pool = new pg.Pool({ connectionString: URL0, max: 20 });
  await pool.query(`drop schema if exists public cascade; create schema public; drop schema if exists storage cascade; create schema storage;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);`);
  for (const r of ["anon", "authenticated", "service_role"]) await pool.query(`do $$ begin create role ${r}; exception when duplicate_object then null; end $$;`);
  const dir = new URL("../supabase/migrations/", import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await pool.query(readFileSync(new URL(f, dir), "utf8"));

  const handle = makeHandler(pgSupabase(pool), CODE, () => {});
  const post = async (body: object) => (await handle(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
  for (const [id, name, pin] of [["liel", "ליאל", "222222"], ["arad", "ארד", "333333"], ["sapir", "ספיר", "444444"]]) {
    await post({ action: "upsert", token: gal, table: "members", row: { id, name, role: "team", active: true, can_prices: true, can_finance: true, can_delete: true } });
    await post({ action: "set_pin", token: gal, staff_id: id, pin });
  }
  const tok = async (id: string, pin: string) => (await post({ action: "login", staff_id: id, pin })).token as string;
  const galId = (await pool.query<{ id: string }>(`select id from members where name = 'גל'`)).rows[0].id;
  const clients = [
    { c: "gal", token: gal },
    { c: "gal2", token: await tok(galId, "111111") }, // טאב שני של גל
    { c: "liel", token: await tok("liel", "222222") },
    { c: "arad", token: await tok("arad", "333333") },
    { c: "sapir", token: await tok("sapir", "444444") },
  ];
  await post({ action: "upsert", token: gal, table: "leads", row: { id: "L1", name: "עומס", phone: "050", status: "won", event_type: "חתונה", source: "אתר", created_at: "2026-01-01T00:00:00Z" } });
  // שורה משותפת שכולם משנים את הכותרת שלה (אותו שדה), ונוצרת לפני כולם
  await post({ action: "patch", token: gal, table: "event_plans", id: "L1", ops: [{ op: "add", col: "timeline", item: { id: "S", title: "משותף" } }] });

  const N = 50;
  let calls = 1, okCalls = 1;
  const expect = {
    title: new Map<string, string>(), // שורה שלי → הכותרת האחרונה שלי
    deleted: new Set<string>(),
    who: new Map<string, Set<string>>(), // ערכים שאחרים כתבו בשדה who של שורה (שכבר לא נמחקה)
    shared: new Set<string>(),
    checks: [] as string[],
    tags: [] as string[],
    requests: new Set<string>(),
  };
  const t0 = Date.now();
  await Promise.all(
    clients.map(async ({ c, token }, ci) => {
      const mine: string[] = [];
      for (let i = 0; i < N; i++) {
        const ops: object[] = [];
        const k = i % 7;
        if (k === 0 || !mine.length) {
          const id = `r-${c}-${i}`;
          mine.push(id);
          ops.push({ op: "add", col: "timeline", item: { id, title: "", time: "" } });
          expect.title.set(id, "");
        } else if (k === 1 || k === 4) {
          const id = mine[mine.length - 1];
          const t = `${c} ${i}`;
          ops.push({ op: "set", col: "timeline", id, fields: { title: t }, was: { title: expect.title.get(id) } });
          expect.title.set(id, t);
        } else if (k === 2) {
          ops.push({ op: "set", col: "timeline", id: "S", fields: { title: `${c} ${i}` }, was: { title: "משותף" } }); // אותו שדה: האחרון קובע
          expect.shared.add(`${c} ${i}`);
        } else if (k === 3) {
          // עריכה של שורה של מישהו אחר (שדה אחר: who). אולי הוא מוחק אותה באותו זמן: מחיקה גוברת
          const other = clients[(ci + 1) % clients.length].c;
          const target = [...expect.title.keys()].filter((x) => x.startsWith(`r-${other}-`)).pop();
          if (target) {
            ops.push({ op: "set", col: "timeline", id: target, fields: { who: `${c} ${i}` } });
            (expect.who.get(target) ?? expect.who.set(target, new Set()).get(target)!).add(`${c} ${i}`);
          }
          ops.push({ op: "padd", col: "extra_checks", value: `${c}-${i}` });
          expect.tags.push(`${c}-${i}`);
        } else if (k === 5 && mine.length > 1) {
          const id = mine.shift()!; // מוחק שורה ישנה שלי (שאולי מישהו עורך עכשיו)
          ops.push({ op: "del", col: "timeline", id, was_rev: 0 });
          expect.deleted.add(id);
        } else {
          ops.push({ op: "pset", col: "checklist", path: [`${c}-${i}`], value: true }, { op: "field", col: "requests", value: `בקשה ${c} ${i}` });
          expect.checks.push(`${c}-${i}`);
          expect.requests.add(`בקשה ${c} ${i}`);
        }
        if (!ops.length) continue;
        calls++;
        const r = await post({ action: "patch", token, table: "event_plans", id: "L1", ops });
        assert.ok(r.ok, JSON.stringify(r));
        assert.ok(!r.results.some((x: { status: string }) => x.status === "denied"), JSON.stringify(r));
        okCalls++;
      }
    }),
  );
  const ms = Date.now() - t0;
  const row = (await pool.query<{ timeline: string; extra_checks: string; checklist: string; requests: string; row_rev: number }>(`select timeline, extra_checks, checklist, requests, row_rev from event_plans where id = 'L1'`)).rows[0];
  const tl = JSON.parse(row.timeline) as { id: string; title?: string; who?: string }[];
  const byId = new Map(tl.map((x) => [x.id, x]));
  let lost = 0;
  const miss = (m: string) => (lost++, console.log("✗ " + m));
  for (const [id, t] of expect.title) {
    if (expect.deleted.has(id)) {
      if (byId.has(id)) miss(`שורה שנמחקה חזרה: ${id}`);
      continue;
    }
    const x = byId.get(id);
    if (!x) miss(`שורה חסרה: ${id}`);
    else if ((x.title ?? "") !== t) miss(`כותרת אבדה: ${id} = "${x.title}" במקום "${t}"`);
  }
  for (const [id, vals] of expect.who) {
    const x = byId.get(id);
    if (x && !expect.deleted.has(id) && !vals.has(String(x.who))) miss(`who לא אחד מהערכים שנשלחו: ${id} = ${x.who}`);
  }
  if (!expect.shared.has(String(byId.get("S")?.title))) miss(`השורה המשותפת: "${byId.get("S")?.title}" לא אחד מהערכים`);
  const tags = JSON.parse(row.extra_checks) as string[];
  for (const t of expect.tags) if (!tags.includes(t)) miss(`ערך ברשימה אבד: ${t}`);
  const ck = JSON.parse(row.checklist) as Record<string, boolean>;
  for (const k of expect.checks) if (ck[k] !== true) miss(`צ'קליסט אבד: ${k}`);
  if (!expect.requests.has(row.requests)) miss(`requests: ${row.requests}`);
  if (row.row_rev !== okCalls) miss(`row_rev=${row.row_rev}, אבל היו ${okCalls} שמירות שאושרו (שמירה נבלעה)`);
  await pool.end();
  assert.equal(lost, 0, `${lost} אובדנים`);
  console.log(`✓ ${clients.length} לקוחות × ${N} פעולות במקביל (${calls} קריאות, ${ms}ms) מול Postgres אמיתי: ${expect.title.size} שורות (${expect.deleted.size} נמחקו), ${expect.checks.length} סימוני צ'קליסט, ${expect.tags.length} ערכים, אותו שדה × ${expect.shared.size}: אפס אובדנים, row_rev=${row.row_rev}`);
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
