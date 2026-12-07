import { createHash, createHmac, pbkdf2Sync, randomUUID } from "node:crypto";
import { Buffer } from "node:buffer";
import type { Deps } from "./runtime.ts";

/** Utilities של Apps Script, סינכרוני (node:crypto עובד גם ב-Deno של Supabase וגם ב-Node בבדיקות) */
export const deps: Deps = {
  uuid: () => randomUUID(),
  hmacSha256: (data, key) => [...createHmac("sha256", key).update(data).digest()],
  sha256: (data) => [...createHash("sha256").update(data).digest()],
  b64: (x, urlSafe) => Buffer.from(typeof x === "string" ? Buffer.from(x) : Buffer.from(x)).toString(urlSafe ? "base64url" : "base64"),
  unb64: (s, urlSafe) => [...Buffer.from(s, urlSafe ? "base64url" : "base64")],
  utf8: (bytes) => Buffer.from(bytes).toString(),
  pbkdf2: (pw, salt, n) => pbkdf2Sync(pw, salt, n, 32, "sha256").toString("base64"),
};
