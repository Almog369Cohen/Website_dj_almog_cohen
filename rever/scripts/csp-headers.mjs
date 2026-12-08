#!/usr/bin/env node
/**
 * כותרות אבטחה לאתר הסטטי (Cloudflare Pages: קובץ _headers בתיקיית הבנייה).
 *   node scripts/csp-headers.mjs <out-dir> [base-path] [server-url]
 *
 * CSP לכל דף: script-src 'self' + sha256 של הסקריפטים המוטמעים של אותו דף בלבד (Next מטמיע 2 לכל דף), בלי 'unsafe-inline'.
 * connect-src: האתר + השרת (https ו-wss של אותו מארח, ל-Realtime). frame-ancestors 'none'. בלי שרת (דמו): רק האתר.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/** כל הסקריפטים המוטמעים בדף (בלי src) */
export function inlineScripts(html) {
  return [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((s) => s.length);
}
export const hashOf = (s) => "'sha256-" + createHash("sha256").update(s, "utf8").digest("base64") + "'";

export function csp(hashes, serverUrl, frameSelf = false) {
  let connect = "'self'";
  if (serverUrl) {
    const u = new URL(serverUrl);
    connect += ` ${u.protocol}//${u.host} ${u.protocol === "https:" ? "wss" : "ws"}://${u.host}`; // בייצור: https + wss (Realtime)
  }
  return [
    "default-src 'self'",
    `script-src 'self' ${[...new Set(hashes)].join(" ")}`.trim(),
    "style-src 'self' 'unsafe-inline'", // style="" במסכים (לא סקריפט)
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connect}`,
    frameSelf ? "frame-ancestors 'self'" : "frame-ancestors 'none'", // דף הזוג (/e): מוצג גם בתצוגה המקדימה בכרטיס האירוע (iframe מאותו אתר)
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    "manifest-src 'self'",
    "worker-src 'self'",
  ].join("; ");
}

// HSTS: רק https (שנה, כולל תת-דומיינים). COOP same-origin: חלון שנפתח לאתר אחר (וואטסאפ, קובץ חתום) לא מקבל גישה לחלון שלנו.
// התצוגה המקדימה של דף הזוג היא iframe מאותו מקור — COOP לא נוגע ב-iframe.
const COMMON = [
  "X-Content-Type-Options: nosniff",
  "Referrer-Policy: strict-origin-when-cross-origin",
  "X-Frame-Options: DENY",
  "Permissions-Policy: camera=(), microphone=(), geolocation=()",
  "Strict-Transport-Security: max-age=31536000; includeSubDomains",
  "Cross-Origin-Opener-Policy: same-origin",
];

/** קובץ _headers: כלל לכל דף (הנתיב עם ובלי .html), וכלל כללי לשאר */
export function headersFor(outDir, base = "", serverUrl = "") {
  const pages = [];
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith(".html")) pages.push(p);
    }
  };
  walk(outDir);
  const b = base.replace(/\/$/, "");
  const blocks = [];
  const all = [];
  for (const p of pages.sort()) {
    const rel = "/" + relative(outDir, p).replace(/\\/g, "/");
    const hashes = inlineScripts(readFileSync(p, "utf8")).map(hashOf);
    all.push(...hashes);
    const route = rel.replace(/\.html$/, "").replace(/\/index$/, "/");
    const paths = new Set([b + rel, b + (route === "/" ? "/" : route)]);
    if (route !== "/" && !route.endsWith("/")) paths.add(b + route + "/");
    if (route === "/" && b) paths.add(b);
    const frameSelf = route === "/e"; // תצוגה מקדימה של דף הזוג בתוך המערכת
    for (const path of paths) blocks.push(`${path}\n${frameSelf ? "  ! X-Frame-Options\n" : ""}  Content-Security-Policy: ${csp(hashes, serverUrl, frameSelf)}`);
  }
  // כותרות כלליות לכל הקבצים. CSP רק בכללים של הדפים: ב-Cloudflare Pages כללים תואמים מתחברים, ושתי מדיניות CSP נאכפות יחד
  return [`/*\n${COMMON.map((h) => "  " + h).join("\n")}`, ...blocks].join("\n") + "\n";
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [out, base = "", server = ""] = process.argv.slice(2);
  if (!out) {
    console.error("שימוש: node scripts/csp-headers.mjs <out-dir> [base-path] [server-url]");
    process.exit(2);
  }
  const txt = headersFor(out, base, server);
  writeFileSync(join(out, "_headers"), txt);
  const rules = txt.split(/^\//m).length - 1;
  if (rules > 100) console.error(`⚠ ${rules} כללים: Cloudflare Pages מוגבל ל-100. לבדוק`);
  console.log(`✓ ${join(out, "_headers")}: ${rules} כללים`);
}
