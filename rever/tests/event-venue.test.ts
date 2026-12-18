/** "🏛️ האולם" בכרטיס האירוע (פריט 56, שלב 2): איזה אולם, אילו שורות, ומה רק עם הרשאת מחירים */
import assert from "node:assert/strict";
import { capacityMax, eventVenue, venueRows } from "../src/lib/eventVenue";
import type { CatalogSupplier, Supplier } from "../src/lib/types";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const V = (o: Partial<CatalogSupplier>): CatalogSupplier => ({ id: "v1", category: "venue", name: "אולם הגן", active: true, ...o });
const cat = [
  V({ id: "v1", name: "אולם הגן", location: "מרכז", location_type: "אולם וגן", capacity: "200-450", price_per_head: 320, commission: "10%", click_producer: "כן", venue_info: JSON.stringify({ bar: "כלול", sales_link: "https://example.com/x" }) }),
  V({ id: "v2", name: "לוקיישן ים" }),
  { id: "d1", category: "dj", name: "אולם הגן", active: true } as CatalogSupplier,
];
const ev = (o: Partial<Supplier>): Supplier => ({ id: "s", role: "", name: "", ...o });

ok("מוצא לפי ספק האירוע מהקטלוג, וסגור קודם", () => {
  const r = eventVenue({}, [ev({ category: "venue", supplier_id: "v2" }), ev({ category: "venue", supplier_id: "v1", confirmed: true })], cat);
  assert.equal(r?.venue.id, "v1");
  assert.equal(r?.by, "supplier");
});
ok("בלי ספק: לפי שם המקום בליד, רק אולם (לא DJ באותו שם)", () => {
  const r = eventVenue({ venue: "אולם  הגן" }, [], cat);
  assert.equal(r?.venue.id, "v1");
  assert.equal(r?.by, "name");
  assert.equal(eventVenue({ venue: "מקום אחר" }, [], cat), null);
});
ok("כמות: המספר הגדול", () => {
  assert.equal(capacityMax("200-450"), 450);
  assert.equal(capacityMax("עד 300"), 300);
  assert.equal(capacityMax(""), undefined);
});
ok("בלי הרשאת מחירים: אין מחיר לראש, עמלה, מפיק בקליק", () => {
  const rows = venueRows(cat[0], { guests: 300 }, false).map((r) => r.label);
  assert.ok(rows.includes("מיקום") && rows.includes("בר מזיגה"));
  for (const k of ["מחיר לראש", "עמלה", "מפיק בקליק"]) assert.ok(!rows.includes(k), k);
});
ok("עם הרשאת מחירים: מחיר לראש כפול ההתחייבות (או המוזמנים)", () => {
  const rows = venueRows(cat[0], { guests: 300, guests_commit: 250 }, true);
  assert.match(rows.find((r) => r.label === "מחיר לראש")!.value, /₪320 · לפי 250 = ₪80,000/);
  assert.equal(rows.find((r) => r.label === "עמלה")!.value, "10%");
});
ok("יותר מוזמנים מהכמות באולם = אזהרה; לינק מנהל מכירות = קישור", () => {
  const rows = venueRows(cat[0], { guests: 500 }, false);
  assert.equal(rows.find((r) => r.label === "כמויות אנשים")!.warn, true);
  assert.equal(rows.find((r) => r.label === "לינק למנהל מכירות")!.link, true);
  assert.equal(venueRows(cat[0], { guests: 300 }, false).find((r) => r.label === "כמויות אנשים")!.warn, false);
});
console.log(`event-venue: ${n} בדיקות עברו`);
