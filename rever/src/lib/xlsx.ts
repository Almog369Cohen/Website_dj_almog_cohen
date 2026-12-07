import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

/**
 * קובץ אקסל (xlsx) מינימלי, בלי ספריות עם פגיעויות: כתיבה של גיליון אחד (מימין לשמאל) וקריאה של הגיליון הראשון.
 * xlsx = zip של קבצי XML. כל התאים נכתבים כטקסט/מספר (לא נוסחאות), ובנוסף ערך שמתחיל ב-= + - @ מקבל ' בהתחלה.
 */

/** הגנה מנוסחאות (CSV/Excel injection) */
export const safeCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
const col = (i: number) => {
  let s = "";
  for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
};

export function writeXlsx(rows: (string | number | null | undefined)[][], sheetName = "גיליון1"): Uint8Array {
  return writeXlsxBook([{ name: sheetName, rows }]);
}

/** כמה גיליונות בקובץ אחד */
export function writeXlsxBook(sheets: { name: string; rows: (string | number | null | undefined)[][] }[]): Uint8Array {
  const sheetXml = (rows: (string | number | null | undefined)[][]) => {
    const body = rows
      .map((r, ri) => {
        const cells = r
          .map((v, ci) => {
            const ref = `${col(ci)}${ri + 1}`;
            if (typeof v === "number" && Number.isFinite(v)) return `<c r="${ref}"><v>${v}</v></c>`;
            const s = safeCell(v);
            return s ? `<c r="${ref}" t="inlineStr"${ri === 0 ? ' s="1"' : ""}><is><t xml:space="preserve">${esc(s)}</t></is></c>` : "";
          })
          .join("");
        return `<row r="${ri + 1}">${cells}</row>`;
      })
      .join("");
    const widths = (rows[0] ?? []).map((_, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.min(40, Math.max(10, ...rows.slice(0, 200).map((r) => String(r[i] ?? "").length + 2)))}" customWidth="1"/>`).join("");
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${widths ? `<cols>${widths}</cols>` : ""}<sheetData>${body}</sheetData></worksheet>`;
  };
  const n = sheets.map((_, i) => i + 1);
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${n.map((i) => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${n.map((i) => `<Relationship Id="rId${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i}.xml"/>`).join("")}<Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    "xl/styles.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><name val="Arial"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`),
  };
  sheets.forEach((s, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(s.rows))));
  return zipSync(files, { level: 6 });
}

const unesc = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d))).replace(/&amp;/g, "&");
const texts = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unesc(m[1])).join("");
const MAX_COLS = 200;
const colIndex = (ref: string) => [...ref.replace(/\d+/g, "")].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

function openBook(data: Uint8Array) {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(data, { filter: (f) => /^xl\/(sharedStrings\.xml|workbook\.xml|_rels\/workbook\.xml\.rels|worksheets\/sheet\d+\.xml)$/.test(f.name) });
  } catch {
    throw new Error("הקובץ לא נראה כמו אקסל (xlsx). אפשר לשמור אותו כ-CSV ולנסות שוב");
  }
  const shared = files["xl/sharedStrings.xml"] ? [...strFromU8(files["xl/sharedStrings.xml"]).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1])) : [];
  const wb = files["xl/workbook.xml"] ? strFromU8(files["xl/workbook.xml"]) : "";
  const rels = files["xl/_rels/workbook.xml.rels"] ? strFromU8(files["xl/_rels/workbook.xml.rels"]) : "";
  // הגיליונות לפי סדר ה-workbook: שם + נתיב
  // קשרים: Id -> Target (סדר התכונות משתנה בין תוכנות: Excel, Google Sheets, openpyxl)
  const relMap = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = m[1].match(/\bId="([^"]+)"/)?.[1], target = m[1].match(/\bTarget="([^"]+)"/)?.[1];
    if (id && target) relMap.set(id, target);
  }
  const sheets = [...wb.matchAll(/<sheet\b([^>]*)\/?>/g)].map((m, i) => {
    const name = unesc(m[1].match(/\bname="([^"]*)"/)?.[1] ?? "");
    const rid = m[1].match(/\br:id="([^"]+)"/)?.[1];
    const target = rid ? relMap.get(rid) : undefined;
    // נתיב יחסי ("worksheets/sheet1.xml") או מוחלט ("/xl/worksheets/sheet1.xml")
    return { name, path: target ? "xl/" + target.replace(/^\/?xl\//, "").replace(/^\//, "") : `xl/worksheets/sheet${i + 1}.xml` };
  });
  return { files, shared, sheets };
}

function sheetRows(xml: string, shared: string[], maxRows: number): string[][] {
  const out: string[][] = [];
  for (const rm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    if (out.length >= maxRows) break;
    const row: string[] = [];
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1], inner = cm[2] ?? "";
      const ref = attrs.match(/\br="([A-Z]+\d+)"/)?.[1];
      const type = attrs.match(/\bt="([^"]+)"/)?.[1];
      const v = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      const val = type === "s" ? shared[Number(v)] ?? "" : type === "inlineStr" ? texts(inner) : v !== undefined ? unesc(v) : "";
      const at = ref ? colIndex(ref) : row.length;
      if (at >= 0 && at < MAX_COLS) row[at] = val; // עמודה רחוקה מדי (קובץ פגום) = מתעלמים
    }
    out.push(Array.from(row, (x) => x ?? ""));
  }
  // כל השורות ברוחב שורת הכותרות (תאים ריקים בסוף לא נכתבים בקובץ)
  const width = Math.max(0, ...out.slice(0, 1).map((r) => r.length));
  return out.map((r) => (r.length < width ? [...r, ...Array(width - r.length).fill("")] : r));
}

/** קריאת הגיליון הראשון: טקסט, מספרים, מחרוזות משותפות ו-inline. נוסחאות: הערך השמור בלבד */
export function readXlsx(data: Uint8Array, maxRows = 5000): string[][] {
  const { files, shared, sheets } = openBook(data);
  const first = sheets[0]?.path;
  const sheet = (first && files[first]) || files["xl/worksheets/sheet1.xml"] || files[Object.keys(files).find((k) => k.startsWith("xl/worksheets/")) ?? ""];
  if (!sheet) throw new Error("לא נמצא גיליון בקובץ");
  return sheetRows(strFromU8(sheet), shared, maxRows);
}

/** כל הגיליונות בקובץ, לפי שם (סדר ה-workbook) */
export function readXlsxSheets(data: Uint8Array, maxRows = 20000): { name: string; rows: string[][] }[] {
  const { files, shared, sheets } = openBook(data);
  return sheets.filter((s) => files[s.path]).map((s) => ({ name: s.name, rows: sheetRows(strFromU8(files[s.path]), shared, maxRows) }));
}
