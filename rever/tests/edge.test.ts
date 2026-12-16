// שרת ה-Edge של Supabase (rever-api): Code.gs מול Postgres. מה שלא נבדק ב-apps-script.test.mjs (שרץ גם על ה-Edge):
// שמירה של עמודות שהשתנו בלבד, השווה-והחלף בשמירה מקבילה, התאמה לסכמה ב-Supabase, ו-code.ts מעודכן.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRuntime, type Row, type Store } from "../supabase/functions/rever-api/runtime.ts";
import { CasConflict, conflictBody, persist, type DbLike } from "../supabase/functions/rever-api/persist.ts";
import { deps } from "../supabase/functions/rever-api/deps.ts";
import generatedSource from "../supabase/functions/rever-api/code.ts";
import { corsHeaders, makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { fakeSupabase } from "./fake-supabase.ts";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
const rt = createRuntime(CODE, deps);
let n = 0;
const ok = async (name: string, fn: () => unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));

/** Postgres מדומה: מחקה את מה ש-supabase-js עושה ב-update/insert/delete עם eq/is, ורושם כל פעולה */
function fakeDb(tables: Record<string, Row[]>) {
  const log: { op: string; table: string; values?: Row; filters: [string, unknown][] }[] = [];
  const db: DbLike = {
    from(table: string) {
      const filters: [string, unknown][] = [];
      let op = "", values: Row | undefined;
      const hit = () => (tables[table] ??= []).filter((r) => filters.every(([k, v]) => (v === null ? r[k] == null : r[k] === v)));
      const exec = () => {
        log.push({ op, table, values, filters: [...filters] });
        if (op === "insert") {
          const vs = (Array.isArray(values) ? values : [values]) as Row[];
          if (vs.some((v) => (tables[table] ??= []).some((r) => r.id === v.id))) return { data: null, error: { message: "duplicate key", code: "23505" } }; // כמו Postgres: מפתח ראשי
          return vs.forEach((v) => tables[table].push({ ...v })), { data: null, error: null };
        }
        if (op === "delete") return (tables[table] = tables[table].filter((r) => !hit().includes(r))), { data: null, error: null };
        const rows = hit();
        rows.forEach((r) => Object.assign(r, values));
        return { data: rows.map((r) => ({ id: r.id })), error: null };
      };
      const b = {
        update(v: Row) { op = "update"; values = v; return b; },
        insert(v: Row) { op = "insert"; values = v; return b; },
        delete() { op = "delete"; return b; },
        eq(k: string, v: unknown) { filters.push([k, v]); return b; },
        is(k: string, _v: null) { filters.push([k, null]); return b; },
        select() { return b; },
        then(res: (x: unknown) => void, rej: (e: unknown) => void) { try { res(exec()); } catch (e) { rej(e); } },
      };
      return b;
    },
  };
  return { db, log };
}

/** בקשה מלאה כמו ב-index.ts: טעינה (מהמסד המדומה) → Code.gs → שמירה */
async function request(pg: Record<string, Row[]>, config: Record<string, string>, body: object, db: DbLike) {
  const store: Store = { tables: rt.normalize(pg), config };
  const r = rt.post(store, JSON.stringify(body));
  try {
    await persist(db, r.changes, rt.tables());
  } catch (e) {
    if (e instanceof CasConflict) return { res: JSON.parse(conflictBody(e)), changes: r.changes };
    throw e;
  }
  return { res: JSON.parse(r.body), changes: r.changes };
}

