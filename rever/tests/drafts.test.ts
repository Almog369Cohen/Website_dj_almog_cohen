/**
 * P1-3: טקסט שהוקלד ועוד לא נשמר לא הולך לאיבוד (src/lib/drafts.ts + useCommit ב-ui.tsx + store.tsx + auth.tsx).
 * - נשמר ב-sessionStorage תוך כדי הקלדה, לכל עובד; עובד אחר באותו טאב לא מקבל אותו; התנתקות מכוונת מוחקת
 * - נשמר לשרת כשהטאב מוסתר / נסגר (visibilitychange / pagehide), נכלל באזהרה לפני סגירה, ושורד פקיעת כניסה
 * - SaveStatus: אחרי 2 ניסיונות שנכשלו "ממתין לחיבור" ולא "שומר…" בלי סוף
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clearAllDrafts, clearDraft, draftCount, draftKey, readDraft, saveDraft, setDraftOwner } from "../src/lib/drafts";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
function mem() {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
}
const src = (p: string) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

ok("טיוטה: נשמרת לכל שדה בדף (כולל ?id=), חוזרת רק לאותו עובד; זהה לערך המקורי = נמחקת", () => {
  const s = mem();
  const k = draftKey("plan:requests", "/events/view?id=L1")!;
  assert.equal(k, "rever-draft:/events/view?id=L1#plan:requests");
  assert.equal(draftKey(undefined, "/x"), null);
  setDraftOwner(null);
  saveDraft(k, "בלי עשן", "", s);
  assert.equal(s.m.size, 0, "בלי עובד מחובר לא שומרים");
  setDraftOwner("gal");
  saveDraft(k, "בלי עשן", "", s);
  assert.deepEqual([readDraft(k, s)?.v, readDraft(k, s)?.base, draftCount(s)], ["בלי עשן", "", 1]);
  setDraftOwner("arad");
  assert.equal(readDraft(k, s), null, "עובד אחר באותו טאב");
  assert.equal(draftCount(s), 0);
  setDraftOwner("gal");
  saveDraft(k, "", "", s);
  assert.equal(readDraft(k, s), null, "חזר לערך המקורי");
  saveDraft(k, "x", "", s);
  clearDraft(k, s);
  assert.equal(draftCount(s), 0);
});

ok("ישנה מיממה: לא חוזרת. התנתקות מכוונת: כל הטיוטות נמחקות (שאר המפתחות לא)", () => {
  const s = mem();
  setDraftOwner("gal");
  const k = draftKey("lead:call_notes", "/leads/view?id=L2")!;
  saveDraft(k, "סיכום שיחה", "", s);
  assert.equal(readDraft(k, s, Date.now() + 25 * 3600_000), null);
  s.setItem("rever-tab", "abc");
  saveDraft(draftKey("a", "/x"), "1", "", s);
  clearAllDrafts(s);
  assert.deepEqual([...s.m.keys()], ["rever-tab"]);
});

ok("useCommit (ui.tsx): שומר טיוטה בכל הקלדה, מוחק ביציאה מהשדה, שומר לשרת ב-visibilitychange=hidden / pagehide, משחזר אחרי כניסה מחדש; מזהה רק live / name", () => {
  const ui = src("src/components/ui.tsx");
  const fn = ui.slice(ui.indexOf("function useCommit("), ui.indexOf("type CommitProps"));
  assert.match(fn, /saveDraft\(key\(\), e\.target\.value, atFocus\.current\)/);
  assert.match(fn, /onBlur:[\s\S]*clearDraft\(key\(\)\)/);
  assert.match(fn, /visibilityState === "hidden" && flush\(\)/);
  assert.match(fn, /addEventListener\("pagehide", flush\)/);
  assert.match(fn, /d\.base === value[\s\S]*onCommit\(d\.v\)/);
  assert.match(ui, /const fieldId = \(r: \{ name\?: string \}\) => r\.name \|\| undefined;/);
});

ok("לפני סגירת החלון / התנתקות: גם טיוטות נספרות; פקיעת כניסה לא מוחקת אותן (רק התנתקות מכוונת)", () => {
  const st = src("src/lib/store.tsx");
  assert.match(st, /if \(!unsent\.current\.size && !draftCount\(\)\) return;/);
  const au = src("src/lib/auth.tsx");
  assert.match(au, /useEffect\(\(\) => setDraftOwner\(staffId\), \[staffId\]\)/);
  assert.match(au, /unsentCount\(localStorage, staffId\) \+ draftCount\(\)/);
  assert.match(au, /if \(out\) clearAllDrafts\(\)/);
  const onOut = au.slice(au.indexOf('addEventListener("rever:signed-out"') - 200, au.indexOf('addEventListener("rever:signed-out"'));
  assert.doesNotMatch(onOut, /clearAllDrafts/);
});

ok('SaveStatus: אחרי 2 ניסיונות שנכשלו = "ממתין לחיבור" (גם כשהדפדפן מחובר)', () => {
  assert.match(src("src/lib/store.tsx"), /stuck: all\.some\(\(\[, u\]\) => !u\.error && \(u\.tries \?\? 0\) >= 2\)/);
  assert.match(src("src/components/SaveStatus.tsx"), /online && !outbox\.stuck \? `שומר… \(\$\{outbox\.waiting\}\)` : `ממתין לחיבור/);
});

console.log(`\n✓ ${n} בדיקות טיוטות ושמירה`);
