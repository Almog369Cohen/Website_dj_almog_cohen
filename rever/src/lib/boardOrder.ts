/**
 * סדר החלקים בלוח (Board): פונקציות טהורות, בלי React ובלי דפדפן, כדי שאפשר לבדוק אותן.
 * הסדר השמור הוא רשימת מזהים. חלק חדש שלא בשמור נכנס במקום שלו לפי סדר הקוד, ומזהה שכבר לא קיים נזרק.
 */

/** הסדר להצגה: השמור קודם (רק מזהים שקיימים), וכל חלק חדש נכנס אחרי מי שבא לפניו בקוד */
export function applyOrder(ids: string[], saved: string[] | null | undefined): string[] {
  if (!saved || saved.length === 0) return ids.slice();
  const known = new Set(ids);
  const out = saved.filter((id, i) => known.has(id) && saved.indexOf(id) === i);
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    if (out.includes(id)) continue;
    // אחרי השכן הקודם בקוד שכבר בפנים; אם אין, בהתחלה
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = out.indexOf(ids[j]);
      if (k >= 0) {
        at = k + 1;
        break;
      }
    }
    out.splice(at, 0, id);
  }
  return out;
}

/** הזזה של חלק אחד צעד למעלה (-1) או למטה (+1). בקצה: בלי שינוי */
export function moveBy(order: string[], id: string, delta: -1 | 1): string[] {
  const i = order.indexOf(id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= order.length) return order;
  const out = order.slice();
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** גרירה: מעבירים את id למקום של target (לפניו כשגוררים למעלה, אחריו כשגוררים למטה) */
export function moveTo(order: string[], id: string, target: string): string[] {
  const from = order.indexOf(id);
  const to = order.indexOf(target);
  if (from < 0 || to < 0 || from === to) return order;
  const out = order.slice();
  out.splice(from, 1);
  out.splice(to, 0, id);
  return out;
}

/** האם הסדר שונה מסדר הקוד (מציגים "איפוס סידור" רק אז) */
export const isCustom = (ids: string[], order: string[]) => order.some((id, i) => ids[i] !== id);

/** מפתח השמירה: לכל עובד ולכל מסך */
export const orderKey = (staff: string, path: string, board: string) => `rever-board:${staff || "-"}:${path}:${board}`;

export function readOrder(store: Pick<Storage, "getItem"> | undefined, key: string): string[] | null {
  try {
    const raw = store?.getItem(key);
    if (!raw) return null;
    const v = JSON.parse(raw);
    return Array.isArray(v) && v.every((x) => typeof x === "string") ? v : null;
  } catch {
    return null;
  }
}

export function writeOrder(store: Pick<Storage, "setItem" | "removeItem"> | undefined, key: string, order: string[] | null) {
  try {
    if (!store) return;
    if (order) store.setItem(key, JSON.stringify(order));
    else store.removeItem(key);
  } catch {
    /* מצב פרטי / חסום: הסדר פשוט לא נזכר */
  }
}
