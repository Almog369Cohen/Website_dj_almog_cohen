/**
 * סל מחזור ובטיחות איחוד (Edge מול Postgres אמיתי, pglite). נתונים סינתטיים בלבד.
 * מחיקת ליד = 30 יום בסל (מוסתר מכולם, מנהל משחזר); איחוד = השני נשמר כמו שהוא בסל ואפשר לבטל;
 * איחוד נדחה כשתאריך / מחיר / סכומים / תוכנית תשלומים שונים.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { mergeConflict } from "../src/lib/dupes";
import type { Lead } from "../src/lib/types";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown>) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

(async () => {
  const pg = await freshPg();
  const handle = makeHandler(pgSupabase(pg), CODE, (e) => console.error("api:", String(e)), { syncOverlapMs: 0 });
  const post = async (body: object): Promise<R> => (await handle(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true, can_delete: true, can_prices: true } })).ok);
  assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
  const lead = (id: string, extra: R = {}) => post({ action: "upsert", token: gal, table: "leads", row: { id, name: "ליד " + id, phone: "05000001" + id.slice(-2), status: "new", event_type: "חתונה", source: "אתר", created_at: "2026-01-01T00:00:00Z", ...extra } });
  const note = (id: string, leadId: string) => post({ action: "upsert", token: gal, table: "activities", row: { id, lead_id: leadId, kind: "note", text: "הערה " + id } });

  await ok("מחיקת ליד מהארכיון = סל מחזור: השורה נשארת, מוסתרת מכולם (גם מה ששייך לו); רק מנהל רואה את הסל", async () => {
    assert.ok((await lead("D01", { status: "won", event_date: "2027-03-01" })).ok);
    assert.ok((await note("dn1", "D01")).ok);
    assert.ok((await post({ action: "guests_save", token: gal, lead_id: "D01", upserts: [{ id: "dg1", lead_id: "D01", name: "אורח" }], deletes: [] })).ok);
    assert.ok((await lead("D01", { status: "won", event_date: "2027-03-01", archived_at: "2026-02-01T00:00:00Z" })).ok);
    const first = await post({ action: "load", token: gal });
    assert.ok((await post({ action: "remove", token: gal, table: "leads", id: "D01" })).ok);
    const [row] = await q(`select deleted_at, deleted_by from leads where id = 'D01'`);
    assert.ok(row.deleted_at && row.deleted_by === "גל");
    assert.equal((await q(`select count(*)::int n from activities where lead_id = 'D01'`))[0].n >= 1, true);
    for (const t of [gal, arad]) {
      const l = await post({ action: "load", token: t });
      assert.ok(!l.db.leads.some((x: R) => x.id === "D01"));
      assert.ok(!l.db.activities.some((x: R) => x.lead_id === "D01"));
      assert.ok(!l.db.guests.some((x: R) => x.lead_id === "D01"));
      assert.ok(!JSON.stringify(l.db.leads).includes("deleted_at"));
    }
    // רענון מצטבר: הליד מגיע כ"נמחק" (המסך מוריד אותו ואת מה ששייך לו)
    const d = await post({ action: "load", token: gal, since: first.since, pk: first.pk });
    assert.ok(d.delta && d.deleted.leads.includes("D01"), JSON.stringify(d.deleted));
    assert.equal((await post({ action: "load_card", token: gal, id: "D01" })).lead, null);
    const bin = await post({ action: "recycle_list", token: gal });
    assert.deepEqual(bin.items.map((x: R) => x.id), ["D01"]);
    assert.equal(bin.days, 30);
    assert.match((await post({ action: "recycle_list", token: arad })).error, /רק מנהלים/);
  });

  await ok("ליד בסל: שמירה ישנה מהתור (ליד / הערה / מוזמנים / משימות) לא מחזירה אותו", async () => {
    const up = await lead("D01", { notes: "מהתור" });
    assert.equal(up.code, "gone", JSON.stringify(up));
    assert.equal((await note("dn2", "D01")).code, "gone");
    assert.ok((await post({ action: "guests_save", token: gal, lead_id: "D01", upserts: [{ id: "dg2", lead_id: "D01", name: "x" }], deletes: [] })).error);
    assert.equal((await q(`select deleted_at is not null d, notes from leads where id = 'D01'`))[0].d, true);
    // וגם אי אפשר "לנקות" את deleted_at דרך שמירה רגילה
    assert.ok((await lead("D02")).ok);
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { id: "D02", name: "x", phone: "1", status: "new", event_type: "חתונה", source: "אתר", created_at: "2026-01-01T00:00:00Z", deleted_at: "2026-01-01T00:00:00Z" } })).ok);
    assert.equal((await q(`select deleted_at from leads where id = 'D02'`))[0].deleted_at, null);
  });

  await ok("שחזור מהסל (מנהל): הליד וכל מה ששייך לו חוזרים, עדיין בארכיון; עובד לא יכול", async () => {
    assert.match((await post({ action: "lead_restore", token: arad, id: "D01" })).error, /רק מנהלים/);
    assert.ok((await post({ action: "lead_restore", token: gal, id: "D01" })).ok);
    const l = await post({ action: "load", token: gal });
    const back = l.db.leads.find((x: R) => x.id === "D01");
    assert.ok(back && back.archived_at);
    const c = await post({ action: "load_card", token: gal, id: "D01" });
    assert.ok(c.activities.some((a: R) => a.id === "dn1") && c.activities.some((a: R) => /שוחזר מ"נמחקו לאחרונה"/.test(a.text)));
    assert.ok(c.guests.some((g: R) => g.id === "dg1"));
  });

  await ok("איחוד נדחה כשהתאריך / המחיר / הסכומים / תוכנית התשלומים שונים (שרת ומסך מקומי אותו דבר)", async () => {
    const cases: [R, R, RegExp][] = [
      [{ event_date: "2027-05-01" }, { event_date: "2027-05-02" }, /תאריך האירוע/],
      [{ price: 50000 }, { price: 60000 }, /המחיר/],
      [{ money_items: JSON.stringify([{ id: "m1", label: "DJ", amount: 1 }]) }, { money_items: JSON.stringify([{ id: "m2", label: "צילום", amount: 2 }]) }, /הסכומים/],
      [{ money_plan: JSON.stringify([{ id: "p1", amount: 1 }]) }, { money_plan: JSON.stringify([{ id: "p2", amount: 9 }]) }, /תוכנית התשלומים/],
    ];
    let i = 0;
    for (const [a, b, re] of cases) {
      i++;
      assert.ok((await lead("K" + i + "a", a)).ok && (await lead("K" + i + "b", b)).ok);
      const r = await post({ action: "lead_merge", token: gal, keep: "K" + i + "a", other: "K" + i + "b" });
      assert.match(String(r.error), re, JSON.stringify(r));
      assert.equal((await q(`select deleted_at from leads where id = $1`, ["K" + i + "b"]))[0].deleted_at, null);
      const loc = mergeConflict({ id: "x", ...a } as unknown as Lead, { id: "y", ...b } as unknown as Lead);
      assert.match(String(loc), re);
    }
    // ריק באחד / זהה בשניהם: לא סיבה לדחות
    assert.equal(mergeConflict({ id: "x", event_date: "2027-05-01", price: 5 } as unknown as Lead, { id: "y", event_date: "2027-05-01", money_items: [] } as unknown as Lead), null);
  });

  await ok("איחוד: השני עובר לסל כמו שהוא (תמונת מצב) עם מה שעבר ממנו; 'ביטול איחוד' מחזיר את הליד ואת ההיסטוריה שלו", async () => {
    assert.ok((await lead("M01", { notes: "ראשון" })).ok);
    assert.ok((await lead("M02", { notes: "שני", venue: "אולם סינתטי" })).ok);
    assert.ok((await note("mn1", "M01")).ok);
    assert.ok((await note("mn2", "M02")).ok);
    const r = await post({ action: "lead_merge", token: gal, keep: "M01", other: "M02", role: "החתן" });
    assert.ok(r.ok, JSON.stringify(r));
    const [o] = await q(`select deleted_at, merged_into, merge_moved, notes, venue from leads where id = 'M02'`);
    assert.ok(o.deleted_at && o.merged_into === "M01" && o.notes === "שני" && o.venue === "אולם סינתטי");
    assert.deepEqual(JSON.parse(o.merge_moved).activities, ["mn2"]);
    assert.equal((await q(`select lead_id from activities where id = 'mn2'`))[0].lead_id, "M01");
    const bin = await post({ action: "recycle_list", token: gal });
    assert.equal(bin.items.find((x: R) => x.id === "M02").merged_into, "M01");
    assert.ok((await post({ action: "lead_restore", token: gal, id: "M02" })).ok);
    assert.equal((await q(`select lead_id from activities where id = 'mn2'`))[0].lead_id, "M02");
    assert.equal((await q(`select lead_id from activities where id = 'mn1'`))[0].lead_id, "M01");
    const [o2] = await q(`select deleted_at, merged_into, merge_moved from leads where id = 'M02'`);
    assert.deepEqual([o2.deleted_at, o2.merged_into, o2.merge_moved], [null, null, null]);
  });

  await ok("מחיקה לצמיתות: רק מהסל ורק מנהל; אחרי 30 יום הסל מוחק לבד (הליד וכל מה ששייך לו)", async () => {
    assert.match((await post({ action: "lead_purge", token: gal, id: "M01" })).error, /רק מ"נמחקו לאחרונה"/);
    assert.ok((await lead("P01", { archived_at: "2026-02-01T00:00:00Z" })).ok);
    assert.ok((await note("pn1", "P01")).ok);
    assert.ok((await post({ action: "remove", token: gal, table: "leads", id: "P01" })).ok);
    assert.match((await post({ action: "lead_purge", token: arad, id: "P01" })).error, /רק מנהלים/);
    assert.ok((await post({ action: "lead_purge", token: gal, id: "P01" })).ok);
    assert.equal((await q(`select 1 from leads where id = 'P01'`)).length, 0);
    assert.equal((await q(`select 1 from activities where id = 'pn1'`)).length, 0);
    // ישן מ-30 יום
    assert.ok((await lead("P02", { archived_at: "2026-02-01T00:00:00Z" })).ok);
    assert.ok((await note("pn2", "P02")).ok);
    assert.ok((await post({ action: "remove", token: gal, table: "leads", id: "P02" })).ok);
    await pg.query(`update leads set deleted_at = now() - interval '31 days' where id = 'P02'`);
    const bin = await post({ action: "recycle_list", token: gal });
    assert.ok(!bin.items.some((x: R) => x.id === "P02"));
    assert.equal((await q(`select 1 from leads where id = 'P02'`)).length, 0);
    assert.equal((await q(`select 1 from activities where id = 'pn2'`)).length, 0);
  });

  await ok("P2: עובד עם מחירים בלי מצב מנהל רואה שכר '% בנוסף' (כדי שהסה\"כ זהה לכולם), לא אחוז רבר / צפוי / '% מהעסקה'; ולא יכול לשנות אותו", async () => {
    assert.ok((await lead("F01", { price: 50000 })).ok);
    assert.ok((await lead("F02", { price: 50000 })).ok);
    await pg.query(`update leads set fee_type = 'pct_plus', fee_value = 10, fee_vat = 'excl', fee_show_client = true, rever_pct = 7, exp_fee_type = 'pct', exp_fee_value = 9 where id = 'F01'`);
    await pg.query(`update leads set fee_type = 'pct', fee_value = 10, rever_pct = 7 where id = 'F02'`);
    const l = await post({ action: "load", token: arad });
    const f1 = l.db.leads.find((x: R) => x.id === "F01"), f2 = l.db.leads.find((x: R) => x.id === "F02");
    assert.deepEqual([f1.fee_type, f1.fee_value, f1.fee_vat, f1.fee_show_client, f1.rever_pct, f1.exp_fee_type], ["pct_plus", 10, "excl", true, undefined, undefined]);
    assert.deepEqual([f2.fee_type, f2.fee_value, f2.rever_pct], [undefined, undefined, undefined]);
    const up = await post({ action: "upsert", token: arad, table: "leads", row: { ...f1, fee_value: 50, fee_show_client: false }, base: f1 });
    assert.ok(up.ok, JSON.stringify(up));
    assert.deepEqual(((r) => [Number(r.fee_value), r.fee_show_client])((await q(`select fee_value, fee_show_client from leads where id = 'F01'`))[0]), [10, true]);
  });

  console.log(`כל ${n} בדיקות סל המחזור והאיחוד עברו`);
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
