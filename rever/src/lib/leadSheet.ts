// שדות הליד כמו בגיליון: הקוד המשותף נמצא ב-supabase/functions/_shared/leadSheet.ts (גם חיבור ה-AI משתמש בו).
// כאן רק טיפוס מדויק יותר למפתחות (שדות של Lead)
import * as shared from "../../supabase/functions/_shared/leadSheet";
import type { Lead } from "./types";

export * from "../../supabase/functions/_shared/leadSheet";
export interface SheetField extends Omit<shared.SheetField, "key"> {
  key: keyof Lead & string;
}
export const SHEET_FIELDS = shared.SHEET_FIELDS as SheetField[];
export const FB_FIELDS = shared.FB_FIELDS as SheetField[];
