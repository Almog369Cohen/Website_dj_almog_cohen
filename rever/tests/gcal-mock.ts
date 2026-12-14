/**
 * Google Calendar API מדומה (בזיכרון) לבדיקות של rever-gcal: OAuth (קוד → refresh, רענון, ביטול), יומנים,
 * אירועים עם etag / updated / status=cancelled, רשימה עם syncToken ודפים, 410 לטוקן ישן, ו-401 לטוקן גישה שפג.
 * גם שרת HTTP אמיתי (serve) ל-E2E, כולל מסך "הסכמה" שמחזיר מיד ל-redirect_uri.
 */
type Row = Record<string, unknown>;
export interface MockEvent { id: string; etag: string; updated: string; status: string; summary?: string; location?: string; colorId?: string; description?: string; start: Row; end: Row; extendedProperties?: Row; recurringEventId?: string; creator?: Row; organizer?: Row; htmlLink?: string; seq: number }

/**
 * layout "generic": יומן אישי ראשי + יומן נפרד בשם "רבר הפקה".
 * layout "rever": כמו בחשבון האמיתי של רבר: היומן הראשי הוא "רבר הפקה" (שמו בגוגל = כתובת המייל), ועוד יומן משפחה, חגים וימי הולדת שלא מסונכרנים
 */
