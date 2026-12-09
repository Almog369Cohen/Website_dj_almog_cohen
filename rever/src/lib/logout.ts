/**
 * התנתקות במכשיר: מה נמחק מהאחסון המקומי. בלי React ובלי window, כדי שאפשר לבדוק את זה (tests/logout.test.ts).
 *
 * - אסימון "מכשיר מוכר" (rever-device-token:<ידית>) של העובד שמתנתק: אחרת המכשיר ממשיך לעקוף את ההשהיה אחרי טעויות קוד
 * - התור של שינויים שלא נשמרו (rever-unsent:<עובד>:<לשונית>): אחרי התנתקות אין אסימון לשלוח אותם, ועובד אחר לא צריך לראות אותם
 */
export const DEVICE_TOKEN_PREFIX = "rever-device-token:";
export const UNSENT_PREFIX = "rever-unsent:";

type KV = Pick<Storage, "length" | "key" | "getItem" | "removeItem">;

const keysOf = (s: KV) => {
  const out: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i);
    if (k !== null) out.push(k);
  }
  return out;
};

/** מזהה העובד מתוך אסימון מכשיר (בלי לבדוק חתימה: רק כדי לדעת של מי המפתח) */
export function deviceTokenStaff(t: string | null): string | null {
  try {
    const o = JSON.parse(atob(String(t).split(".")[0].replace(/-/g, "+").replace(/_/g, "/")));
    return o && o.typ === "device" && typeof o.sid === "string" ? o.sid : null;
  } catch {
    return null;
  }
}

/** כמה שינויים של העובד עוד לא נשמרו בשרת (בכל הלשוניות במכשיר) */
export function unsentCount(s: KV, staffId: string): number {
  let n = 0;
  for (const k of keysOf(s)) {
    if (!k.startsWith(`${UNSENT_PREFIX}${staffId}:`)) continue;
    try {
      const v = JSON.parse(s.getItem(k) || "[]");
      if (Array.isArray(v)) n += v.length;
    } catch {
      /* ערך פגום: לא נספר */
    }
  }
  return n;
}

/**
 * מוחק את מה שהמכשיר זוכר על העובד: אסימוני "מכשיר מוכר" שלו (לפי המזהה שבאסימון, או לפי הידית שהמכשיר זוכר),
 * והתור של שינויים שלא נשמרו. עובדים אחרים באותו מכשיר: לא נוגעים
 */
export function clearStaffDevice(s: KV, staffId: string, handle?: string | null) {
  for (const k of keysOf(s)) {
    if (k.startsWith(DEVICE_TOKEN_PREFIX)) {
      const h = k.slice(DEVICE_TOKEN_PREFIX.length);
      if ((handle && h === handle) || h === staffId || deviceTokenStaff(s.getItem(k)) === staffId) s.removeItem(k);
    } else if (k.startsWith(`${UNSENT_PREFIX}${staffId}:`)) s.removeItem(k);
  }
}

export const UNSENT_WARNING = (n: number) => `יש שינויים שלא נשמרו עדיין במכשיר הזה (${n}). אם תתנתקו עכשיו הם יימחקו. להתנתק בכל זאת?`;
