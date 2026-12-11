import "server-only";
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";

/** סשן עובד: עוגייה חתומה (httpOnly) עם מזהה העובד. נוצרת רק אחרי חשבון גוגל מורשה + קוד אישי נכון. */
export const COOKIE = "rever_staff";
const TTL_H = 12;

const secret = () => {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET חסר או קצר מ-32 תווים");
  return s;
};

const b64 = (s: string) => Buffer.from(s).toString("base64url");
const sign = (data: string) => createHmac("sha256", secret()).update(data).digest("base64url");
const ssign = (data: string) => sign("staff:" + data); // מפריד בין אסימון עובד לאסימון לקוח

export function makeSession(staffId: string, ver: unknown = 0) {
  const payload = b64(JSON.stringify({ typ: "staff", sid: staffId, v: Number(ver) || 0, exp: Date.now() + TTL_H * 3600_000 }));
  return `${payload}.${ssign(payload)}`;
}

export async function readSession(): Promise<{ sid: string; v: number } | null> {
  return sessionOf((await cookies()).get(COOKIE)?.value);
}

export function verifySession(v?: string): string | null {
  return sessionOf(v)?.sid ?? null;
}
/** מזהה העובד + גרסת הקוד שאיתה נכנס (קוד חדש = גרסה חדשה = האסימון הישן לא עובר) */
export function sessionOf(v?: string): { sid: string; v: number } | null {
  if (!v) return null;
  const [payload, mac] = v.split(".");
  if (!payload || !mac) return null;
  const want = Buffer.from(ssign(payload));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const { typ, sid, exp, v: ver } = JSON.parse(Buffer.from(payload, "base64url").toString());
    return typ === "staff" && typeof sid === "string" && exp > Date.now() ? { sid, v: Number(ver) || 0 } : null;
  } catch {
    return null;
  }
}

/* ───── כניסת הזוג: אסימון חתום (נשמר בטלפון שלהם), נפרד לגמרי מסשן עובד ───── */
const CLIENT_DAYS = 30; // חייב להתאים ל-CLIENT_DAYS ב-Code.gs
const csign = (data: string) => sign("client:" + data);

export function makeClientSession(planId: string, ver: number) {
  const payload = b64(JSON.stringify({ typ: "client", pid: planId, v: ver, exp: Date.now() + CLIENT_DAYS * 86400_000 }));
  return `${payload}.${csign(payload)}`;
}

export function verifyClientSession(v?: unknown): { pid: string; v: number } | null {
  if (typeof v !== "string") return null;
  const [payload, mac] = v.split(".");
  if (!payload || !mac) return null;
  const want = Buffer.from(csign(payload));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const o = JSON.parse(Buffer.from(payload, "base64url").toString());
    return o.typ === "client" && typeof o.pid === "string" && o.exp > Date.now() ? { pid: o.pid, v: Number(o.v) || 0 } : null;
  } catch {
    return null;
  }
}

export const cookieOpts = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: TTL_H * 3600,
};

export function hashPin(pin: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(pin, salt, 32).toString("hex")}`;
}

export function checkPin(pin: string, stored?: string | null) {
  if (!stored) return false;
  const [salt, hash] = stored.split(":");
  const got = scryptSync(pin, salt, 32);
  const want = Buffer.from(hash, "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}

export const validPin = (pin: unknown): pin is string => typeof pin === "string" && /^\d{4,8}$/.test(pin);
/** קוד חדש: 6-8 ספרות (קוד ישן בן 4 ממשיך לעבוד בכניסה). חייב להתאים ל-validNewPin_ ב-Code.gs */
export const validNewPin = (pin: unknown): pin is string => typeof pin === "string" && /^\d{6,8}$/.test(pin);
