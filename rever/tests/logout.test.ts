/**
 * התנתקות במכשיר (src/lib/logout.ts): "מכשיר מוכר" והתור של שינויים שלא נשמרו נמחקים רק לעובד שמתנתק.
 * ובשרת (rever-api): logout חוסם רק את האסימון של המכשיר הזה, והחסימות שפגו נמחקות.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clearStaffDevice, deviceTokenStaff, unsentCount, UNSENT_WARNING } from "../src/lib/logout.ts";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function mem(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    m,
    get length() {
      return m.size;
    },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    removeItem: (k: string) => void m.delete(k),
  };
}
const dev = (sid: string) => Buffer.from(JSON.stringify({ typ: "device", sid, tv: 0, d: "x", exp: Date.now() + 1e9 })).toString("base64url") + ".sig";
const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");

(async () => {
  await ok("מזהה העובד מתוך אסימון מכשיר; ערך פגום = null", () => {
    assert.equal(deviceTokenStaff(dev("m1")), "m1");
    assert.equal(deviceTokenStaff("zzz"), null);
    assert.equal(deviceTokenStaff(null), null);
  });

  await ok("ספירת שינויים שלא נשמרו: כל הלשוניות של העובד, לא של אחרים; ערך פגום לא נספר", () => {
    const s = mem({
      "rever-unsent:m1:tabA": JSON.stringify([["leads:1", {}], ["tasks:2", {}]]),
      "rever-unsent:m1:tabB": JSON.stringify([["leads:3", {}]]),
      "rever-unsent:m2:tabA": JSON.stringify([["leads:9", {}]]),
      "rever-unsent:m1:bad": "{oops",
    });
    assert.equal(unsentCount(s, "m1"), 3);
    assert.equal(unsentCount(s, "m2"), 1);
    assert.equal(unsentCount(s, "m3"), 0);
    assert.match(UNSENT_WARNING(3), /יש שינויים שלא נשמרו.*\(3\)/);
  });

  await ok("התנתקות: אסימוני מכשיר של העובד (לפי הידית או לפי המזהה שבאסימון) והתור שלו נמחקים; של עובד אחר נשארים", () => {
    const s = mem({
      "rever-device-token:h-m1": dev("m1"),
      "rever-device-token:h-old": dev("m1"), // ידית ישנה של אותו עובד
      "rever-device-token:h-m2": dev("m2"),
      "rever-unsent:m1:tabA": "[]",
      "rever-unsent:m2:tabA": "[]",
      "rever-device-staff": "h-m1",
      "other": "x",
    });
    clearStaffDevice(s, "m1", "h-m1");
    assert.deepEqual([...s.m.keys()].sort(), ["other", "rever-device-staff", "rever-device-token:h-m2", "rever-unsent:m2:tabA"]);
    // ידית שהמכשיר זוכר עם אסימון פגום: נמחקת לפי הידית
    const s2 = mem({ "rever-device-token:h-x": "garbage" });
    clearStaffDevice(s2, "m9", "h-x");
    assert.equal(s2.length, 0);
  });

  await ok("auth.tsx: deviceToken.set(null) מוחק את המפתח (לא משאיר אסימון ישן)", () => {
    const src = readFileSync(new URL("../src/lib/auth.tsx", import.meta.url), "utf8");
    assert.match(src, /else localStorage\.removeItem\(DEVICE_TOKEN_KEY \+ handle\)/);
    assert.match(src, /clearStaffDevice\(localStorage, staffId, handle\)/);
    assert.match(src, /sheetsCall\("logout"\)/);
  });

  await ok("שרת: logout חוסם רק את האסימון הזה; חסימות שפגו נמחקות", async () => {
    const pg = await freshPg();
    const api = makeHandler(pgSupabase(pg), CODE, () => {});
    const post = async (b: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(b) }))).json();
    const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
    const other = (await post({ action: "login", staff_id: (await post({ action: "staff" })).staff[0].id, pin: "111111" })).token as string;
    await pg.query("insert into app_config (key, value) values ('tok_deny:old1', $1), ('tok_deny:live1', $2)", [String(Date.now() - 1000), String(Date.now() + 1e9)]);
    assert.ok((await post({ action: "logout", token: gal })).ok);
    assert.equal((await post({ action: "load", token: gal })).code, "auth");
    assert.ok((await post({ action: "load", token: other })).db);
    const keys = (await pg.query<R>("select key from app_config where key like 'tok_deny:%' order by key")).rows.map((r) => r.key);
    assert.equal(keys.length, 2); // החדש + live1; old1 נמחק
    assert.ok(keys.includes("tok_deny:live1") && !keys.includes("tok_deny:old1"));
  });

  console.log(`\nכל ${n} בדיקות ההתנתקות עברו`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