(async () => {
  const config = { SECRET: "test-secret" };
  const pg: Record<string, Row[]> = Object.fromEntries(rt.tables().map((t) => [t, []]));
  const { db, log } = fakeDb(pg);

  await ok("התקנה ראשונה: מאסטר נוצר דרך ה-Edge, הקוד נשמר מוצפן, ונכנסים איתו", async () => {
    const r = await request(pg, config, { action: "setup_first", name: "גל", pin: "111111" }, db);
    assert.ok(r.res.token, JSON.stringify(r.res));
    assert.equal(pg.members.length, 1);
    assert.ok(pg.members[0].pin_hash && !String(pg.members[0].pin_hash).includes("1111"));
    const again = await request(pg, config, { action: "login", staff_id: pg.members[0].id, pin: "111111" }, db);
    assert.ok(again.res.token);
  });

  let token = "";
  await ok("שמירה: רק העמודות שהשתנו נכתבות (שאר הכרטיס לא נוגע)", async () => {
    token = (await request(pg, config, { action: "login", staff_id: pg.members[0].id, pin: "111111" }, db)).res.token;
    await request(pg, config, { action: "upsert", token, table: "leads", row: { id: "L1", name: "דנה ויובל", phone: "050", status: "won", event_type: "חתונה", source: "אתר", created_at: "2026-01-01" } }, db);
    await request(pg, config, { action: "upsert", token, table: "event_plans", row: { id: "L1", requests: "ישן", notes: "ישן", internal_notes: "סודי" } }, db);
    log.length = 0;
    const cur = rt.normalize(pg).event_plans[0];
    const r = await request(pg, config, { action: "upsert", token, table: "event_plans", row: { ...cur, requests: "בלי עשן" }, base: cur }, db);
    assert.ok(r.res.ok, JSON.stringify(r.res));
    const updates = log.filter((x) => x.op === "update" && x.table === "event_plans");
    assert.equal(updates.length, 1);
    assert.deepEqual(Object.keys(updates[0].values!).sort(), ["requests", "row_rev"]); // + גרסת השורה, בהשווה והחלף
    assert.ok(updates[0].filters.some(([k]) => k === "row_rev"), "בלי השווה והחלף על הגרסה");
    assert.equal(pg.event_plans[0].internal_notes, "סודי");
    // שמירה מקבילה מאותו מצב (שני עובדים, שתי שורות לו"ז): השנייה מקבלת התנגשות, נשלחת שוב, ושתי השורות נשמרות
    const c0 = rt.normalize(pg).event_plans[0];
    const s1 = rt.post({ tables: rt.normalize(pg), config }, JSON.stringify({ action: "upsert", token, table: "event_plans", row: { ...c0, updated_at: "2026-02-01T10:00:00.000Z", timeline: JSON.stringify([{ id: "a", time: "21:00", title: "חופה" }]) }, base: c0 }));
    const s2body = JSON.stringify({ action: "upsert", token, table: "event_plans", row: { ...c0, updated_at: "2026-02-01T10:00:01.000Z", timeline: JSON.stringify([{ id: "b", time: "23:00", title: "ריקודים" }]) }, base: c0 });
    const s2 = rt.post({ tables: rt.normalize(pg), config }, s2body);
    await persist(db, s1.changes, rt.tables());
    await assert.rejects(persist(db, s2.changes, rt.tables()), CasConflict);
    const again = await request(pg, config, JSON.parse(s2body), db); // המסך שולח שוב: השרת ממזג מול מה שנשמר
    assert.ok(again.res.ok, JSON.stringify(again.res));
    assert.deepEqual(JSON.parse(String(pg.event_plans[0].timeline)).map((x: { id: string }) => x.id).sort(), ["a", "b"]);
    // כניסה (last_login) = עדכון של עמודה אחת בעובד, לא של כל השורה
    log.length = 0;
    await request(pg, config, { action: "login", staff_id: pg.members[0].id, pin: "111111" }, db);
    const m = log.filter((x) => x.table === "members");
    assert.ok(m.length === 1 && !("pin_hash" in m[0].values!) && !("name" in m[0].values!), JSON.stringify(m));
  });

  await ok("כרטיס אירוע חדש (אין עדיין שורה): שני עובדים מוסיפים שורה ראשונה בלו\"ז במקביל, שתיהן נשמרות (insert כפול → 23505 → שליחה חוזרת ממזגת)", async () => {
    for (const [id, withBase] of [["NEW1", true], ["NEW2", false]] as const) { // NEW2: מסך ישן ששולח בלי בסיס
      await request(pg, config, { action: "upsert", token, table: "leads", row: { id, name: "חדש", phone: "050", status: "won", event_type: "חתונה", source: "אתר", created_at: "2026-01-01" } }, db);
      const body = (who: string) => JSON.stringify({ action: "upsert", token, table: "event_plans", row: { id, updated_at: "2026-03-01T10:00:00.000Z", timeline: JSON.stringify([{ id: "r-" + who, time: "", title: "שורה של " + who }]) }, ...(withBase ? { base: { id } } : {}) });
      const state = rt.normalize(pg); // שתי הבקשות קראו את אותו מצב: אין שורת אירוע
      const s1 = rt.post({ tables: state, config }, body("ליאל"));
      const s2 = rt.post({ tables: rt.normalize(pg), config }, body("גל"));
      await persist(db, s1.changes, rt.tables());
      await assert.rejects(persist(db, s2.changes, rt.tables()), CasConflict); // insert כפול
      const again = await request(pg, config, JSON.parse(body("גל")), db); // המסך שולח שוב
      assert.ok(again.res.ok, JSON.stringify(again.res));
      const titles = JSON.parse(String(pg.event_plans.find((p) => p.id === id)!.timeline)).map((x: { title: string }) => x.title).sort();
      assert.deepEqual(titles, ["שורה של גל", "שורה של ליאל"], withBase ? "עם בסיס ריק" : "בלי בסיס");
    }
  });
  await ok("4 עובדים, כל אחד מוסיף שורה בכרטיס חדש ואז כותב לה כותרת: בכל 2,520 הסדרים האפשריים כל 4 השורות והכותרות נשמרות", async () => {
    const C = ["A", "B", "C", "D"];
    const orders: string[][] = [];
    const gen = (seq: string[], left: Record<string, number>) => {
      if (seq.length === 8) return void orders.push(seq);
      for (const c of C) if (left[c]) gen([...seq, c], { ...left, [c]: left[c] - 1 });
    };
    gen([], { A: 2, B: 2, C: 2, D: 2 });
    assert.equal(orders.length, 2520);
    await request(pg, config, { action: "upsert", token, table: "leads", row: { id: "MX", name: "ארבעה", phone: "050", status: "won", event_type: "חתונה", source: "אתר", created_at: "2026-01-01" } }, db);
    const add = (c: string) => ({ id: "MX", timeline: JSON.stringify([{ id: "r" + c, time: "", title: "" }]) }); // כל מסך מכיר רק את השורה שלו
    const titled = (c: string) => ({ id: "MX", timeline: JSON.stringify([{ id: "r" + c, time: "", title: "כותרת " + c }]) });
    for (const order of orders) {
      pg.event_plans = pg.event_plans.filter((p) => p.id !== "MX"); // כרטיס חדש: אין שורה
      const done = new Set<string>();
      for (const c of order) {
        // השלב הראשון: בסיס ריק (כרטיס חדש). השני: הבסיס = מה שהמסך שלו שלח (כמו ה-store)
        const body = done.has(c) ? { row: titled(c), base: add(c) } : { row: add(c), base: { id: "MX" } };
        done.add(c);
        const r = await request(pg, config, { action: "upsert", token, table: "event_plans", ...body }, db);
        assert.ok(r.res.ok, JSON.stringify(r.res));
      }
      const tl = JSON.parse(String(pg.event_plans.find((p) => p.id === "MX")!.timeline)) as { id: string; title: string }[];
      assert.deepEqual(tl.map((x) => x.id + "=" + x.title).sort(), C.map((c) => "r" + c + "=כותרת " + c), order.join(""));
    }
    log.length = 0;
  });

  await ok("השרת מנסה שוב לבד: מישהו שמר את אותה שורה בין הטעינה לשמירה (עד 4 פעמים) → נשמר וממוזג, בלי conflict; 5 פעמים → conflict", async () => {
    const fake = fakeSupabase();
    let inject = 0, n = 0;
    const db2 = Object.assign(Object.create(fake), {
      from(t: string) {
        const b = fake.from(t);
        if (t === "event_plans") {
          const up = b.update.bind(b);
          b.update = (v: Row) => {
            if (inject > 0) { // עובד אחר שמר בדיוק עכשיו: שורה נוספת + גרסה חדשה
              inject--;
              const p = fake.tables.event_plans.find((x) => x.id === "L1")!;
              p.timeline = JSON.stringify([...JSON.parse(String(p.timeline)), { id: "x" + ++n, time: "", title: "של מישהו אחר " + n }]);
              p.row_rev = Number(p.row_rev) + 1;
            }
            return up(v);
          };
        }
        return b;
      },
    });
    const handle = makeHandler(db2, CODE, () => {});
    const post = async (body: object) => (await handle(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
    const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
    await post({ action: "upsert", token: gal, table: "leads", row: { id: "L1", name: "דנה", phone: "050", status: "won", event_type: "חתונה", source: "x", created_at: "2026-01-01" } });
    await post({ action: "upsert", token: gal, table: "event_plans", row: { id: "L1", timeline: JSON.stringify([{ id: "a", time: "", title: "א" }]) }, base: { id: "L1" } });
    const seen = { ...fake.tables.event_plans[0] };
    inject = 4;
    const r = await post({ action: "upsert", token: gal, table: "event_plans", row: { ...seen, timeline: JSON.stringify([...JSON.parse(String(seen.timeline)), { id: "b", time: "", title: "שלי" }]) }, base: seen });
    assert.ok(r.ok, JSON.stringify(r));
    assert.deepEqual(JSON.parse(String(fake.tables.event_plans[0].timeline)).map((x: { id: string }) => x.id), ["a", "x1", "x2", "x3", "x4", "b"]);
    const seen2 = { ...fake.tables.event_plans[0] };
    inject = 5;
    const r2 = await post({ action: "upsert", token: gal, table: "event_plans", row: { ...seen2, requests: "x" }, base: seen2 });
    assert.equal(r2.code, "conflict");
  });

  await ok("משימות הזוג: שתי שמירות מאותה גרסה במקביל: אחת נשמרת, השנייה מקבלת התנגשות ולא כותבת כלום", async () => {
    const T = (id: string, title: string) => ({ id, title, owner: "both", category: "guests", status: "todo", done: false, section: "before", order: 0 });
    const store: Store = { tables: rt.normalize(pg), config }; // שתי הבקשות קראו את אותו מצב
    const a = rt.post(store, JSON.stringify({ action: "tasks_save", token, id: "L1", tasks: [T("k1", "טבעות")], rev: 0 }));
    const b = rt.post(store, JSON.stringify({ action: "tasks_save", token, id: "L1", tasks: [T("k2", "רבנות")], rev: 0 }));
    assert.ok(JSON.parse(a.body).rev === 1 && JSON.parse(b.body).rev === 1); // כל אחת לבד חושבת שהצליחה
    assert.ok(a.changes.some((c) => c.expect && "client_tasks_rev" in c.expect));
    await persist(db, a.changes, rt.tables());
    const actsBefore = pg.activities.length;
    let conflict: CasConflict | null = null;
    try {
      await persist(db, b.changes, rt.tables());
    } catch (e) {
      conflict = e as CasConflict;
    }
    assert.ok(conflict instanceof CasConflict);
    assert.deepEqual(JSON.parse(conflictBody(conflict!)), { error: "הרשימה עודכנה בינתיים. טוענים מחדש", code: "conflict" });
    assert.match(String(pg.event_plans[0].client_tasks), /טבעות/);
    assert.doesNotMatch(String(pg.event_plans[0].client_tasks), /רבנות/);
    assert.equal(pg.activities.length, actsBefore); // שום כתיבה אחרת של הבקשה שנכשלה
  });

  await ok("כניסת עובד: ניסיונות שגויים במקביל לא נבלעים (השווה-והחלף על המונה)", async () => {
    const id = pg.members[0].id as string;
    const store: Store = { tables: rt.normalize(pg), config };
    const a = rt.post(store, JSON.stringify({ action: "login", staff_id: id, pin: "000000" }));
    const b = rt.post(store, JSON.stringify({ action: "login", staff_id: id, pin: "000000" }));
    await persist(db, a.changes, rt.tables());
    await assert.rejects(persist(db, b.changes, rt.tables()), CasConflict);
    assert.equal(pg.members[0].failed_attempts, 1);
    pg.members[0].failed_attempts = 0;
  });

  await ok("סדר שמירה: שורות חדשות לפי סדר הטבלאות (ליד לפני ההיסטוריה שלו), מחיקות בסדר הפוך", async () => {
    log.length = 0;
    await persist(db, [
      { table: "activities", op: "insert", id: "A9", values: { id: "A9", lead_id: "L9" } },
      { table: "leads", op: "insert", id: "L9", values: { id: "L9", name: "x" } },
      { table: "leads", op: "delete", id: "L9" },
      { table: "activities", op: "delete", id: "A9" },
    ], rt.tables());
    assert.deepEqual(log.map((x) => x.op + ":" + x.table), ["insert:leads", "insert:activities", "delete:activities", "delete:leads"]);
    // הרבה שורות חדשות באותה טבלה: בקשה אחת לכל 500
    log.length = 0;
    await persist(db, Array.from({ length: 1200 }, (_, i) => ({ table: "guests", op: "insert" as const, id: "G" + i, values: { id: "G" + i, lead_id: "L1", name: "x" } })), rt.tables());
    assert.deepEqual(log.map((x) => x.op + ":" + x.table + ":" + (x.values as unknown as Row[]).length), ["insert:guests:500", "insert:guests:500", "insert:guests:200"]);
  });

  await ok("מוזמנים מהצוות: ייבוא 1500 בבקשה אחת (Edge), שגיאה חוזרת למסך; 1501 נדחה", async () => {
    const fake = fakeSupabase();
    const handle = makeHandler(fake, CODE, () => {});
    const post = async (body: object) => (await handle(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
    const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
    await post({ action: "upsert", token: gal, table: "leads", row: { id: "L1", name: "דנה", phone: "050", status: "won", event_type: "חתונה", source: "x", created_at: "2026-01-01" } });
    const many = (n: number, p = "g") => Array.from({ length: n }, (_, i) => ({ id: p + i, name: "אורח " + i }));
    fake.ops.length = 0;
    const r = await post({ action: "guests_save", token: gal, lead_id: "L1", upserts: many(1500), deletes: [] });
    assert.equal(r.count, 1500, JSON.stringify(r));
    assert.equal(fake.ops.filter((o) => o.table === "guests" && o.op === "insert").length, 3);
    assert.ok(fake.tables.guests.every((g) => g.added_by === "גל" && g.lead_id === "L1"));
    assert.match((await post({ action: "guests_save", token: gal, lead_id: "L1", upserts: many(1, "x"), deletes: [] })).error, /1500/);
    assert.match((await post({ action: "guests_save", token: gal, lead_id: "NOPE", upserts: many(1, "y"), deletes: [] })).error, /לא נמצא/);
    assert.equal((await post({ action: "guests_save", lead_id: "L1", upserts: many(1, "z"), deletes: [] })).code, "auth");
  });

  await ok("כל עמודה ש-Code.gs מכיר קיימת בטבלה המתאימה ב-Supabase (001_init.sql), ויש app_config", () => {
    const dir = new URL("../supabase/migrations/", import.meta.url);
    const sql = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().map((f) => readFileSync(new URL(f, dir), "utf8")).join("\n"); // כל המיגרציות
    const cols: Record<string, Set<string>> = {};
    for (const m of sql.matchAll(/create table if not exists (\w+) \(([\s\S]*?)\n\);/g)) {
      cols[m[1]] = new Set([...m[2].matchAll(/^\s*"?(\w+)"?\s+\w/gm)].map((x) => x[1]));
    }
    for (const m of sql.matchAll(/alter table (\w+) add column if not exists "?(\w+)"?/g)) (cols[m[1]] ??= new Set()).add(m[2]);
    for (const m of sql.matchAll(/alter table (\w+) drop column if exists "?(\w+)"?/g)) cols[m[1]]?.delete(m[2]);
    for (const t of rt.tables()) {
      assert.ok(cols[t], `חסרה טבלה ${t}`);
      const missing = rt.columns(t).filter((c) => !cols[t].has(c));
      assert.deepEqual(missing, [], `${t}: חסרות עמודות ב-Supabase`);
    }
    assert.ok(cols.app_config?.has("key") && cols.app_config.has("value"));
  });

  await ok("code.ts מעודכן מול Code.gs (אחרי שינוי: npm run edge)", () => {
    assert.equal(generatedSource, CODE);
  });

  await ok("GET מחזיר את doGet של Code.gs", () => {
    assert.equal(JSON.parse(rt.get()).app, "rever");
  });

  await ok("בקשת HTTP מלאה: סוד נוצר פעם אחת ב-app_config, מאסטר ראשון, טעינה; CORS רק לאתר (Cloudflare Pages) ול-localhost בפיתוח; github.io לא", async () => {
    const fake = fakeSupabase();
    const handle = makeHandler(fake, CODE, () => {});
    const post = async (body: object, origin = "https://rever-app.pages.dev") => {
      const r = await handle(new Request("https://x.supabase.co/functions/v1/rever-api", { method: "POST", headers: { "content-type": "text/plain;charset=utf-8", origin }, body: JSON.stringify(body) }));
      return { r, j: await r.json() };
    };
    const { r, j } = await post({ action: "staff" });
    assert.equal(r.headers.get("access-control-allow-origin"), "https://rever-app.pages.dev");
    assert.equal(corsHeaders("https://almog369cohen.github.io")["Access-Control-Allow-Origin"], undefined); // האתר הישן ב-GitHub Pages: כבר לא
    assert.deepEqual([j.setup, j.staff.length], [true, 0]);
    assert.equal(fake.tables.app_config.length, 1);
    const setup = (await post({ action: "setup_first", name: "גל", pin: "111111" })).j;
    assert.ok(setup.token);
    const load = (await post({ action: "load", token: setup.token })).j;
    assert.equal(load.db.members[0].name, "גל");
    assert.equal(load.db.members[0].pin_hash, undefined); // לא נשלח לדפדפן
    assert.equal(fake.tables.app_config.length, 1); // לא נוצר סוד שני
    assert.match((await post({ action: "load", token: "זיוף" })).j.code, /auth/);
    assert.equal(corsHeaders("https://evil.example")["Access-Control-Allow-Origin"], undefined);
    assert.equal(corsHeaders("https://rever-app.pages.dev")["Access-Control-Allow-Origin"], "https://rever-app.pages.dev"); // Cloudflare Pages
    assert.equal(corsHeaders("https://evil.rever-app.pages.dev")["Access-Control-Allow-Origin"], undefined);
    assert.equal(corsHeaders("https://rever-app.pages.dev.evil.com")["Access-Control-Allow-Origin"], undefined);
    assert.equal(corsHeaders("http://localhost:3000")["Access-Control-Allow-Origin"], undefined); // בייצור: בלי localhost
    assert.equal(corsHeaders("http://localhost:3000", true)["Access-Control-Allow-Origin"], "http://localhost:3000"); // REVER_DEV_ORIGINS=1
    assert.match(readFileSync(new URL("../supabase/config.toml", import.meta.url), "utf8"), /\[functions\.rever-api\][\s\S]*verify_jwt = false/);
    const idx = readFileSync(new URL("../supabase/functions/rever-api/index.ts", import.meta.url), "utf8");
    assert.match(idx, /import source from "\.\/code\.ts"/);
    assert.ok(!/github|raw\.githubusercontent|fetch\(/i.test(idx), "index.ts מושך קוד מבחוץ");
    const rtSrc = readFileSync(new URL("../supabase/functions/rever-api/realtime.ts", import.meta.url), "utf8");
    assert.deepEqual([...rtSrc.matchAll(/fetch\(([^,]+),/g)].map((m) => m[1]), ['url + "/realtime/v1/api/broadcast"']); // רק Realtime של הפרויקט
    const pre = await handle(new Request("https://x/f", { method: "OPTIONS", headers: { origin: "https://rever-app.pages.dev" } }));
    assert.equal(pre.status, 204);
    const get = await handle(new Request("https://x/f"));
    assert.equal((await get.json()).app, "rever");
    // תקלה במסד: תשובה מסודרת, בלי לחשוף פרטים
    const broken = makeHandler({ from: () => { throw new Error("db down secret-detail"); } }, CODE, () => {});
    const badRes = await broken(new Request("https://x/f", { method: "POST", body: "{}" }));
    assert.equal(badRes.status, 500);
    assert.deepEqual(await badRes.json(), { error: "תקלה זמנית. נסו שוב בעוד רגע", code: "net" });
  });

  await ok("טעינה בדפים: סדר יציב (בלי שורות כפולות/חסרות), ושמירה על שורה בדף השני לא הולכת לאיבוד", async () => {
    const fake = fakeSupabase({}, { unordered: true });
    const handle = makeHandler(fake, CODE, () => {});
    const post = async (body: object) => (await handle(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
    const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
    // 2500 לידים: 3 דפים. בלי ORDER BY דף שני יכול לחזור על שורות מהראשון ולדלג על אחרות
    fake.tables.leads = Array.from({ length: 2500 }, (_, i) => ({ id: "L" + String(i).padStart(5, "0"), name: "ליד " + i, phone: "050", status: "new", event_type: "חתונה", source: "x", created_at: "2026-01-01" }));
    const target = fake.tables.leads[1700];
    const r = await post({ action: "upsert", token: gal, table: "leads", row: { ...target, name: "עודכן" } });
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(fake.tables.leads.find((l) => l.id === target.id)!.name, "עודכן", "השמירה אבדה בשקט");
    assert.equal(fake.tables.leads.length, 2500, "נוצרה שורה כפולה");
    const load = await post({ action: "load", token: gal });
    assert.equal(new Set(load.db.leads.map((l: { id: string }) => l.id)).size, 2500);
  });

  await ok("שגיאות Postgres (שדה חובה / check): הודעה בעברית, זהה ב-Next וב-Edge", async () => {
    const { PG_MESSAGES: A, dbError } = await import("../src/lib/pgError");
    const { PG_MESSAGES: B } = await import("../supabase/functions/rever-api/persist.ts");
    assert.deepEqual(A, B);
    assert.match(dbError({ code: "23502", message: 'null value in column "name"' }).message, /חסר שדה חובה/);
    assert.equal(dbError({ code: "XX000", message: "boom" }).message, "boom");
    const failing = { from: () => { const b: Record<string, unknown> = {}; for (const k of ["insert", "update", "delete", "eq", "is", "select"]) b[k] = () => b; b.then = (res: (x: unknown) => void) => res({ data: [], error: { code: "23514", message: 'new row violates check constraint "guests_rsvp_check"' } }); return b; } };
    await assert.rejects(persist(failing, [{ table: "guests", op: "insert", id: "x", values: { id: "x" } }], rt.tables()), /אחד הערכים לא תקין/);
  });

  await ok("נעילת קוד בבקשות במקביל: מאות ניחושים במקביל = ניסיון אחד לכל סבב, והקוד הנכון לא עוקף את הנעילה (עובד וזוג)", async () => {
    const fake = fakeSupabase();
    const handle = makeHandler(fake, CODE, () => {});
    const post = async (body: object, ip = "1.1.1.1") => (await handle(new Request("https://x/f", { method: "POST", headers: { "cf-connecting-ip": ip }, body: JSON.stringify(body) }))).json();
    const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
    await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } });
    await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" });
    // סבב אחד: 200 שגויים + הנכון בסוף, במקביל. בלי הגנה: הנכון עובר (המונה 0 → אין כתיבה → אין השווה-והחלף)
    const batch = (good: string, i: number) => Promise.all([...Array.from({ length: 200 }, (_, k) => post({ action: "login", staff_id: "arad", pin: String(4000 + k) }, "10.0." + i + "." + (k % 250))), post({ action: "login", staff_id: "arad", pin: good }, "10.9.9." + i)]);
    const r1 = await batch("333333", 1);
    assert.equal(r1.filter((x) => x.token).length, 0, "הקוד הנכון עבר בסבב מקבילי");
    assert.ok(r1.filter((x) => x.code !== "conflict").length <= 2, "יותר מניסיון אחד נבדק מאותו מצב");
    // 5 סבבים של ניחושים = ננעל; אחרי זה גם הקוד הנכון במקביל לא עובר
    for (let i = 2; i < 12; i++) await batch("000000", i);
    const after = await batch("333333", 20);
    assert.equal(after.filter((x) => x.token).length, 0, "עקיפת נעילה");
    assert.ok(after.some((x) => /ננעל|יותר מדי/.test(String(x.error))), JSON.stringify(after.slice(-1)));
    // הזוג: אותו דבר על portal_fails
    await post({ action: "upsert", token: gal, table: "leads", row: { id: "L1", name: "דנה", phone: "050", status: "won", event_type: "חתונה", source: "x", created_at: "2026-01-01" } });
    await post({ action: "upsert", token: gal, table: "event_plans", row: { id: "L1", portal_token: "tok_parallelparallelparallel12", portal_enabled: true, portal_code: "482913", portal_code_ver: 1 } });
    const cb = (good: string, i: number) => Promise.all([...Array.from({ length: 200 }, (_, k) => post({ action: "portal_login", portal_token: "tok_parallelparallelparallel12", code: String(100000 + k) }, "11.0." + i + "." + (k % 250))), post({ action: "portal_login", portal_token: "tok_parallelparallelparallel12", code: good }, "11.9.9." + i)]);
    const c1 = await cb("482913", 1);
    assert.equal(c1.filter((x) => x.session).length, 0, "הזוג: הקוד הנכון עבר בסבב מקבילי");
    for (let i = 2; i < 8; i++) await cb("000000", i);
    assert.equal((await cb("482913", 30)).filter((x) => x.session).length, 0, "הזוג: עקיפת נעילה");
    // שימוש רגיל: כניסה אחת (אחרי שהנעילה פגה) עובדת
    // אחרי אלפי ניסיונות: החשבון בהשהיה (לא מונה כללי שחוסם את כל המשרד; רשת אחרת / עובד אחר ממשיכים)
    assert.match((await post({ action: "login", staff_id: "arad", pin: "333333" }, "3.3.3.3")).error, /יותר מדי ניסיונות/);
    assert.ok((await post({ action: "login", staff_id: Object.values(fake.tables.members).find((m) => m.name === "גל")!.id as string, pin: "111111" }, "3.3.3.4")).token);
    fake.hits.clear(); // דקה חדשה
    // לכל IP: 30 בדקה
    const sameIp = await Promise.all(Array.from({ length: 31 }, () => post({ action: "portal_login", portal_token: "tok_nonexistentnonexistent123", code: "111111" }, "4.4.4.4")));
    assert.equal(sameIp.filter((x) => /יותר מדי בקשות/.test(String(x.error))).length, 1);
    fake.hits.clear();
    fake.tables.members.find((m) => m.id === "arad")!.locked_until = null;
    const last = await post({ action: "login", staff_id: "arad", pin: "333333" }, "2.2.2.2");
    assert.ok(last.token, JSON.stringify(last));
  });

  await ok("החלפת קוד עם טוקן גנוב: קוד נוכחי שגוי נספר בנעילה (בטור ובמקביל), ואחרי נעילה גם הנכון לא עובר", async () => {
    const fake = fakeSupabase();
    const handle = makeHandler(fake, CODE, () => {});
    const post = async (body: object, ip = "5.5.5.5") => (await handle(new Request("https://x/f", { method: "POST", headers: { "cf-connecting-ip": ip }, body: JSON.stringify(body) }))).json();
    const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
    await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } });
    await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" });
    const stolen = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token;
    const arad = () => fake.tables.members.find((m) => m.id === "arad")!;
    // בטור: 4 ניחושים שגויים נספרים
    for (let i = 0; i < 4; i++) assert.match((await post({ action: "set_pin", token: stolen, staff_id: "arad", pin: "999999", old_pin: String(1000 + i) }, "6.6.6." + i)).error, /הנוכחי שגוי|ננעל/);
    assert.equal(arad().failed_attempts, 4, "ניחושים שגויים לא נספרו");
    // במקביל: 200 ניחושים + הנכון. אף אחד לא מחליף, והחשבון ננעל
    const r = await Promise.all([...Array.from({ length: 200 }, (_, k) => post({ action: "set_pin", token: stolen, staff_id: "arad", pin: "999999", old_pin: String(2000 + k) }, "7.7." + Math.floor(k / 20) + "." + k)), post({ action: "set_pin", token: stolen, staff_id: "arad", pin: "999999", old_pin: "333333" }, "7.9.9.9")]);
    assert.equal(r.filter((x) => x.ok).length, 0, "הקוד הוחלף בסבב מקבילי");
    assert.ok(arad().locked_until && new Date(String(arad().locked_until)) > new Date(), "לא ננעל");
    assert.match((await post({ action: "set_pin", token: stolen, staff_id: "arad", pin: "999999", old_pin: "333333" }, "8.8.8.8")).error, /יותר מדי ניסיונות/);
    assert.ok((await post({ action: "login", staff_id: "arad", pin: "333333" }, "8.8.8.9")).error, "הכניסה לא ננעלה גם היא");
    // מגבלת קצב גם על set_pin
    fake.hits.clear();
    arad().locked_until = null; arad().failed_attempts = 0;
    const burst = await Promise.all(Array.from({ length: 31 }, () => post({ action: "set_pin", token: "x", staff_id: "arad", pin: "999999", old_pin: "1" }, "9.9.9.9")));
    assert.ok(burst.some((x) => /יותר מדי בקשות/.test(String(x.error))), "אין מגבלת קצב על set_pin");
  });

  await ok("מגבלת קצב: לפני טעינת הנתונים, ולפי IP שהלקוח לא יכול לזייף (cf-connecting-ip, לא הראשון ב-x-forwarded-for)", async () => {
    // מסד שקורס בכל טעינה: אם המגבלה רצה לפני הטעינה, מקבלים "יותר מדי בקשות" ולא "תקלה זמנית"
    let loads = 0;
    const db = { from: () => { loads++; throw new Error("db"); }, rpc: async () => ({ data: false, error: null }) };
    const h = makeHandler(db, CODE, () => {});
    const r = await (await h(new Request("https://x/f", { method: "POST", body: JSON.stringify({ action: "login", staff_id: "a", pin: "111111" }) }))).json();
    assert.match(r.error, /יותר מדי בקשות/);
    assert.equal(loads, 0, "הנתונים נטענו לפני מגבלת הקצב");
    const any = await (await h(new Request("https://x/f", { method: "POST", body: JSON.stringify({ action: "load", token: "x" }) }))).json();
    assert.match(any.error, /יותר מדי בקשות/, "בקשה כללית (בלי טוקן תקין) לא מוגבלת");
    // זיוף: x-forwarded-for שונה בכל בקשה, אבל cf-connecting-ip אחד = אותו מונה
    const fake = fakeSupabase();
    const handle = makeHandler(fake, CODE, () => {});
    const res = await Promise.all(Array.from({ length: 31 }, (_, i) => handle(new Request("https://x/f", { method: "POST", headers: { "x-forwarded-for": `1.2.3.${i}, 9.9.9.9`, "cf-connecting-ip": "4.3.2.1" }, body: JSON.stringify({ action: "portal_login", portal_token: "tok_zzzzzzzzzzzzzzzzzzzzzzzzzzzzzz", code: "111111" }) })).then((x) => x.json())));
    assert.equal(res.filter((x) => /יותר מדי בקשות/.test(String(x.error))).length, 1, "x-forwarded-for מזויף עקף את המגבלה");
    // בלי cf-connecting-ip: x-forwarded-for / x-real-ip לא נחשבים כתובת (ניתנים לזיוף / לא מתועד מי כותב אותם).
    // השמרני: אין מונה לפי כתובת בכלל (גם לא "כתובת" אחת לכולם); נשארים המונה לפי קישור והמונים הכלליים
    fake.hits.clear();
    const res2 = await Promise.all(Array.from({ length: 31 }, (_, i) => handle(new Request("https://x/f", { method: "POST", headers: { "x-forwarded-for": `1.2.3.${i}, 8.8.8.8`, "x-real-ip": "6.6.6.6" }, body: JSON.stringify({ action: "portal_login", portal_token: "tok_zzzzzzzzzzzzzzzzzzzzzzzzzzzzzz", code: "111111" }) })).then((x) => x.json())));
    assert.equal(res2.filter((x) => /יותר מדי בקשות/.test(String(x.error))).length, 0);
    assert.ok(![...fake.hits.keys()].some((k) => /^(any|any_portal|portal_login):ip:/.test(k)), [...fake.hits.keys()].join(" "));
    assert.ok([...fake.hits.keys()].some((k) => /^portal_link:ip:t:[0-9a-f]{24}:/.test(k)), "מונה לפי קישור (מגובב)");
    assert.ok(![...fake.hits.keys()].some((k) => k.includes("tok_zzzz")), "הקישור עצמו לא נשמר במונה");
  });

  await ok("טעויות קוד מאותה רשת: אחרי 20 ב-10 דקות, מהרשת הזו רק ממכשיר מוכר; רשת אחרת לא נפגעת; הדפדפן לא יכול לסמן את עצמו כ'לא חסום'", async () => {
    const fake = fakeSupabase();
    const handle = makeHandler(fake, CODE, () => {});
    const from = (ip: string) => async (body: object) => (await handle(new Request("https://x/f", { method: "POST", headers: { "cf-connecting-ip": ip }, body: JSON.stringify(body) }))).json();
    const a = from("7.7.7.7"), b = from("8.8.8.8");
    const gal = (await a({ action: "setup_first", name: "גל", pin: "111111" })).token;
    await a({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } });
    await a({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" });
    const dev = (await b({ action: "login", staff_id: "arad", pin: "333333", remember: true })).device;
    assert.ok(dev);
    // 20 טעויות מאותה רשת, על שני עובדים (לא נועל אף חשבון בעצמו מעבר להשהיה)
    for (let i = 0; i < 20; i++) await a({ action: "login", staff_id: i % 2 ? "arad" : "nobody", pin: "000000" });
    fake.tables.members.forEach((m) => ((m.locked_until = ""), (m.failed_attempts = 0))); // רק החסימה לפי רשת נשארת
    assert.match((await a({ action: "login", staff_id: "arad", pin: "333333", ip_blocked: false })).error, /מהרשת הזו/);
    assert.ok((await a({ action: "login", staff_id: "arad", pin: "333333", device: dev })).token); // מכשיר מוכר
    assert.ok((await b({ action: "login", staff_id: "arad", pin: "333333" })).token); // רשת אחרת
    // הגדרה ראשונה / רשימה: המונה לא זמין = נחסם (fail-closed); פעולה של עובד מחובר: ממשיכה
    const broken = fakeSupabase();
    broken.rpc = async () => ({ data: null, error: { message: "down" } });
    const h2 = makeHandler(broken, CODE, () => {});
    const down = await h2(new Request("https://x/f", { method: "POST", body: JSON.stringify({ action: "staff" }) }));
    assert.deepEqual([down.status, (await down.json()).code], [500, "net"]);
  });

  await ok("קבצים: עובד תפעול מעלה ומוריד; בלי אסימון / אסימון של זוג = נדחה; נתיב מזויף נדחה; מחיקה מוחקת גם מ-Storage", async () => {
    const fake = fakeSupabase();
    const handle = makeHandler(fake, CODE, () => {});
    const post = async (body: object) => (await handle(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
    const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
    await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true, can_prices: true } });
    await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" });
    const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token;
    await post({ action: "upsert", token: gal, table: "leads", row: { id: "L1", name: "דנה ויובל", phone: "050", status: "won", event_type: "חתונה", source: "x", created_at: "2026-01-01" } });
    await post({ action: "upsert", token: gal, table: "event_plans", row: { id: "L1", portal_token: "tok_fffffffffffffffffffffffffffffff", portal_enabled: true, portal_code: "482913", portal_code_ver: 1 } });
    // העלאה: ה-bucket נוצר בפעם הראשונה; הנתיב תחת האירוע, בלי השם העברי
    const up = await post({ action: "file_upload_url", token: arad, lead_id: "L1", name: "חוזה סופי.pdf", size: 1000 });
    assert.ok(up.upload_url && /^events\/L1\/[0-9a-f-]{36}-_?\.?pdf$|^events\/L1\/[0-9a-f-]{36}-[A-Za-z0-9._-]+$/.test(up.path), JSON.stringify(up));
    assert.ok(fake.storage.buckets.has("rever-files"));
    const saved = await post({ action: "upsert", token: arad, table: "files", row: { id: "F1", lead_id: "L1", kind: "contract", name: "חוזה סופי.pdf", path: up.path, size: 1000, uploaded_by: "gal" } });
    assert.ok(saved.ok, JSON.stringify(saved));
    assert.equal(fake.tables.files[0].uploaded_by, "arad"); // לא ניתן לזייף מי העלה
    const dl = await post({ action: "file_download_url", token: arad, file_id: "F1" });
    assert.match(dl.url, /storage\.test\/sign\/rever-files\/events\/L1\/.*download=/);
    // אירוע מיובא (מזהה עם ":"): ההעלאה עובדת, לתיקייה מקודדת; נתיב של אירוע אחר עדיין נדחה (ארד 15.12)
    await post({ action: "upsert", token: gal, table: "leads", row: { id: "sheet:77", name: "צבי ושיראל", phone: "051", status: "won", event_type: "חתונה", source: "x", created_at: "2026-01-01" } });
    await post({ action: "upsert", token: gal, table: "leads", row: { id: "file:1AbC-x_9", name: "עמר ובראל", phone: "052", status: "won", event_type: "חתונה", source: "x", created_at: "2026-01-01" } });
    const upS = await post({ action: "file_upload_url", token: arad, lead_id: "sheet:77", name: "contract.pdf", size: 10 });
    assert.ok(upS.upload_url && /^events\/x\.73686565743a3737\/[0-9a-f-]{36}-contract\.pdf$/.test(upS.path), JSON.stringify(upS));
    const savedS = await post({ action: "upsert", token: arad, table: "files", row: { id: "FS", lead_id: "sheet:77", kind: "contract", name: "חוזה חתום.pdf", path: upS.path, size: 10 } });
    assert.ok(savedS.ok, JSON.stringify(savedS));
    const upF = await post({ action: "file_upload_url", token: arad, lead_id: "file:1AbC-x_9", name: "a.pdf", size: 10 });
    assert.ok(upF.path?.startsWith("events/x."), JSON.stringify(upF));
    const cross = await post({ action: "upsert", token: arad, table: "files", row: { id: "FX", lead_id: "file:1AbC-x_9", kind: "other", name: "x", path: upS.path, size: 10 } });
    assert.match(String(cross.error), /נתיב קובץ לא תקין/);
    assert.ok((await post({ action: "remove", token: gal, table: "files", id: "FS" })).ok);
    // 16.12: סוגים חדשים (אסמכתא / שירות) + שיוך לשורה בכספים. חוזה לא משויך לשורה, מזהה מלוכלך נדחה
    const upT = await post({ action: "file_upload_url", token: arad, lead_id: "L1", name: "t.pdf", size: 10 });
    const tr = await post({ action: "upsert", token: arad, table: "files", row: { id: "FT", lead_id: "L1", kind: "transfer", links: "m:m_1,p:p_2", name: "אסמכתא", path: upT.path, size: 10 } });
    assert.ok(tr.ok, JSON.stringify(tr));
    assert.match(String((await post({ action: "upsert", token: arad, table: "files", row: { id: "FT2", lead_id: "L1", kind: "contract", links: "m:m_1", name: "x", url: "https://x.y/z" } })).error), /שיוך המסמך/);
    assert.match(String((await post({ action: "upsert", token: arad, table: "files", row: { id: "FT3", lead_id: "L1", kind: "service", links: "m:../x", name: "x", url: "https://x.y/z" } })).error), /שיוך המסמך/);
    assert.match(String((await post({ action: "upsert", token: arad, table: "files", row: { id: "FT4", lead_id: "L1", kind: "bogus", name: "x", url: "https://x.y/z" } })).error), /סוג מסמך/);
    assert.ok((await post({ action: "remove", token: gal, table: "files", id: "FT" })).ok);
    // בלי אסימון, אסימון של זוג, אסימון מזויף: נדחה
    assert.equal((await post({ action: "file_download_url", file_id: "F1" })).code, "auth");
    const couple = (await post({ action: "portal_login", portal_token: "tok_fffffffffffffffffffffffffffffff", code: "482913" })).session;
    assert.ok(couple);
    assert.equal((await post({ action: "file_download_url", token: couple, file_id: "F1" })).code, "auth");
    assert.equal((await post({ action: "file_upload_url", session: couple, lead_id: "L1", name: "x" })).code, "auth");
    // דף הזוג לא מכיל קבצים
    const view = JSON.stringify(await post({ action: "portal_view", session: couple }));
    assert.ok(!view.includes("חוזה סופי") && !view.includes("events/L1"), "דלף לזוג");
    // נתיב מזויף / קישור לא תקין / גדול מדי / שייכות לא ברורה
    assert.match((await post({ action: "upsert", token: arad, table: "files", row: { id: "F2", lead_id: "L1", kind: "other", name: "x", path: "../../etc/passwd" } })).error, /נתיב/);
    assert.match((await post({ action: "upsert", token: arad, table: "files", row: { id: "F3", lead_id: "L1", kind: "other", name: "x", url: "javascript:alert(1)" } })).error, /קישור/);
    assert.match((await post({ action: "file_upload_url", token: arad, lead_id: "L1", name: "x", size: 50 * 1024 * 1024 })).error, /גדול/);
    assert.match((await post({ action: "file_upload_url", token: arad, name: "x" })).error, /אירוע או לספק/);
    assert.match((await post({ action: "file_upload_url", token: arad, lead_id: "NOPE", name: "x" })).error, /לא נמצא/);
    // קישור כחלופה
    assert.ok((await post({ action: "upsert", token: arad, table: "files", row: { id: "F4", lead_id: "L1", kind: "quote", name: "הצעה", url: "https://drive.google.com/x" } })).ok);
    // חוזה / הצעה / קבלה: רק עם הרשאת מחירים (העלאה, שמירה, הורדה, רשימה, מחיקה); "אחר": כל עובד
    await post({ action: "upsert", token: gal, table: "members", row: { id: "noa", name: "נועה", role: "team", active: true } });
    await post({ action: "set_pin", token: gal, staff_id: "noa", pin: "515151" });
    const noa = (await post({ action: "login", staff_id: "noa", pin: "515151" })).token;
    assert.match((await post({ action: "file_upload_url", token: noa, lead_id: "L1", name: "c.pdf", size: 10, kind: "contract" })).error, /הרשאת מחירים/);
    assert.match((await post({ action: "file_upload_url", token: noa, lead_id: "L1", name: "r.pdf", size: 10, kind: "receipt" })).error, /הרשאת מחירים/);
    const upN = await post({ action: "file_upload_url", token: noa, lead_id: "L1", name: "pic.jpg", size: 10, kind: "other" });
    assert.ok(upN.upload_url);
    assert.match((await post({ action: "upsert", token: noa, table: "files", row: { id: "N1", lead_id: "L1", kind: "contract", name: "x", path: upN.path } })).error, /הרשאת מחירים/);
    assert.ok((await post({ action: "upsert", token: noa, table: "files", row: { id: "N1", lead_id: "L1", kind: "other", name: "תמונה", path: upN.path } })).ok);
    assert.match((await post({ action: "file_download_url", token: noa, file_id: "F1" })).error, /לא נמצא/);
    assert.ok((await post({ action: "file_download_url", token: noa, file_id: "N1" })).url);
    assert.deepEqual((await post({ action: "load", token: noa })).db.files.map((f: { id: string }) => f.id), ["N1"]);
    assert.match((await post({ action: "upsert", token: noa, table: "files", row: { ...fake.tables.files.find((f) => f.id === "F4"), kind: "other" } })).error, /הרשאת מחירים/); // לא "מורידים" סוג כדי לראות
    assert.match((await post({ action: "remove", token: noa, table: "files", id: "F4" })).error, /אין הרשאה/);
    // מגבלת העלאות לעובד: 20 בדקה
    for (let i = 0; i < 19; i++) await post({ action: "file_upload_url", token: noa, lead_id: "L1", name: "p.jpg", size: 10 });
    assert.match((await post({ action: "file_upload_url", token: noa, lead_id: "L1", name: "p.jpg", size: 10 })).error, /יותר מדי העלאות/);
    assert.ok((await post({ action: "remove", token: gal, table: "files", id: "N1" })).ok);
    // מחיקה: גם מ-Storage
    assert.ok(fake.storage.objects.has(up.path));
    assert.ok((await post({ action: "remove", token: arad, table: "files", id: "F1" })).ok);
    assert.ok(!fake.storage.objects.has(up.path));
    assert.equal(fake.tables.files.length, 1);

    // (א) נתיב של קובץ של אירוע אחר / שכבר בשימוש בשורה אחרת: נדחה
    await post({ action: "upsert", token: gal, table: "leads", row: { id: "L2", name: "אירוע אחר", phone: "050", status: "won", event_type: "חתונה", source: "x", created_at: "2026-01-01" } });
    const up2 = await post({ action: "file_upload_url", token: gal, lead_id: "L2", name: "secret.pdf", size: 100 });
    assert.ok((await post({ action: "upsert", token: gal, table: "files", row: { id: "S1", lead_id: "L2", kind: "contract", name: "סוד", path: up2.path } })).ok);
    assert.match((await post({ action: "upsert", token: arad, table: "files", row: { id: "S2", lead_id: "L1", kind: "other", name: "גניבה", path: up2.path } })).error, /נתיב/);
    assert.match((await post({ action: "upsert", token: arad, table: "files", row: { id: "S3", lead_id: "L2", kind: "other", name: "כפול", path: up2.path } })).error, /כבר משויך/);
    // מסמך קיים לא עובר לאירוע / ספק אחר (הנתיב שלו נשאר של האירוע המקורי)
    await post({ action: "upsert", token: gal, table: "leads", row: { id: "L3", name: "שלישי", phone: "050", status: "won", event_type: "חתונה", source: "x", created_at: "2026-01-01" } });
    const moved = await post({ action: "upsert", token: gal, table: "files", row: { ...fake.tables.files.find((f) => f.id === "S1"), lead_id: "L3" } });
    assert.ok(moved.ok || moved.error, JSON.stringify(moved));
    assert.equal(fake.tables.files.find((f) => f.id === "S1")!.lead_id, "L2", "מסמך עבר לאירוע אחר");
    // וגם עם נתיב "מתאים" לאירוע החדש (השרת שומר את הנתיב הישן, אז השורה הייתה זזה עם קובץ של אירוע אחר)
    await post({ action: "upsert", token: gal, table: "files", row: { ...fake.tables.files.find((f) => f.id === "S1"), lead_id: "L3", path: "events/L3/fake.pdf" } });
    assert.equal(fake.tables.files.find((f) => f.id === "S1")!.lead_id, "L2", "מסמך עבר לאירוע אחר (עם נתיב מזויף)");
    await post({ action: "upsert", token: gal, table: "files", row: { ...fake.tables.files.find((f) => f.id === "S1"), lead_id: null, supplier_id: "SPX" } });
    assert.equal(fake.tables.files.find((f) => f.id === "S1")!.lead_id, "L2");
    // (ב) קובץ נמחק מ-Storage רק אם אף שורה לא מפנה אליו (שורה ישנה כפולה)
    fake.tables.files.push({ id: "S4", lead_id: "L2", kind: "other", name: "ישן", path: up2.path, uploaded_by: "gal" });
    assert.ok((await post({ action: "remove", token: gal, table: "files", id: "S4" })).ok);
    assert.ok(fake.storage.objects.has(up2.path), "נמחק קובץ שעוד בשימוש");
    // (ג) מחיקת אירוע / ספק: גם הקבצים שלו יוצאים מ-Storage (השורות נמחקות ב-cascade)
    fake.tables.members.find((m) => m.id !== "arad")!.can_finance = true;
    fake.tables.leads.find((l) => l.id === "L2")!.archived_at = "2027-01-01T00:00:00.000Z"; // מחיקה סופית רק מהארכיון
    const delLead = await post({ action: "remove", token: gal, table: "leads", id: "L2" });
    assert.ok(delLead.ok, JSON.stringify(delLead));
    assert.ok(fake.storage.objects.has(up2.path), "ליד בסל המחזור: הקבצים נשארים (אפשר לשחזר)");
    const purge = await post({ action: "lead_purge", token: gal, id: "L2" });
    assert.ok(purge.ok, JSON.stringify(purge));
    assert.ok(!fake.storage.objects.has(up2.path), "קובץ של אירוע שנמחק לצמיתות נשאר ב-Storage");
    await post({ action: "upsert", token: gal, table: "suppliers", row: { id: "SP1", category: "dj", name: "ספק", active: true } });
    const up3 = await post({ action: "file_upload_url", token: gal, supplier_id: "SP1", name: "c.pdf", size: 100 });
    assert.ok((await post({ action: "upsert", token: gal, table: "files", row: { id: "S5", supplier_id: "SP1", kind: "contract", name: "חוזה", path: up3.path } })).ok);
    assert.ok((await post({ action: "remove", token: gal, table: "suppliers", id: "SP1" })).ok);
    assert.ok(!fake.storage.objects.has(up3.path), "קובץ של ספק שנמחק נשאר ב-Storage");
    // (ד) ה-bucket נוצר עם מגבלת גודל וסוגי קבצים
    assert.equal(fake.storage.bucketOpts.get("rever-files")?.fileSizeLimit, 20 * 1024 * 1024);
    assert.ok(fake.storage.bucketOpts.get("rever-files")?.allowedMimeTypes?.includes("application/pdf"));
    const mig = readFileSync(new URL("../supabase/migrations/001_init.sql", import.meta.url), "utf8");
    assert.match(mig, /file_size_limit/); assert.match(mig, /allowed_mime_types/);
    assert.match(mig, /revoke all on rate_hits from anon, authenticated/); assert.match(mig, /revoke all on function rever_hit\(text, integer\) from public, anon, authenticated/);
  });

  console.log(`כל ${n} בדיקות שרת ה-Edge עברו`);
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
