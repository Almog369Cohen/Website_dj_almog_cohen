/**
 * 🖨 הדפסת הלו״ז: דף A4 נקי (שם האירוע, תאריך, מקום, לו״ז, איש קשר ביום האירוע).
 * HTML עצמאי בתוך iframe נסתר (בלי התפריטים והכפתורים של המערכת), ואז print. טהור עד printHtml; נבדק ב-tests/print-timeline.test.ts
 */
import type { Lead } from "./types";
import type { PlanView, TimelineAudience } from "./events";
import { timelineRows } from "./events";
import { shortDate } from "./format";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function timelinePrintHtml(lead: Pick<Lead, "name" | "event_type" | "event_date" | "venue">, v: Pick<PlanView, "timeline" | "plan">, aud: TimelineAudience = "team"): string {
  const rows = timelineRows(v, aud);
  const title = `${aud === "team" ? "לו״ז צוות · " : ""}${lead.event_type || "אירוע"}: ${lead.name}`;
  const sub = [lead.event_date ? `📅 ${shortDate(lead.event_date)}` : "", lead.venue ? `📍 ${lead.venue}` : ""].filter(Boolean).join(" · ");
  const contact = aud !== "couple" && v.plan.contact_name ? `איש קשר ביום האירוע: ${v.plan.contact_name}${v.plan.contact_phone ? " · " + v.plan.contact_phone : ""}` : "";
  const hasWho = aud === "team" && rows.some((t) => t.who);
  const hasNote = aud === "team" && rows.some((t) => t.note);
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>${esc("לו״ז · " + title)}</title>
<style>
@page{size:A4;margin:16mm 14mm}
*{box-sizing:border-box}
body{font-family:system-ui,-apple-system,"Segoe UI",Arial,sans-serif;color:#111;margin:0;font-size:12.5pt;line-height:1.45}
h1{font-size:20pt;margin:0 0 4px}
.sub{color:#444;margin:0 0 14px}
table{width:100%;border-collapse:collapse}
th{text-align:right;font-size:10.5pt;color:#555;border-bottom:1.5px solid #111;padding:6px 4px}
td{padding:7px 4px;border-bottom:1px solid #ddd;vertical-align:top}
td.t{width:70px;font-variant-numeric:tabular-nums;font-weight:700;direction:ltr;text-align:right}
td.w{width:30%;color:#444}
tr{break-inside:avoid}
.foot{margin-top:14px;color:#444;font-size:11pt}
</style></head><body>
<h1>${esc(title)}</h1>
${sub ? `<p class="sub">${esc(sub)}</p>` : ""}
<table><thead><tr><th>שעה</th><th>מה קורה</th>${hasWho ? "<th>אחראי</th>" : ""}${hasNote ? "<th>הערות</th>" : ""}</tr></thead><tbody>
${rows.map((t) => `<tr><td class="t">${esc(t.time)}</td><td>${esc(t.title)}</td>${hasWho ? `<td class="w">${esc(t.who)}</td>` : ""}${hasNote ? `<td class="w">${esc(t.note)}</td>` : ""}</tr>`).join("\n")}
</tbody></table>
${contact ? `<p class="foot">${esc(contact)}</p>` : ""}
</body></html>`;
}

/** מדפיס HTML מתוך iframe נסתר (לא חלון קופץ), ומסיר אותו אחרי ההדפסה */
export function printHtml(html: string) {
  const f = document.createElement("iframe");
  f.setAttribute("aria-hidden", "true");
  f.style.cssText = "position:fixed;width:0;height:0;border:0;left:-9999px;top:0";
  document.body.appendChild(f);
  const w = f.contentWindow!;
  w.document.open();
  w.document.write(html);
  w.document.close();
  const done = () => setTimeout(() => f.remove(), 500);
  w.addEventListener("afterprint", done);
  setTimeout(() => {
    w.focus();
    w.print();
    setTimeout(done, 60_000); // גיבוי: דפדפן בלי afterprint
  }, 50);
}
