// מעתיק את apps-script/Code.gs לתוך פונקציית ה-Edge (rever-api/code.ts), כדי שהפריסה תכלול אותו.
// להריץ אחרי כל שינוי ב-Code.gs: npm run edge  (בדיקה ב-npm test מוודאת שזה מעודכן)
import { readFileSync, writeFileSync } from "node:fs";
const src = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
export const generated = `// נוצר אוטומטית מ-apps-script/Code.gs. לא לערוך כאן: npm run edge\nexport default ${JSON.stringify(src)};\n`;
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  writeFileSync(new URL("../supabase/functions/rever-api/code.ts", import.meta.url), generated);
  console.log("✓ supabase/functions/rever-api/code.ts עודכן מ-Code.gs");
}
