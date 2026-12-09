/**
 * חיפוש בכל המערכת (SearchPalette, ⌘K): מהנתונים שבזיכרון. פונקציה טהורה (נבדקת ב-tests/global-search.test.ts).
 * כל המילים צריכות להופיע (בכל סדר); טלפון גם בלי מקפים. עד 6 תוצאות לכל סוג, עם הסה"כ.
 */
import type { DB } from "./types";
import { norm } from "./leadsGrid";

export type HitType = "lead" | "event" | "supplier" | "calendar" | "task";
export interface SearchHit { type: HitType; id: string; title: string; sub?: string; icon: string; href?: string }
export interface SearchGroup { type: HitType; label: string; hits: SearchHit[]; total: number }

const LABELS: Record<HitType, string> = { lead: "👥 לידים", event: "📋 אירועים", supplier: "🤝 ספקים", calendar: "📅 יומן", task: "✅ משימות" };
const ORDER: HitType[] = ["lead", "event", "supplier", "task", "calendar"];
export const PER_GROUP = 6;

/** ספרות בלבד; קידומת בינלאומית 972 → 0 (‎+972-52… = 052…) */
export const digits = (s: unknown) => {
  const d = String(s ?? "").replace(/\D/g, "");
  return d.startsWith("972") && d.length >= 11 ? "0" + d.slice(3) : d;
};
const hay = (...parts: unknown[]) => norm(parts.map((p) => String(p ?? "")).join(" ")) + " " + parts.map(digits).filter((d) => d.length >= 3).join(" ");
const dm = (iso?: string) => (iso ? `${Number(iso.slice(8, 10))}.${Number(iso.slice(5, 7))}` : "");

// מטמון לפי גרסת הרשימה (מערך חדש = נתונים חדשים)
const cache = new WeakMap<object, string[]>();
const index = <T>(arr: T[], f: (x: T) => string) => {
  let v = cache.get(arr as object);
  if (!v) (v = arr.map(f)), cache.set(arr as object, v);
  return v;
};

export function globalSearch(db: Pick<DB, "leads" | "suppliers" | "calendar_items" | "tasks" | "members">, q: string): SearchGroup[] {
  const words = norm(q).trim().split(" ").filter(Boolean);
  if (!words.length) return [];
  const phoneQ = /^[\d\s+()-]+$/.test(q.trim()) && digits(q).length >= 7 ? digits(q) : "";
  const ok = (h: string) => (phoneQ ? h.includes(phoneQ) : words.every((w) => h.includes(w) || (digits(w).length >= 3 && h.includes(digits(w)))));
  const name = (id?: string) => db.members.find((m) => m.id === id)?.name;
  const out: Record<HitType, SearchHit[]> = { lead: [], event: [], supplier: [], calendar: [], task: [] };

  // טלפונים של אנשי קשר נוספים, סטאטוס טיפול, אזורים, תאריך מועדף
  const contactPhones = (c: unknown) => {
    try {
      return (JSON.parse(String(c || "[]")) as { phone?: string; name?: string }[]).map((x) => `${x.name ?? ""} ${x.phone ?? ""}`).join(" ");
    } catch {
      return "";
    }
  };
  const lh = index(db.leads, (l) => hay(l.name, l.phone, l.email, l.venue, l.event_type, contactPhones(l.contacts), l.handling_status, String(l.regions ?? "").replace(/[[\]"]/g, " "), l.preferred_date));
  db.leads.forEach((l, i) => {
    if (!ok(lh[i])) return;
    const won = l.status === "won";
    out[won ? "event" : "lead"].push({
      type: won ? "event" : "lead",
      id: l.id,
      title: l.name,
      sub: [won ? l.event_date && dm(l.event_date) : l.handling_status, l.phone, won ? l.venue : l.preferred_date].filter(Boolean).join(" · "),
      icon: won ? "📋" : "👥",
      href: won ? `/events/view?id=${encodeURIComponent(l.id)}` : `/leads/view?id=${encodeURIComponent(l.id)}`,
    });
  });
  const sh = index(db.suppliers, (s) => hay(s.name, s.phone, s.instagram, s.category, s.includes, s.contact_name));
  db.suppliers.forEach((s, i) => ok(sh[i]) && out.supplier.push({ type: "supplier", id: s.id, title: s.name, sub: [s.instagram && "@" + String(s.instagram).replace(/^@/, ""), s.active === false ? "לא פעיל" : ""].filter(Boolean).join(" · "), icon: "🤝", href: `/suppliers/view?id=${encodeURIComponent(s.id)}` }));
  const ch = index(db.calendar_items, (c) => hay(c.title, c.location));
  db.calendar_items.forEach((c, i) => ok(ch[i]) && out.calendar.push({ type: "calendar", id: c.id, title: c.title, sub: [dm(c.start?.slice(0, 10)), c.all_day ? "" : c.start?.slice(11, 16), c.location].filter(Boolean).join(" · "), icon: "📅" }));
  const th = index(db.tasks, (t) => hay(t.title, t.notes));
  db.tasks.forEach((t, i) => ok(th[i]) && t.who !== "couple" && out.task.push({ type: "task", id: t.id, title: (t.status === "done" ? "✓ " : "") + t.title, sub: [t.due && "עד " + dm(t.due), name(t.assignee)].filter(Boolean).join(" · "), icon: t.status === "done" ? "☑️" : "✅" }));
  // יומן: הקרובים קודם (עתיד, ואז עבר מהחדש לישן)
  const now = Date.now();
  const at = new Map(db.calendar_items.map((c) => [c.id, +new Date(c.start)]));
  out.calendar.sort((a, b) => {
    const ta = at.get(a.id)!, tb = at.get(b.id)!;
    return (ta >= now ? 0 : 1) - (tb >= now ? 0 : 1) || (ta >= now ? ta - tb : tb - ta);
  });
  // משימות: פתוחות קודם
  out.task.sort((a, b) => Number(a.title.startsWith("✓")) - Number(b.title.startsWith("✓")));
  return ORDER.filter((t) => out[t].length).map((t) => ({ type: t, label: LABELS[t], hits: out[t].slice(0, PER_GROUP), total: out[t].length }));
}
