import { changedKeys, merge3, sameValue } from "./merge";

type Row = Record<string, unknown> & { id: string };

/**
 * שינוי שעוד לא אושר בשרת: השורה כפי שהמסך מציג אותה, והבסיס = מה שהשרת ידע כשהשינוי הראשון שלא אושר נעשה.
 * יוצא מהתור רק כשהשרת מאשר. רענון / טעינה מחדש לא זורקים אותו: הוא מונח מעל מה שהגיע מהשרת (rebase).
 */
export interface Unsent {
  table: string;
  row: Row;
  base: Row;
  seq: number;
  tries: number;
  /** השרת דחה (הרשאה / ערך לא תקין): מוצג באדום עם "נסה שוב" / "בטל", לא נשלח לבד */
  error?: string;
}
/** פריט שמחקתי בזמן שמישהו אחר ערך אותו: אפשר להחזיר */
export interface Restorable {
  table: string;
  id: string;
  col: string;
  item: Row;
  by?: string;
}
export const outboxKey = (staffId: string, tab: string) => `rever-unsent:${staffId}:${tab}`;

/** השורה מהשרת + השינויים שלי שעוד לא נשמרו, ממוזגים לפי שדה (כמו שהשרת ימזג כשהם יגיעו) */
export function rebaseRow(server: Row | undefined, local: Row, base: Row): Row {
  if (!server) return local;
  const out: Row = { ...server };
  for (const k of changedKeys(local, base)) out[k] = sameValue(server[k], base[k]) ? local[k] : merge3(base[k], local[k], server[k]).value;
  return out;
}

/** כל הנתונים מהשרת, ומעליהם כל מה שעוד לא אושר */
export function overlay<D extends object>(data: D, unsent: Iterable<Unsent>): D {
  const out = { ...data } as Record<string, unknown>;
  for (const u of unsent) {
    const list = [...((out[u.table] as Row[] | undefined) ?? [])];
    const i = list.findIndex((r) => r.id === u.row.id);
    if (i >= 0) list[i] = rebaseRow(list[i], u.row, u.base);
    else list.push(u.row);
    out[u.table] = list;
  }
  return out as D;
}

/** אחרי שהשרת אישר את מה שנשלח: אם בינתיים נוסף שינוי, הוא נשאר בתור, והבסיס שלו = מה שנשלח (השרת כבר יודע אותו) */
export function ack(map: Map<string, Unsent>, key: string, sent: Unsent) {
  const cur = map.get(key);
  if (!cur) return;
  if (cur.seq === sent.seq) map.delete(key);
  else map.set(key, { ...cur, base: sent.row, tries: 0, error: undefined });
}
