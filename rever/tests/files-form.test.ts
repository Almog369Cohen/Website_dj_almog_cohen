/** טופס "הוספת מסמך" (מוקאפ v2, אלמוג 16.12): העלאה רק בשמירה; שורה חדשה בכספים נשמרת ואז המסמך מחובר אליה; חוזה מול רבר בלי כספים */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const S = readFileSync(new URL("../src/components/FilesPanel.tsx", import.meta.url), "utf8");
const at = (s: string) => { const i = S.indexOf(s); assert.ok(i >= 0, "חסר: " + s); return i; };
// העלאה לא קורית בבחירת קובץ: רק ב-submit
assert.ok(!/onChange=\{async[^]*?uploadFile/.test(S.split("const submit")[0].split("return (")[1] ?? ""), "בחירת קובץ לא מעלה מיד");
assert.ok(at("const path = await uploadFile(pending") > at("const submit = async"), "ההעלאה בתוך השמירה");
// שורה חדשה: נשמרת לפני הקובץ, והמסמך מקבל m:<id>
assert.ok(at('extra.push("m:" + item.id)') < at("const path = await uploadFile(pending"), "השורה נשמרת לפני ההעלאה");
assert.ok(S.includes("price: next.reduce("), "סה״כ הליד מתעדכן כמו בטבלת הכספים");
// שולם / שיטה / מועד רק עם הרשאת מחירים; נותר מחושב ולא נשמר
for (const f of ["deposit", "method", "due"]) assert.ok(S.includes(`canPrices && `) && new RegExp(`canPrices && [^\\n]*\\{ ${f}:`).test(S), `${f} רק עם מחירים`);
assert.ok(!/remaining\s*:/.test(S), "נותר לא נשמר בשורה (מחושב)");
// חוזה מול רבר: בלי שיוך לכספים
assert.ok(S.includes('{leadId && kind !== "contract" && ('), "חוזה בלי חלק הכספים");
assert.ok(S.includes('if (mode === "new" && lead && kind !== "contract")'), "שורה חדשה לא נוצרת לחוזה");
console.log("✓ 8 בדיקות טופס המסמכים");
