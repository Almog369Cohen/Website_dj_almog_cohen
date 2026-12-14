// החלטות אלמוג 14.12: כללי ספקים כפולים + התאמת שמות חלקית באירועים סגורים
import assert from "node:assert/strict";
import { planSupplierImport } from "../supabase/functions/_shared/supplierSheet.ts";
import { fuzzyLeads, planClosedEvents, detectMapping } from "../supabase/functions/_shared/closedEvents.ts";

let n = 0;
const ok = (name: string, f: () => void) => (f(), n++, console.log("✓ " + name));
const sp = (name: string, category: string, phone?: string, contact_name?: string) => ({ name, category, phone, contact_name }) as any;

ok("ספקים: אותו שם בסוג אחר = שני ספקים", () => {
  const p = planSupplierImport([sp("אלמוג", "dj", "050-1111111"), sp("אלמוג", "photo", "050-1111111")], []);
  assert.equal(p.add.length, 2);
});
ok("ספקים: אותו שם ואותו סוג עם טלפון אחר = ספק אחר בשם מזהה", () => {
  const p = planSupplierImport([sp("אלמוג", "photo", "050-1111111"), sp("אלמוג", "photo", "052-2222222", "אלמוג לוי")], []);
  assert.deepEqual(p.add.map((x) => x.name), ["אלמוג", "אלמוג (אלמוג לוי)"]);
  const q = planSupplierImport([sp("אלמוג", "photo", "052-2222222")], [{ name: "אלמוג", category: "photo", phone: "0501111111" }]);
  assert.deepEqual(q.add.map((x) => x.name), ["אלמוג (052-2222222)"]);
});
ok("ספקים: אותו שם, סוג וטלפון (או בלי טלפון) = אותו ספק, לא נכנס שוב", () => {
  const p = planSupplierImport([sp("אלמוג", "photo", "050-1111111"), sp("אלמוג", "photo")], [{ name: "אלמוג", category: "photo", phone: "+972501111111" }]);
  assert.equal(p.add.length, 0);
  assert.equal(p.skipped.length, 2);
});
const L = (id: string, name: string, status = "won", event_date: string | null = null) => ({ id, name, status, event_date });
ok("אירועים: שמות פרטיים בגיליון מול שם מלא במערכת", () => {
  assert.deepEqual(fuzzyLeads("שירן ועומר", null, [L("a", "שירן כהן ועומר לוי"), L("b", "שירן ודני")]).map((l) => l.id), ["a"]);
});
ok("אירועים: תאריך סותר = לא אותו אירוע; שם אחד לבד לא מתאים", () => {
  assert.equal(fuzzyLeads("שירן ועומר", "2027-01-01", [L("a", "שירן כהן ועומר לוי", "won", "2027-05-05")]).length, 0);
  assert.equal(fuzzyLeads("שירן", null, [L("a", "שירן כהן ועומר לוי")]).length, 0);
});
ok("אירועים: כמה מועמדים: עדיפות לסגור ואז לתאריך", () => {
  const ls = [L("a", "שירן כהן ועומר", "open"), L("b", "שירן ועומר לוי", "won", "2027-01-01"), L("c", "שירן ועומר", "won")];
  assert.deepEqual(fuzzyLeads("שירן ועומר", "2027-01-01", ls).map((l) => l.id), ["b"]);
});
ok("אירועים: שורת שנה (\"2026\") לא נהיית אירוע", () => {
  const rows = [["שם הזוג", "תאריך האירוע"], ["2026", ""], ["דנה ויוסי", "01/02/2027"]];
  const p = planClosedEvents(rows, detectMapping(rows), [], [], { admin: true });
  assert.deepEqual(p.rows.map((r) => r.name), ["דנה ויוסי"]);
  assert.equal(p.counts.skipped, 1);
});
console.log(`\n✓ ${n} בדיקות כללי ייבוא 14.12`);