export function makeGoogleMock(base = "https://google.test", layout: "generic" | "rever" = "generic") {
  const U = { auth: base + "/o/oauth2/v2/auth", token: base + "/token", api: base + "/calendar/v3", revoke: base + "/revoke", sheets: base + "/sheets/v4" };
  /** גיליונות (קריאה בלבד): מזהה → לשונית → שורות (הראשונה = כותרות) */
  const links = new Map<string, Map<string, string>>();
  const sheets = new Map<string, Map<string, string[][]>>();
  const sheetLog: { method: string; path: string }[] = [];
  let sheetsDenied = false;
  const titles = new Map<string, string>();
  /** gid של לשונית (sheetId): ברירת מחדל 0 לראשונה, 1000+i לשאר */
  const gids = new Map<string, Map<string, number>>();
  let rate429 = 0;
  let clock = Date.parse("2026-12-01T08:00:00Z");
  let seq = 0, ver = 0, accessN = 0;
  type Cal = { id: string; summary: string; color: string; access: string; events: Map<string, MockEvent> };
  const cals = new Map<string, Cal>();
  // החשבון של רבר: יומן אישי (ראשי), ארבעת היומנים של העסק, ימי הולדת (קריאה בלבד)
  const seedCal = (id: string, summary: string, color: string, access = "owner") => cals.set(id, { id, summary, color, access, events: new Map() });
  if (layout === "rever") {
    seedCal("primary", "owner@example.com", "#16a765");
    seedCal("family@group.calendar.google.com", "למשפחה", "#f691b2");
    seedCal("holidays@group.v.calendar.google.com", "חגים בישראל", "#16a765", "reader");
  } else {
    seedCal("primary", "אלמוג (אישי)", "#9fe1e7");
    seedCal("prod@group.calendar.google.com", "רבר הפקה", "#16a765");
  }
  seedCal("newc@group.calendar.google.com", "פגישה עם לקוח חדש", "#a47ae2");
  seedCal("supp@group.calendar.google.com", "פגישת לקוח & ספק", "#4986e7");
  seedCal("tour@group.calendar.google.com", "סבב אולמות\\פגישת לקוח", "#fad165");
  seedCal("bday@group.v.calendar.google.com", "ימי הולדת", "#92e1c0", "reader");
  let refresh = "", access = "", accessValid = true, refreshRevoked = false, tokenEpoch = 0;
  let grantScope = "https://www.googleapis.com/auth/calendar"; // מה שגוגל מחזיר שאושר (חיבור ישן = רחב)
  const log: { method: string; path: string; query: string }[] = [];
  const writes = () => log.filter((l) => l.method !== "GET" && l.path.includes("/events")).length;
  const tokenCalls: string[] = [];
  const now = () => new Date(clock).toISOString();
  const touch = (e: MockEvent) => ((e.etag = `"${++ver}"`), (e.updated = now()), (e.seq = ++seq));
  const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const cal = (id: string) => cals.get(id === "owner@example.com" ? "primary" : id);

  async function fetchImpl(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = (init.method ?? "GET").toUpperCase();
    const body = typeof init.body === "string" ? init.body : init.body instanceof URLSearchParams ? init.body.toString() : "";
    if (url.href.startsWith(U.token)) {
      const p = new URLSearchParams(body);
      tokenCalls.push(p.get("grant_type") ?? "");
      if (p.get("client_id") !== "cid" || p.get("client_secret") !== "csec") return json({ error: "invalid_client" }, 401);
      if (p.get("grant_type") === "authorization_code") {
        if (p.get("code") !== "good-code" || !String(p.get("redirect_uri")).endsWith("/rever-gcal/auth/callback")) return json({ error: "invalid_grant" }, 400);
        refresh = "R-secret-" + ++tokenEpoch;
        refreshRevoked = false;
        access = "A-" + ++accessN;
        accessValid = true;
        return json({ access_token: access, refresh_token: refresh, expires_in: 3599, token_type: "Bearer", scope: grantScope });
      }
      if (p.get("grant_type") === "refresh_token") {
        if (refreshRevoked || p.get("refresh_token") !== refresh) return json({ error: "invalid_grant" }, 400);
        access = "A-" + ++accessN;
        accessValid = true;
        return json({ access_token: access, expires_in: 3599, token_type: "Bearer" });
      }
      return json({ error: "unsupported_grant_type" }, 400);
    }
    if (url.href.startsWith(U.revoke)) {
      if (url.searchParams.get("token") === refresh) refreshRevoked = true;
      return json({});
    }
    if (url.href.startsWith(U.sheets)) {
      const path = url.pathname.replace(new URL(U.sheets).pathname, "");
      sheetLog.push({ method, path: decodeURIComponent(path) });
      const auth = new Headers(init.headers).get("authorization");
      if (!accessValid || auth !== `Bearer ${access}`) return json({ error: { code: 401, message: "Invalid Credentials" } }, 401);
      if (sheetsDenied) return json({ error: { code: 403, message: "Request had insufficient authentication scopes." } }, 403);
      if (method !== "GET") return json({ error: { code: 403, message: "read only in test" } }, 403);
      if (rate429 > 0) {
        rate429--;
        return json({ error: { code: 429, message: "Quota exceeded" } }, 429);
      }
      // פרטי הקובץ: הכותרת ושמות הלשוניות (?fields=properties.title,sheets.properties.title)
      const meta = /^\/spreadsheets\/([^/:]+)$/.exec(path);
      if (meta) {
        const b = sheets.get(decodeURIComponent(meta[1]));
        if (!b) return json({ error: { code: 404, message: "Requested entity was not found." } }, 404);
        // includeGridData: ערכים + קישורים מוטמעים (hyperlink), כמו בגוגל
        if (url.searchParams.get("includeGridData") === "true") {
          const lk = links.get(decodeURIComponent(meta[1]));
          return json({ sheets: [...b.entries()].map(([t, rows]) => ({ properties: { title: t }, data: [{ rowData: rows.map((r, i) => ({ values: r.map((v, j) => ({ formattedValue: v, ...(lk?.get(`${t}!${i},${j}`) ? { hyperlink: lk.get(`${t}!${i},${j}`) } : {}) })) })) }] })) });
        }
        const gm = gids.get(decodeURIComponent(meta[1]));
        return json({ properties: { title: titles.get(decodeURIComponent(meta[1])) ?? "" }, sheets: [...b.keys()].map((t, i) => ({ properties: { title: t, sheetId: gm?.get(t) ?? (i === 0 ? 0 : 1000 + i) } })) });
      }
      // לשונית אחת: /values/'<שם>'
      const one = /^\/spreadsheets\/([^/]+)\/values\/(.+)$/.exec(path);
      if (one && !one[2].startsWith(":")) {
        const bk = sheets.get(decodeURIComponent(one[1]));
        if (!bk) return json({ error: { code: 404, message: "Requested entity was not found." } }, 404);
        const name = decodeURIComponent(one[2]).replace(/^'|'$/g, "").replace(/''/g, "'");
        if (!bk.has(name)) return json({ error: { code: 400, message: "Unable to parse range: " + name } }, 400);
        return json({ range: name, values: bk.get(name) });
      }
      const m = /^\/spreadsheets\/([^/]+)\/values:batchGet$/.exec(path);
      const book = m ? sheets.get(decodeURIComponent(m[1])) : undefined;
      if (!book) return json({ error: { code: 404, message: "Requested entity was not found." } }, 404);
      const ranges = url.searchParams.getAll("ranges");
      for (const r of ranges) if (!book.has(r.replace(/^'|'$/g, "").replace(/''/g, "'"))) return json({ error: { code: 400, message: "Unable to parse range: " + r } }, 400);
      return json({ spreadsheetId: m![1], valueRanges: ranges.map((r) => ({ range: r, values: book.get(r.replace(/^'|'$/g, "").replace(/''/g, "'")) })) });
    }
    if (!url.href.startsWith(U.api)) return json({ error: "not found" }, 404);
    const path = url.pathname.replace(new URL(U.api).pathname, "");
    log.push({ method, path, query: url.search });
    const auth = new Headers(init.headers).get("authorization");
    if (!accessValid || auth !== `Bearer ${access}`) return json({ error: { code: 401, message: "Invalid Credentials" } }, 401);
    const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
    if (parts[0] === "users" && parts[2] === "calendarList" && method === "GET")
      return json({ items: [...cals.values()].map((c) => ({ id: c.id === "primary" ? "owner@example.com" : c.id, summary: c.summary, backgroundColor: c.color, accessRole: c.access, ...(c.id === "primary" ? { primary: true } : {}) })) });
    if (parts[0] === "freeBusy" && method === "POST") {
      // freeBusy.query: תפוס לכל יומן מבוקש (יומן לא מוכר = errors, כמו בגוגל)
      const b = JSON.parse(body) as { timeMin: string; timeMax: string; items: { id: string }[] };
      const out: Record<string, unknown> = {};
      for (const { id } of b.items) {
        const c = cal(id);
        if (!c) {
          out[id] = { errors: [{ domain: "global", reason: "notFound" }], busy: [] };
          continue;
        }
        out[id] = { busy: [...c.events.values()].filter((e) => e.status !== "cancelled" && e.start.dateTime && String(e.end.dateTime) > b.timeMin && String(e.start.dateTime) < b.timeMax).map((e) => ({ start: e.start.dateTime, end: e.end.dateTime })) };
      }
      return json({ kind: "calendar#freeBusy", timeMin: b.timeMin, timeMax: b.timeMax, calendars: out });
    }
    if (parts[0] === "calendars" && parts.length === 1) return json({ error: { code: 403, message: "not allowed in test" } }, 403);
    const c = cal(parts[1] ?? "");
    if (!c) return json({ error: { code: 404, message: "Not Found" } }, 404);
    if (parts.length === 2 && method === "GET") return json({ id: c.id === "primary" ? "owner@example.com" : c.id, summary: c.summary, timeZone: "Asia/Jerusalem" });
    if (parts[2] !== "events") return json({ error: { code: 404 } }, 404);
    if (parts.length === 3 && method === "GET") {
      const q = url.searchParams;
      const st = q.get("syncToken");
      let from = 0;
      if (st) {
        const [, epoch, s] = st.split(":");
        if (Number(epoch) !== syncEpoch) return json({ error: { code: 410, message: "Sync token is no longer valid, a full sync is required." } }, 410);
        from = Number(s);
      }
      let list = [...c.events.values()].filter((e) => e.seq > from);
      if (!st) list = list.filter((e) => e.status !== "cancelled" && (!q.get("timeMin") || String(e.end.dateTime ?? e.end.date) >= String(q.get("timeMin")).slice(0, 10)) && (!q.get("timeMax") || String(e.start.dateTime ?? e.start.date) < String(q.get("timeMax"))));
      const pep = q.get("privateExtendedProperty"); // "k=v", כמו ב-API של גוגל
      if (pep) {
        const [k, ...rest] = pep.split("=");
        list = list.filter((e) => ((e.extendedProperties as Row | undefined)?.private as Row | undefined)?.[k] === rest.join("="));
      }
      list.sort((a, b) => a.seq - b.seq);
      const size = Math.min(Number(q.get("maxResults") ?? 250), pageSize);
      const offset = Number(q.get("pageToken") ?? 0);
      const pageItems = list.slice(offset, offset + size);
      const more = offset + size < list.length;
      return json({ items: pageItems.map(strip), ...(more ? { nextPageToken: String(offset + size) } : { nextSyncToken: `s:${syncEpoch}:${seq}` }) });
    }
    if (method !== "GET" && c.access === "reader") return json({ error: { code: 403, message: "Forbidden" } }, 403);
    if (parts.length === 3 && method === "POST") {
      const b = JSON.parse(body) as Row;
      const e = { id: "ev" + ++seq + Math.random().toString(36).slice(2, 6), status: "confirmed", ...b } as unknown as MockEvent;
      touch(e);
      c.events.set(e.id, e);
      return json(strip(e));
    }
    const e = c.events.get(parts[3]);
    if (!e || (e.status === "cancelled" && method !== "GET")) return json({ error: { code: 404, message: "Not Found" } }, method === "DELETE" && e ? 410 : 404);
    if (method === "PATCH") {
      Object.assign(e, JSON.parse(body));
      touch(e);
      return json(strip(e));
    }
    if (method === "DELETE") {
      e.status = "cancelled";
      touch(e);
      return json({}, 204);
    }
    return json(strip(e));
  }
  const strip = (e: MockEvent) => {
    const { seq: _s, ...rest } = e;
    void _s;
    return rest;
  };
  let syncEpoch = 1, pageSize = 250;

  return {
    U,
    fetch: fetchImpl as typeof fetch,
    log,
    writes,
    tokenCalls,
    get refresh() {
      return refresh;
    },
    get access() {
      return access;
    },
    calendars: () => [...cals.values()],
    /** כל קריאה ל-API שנגעה ביומן הזה */
    touched: (calId: string) => log.filter((l) => decodeURIComponent(l.path).startsWith(`/calendars/${calId}/`) || decodeURIComponent(l.path) === `/calendars/${calId}`),
    events: (calId: string) => [...(cal(calId)?.events.values() ?? [])].filter((e) => e.status !== "cancelled"),
    /** אדם עורך / יוצר / מוחק בגוגל */
    human: {
      create(calId: string, ev: Partial<MockEvent>) {
        const e = { id: "h" + ++seq, status: "confirmed", start: {}, end: {}, ...ev } as MockEvent;
        touch(e);
        cal(calId)!.events.set(e.id, e);
        return e;
      },
      edit(calId: string, id: string, patch: Partial<MockEvent>) {
        const e = cal(calId)!.events.get(id)!;
        Object.assign(e, patch);
        touch(e);
        return e;
      },
      cancel(calId: string, id: string) {
        const e = cal(calId)!.events.get(id)!;
        e.status = "cancelled";
        touch(e);
      },
      /** מחיקה "קשה" (לא תופיע בסנכרון מלא) */
      purge(calId: string, id: string) {
        cal(calId)!.events.delete(id);
      },
    },
    advance(ms: number) {
      clock += ms;
    },
    setClock(isoTime: string) {
      clock = Date.parse(isoTime);
    },
    expireAccess() {
      accessValid = false;
    },
    /** גיליון: מזהה → לשוניות (השורה הראשונה = כותרות). setSheet מחליף לגמרי (למשל: מיון מחדש) */
    setGid(id: string, tab: string, gid: number) {
      gids.set(id, (gids.get(id) ?? new Map()).set(tab, gid));
    },
    /** קישור מוטמע בתא (hyperlink): "<לשונית>!<שורה>,<עמודה>" (מ-0) → כתובת */
    setLinks(id: string, map: Record<string, string>) {
      links.set(id, new Map(Object.entries(map)));
    },
    setSheet(id: string, tabs: Record<string, string[][]>, title?: string) {
      sheets.set(id, new Map(Object.entries(tabs).map(([k, v]) => [k, v.map((r) => [...r])])));
      if (title !== undefined) titles.set(id, title);
    },
    /** הבקשות הבאות ל-Sheets מקבלות 429 (מכסה) */
    rateLimit(n: number) {
      rate429 = n;
    },
    sheetLog,
    denySheets(v: boolean) {
      sheetsDenied = v;
    },
    revokeRefresh() {
      refreshRevoked = true;
    },
    /** ההרשאה שגוגל מחזיר בחיבור הבא */
    setGrantScope(sc: string) {
      grantScope = sc;
    },
    isRevoked: () => refreshRevoked,
    invalidateSyncTokens() {
      syncEpoch++;
    },
    setPageSize(n: number) {
      pageSize = n;
    },
  };
}
