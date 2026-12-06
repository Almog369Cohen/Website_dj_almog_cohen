/** rever_patch מול Postgres אמיתי: פעולה לפי פריט, בטרנזקציה על השורה העדכנית. אף שינוי לא נעלם */
import assert from "node:assert/strict";
import { freshPg } from "./pg";
import { applyOp, diffOps, same, type Row } from "../supabase/functions/rever-api/patchOps";

let n = 0;
const ok = async (name: string, fn: () => Promise<unknown>) => (await fn(), console.log(`✓ ${++n}. ${name}`));

(async () => {
  const db = await freshPg();
  await db.exec(`insert into leads(id, name, phone, status, event_type, source) values ('L1', 'דנה', '050', 'won', 'חתונה', 'אתר')`);
  type Res = { ok: boolean; row_rev: number; results: { status: string; prev?: Record<string, unknown>; by?: string; item?: Record<string, unknown> }[] };
  const patch = async (ops: object[], who = "gal", name = "גל", table = "event_plans", id = "L1") =>
    ((await db.query<{ r: Res }>(`select rever_patch($1, $2, $3::jsonb, $4, $5) as r`, [table, id, JSON.stringify(ops), who, name])).rows[0].r);
  const plan = async () => (await db.query<Record<string, unknown>>(`select * from event_plans where id = 'L1'`)).rows[0];
  const tl = async () => JSON.parse(String((await plan()).timeline ?? "[]")) as Record<string, unknown>[];

  await ok("כרטיס חדש: השורה נוצרת בפעולה עצמה; שני אנשים מוסיפים שורה (כל סדר) = שתיהן", async () => {
    const r = await patch([{ op: "add", col: "timeline", item: { id: "g", time: "", title: "" } }]);
    assert.equal(r.row_rev, 1);
    await patch([{ op: "add", col: "timeline", item: { id: "a", time: "", title: "של ארד" } }], "arad", "ארד");
    assert.deepEqual((await tl()).map((x) => x.id), ["g", "a"]);
    assert.equal((await plan()).updated_by, "ארד");
  });

  await ok("כותרת לשורה + עריכה של שורה אחרת במקביל: שניהם, בלי הודעה", async () => {
    const r1 = await patch([{ op: "set", col: "timeline", id: "g", fields: { title: "גל 2" }, was: { title: "" } }]);
    const r2 = await patch([{ op: "set", col: "timeline", id: "a", fields: { time: "21:00" }, was: { time: undefined } }], "arad", "ארד");
    assert.deepEqual([r1.results[0].status, r2.results[0].status], ["ok", "ok"]);
    assert.deepEqual((await tl()).map((x) => [x.id, x.title, x.time ?? ""]), [["g", "גל 2", ""], ["a", "של ארד", "21:00"]]);
  });

  await ok("אותו שדה באותו פריט: האחרון קובע, חוזר overwrote עם הערך הקודם ומי, ונרשם בהיסטוריה", async () => {
    await patch([{ op: "set", col: "timeline", id: "g", fields: { title: "של גל" }, was: { title: "גל 2" } }]);
    const r = await patch([{ op: "set", col: "timeline", id: "g", fields: { title: "של ארד" }, was: { title: "גל 2" } }], "arad", "ארד");
    assert.deepEqual([r.results[0].status, r.results[0].prev, r.results[0].by], ["overwrote", { title: "של גל" }, "גל"]);
    assert.equal((await tl()).find((x) => x.id === "g")!.title, "של ארד");
    const acts = (await db.query<{ text: string; by: string }>(`select text, by from activities where lead_id = 'L1'`)).rows;
    assert.ok(acts.some((a) => a.by === "arad" && a.text.includes("של גל")), JSON.stringify(acts));
  });

  await ok("מחיקה מול עריכה: עריכה של פריט שנמחק = gone (המחיקה גוברת); מחיקה של פריט שנערך אחרי שראיתי = deleted_edited + הפריט, ו-restore מחזיר", async () => {
    const before = (await tl()).find((x) => x.id === "a")!;
    await patch([{ op: "set", col: "timeline", id: "a", fields: { title: "ערוך" }, was: { title: "של ארד" } }], "arad", "ארד");
    const d = await patch([{ op: "del", col: "timeline", id: "a", was_rev: before._rev }]);
    assert.equal(d.results[0].status, "deleted_edited");
    assert.equal(d.results[0].item!.title, "ערוך");
    const g = await patch([{ op: "set", col: "timeline", id: "a", fields: { time: "22:00" } }], "arad", "ארד");
    assert.equal(g.results[0].status, "gone");
    assert.ok(!(await tl()).some((x) => x.id === "a"));
    await patch([{ op: "restore", col: "timeline", item: d.results[0].item }], "arad", "ארד");
    assert.equal((await tl()).find((x) => x.id === "a")!.title, "ערוך");
    const d2 = await patch([{ op: "del", col: "timeline", id: "a", was_rev: (await tl()).find((x) => x.id === "a")!._rev }]);
    assert.equal(d2.results[0].status, "ok");
  });

  await ok("add של id קיים = set (שליחה כפולה מהרשת לא יוצרת כפילות); null = לרוקן שדה", async () => {
    await patch([{ op: "add", col: "timeline", item: { id: "g", title: "שוב" } }]);
    await patch([{ op: "add", col: "timeline", item: { id: "g", title: "שוב" } }]);
    assert.equal((await tl()).filter((x) => x.id === "g").length, 1);
    await patch([{ op: "set", col: "timeline", id: "g", fields: { who: "דני" } }]);
    await patch([{ op: "set", col: "timeline", id: "g", fields: { who: null } }]);
    assert.equal("who" in (await tl()).find((x) => x.id === "g")!, false);
  });

  await ok("רשימת ערכים, אובייקט בנתיב (check_meta בעומק 2), סדר, החלפה, ושדה רגיל עם סוג (תאריך, מספר)", async () => {
    await patch([{ op: "padd", col: "extra_checks", value: "x1" }, { op: "padd", col: "extra_checks", value: "x2" }, { op: "padd", col: "extra_checks", value: "x1" }]);
    await patch([{ op: "pdel", col: "extra_checks", value: "x1" }], "arad", "ארד");
    assert.equal((await plan()).extra_checks, '["x2"]');
    await patch([{ op: "pset", col: "check_meta", path: ["items", "venue"], value: { due: "2027-01-01" } }]);
    await patch([{ op: "pset", col: "checklist", path: ["venue"], value: true }], "arad", "ארד");
    await patch([{ op: "pset", col: "check_meta", path: ["items", "dj"], value: { note: "x" } }], "arad", "ארד");
    assert.deepEqual(JSON.parse(String((await plan()).check_meta)), { items: { venue: { due: "2027-01-01" }, dj: { note: "x" } } });
    await patch([{ op: "pset", col: "check_meta", path: ["items", "dj"], value: null }]);
    assert.deepEqual(Object.keys(JSON.parse(String((await plan()).check_meta)).items), ["venue"]);
    await patch([{ op: "add", col: "timeline", item: { id: "z" } }, { op: "order", col: "timeline", ids: ["z", "g"] }]);
    assert.deepEqual((await tl()).map((x) => x.id), ["z", "g"]);
    await patch([{ op: "field", col: "requests", value: "בלי עשן", was: "" }]);
    const f = await patch([{ op: "field", col: "requests", value: "עשן בכניסה", was: "" }], "arad", "ארד");
    assert.equal(f.results[0].status, "overwrote");
    await patch([{ op: "field", col: "event_date", value: "2027-06-01" }, { op: "field", col: "guests", value: 300 }], "gal", "גל", "leads");
    const L = (await db.query<{ event_date: unknown; guests: number; row_rev: number }>(`select event_date::text as event_date, guests, row_rev from leads where id = 'L1'`)).rows[0];
    assert.deepEqual([L.event_date, L.guests, L.row_rev], ["2027-06-01", 300, 1]);
    await patch([{ op: "replace", col: "timeline", value: [{ id: "t1", title: "תבנית" }] }]);
    assert.deepEqual((await tl()).map((x) => x.id), ["t1"]);
  });

  await ok("עמודות מוגנות (גרסה, קוד הזוג, משימות הזוג) לא נכתבות דרך rever_patch; טבלה אחרת נדחית", async () => {
    for (const col of ["row_rev", "portal_code", "portal_token", "client_tasks", "updated_by", "id"]) await assert.rejects(patch([{ op: "field", col, value: "x" }]), /bad column/);
    await assert.rejects(patch([{ op: "field", col: "name", value: "x" }], "gal", "גל", "members", "x"), /bad table/);
  });

  await ok("300 עריכות אקראיות: diffOps → applyOp (במסך) ו-rever_patch (ב-Postgres) מגיעים בדיוק לשורה שהמשתמש ערך", async () => {
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
    const pick = <T,>(a: T[]) => a[rnd(a.length)];
    await db.exec(`insert into leads(id, name, phone, status, event_type, source) values ('R1', 'אקראי', '050', 'won', 'חתונה', 'אתר') on conflict do nothing`);
    const read = async () => (await db.query<Row>(`select timeline, extra_checks, check_meta, checklist, requests, contact_name from event_plans where id = 'R1'`)).rows[0] ?? { id: "R1" };
    for (let i = 0; i < 300; i++) {
      const base = { id: "R1", ...(await read()) } as Row;
      const next: Row = { ...base };
      const tl = JSON.parse(String(base.timeline || "[]")) as Row[];
      const k = rnd(6);
      if (k === 0) tl.push({ id: "t" + i, time: pick(["", "19:00", "20:30"]), title: pick(["", "חופה", "ריקודים"]) });
      else if (k === 1 && tl.length) tl.splice(rnd(tl.length), 1);
      else if (k === 2 && tl.length) Object.assign(tl[rnd(tl.length)], pick([{ title: "שונה " + i }, { time: "21:" + (10 + rnd(50)) }, { who: pick(["דני", ""]) }]));
      else if (k === 3 && tl.length > 1) tl.reverse();
      next.timeline = JSON.stringify(tl);
      if (rnd(3) === 0) next.extra_checks = JSON.stringify(pick([[], ["a"], ["a", "b"], ["b"]]));
      if (rnd(3) === 0) next.check_meta = JSON.stringify(pick([{}, { items: { a: { due: "2027-01-0" + (1 + rnd(8)) } } }, { items: { a: { note: "x" }, b: { section: "after" } } }]));
      if (rnd(3) === 0) next.checklist = JSON.stringify(pick([{}, { a: true }, { a: true, b: false }]));
      if (rnd(4) === 0) next.requests = pick(["", "בלי עשן", "עשן " + i]);
      const { ops, rest } = diffOps("event_plans", base, next);
      assert.deepEqual(rest, []);
      let local = base;
      for (const op of ops) local = applyOp(local, op).row;
      for (const c of ["timeline", "extra_checks", "check_meta", "checklist", "requests"]) assert.ok(same(local[c], next[c]), `${i} מסך ${c}: ${local[c]} ≠ ${next[c]}`);
      if (ops.length) await patch(ops, "gal", "גל", "event_plans", "R1");
      const srv = await read();
      for (const c of ["timeline", "extra_checks", "check_meta", "checklist", "requests"]) {
        const strip = (v: unknown) => (typeof v === "string" && v.startsWith("[") ? JSON.stringify(JSON.parse(v).map(({ _rev, ...x }: Row) => x)) : v);
        assert.ok(same(strip(srv[c]), strip(next[c])), `${i} שרת ${c}: ${srv[c]} ≠ ${next[c]} (${JSON.stringify(ops)})`);
      }
    }
  });

  await ok("anon / authenticated לא יכולים להריץ את rever_patch (רק ה-Edge עם service role)", async () => {
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`set role ${role}`);
      await assert.rejects(db.query(`select rever_patch('event_plans', 'L1', '[]'::jsonb, 'x', 'x')`), /permission denied/);
      await db.exec(`reset role`);
    }
  });

  console.log(`\nכל ${n} בדיקות rever_patch (Postgres) עברו`);
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
