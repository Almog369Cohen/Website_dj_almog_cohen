#!/usr/bin/env node
/**
 * שחזור גיבוי לילי של רבר (קובץ daily/YYYY-MM-DD.json.gz מ-rever-backups, או מכפתור "הורדת הגיבוי האחרון" בהגדרות).
 *
 *   node --import tsx scripts/restore-backup.mjs <קובץ.json.gz>                       → בדיקה: כמה שורות בכל טבלה (בלי חיבור למסד)
 *   node --import tsx scripts/restore-backup.mjs <קובץ> --db "$DB_URL"                → בדיקה מול מסד היעד: מה בגיבוי ומה במסד (לא כותב)
 *   node --import tsx scripts/restore-backup.mjs <קובץ> --db "$DB_URL" --apply        → שחזור למסד ריק (עם כל המיגרציות)
 *   node --import tsx scripts/restore-backup.mjs <קובץ> --db "$DB_URL" --apply --replace → מחליף את מה שיש בטבלאות שבגיבוי
 *
 * גיבוי מוצפן (.json.gz.enc, כשמוגדר BACKUP_KEY בשרת): אותן פקודות + --key "<המפתח>" (או במשתנה BACKUP_KEY).
 * מפתח החתימה (app_config.SECRET) לא נמצא בגיבוי: אחרי שחזור נוצר חדש, וכל העובדים נכנסים מחדש עם הקוד.
 * DB_URL: מחרוזת חיבור ל-Postgres (Supabase → Connect → Session pooler). אפשר גם במשתנה REVER_RESTORE_DB_URL.
 * הכל בטרנזקציה אחת: או שהכל משוחזר (והספירות נבדקות), או ששום דבר לא משתנה. טריגרים כבויים בזמן ההכנסה.
 * מומלץ: לשחזר קודם לפרויקט / מסד ריק, לבדוק, ורק אז --replace על המערכת האמיתית. שמות / נתונים לא מודפסים, רק ספירות.
 */
import { readFileSync } from "node:fs";
import { decryptBackup, readBackup, restoreInto, restorePlan, SKIPPED } from "../supabase/functions/_shared/backupFormat.ts";

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const val = (f) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);
const file = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--db" && args[i - 1] !== "--key");
if (!file) {
  console.error("שימוש: node --import tsx scripts/restore-backup.mjs <קובץ.json.gz[.enc]> [--key KEY] [--db URL] [--apply] [--replace]");
  process.exit(2);
}
let b;
try {
  b = await readBackup(await decryptBackup(new Uint8Array(readFileSync(file)), val("--key") ?? process.env.BACKUP_KEY));
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(2);
}
console.log(`גיבוי מ-${b.at} · ${Object.values(b.counts).reduce((a, n) => a + n, 0)} שורות · לא בגיבוי (זמני): ${SKIPPED.join(", ")}`);
const dbUrl = val("--db") ?? process.env.REVER_RESTORE_DB_URL;
if (!dbUrl) {
  for (const [t, n] of Object.entries(b.counts)) console.log(`  ${t.padEnd(16)} ${n}`);
  if (flag("--apply")) console.error("\n--apply צריך --db");
  process.exit(flag("--apply") ? 2 : 0);
}
const pg = (await import("pg")).default;
const client = new pg.Client({ connectionString: dbUrl });
await client.connect();
const query = (sql, params) => client.query(sql, params);
try {
  if (!flag("--apply")) {
    console.log("בדיקה (לא נכתב כלום):");
    for (const p of await restorePlan(query, b)) console.log(`  ${p.table.padEnd(16)} בגיבוי ${String(p.backup).padStart(6)} · במסד ${p.target === null ? "אין טבלה" : p.target}`);
    console.log("\nלשחזור: אותה פקודה עם --apply (למסד ריק), או --apply --replace (מחליף את הקיים)");
  } else {
    const after = await restoreInto(query, b, { replace: flag("--replace") });
    console.log("שוחזר ✓");
    for (const p of after) console.log(`  ${p.table.padEnd(16)} ${p.target}`);
  }
} catch (e) {
  console.error("נכשל, שום דבר לא השתנה:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await client.end();
}
