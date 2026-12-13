/**
 * "נסגר" = אירוע: מקור אחד לשדות של ליד שהופך לאירוע (או נולד כאירוע).
 * משתמשים בו: WonModal ו-"➕ אירוע חדש" (דרך src/lib/leads.ts), וייבוא האירועים הסגורים (rever-gcal/closedEvents.ts + הדמו).
 * הפולואפ של הליד (והודעה שממתינה) כבר לא רלוונטיים, אחרת כרטיס האירוע מציג "הבא: ליד חדש: …".
 * שכר הפקה רק במצב מנהל (השרת מתעלם בלעדיו).
 * undefined = "לנקות" (במסך). בשרת, לפני כתיבה, ממירים ל-null (wonPatchDb)
 */
import { H_WON } from "./leadSheet.ts";

export interface WonInput {
  date?: string;
  owner?: string;
  guests?: string | number;
  fee?: { fee_type?: string; fee_value?: number; fee_vat?: string };
  adminOn?: boolean;
}
export interface WonPatch {
  status: "won";
  handling_status: string;
  event_date?: string;
  assigned_to?: string;
  next_followup?: undefined;
  followup_note?: undefined;
  pending_message?: undefined;
  guests?: number;
  fee_type?: string;
  fee_value?: number;
  fee_vat?: string;
}

export function wonPatch(i: WonInput): WonPatch {
  const patch: WonPatch = { status: "won", handling_status: H_WON, event_date: i.date || undefined, assigned_to: i.owner || undefined, next_followup: undefined, followup_note: undefined, pending_message: undefined };
  if (i.guests !== undefined && i.guests !== "" && Number(i.guests) > 0) patch.guests = Number(i.guests);
  if (i.adminOn && i.fee?.fee_value) Object.assign(patch, i.fee);
  return patch;
}

/** אותו patch לכתיבה ישירה למסד (rever_apply): "לנקות" = null */
export const wonPatchDb = (i: WonInput): Record<string, unknown> => Object.fromEntries(Object.entries(wonPatch(i)).map(([k, v]) => [k, v ?? null]));
