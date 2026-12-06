/**
 * האם הדף רץ בתוך מסגרת (iframe) של אתר אחר.
 * מסגרת מאותו מקור (התצוגה המקדימה של הצוות בכרטיס האירוע) = מותר.
 * מקור אחר: הדפדפן זורק שגיאה בגישה ל-top.location, או שהמקור שונה = חוסמים (הגנה מפני clickjacking,
 * כי ב-GitHub Pages אי אפשר לשלוח כותרת frame-ancestors).
 */
export function framedCrossOrigin(w: Pick<Window, "top" | "self" | "location">): boolean {
  try {
    if (!w.top || w.top === w.self) return false;
    return w.top.location.origin !== w.location.origin;
  } catch {
    return true;
  }
}
