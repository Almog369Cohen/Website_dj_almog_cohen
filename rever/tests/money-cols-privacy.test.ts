/**
 * אפיון ב19–ב21 (כספים, ספקי האירוע בטבלה): פרטיות דף הזוג, נתונים סינתטיים בלבד.
 * - שורת כסף מוצגת לזוג רק עם show_client === true (לא "true", לא 1)
 * - שולם / נותר / שיטה / מועד רק עם show_pay === true (לא "true", לא 1), ורק כשהשורה עצמה מוצגת
 * - פירוט (note), עלות, שולם לספק ומחיר לראש לא נשלחים לזוג לעולם
 * - ספקים: רק show_client === true; בלי טלפון, וואטסאפ, איש קשר או לינק פנימי
 * בשני המימושים: clientView (TS, src/lib/portal.ts) ו-clientView_ (apps-script/Code.gs דרך ה-runtime של Edge)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clientView } from "../src/lib/portal";
import { eventSupplierRow } from "../src/lib/catalog";
import { createRuntime } from "../supabase/functions/rever-api/runtime.ts";
import { deps } from "../supabase/functions/rever-api/deps.ts";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, unknown>;
const C = (k: string) => `SECRET_${k}_9Z`;
const leaks = (o: unknown) => [...new Set([...JSON.stringify(o).matchAll(/SECRET_[A-Za-z_]+_9Z/g)].map((m) => m[0]))];

const items = [
  { id: "a", service: "צילום", supplier: "סטודיו דמו", price: 12000, show_client: true, show_pay: true, deposit: 3000, method: "bit", due: "2030-01-02", note: C("note_a"), cost: 777001 },
  { id: "b", service: "די ג׳יי", supplier: "די ג׳יי דמו", price: 8000, show_client: true, show_pay: "true", deposit: 2000, method: "cash", due: "2030-01-03", note: C("note_b") },
  { id: "c", service: "פרחים", supplier: "פרחי דמו", price: 4000, show_client: true, show_pay: 1, deposit: 1000, method: "transfer" },
  { id: "d", service: C("str_true"), supplier: C("str_true_sup"), price: 5000, show_client: "true", show_pay: true, deposit: 500 },
  { id: "e", service: C("one"), supplier: C("one_sup"), price: 6000, show_client: 1 },
  { id: "f", service: C("off"), supplier: C("off_sup"), price: 7000, show_pay: true, deposit: 700 }, // ברירת מחדל: כבוי
];
const lead: R = { id: "L1", name: "זוג דמו", event_type: "חתונה", event_date: "2030-06-01", guests: 200, status: "won", price: 0, money_items: JSON.stringify(items), money_plan: "[]", assigned_to: "m1" };
const plan: R = {
  id: "L1", portal_enabled: true, portal_sections: JSON.stringify({ payments: true, suppliers: true }),
  suppliers: JSON.stringify([
    { id: "s1", role: "צילום", name: "סטודיו דמו", category: "photo", show_client: true, phone: C("sup_phone"), link: "https://" + C("sup_link") + ".test", details: C("sup_details") },
    { id: "s2", role: "DJ", name: C("sup_str_true"), category: "dj", show_client: "true", phone: "050-0000099" },
    { id: "s3", role: "פרחים", name: C("sup_hidden"), category: "flowers" },
  ]),
};
const settings: R[] = [{ id: "main", business_name: "דמו", vat_rate: 18 }];
const members: R[] = [{ id: "m1", name: "מפיקה", role: "team" }];
const catalog: R[] = [{ id: "c1", category: "photo", name: "סטודיו דמו", instagram: "studio.demo", includes: "צילום", phone: C("cat_phone"), contact_name: C("cat_contact"), social_url: "https://" + C("cat_social") + ".test" }];
const pick = (s: R) => ({ id: s.id, category: s.category, name: s.name, instagram: s.instagram, includes: s.includes });

const tsView = () => clientView({ lead: lead as never, plan: plan as never, db: { payments: [], docs: [], settings: settings as never, members: members as never, suppliers: catalog.map(pick) as never } }) as unknown as R;
const rt = createRuntime(CODE, deps);
const gsView = () => {
  const tables = rt.normalize({ leads: [lead], event_plans: [plan], payments: [], docs: [], settings, members, suppliers: catalog } as never);
  return rt.invoke({ tables, config: { SECRET: "s" } } as never, "clientView_", [(tables.leads as R[])[0], (tables.event_plans as R[])[0], [], [], tables.settings, tables.members, (tables.suppliers as R[]).map(pick)]).result as R;
};

for (const [name, view] of [["TS clientView", tsView], ["Code.gs clientView_", gsView]] as const) {
  ok(`${name}: רק שורות עם show_client === true, בלי פירוט / עלות / מחיר לראש`, () => {
    const v = view();
    assert.deepEqual(leaks(v), [], JSON.stringify(v).slice(0, 500));
    const its = (v.payments as R).items as R[];
    assert.deepEqual(its.map((i) => i.service), ["צילום", "די ג׳יי", "פרחים"]);
    for (const i of its) {
      assert.ok(!("note" in i) && !("cost" in i) && !("per_head" in i), JSON.stringify(i));
      assert.ok(!JSON.stringify(i).includes("777001"));
    }
    assert.equal((v.payments as R).total, 24000);
  });
  ok(`${name}: שולם / נותר / שיטה / מועד רק עם show_pay === true`, () => {
    const its = ((view().payments as R).items as R[]);
    const [a, b, c] = its;
    assert.equal(a.deposit, 3000);
    assert.equal(a.remaining, 9000);
    assert.equal(a.method, "bit");
    assert.equal(a.due, "2030-01-02");
    for (const x of [b, c]) for (const k of ["deposit", "remaining", "method", "due"]) assert.ok(!(k in x), `${k} דלף: ${JSON.stringify(x)}`);
  });
  ok(`${name}: ספקים רק עם show_client === true, בלי טלפון / לינק פנימי / פירוט / איש קשר`, () => {
    const v = view();
    const names = ((v.suppliers as R[]) ?? []).flatMap((g) => (g.items as R[]).map((i) => i.name));
    assert.deepEqual(names, ["סטודיו דמו"]);
    assert.ok(!/050-0000099|wa\.me/.test(JSON.stringify(v)));
  });
}

ok("שורת ספק בטבלה (ב20): לינק וטלפון מהאירוע גוברים, ריק = מהקטלוג; וואטסאפ = wa.me בלבד", () => {
  const cat = { phone: "052-1234567", social_url: "https://example.com/cat", instagram: "cat.demo", includes: "6 שעות", contact_name: "דני" };
  const r1 = eventSupplierRow({ id: "x", role: "", name: "א", phone: "050-7654321", link: "https://example.com/ev" }, cat);
  assert.equal(r1.link, "https://example.com/ev");
  assert.equal(r1.wa, "https://wa.me/972507654321");
  const r2 = eventSupplierRow({ id: "x", role: "", name: "א" }, cat);
  assert.equal(r2.link, "https://example.com/cat");
  assert.equal(r2.wa, "https://wa.me/972521234567");
  assert.equal(r2.detailsHint, "6 שעות");
  assert.equal(r2.contact, "דני");
  const r3 = eventSupplierRow({ id: "x", role: "", name: "א", link: "javascript:alert(1)" }, { instagram: "@ig.demo" });
  assert.equal(r3.link, "https://instagram.com/ig.demo");
  assert.equal(r3.wa, undefined);
  assert.ok(!/text=/.test(r1.wa ?? ""), "בלי הודעה מוכנה: לא שולחים כלום אוטומטית");
  assert.equal(eventSupplierRow({ id: "x", role: "", name: "א", phone: "12" }).wa, undefined);
});

console.log(`\nכל ${n} בדיקות הפרטיות של ב19–ב21 עברו`);
