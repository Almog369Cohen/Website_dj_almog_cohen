/**
 * "🏛️ האולם" בכרטיס האירוע (פריט 56, שלב 2): פרטי האולם מהקטלוג בתוך התיק.
 * האולם = ספק האירוע מסוג "אולם" שמקושר לקטלוג (סגור קודם). אם אין, לפי שם המקום בליד (l.venue) מול אולם בקטלוג.
 * טהור. נבדק ב-tests/event-venue.test.ts
 */
import type { CatalogSupplier, Lead, Supplier } from "./types";
import { isSame } from "./catalog";
import { VENUE_INFO_FIELDS, parseVenueInfo } from "./suppliersCatalog";

const norm = (s?: string) => String(s ?? "").replace(/["'״׳\s-]+/g, "").toLowerCase();
const num = (v: unknown) => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? undefined : Number(v));

export interface EventVenue { venue: CatalogSupplier; by: "supplier" | "name" }

export function eventVenue(l: Pick<Lead, "venue">, suppliers: Supplier[], catalog: CatalogSupplier[]): EventVenue | null {
  const venues = catalog.filter((s) => s.category === "venue" && !s.merged_into);
  const evs = suppliers.filter((x) => (x.category ?? "other") === "venue").sort((a, b) => Number(!!b.confirmed) - Number(!!a.confirmed));
  for (const ev of evs) {
    const hit = venues.find((s) => isSame(ev, s));
    if (hit) return { venue: hit, by: "supplier" };
  }
  const n = norm(l.venue);
  if (n) {
    const hit = venues.filter((s) => norm(s.name) === n);
    if (hit.length === 1) return { venue: hit[0], by: "name" };
  }
  return null;
}

/** המספר הגדול בטקסט הכמות ("200-400", "עד 350") */
export function capacityMax(cap?: string): number | undefined {
  const ns = String(cap ?? "").match(/\d+/g)?.map(Number).filter((n) => n > 0);
  return ns?.length ? Math.max(...ns) : undefined;
}

export interface VenueRow { label: string; value: string; warn?: boolean; link?: boolean }

/** השורות בכרטיס. מחיר לראש / עמלה / מפיק בקליק רק עם הרשאת מחירים */
export function venueRows(s: CatalogSupplier, l: Pick<Lead, "guests" | "guests_commit">, prices: boolean): VenueRow[] {
  const rows: VenueRow[] = [];
  const add = (label: string, value?: string | number | null, extra?: Partial<VenueRow>) => {
    const v = String(value ?? "").trim();
    if (v) rows.push({ label, value: v, ...extra });
  };
  add("מיקום", s.location);
  add("סוג לוקיישן", s.location_type);
  const guests = num(l.guests_commit) ?? num(l.guests);
  const max = capacityMax(s.capacity);
  if (s.capacity) add("כמויות אנשים", s.capacity + (guests && max && guests > max ? ` · ⚠ באירוע ${guests} מוזמנים` : ""), { warn: !!(guests && max && guests > max) });
  const info = parseVenueInfo(s.venue_info);
  for (const { k, label } of VENUE_INFO_FIELDS) add(label, info[k], k === "sales_link" && /^https?:\/\//i.test(String(info[k] ?? "")) ? { link: true } : undefined);
  add("טלפון", s.phone);
  if (prices) {
    const pph = num(s.price_per_head);
    if (pph !== undefined) add("מחיר לראש", `₪${pph.toLocaleString("en-US")}` + (guests ? ` · לפי ${guests} = ₪${Math.round(pph * guests).toLocaleString("en-US")}` : ""));
    add("עמלה", s.commission);
    add("מפיק בקליק", s.click_producer);
  }
  return rows;
}
