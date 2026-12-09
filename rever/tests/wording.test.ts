/**
 * מילים שלא מופיעות במסך: כל טקסט שמשתמש רואה (JSX, ומחרוזות עם עברית) בקוד הלקוח, בקוד המשותף ובשגיאות השרת (Code.gs).
 * הערות בקוד לא נבדקות. ערכים שמגיעים מהגיליון של ליאל (כותרות עמודות, ערכי "מצב טיפול") מותרים כפי שהם.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { friendlyError, NET_ERROR, GENERIC_ERROR } from "../src/lib/errors";
import { handlingOptions } from "../src/lib/leadFilters";

const ROOT = new URL("..", import.meta.url).pathname;
const HEB = /[֐-׿]/;
/** [ביטוי, למה] */
const BANNED: [RegExp, string][] = [
  [/קנבן/, 'קנבן → "לוח לפי שלב"'],
  [/מאסטר/, 'מאסטר → "מנהל"'],
  [/סטאטוס/, 'סטאטוס → "סטטוס" / "מצב טיפול"'],
  [/פולו אפ|פולואפים/, 'פולו אפ / פולואפים → "פולואפ"'],
  [/סל מחזור/, 'סל מחזור → "נמחקו לאחרונה"'],
  [/\bMake\b/, "Make"],
  [/Supabase/i, "Supabase"],
  [/webhook/i, "webhook"],
  [/\bJSON\b/, "JSON"],
  [/\bPOST\b/, "POST"],
  [/\bsetup\b/i, "setup"],
  [/wa\.me/, "wa.me"],
  [/Google Sheets/i, 'Google Sheets → "גיליון גוגל"'],
  [/\bmd\b|\.md\b/, "קובץ תיעוד"],
  [/\{בעלים\}/, '{בעלים} → "{השם שלי}"'],
  [/סטטוס שונה/, 'השלב: "שלב שונה ל…"'],
];
/** ערכים מהגיליון (נשארים כמו שהם) */
const SHEET_VALUES = new Set(["פולו אפ", "סטאטוס", "סטאטוס טיפול", "סטאטוס פייסבוק", "סטאטוסי טיפול"]);

const files: string[] = [];
const walk = (d: string) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(tsx?|gs)$/.test(f) && !/\.d\.ts$/.test(f)) files.push(p);
  }
};
walk(join(ROOT, "src"));
walk(join(ROOT, "supabase/functions/_shared"));
files.push(join(ROOT, "apps-script/Code.gs"));

const hits: string[] = [];
for (const file of files) {
  const rel = relative(ROOT, file);
  if (/eventFiles\.ts$/.test(rel)) continue; // כינויי עמודות בקבצי אירוע (קלט, לא תצוגה)
  const src = readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : file.endsWith(".gs") ? ts.ScriptKind.JS : ts.ScriptKind.TS);
  const skip = (n: ts.Node): boolean => {
    for (let p: ts.Node | undefined = n.parent; p; p = p.parent) {
      if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p)) return true;
      // טבלאות האחסון בגיליון (כותרות עמודות) וכינויי כותרות לייבוא
      if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && /^(TABLES|FB_HEADERS|Q_HEADERS|HEADER_ALIASES)$/.test(p.name.text)) return true;
      // מוסתר מאחורי "פרטים טכניים" (<details data-tech>)
      if (ts.isJsxElement(p) && p.openingElement.attributes.properties.some((a) => ts.isJsxAttribute(a) && a.name.getText() === "data-tech")) return true;
      // כותרת העמודה בגיליון
      if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === "sheet") return true;
    }
    return false;
  };
  const check = (n: ts.Node, text: string, jsx: boolean) => {
    if (!text.trim() || (!jsx && !HEB.test(text)) || SHEET_VALUES.has(text.trim()) || skip(n)) return;
    for (const [re, why] of BANNED) {
      if (re.test(text)) {
        const { line } = sf.getLineAndCharacterOfPosition(n.getStart());
        hits.push(`${rel}:${line + 1}  ${why}  «${text.trim().slice(0, 70)}»`);
      }
    }
  };
  const visit = (n: ts.Node) => {
    if (ts.isJsxText(n)) check(n, n.text, true);
    else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) check(n, n.text, !!n.parent && ts.isJsxAttribute(n.parent));
    else if (ts.isTemplateExpression(n)) check(n, [n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join(" "), false);
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

if (hits.length) console.log(hits.join("\n"));
assert.equal(hits.length, 0, `${hits.length} מילים אסורות במסך`);
console.log(`✓ אין מילים אסורות במסך (${files.length} קבצים)`);

// שגיאות למסך: אין רשת → הודעת חיבור; עברית מהשרת → כמו שהיא; טכני → הודעה כללית
assert.equal(friendlyError(new TypeError("Failed to fetch")), NET_ERROR);
assert.equal(friendlyError(new Error("רק מנהלים יכולים לעשות את זה. אפשר לבקש ממנהל")), "רק מנהלים יכולים לעשות את זה. אפשר לבקש ממנהל");
assert.equal(friendlyError(new Error("Cannot read properties of undefined (reading 'x')")), GENERIC_ERROR);
assert.equal(friendlyError("JSON.parse: unexpected token"), GENERIC_ERROR);
console.log("✓ שגיאות: אין טקסט טכני גולמי במסך");

// השלב (שם, לא מזהה) בסיכום הכרטיס, ו"מצב טיפול" ריק = "בלי מצב טיפול" מקובץ לפי שלב
const opts = handlingOptions(["פולו אפ", "נקבעה פגישה", "אירוע נסגר"]);
assert.equal(opts[0].label, "בלי מצב טיפול");
assert.ok(opts.every((o) => o.group && !/^(new|talk|meeting|quote|won|lost)$/.test(o.group)));
const leadView = readFileSync(join(ROOT, "src/app/(staff)/leads/view/page.tsx"), "utf8");
assert.ok(!/handlingOf\(l\) \|\| l\.status/.test(leadView), "בסיכום: שם השלב, לא l.status הגולמי");
console.log("✓ שלב / מצב טיפול: שמות, לא מזהים");
