// rever-gcal: סנכרון דו-כיווני בין יומן Google של רבר ליומן המערכת.
//
// חיבור (OAuth): מנהל מחובר → gcal_connect מחזיר כתובת לגוגל עם state חתום (HMAC של SECRET, 10 דקות) →
// /auth/callback מחליף את הקוד ב-refresh token, שנשמר מוצפן (AES-GCM, מפתח שנגזר מ-SECRET) בטבלה app_secrets.
// הטוקן לא נשלח לדפדפן ולא נכתב ליומן. Client ID / Secret: מ-Edge secrets (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).
//
// סנכרון (כל 5 דקות מ-pg_cron + "סנכרן עכשיו"), בנעילה אחת:
//  גוגל → מערכת: היומן הראשי + "רבר · מערכת", עם syncToken (410 = סנכרון מלא). אירוע = פריט ביומן (source=google),
//    הקטגוריה לפי colorId (settings.calendar_cats). בוטל בגוגל = נמחק במערכת.
//  מערכת → גוגל: פגישות שנוצרו במערכת ותאריכי חתונה של אירועים סגורים נכתבים ליומן "רבר · מערכת" בצבע הקטגוריה.
//    פריט שהגיע מגוגל ונערך / נמחק במערכת = מתעדכן / נמחק באותו יומן בגוגל.
//  בלי לולאות: gcal_map שומר את ה-etag האחרון (שלנו או שראינו) ואת התוכן האחרון שסונכרן. אותו etag = לא נוגעים;
//    אותו תוכן = לא כותבים. התנגשות (שני הצדדים השתנו מאז הסנכרון): המאוחר (updated) גובר, ונרשם בהיסטוריה.
//  תאריך חתונה: המערכת קובעת (שינוי בגוגל נדרס בסנכרון הבא), כי הוא מזיז את כרטיס האירוע.
//  לא נוגעים באף יומן אחר בחשבון.
import { createRuntime, type Store } from "../rever-api/runtime.ts";
import { deps } from "../rever-api/deps.ts";
import { corsHeaders, officeTopicOf, type RealtimeOpts } from "../rever-api/handler.ts";
import { gcalColorMap } from "../_shared/calCats.ts";

type Row = Record<string, unknown>;
// deno-lint-ignore no-explicit-any
type Client = any; // supabase-js (Deno) / מתאם pglite (בדיקות)

export const SYS_CAL_NAME = "רבר · מערכת";
export const SCOPE = "https://www.googleapis.com/auth/calendar";
const TZ = "Asia/Jerusalem";
const FULL_DAYS_BACK = 90; // סנכרון מלא: מ-90 יום אחורה

export interface GcalOpts {
  clientId?: string;
  clientSecret?: string;
  cronSecret?: string;
  /** האתר (חזרה אחרי החיבור): …/settings */
  siteUrl: string;
  /** הכתובת של הפונקציה עצמה (ל-redirect_uri): https://<ref>.supabase.co/functions/v1/rever-gcal */
  selfUrl: string;
  google?: { auth: string; token: string; api: string; revoke: string };
  fetch?: typeof fetch;
  realtime?: RealtimeOpts;
  log?: (e: unknown) => void;
  now?: () => Date;
  devOrigins?: boolean;
}
export const GOOGLE = { auth: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", api: "https://www.googleapis.com/calendar/v3", revoke: "https://oauth2.googleapis.com/revoke" };

class GcalAuthError extends Error {}
class GoogleError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/* ───────── זמנים ───────── */
/** "2026-12-07 10:00:00+00" (Postgres) / ISO → ISO UTC */
export function iso(v: unknown): string {
  if (!v) return "";
  let s = String(v).trim().replace(" ", "T");
  s = s.replace(/([+-]\d{2})$/, "$1:00");
  const d = new Date(s);
  return isNaN(+d) ? "" : d.toISOString();
}
const offsetMin = (at: Date) => {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "shortOffset" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "GMT+2";
  const m = name.match(/GMT([+-]\d+)(?::(\d+))?/);
  return m ? Number(m[1]) * 60 + Math.sign(Number(m[1])) * Number(m[2] ?? 0) : 120;
};
/** חצות בישראל של תאריך → ISO UTC */
export function israelMidnight(day: string): string {
  const guess = new Date(day + "T00:00:00Z");
  return new Date(+guess - offsetMin(guess) * 60000).toISOString();
}
/** התאריך בישראל של רגע */
export const israelDay = (v: string | Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(v));
const nextDay = (day: string) => new Date(Date.parse(day + "T12:00:00Z") + 86400000).toISOString().slice(0, 10);

/* ───────── הצפנה / חתימה ───────── */
const te = new TextEncoder();
const b64u = (b: Uint8Array) => deps.b64([...b], true).replace(/=+$/, "");
const unb64u = (s: string) => new Uint8Array(deps.unb64(s, true));
const hex = (b: number[]) => b.map((x) => x.toString(16).padStart(2, "0")).join("");
async function aesKey(secret: string) {
  const raw = new Uint8Array(deps.sha256("rever-gcal-token:" + secret));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
export async function seal(plain: string, secret: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(secret), te.encode(plain)));
  return `v1.${b64u(iv)}.${b64u(ct)}`;
}
export async function unseal(box: string, secret: string) {
  const [v, iv, ct] = box.split(".");
  if (v !== "v1" || !iv || !ct) throw new GcalAuthError("bad token box");
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(iv) }, await aesKey(secret), unb64u(ct)));
}
const sign = (data: string, secret: string) => hex(deps.hmacSha256(data, secret));
function safeEq(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const sha = (s: string) => hex(deps.sha256(s)).slice(0, 32);

export function makeGcal(db: Client, source: string, opts: GcalOpts) {
  const G = opts.google ?? GOOGLE;
  const f = opts.fetch ?? fetch;
  const log = opts.log ?? console.error;
  const now = opts.now ?? (() => new Date());
  const rt = createRuntime(source, deps);
  const redirectUri = opts.selfUrl.replace(/\/$/, "") + "/auth/callback";
  let access: { token: string; exp: number } | null = null; // בזיכרון בלבד

  /* ───────── מסד ───────── */
  async function config(): Promise<Record<string, string>> {
    const { data, error } = await db.from("app_config").select("key,value");
    if (error) throw new Error(`app_config: ${error.message}`);
    return Object.fromEntries(((data ?? []) as { key: string; value: string }[]).map((r) => [r.key, r.value]));
  }
  async function setConfig(values: Record<string, string | null>) {
    for (const [key, value] of Object.entries(values)) {
      const q = value === null ? db.from("app_config").delete().eq("key", key) : db.from("app_config").upsert({ key, value }, { onConflict: "key" });
      const { error } = await q;
      if (error) throw new Error(`app_config: ${error.message}`);
    }
  }
  async function secretGet(key: string): Promise<string | null> {
    const { data, error } = await db.from("app_secrets").select("value").eq("key", key).maybeSingle();
    if (error) throw new Error(`app_secrets: ${error.message}`);
    return (data as Row | null)?.value ? String((data as Row).value) : null;
  }
  async function secretSet(key: string, value: string | null) {
    const { error } = value === null ? await db.from("app_secrets").delete().eq("key", key) : await db.from("app_secrets").upsert({ key, value, updated: now().toISOString() }, { onConflict: "key" });
    if (error) throw new Error(`app_secrets: ${error.message}`);
  }
  async function all(table: string, cols: string): Promise<Row[]> {
    const { data, error } = await db.from(table).select(cols);
    if (error) throw new Error(`${table}: ${error.message}`);
    return (data ?? []) as Row[];
  }

  /** עובד מחובר (אסימון של Code.gs). מנהל בלבד, ולא חיבור ה-AI */
  async function admin(token: unknown) {
    const [members, cfg] = await Promise.all([all("members", rt.columns("members").join(",")), config()]);
    const store: Store = { tables: rt.normalize({ members }), config: cfg };
    let me: Row;
    try {
      me = rt.invoke(store, "auth_", [token]).result as Row;
    } catch (e) {
      const x = e as { message: string; code?: string };
      return { error: { error: x.message, code: x.code ?? "auth" } };
    }
    if (me.role !== "admin" || me.ai) return { error: { error: "רק מנהלים" } };
    return { me, cfg };
  }

  /* ───────── Google ───────── */
  async function refreshAccess(cfg: Record<string, string>) {
    const box = await secretGet("gcal_refresh");
    if (!box) throw new GcalAuthError("לא מחובר ליומן Google");
    const refresh = await unseal(box, cfg.SECRET);
    const r = await f(G.token, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: opts.clientId ?? "", client_secret: opts.clientSecret ?? "", refresh_token: refresh, grant_type: "refresh_token" }) });
    const j = (await r.json().catch(() => ({}))) as Row;
    if (!r.ok || !j.access_token) {
      if (j.error === "invalid_grant") throw new GcalAuthError("החיבור ליומן Google פג או בוטל. צריך לחבר מחדש בהגדרות");
      throw new GoogleError(r.status, `token: ${String(j.error ?? r.status)}`);
    }
    access = { token: String(j.access_token), exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 - 60000 };
  }
  async function g(cfg: Record<string, string>, method: string, path: string, body?: unknown): Promise<{ status: number; json: Row }> {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!access || access.exp < Date.now()) await refreshAccess(cfg);
      const r = await f(G.api + path, { method, headers: { Authorization: `Bearer ${access!.token}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      if (r.status === 401 && attempt === 0) {
        access = null; // פג: מרעננים ומנסים שוב פעם אחת
        continue;
      }
      const json = (r.status === 204 ? {} : await r.json().catch(() => ({}))) as Row;
      return { status: r.status, json };
    }
    throw new GoogleError(401, "unauthorized");
  }
  const ok = (r: { status: number; json: Row }, what: string) => {
    if (r.status >= 300) throw new GoogleError(r.status, `${what}: ${r.status} ${String((r.json.error as Row)?.message ?? "")}`);
    return r.json;
  };
  const enc = encodeURIComponent;

  /* ───────── המרות ───────── */
  type Item = Row & { id: string };
  /** אירוע בגוגל → שדות של פריט ביומן */
  function fromEvent(e: Row, catOf: (c?: string) => string) {
    const s = (e.start ?? {}) as Row, en = (e.end ?? {}) as Row;
    const allDay = !!s.date;
    const start = allDay ? israelMidnight(String(s.date)) : iso(s.dateTime);
    const end = allDay ? (en.date ? israelMidnight(String(en.date)) : "") : iso(en.dateTime);
    return { title: String(e.summary ?? "").slice(0, 300) || "(ללא כותרת)", start, ends_at: end || null, all_day: allDay, location: String(e.location ?? "").slice(0, 300) || null, cat: catOf(e.colorId ? String(e.colorId) : undefined) };
  }
  /** פריט ביומן → גוף אירוע בגוגל (גם הבסיס ל"התוכן שסונכרן") */
  function itemBody(it: Row, colorOf: (c: string) => string | undefined): Row {
    const start = iso(it.start);
    const allDay = it.all_day === true || it.all_day === "TRUE";
    const endIso = iso(it.ends_at) && +new Date(iso(it.ends_at)) > +new Date(start) ? iso(it.ends_at) : new Date(+new Date(start) + (allDay ? 86400000 : 3600000)).toISOString();
    const color = colorOf(String(it.cat || it.kind || "meeting"));
    return {
      summary: String(it.title ?? ""),
      location: it.location ? String(it.location) : "",
      ...(color ? { colorId: color } : {}),
      start: allDay ? { date: israelDay(start) } : { dateTime: start, timeZone: TZ },
      end: allDay ? { date: israelDay(endIso) } : { dateTime: endIso, timeZone: TZ },
    };
  }
  /** תאריך חתונה של אירוע סגור → אירוע של יום שלם */
  function leadBody(l: Row, colorOf: (c: string) => string | undefined): Row {
    const day = String(l.event_date).slice(0, 10);
    const color = colorOf("event");
    return {
      summary: `${l.event_type || "אירוע"}: ${l.name}`,
      location: l.venue ? String(l.venue) : "",
      description: `כרטיס האירוע במערכת: ${opts.siteUrl.replace(/\/$/, "")}/events/view?id=${encodeURIComponent(String(l.id))}`,
      ...(color ? { colorId: color } : {}),
      start: { date: day },
      end: { date: nextDay(day) },
    };
  }
  const bodyHash = (b: Row) => sha(JSON.stringify(b));

  /* ───────── הסנכרון ───────── */
  async function sync(trigger: string) {
    if (!(await db.rpc("rever_try_lock", { p_key: "gcal-sync", p_seconds: 120 })).data) return { busy: true };
    const stats = { pulled: { created: 0, updated: 0, deleted: 0 }, pushed: { created: 0, updated: 0, deleted: 0 }, conflicts: [] as string[], trigger };
    let cfg: Record<string, string> = {};
    try {
      cfg = await config();
      if (!cfg.SECRET) throw new GcalAuthError("לא מחובר ליומן Google");
      const settings = (await all("settings", "id,calendar_cats"))[0] ?? {};
      const colors = gcalColorMap(String(settings.calendar_cats ?? ""));
      const items = new Map((await all("calendar_items", "id,kind,title,start,ends_at,location,lead_id,cat,gcal_id,row_rev,source,all_day,updated_at")).map((r) => [String(r.id), r as Item]));
      const leads = await all("leads", "id,name,event_type,status,event_date,venue,archived_at");
      const map = new Map((await all("gcal_map", "key,cal,gcal_id,etag,local_hash")).map((m) => [String(m.key), m]));
      const byG = () => new Map([...map.values()].map((m) => [`${m.cal}|${m.gcal_id}`, m]));
      const mapPut = async (m: Row) => {
        map.set(String(m.key), m);
        const { error } = await db.from("gcal_map").upsert({ ...m, updated: now().toISOString() }, { onConflict: "key" });
        if (error) throw new Error(`gcal_map: ${error.message}`);
      };
      const mapDel = async (key: string) => {
        map.delete(key);
        const { error } = await db.from("gcal_map").delete().eq("key", key);
        if (error) throw new Error(`gcal_map: ${error.message}`);
      };
      const itemSave = async (id: string, values: Row, isNew: boolean) => {
        const prev = items.get(id);
        const row = { ...(prev ?? {}), ...values, id, row_rev: (Number(prev?.row_rev) || 0) + 1 } as Item;
        const q = isNew ? db.from("calendar_items").insert(row) : db.from("calendar_items").update({ ...values, row_rev: row.row_rev }).eq("id", id);
        const { error } = await q;
        if (error) throw new Error(`calendar_items: ${error.message}`);
        items.set(id, row);
        return row;
      };
      const itemDel = async (id: string) => {
        items.delete(id);
        const { error } = await db.from("calendar_items").delete().eq("id", id);
        if (error) throw new Error(`calendar_items: ${error.message}`);
      };
      const conflict = async (it: Item | undefined, text: string) => {
        stats.conflicts.push(text);
        if (it?.lead_id) await db.from("activities").insert({ id: deps.uuid(), lead_id: it.lead_id, kind: "note", text: "📅 " + text, at: now().toISOString() });
      };

      // היומן של המערכת: קיים? אחרת נוצר (ו-מה שמופה ליומן הישן נמחק מהמיפוי)
      let sysCal = cfg.gcal_sys_cal || "";
      if (sysCal) {
        const r = await g(cfg, "GET", `/calendars/${enc(sysCal)}`);
        if (r.status === 404 || r.status === 410) sysCal = "";
        else ok(r, "calendar");
      }
      if (!sysCal) {
        const old = cfg.gcal_sys_cal;
        sysCal = String(ok(await g(cfg, "POST", "/calendars", { summary: SYS_CAL_NAME, timeZone: TZ, description: "נוצר ומנוהל על ידי מערכת רבר. פגישות מהמערכת ותאריכי חתונה של אירועים סגורים" }), "create calendar").id);
        for (const m of [...map.values()]) if (m.cal === old) await mapDel(String(m.key));
        await setConfig({ gcal_sys_cal: sysCal, gcal_sync_sys: null });
        cfg.gcal_sys_cal = sysCal;
        delete cfg.gcal_sync_sys;
      }

      // ── גוגל → מערכת ──
      let localChanged = false;
      for (const [cal, tokenKey] of [["primary", "gcal_sync_primary"], [sysCal, "gcal_sync_sys"]] as const) {
        let token = cfg[tokenKey] || "";
        let events: Row[] = [];
        let next = "";
        const fullFrom = new Date(now().getTime() - FULL_DAYS_BACK * 86400000).toISOString();
        for (let round = 0; round < 2; round++) {
          events = [];
          let page = "";
          let gone = false;
          do {
            const q = new URLSearchParams({ maxResults: "250", showDeleted: "true", singleEvents: "true" });
            if (token) q.set("syncToken", token);
            else q.set("timeMin", fullFrom);
            if (page) q.set("pageToken", page);
            const r = await g(cfg, "GET", `/calendars/${enc(cal)}/events?${q}`);
            if (r.status === 410) {
              gone = true; // syncToken פג: סנכרון מלא
              break;
            }
            const j = ok(r, "events");
            events.push(...((j.items as Row[]) ?? []));
            page = String(j.nextPageToken ?? "");
            next = String(j.nextSyncToken ?? next);
          } while (page);
          if (!gone) break;
          token = "";
        }
        const full = !token;
        const seen = new Set<string>();
        const gmap = byG();
        for (const e of events) {
          const gid = String(e.id);
          seen.add(gid);
          const m = gmap.get(`${cal}|${gid}`);
          const cancelled = e.status === "cancelled";
          if (m && e.etag && e.etag === m.etag) continue; // ההד של מה שכתבנו / בלי שינוי
          if (m && String(m.key).startsWith("lead:")) {
            // תאריך חתונה: המערכת קובעת. שינוי / מחיקה בגוגל = נכתב מחדש בשלב הבא
            if (cancelled) await mapDel(String(m.key));
            else await mapPut({ ...m, etag: String(e.etag ?? ""), local_hash: "" });
            continue;
          }
          if (m) {
            const id = String(m.key).slice(5);
            const it = items.get(id);
            if (!it) continue; // נמחק במערכת: יימחק בגוגל בשלב הבא
            if (cancelled) {
              await itemDel(id);
              await mapDel(String(m.key));
              if (it.lead_id) await db.from("activities").insert({ id: deps.uuid(), lead_id: it.lead_id, kind: "note", text: `📅 "${it.title}" נמחק ביומן Google`, at: now().toISOString() });
              stats.pulled.deleted++;
              localChanged = true;
              continue;
            }
            const localEdited = bodyHash(itemBody(it, colors.colorOf)) !== m.local_hash;
            if (localEdited) {
              const googleLater = Date.parse(String(e.updated ?? 0)) > Date.parse(String(it.updated_at ?? 0));
              await conflict(it, `"${it.title}" השתנה גם ביומן Google וגם במערכת. נשמרה הגרסה ${googleLater ? "של Google" : "של המערכת"} (המאוחרת)`);
              if (!googleLater) {
                await mapPut({ ...m, etag: String(e.etag ?? "") }); // המערכת גוברת: נכתב לגוגל בשלב הבא
                continue;
              }
            }
            const row = await itemSave(id, { ...fromEvent(e, colors.catOf), updated_at: String(e.updated ?? now().toISOString()) }, false);
            await mapPut({ ...m, etag: String(e.etag ?? ""), local_hash: bodyHash(itemBody(row, colors.colorOf)) });
            stats.pulled.updated++;
            localChanged = true;
            continue;
          }
          if (cancelled) continue;
          // אירוע חדש בגוגל (ביומן הראשי, או שמישהו הוסיף ידנית ליומן המערכת)
          const id = "g" + sha(cal + "|" + gid).slice(0, 20);
          const row = await itemSave(id, { kind: "meeting", ...fromEvent(e, colors.catOf), lead_id: null, source: "google", gcal_id: gid, updated_at: String(e.updated ?? now().toISOString()) }, !items.has(id));
          await mapPut({ key: "item:" + id, cal, gcal_id: gid, etag: String(e.etag ?? ""), local_hash: bodyHash(itemBody(row, colors.colorOf)) });
          stats.pulled.created++;
          localChanged = true;
        }
        // סנכרון מלא: אירוע מגוגל שכבר לא קיים שם (ובטווח שנבדק) = נמחק גם במערכת
        if (full) {
          for (const m of [...map.values()]) {
            if (m.cal !== cal || !String(m.key).startsWith("item:") || seen.has(String(m.gcal_id))) continue;
            const it = items.get(String(m.key).slice(5));
            if (!it || it.source !== "google" || iso(it.start) < fullFrom) continue;
            await itemDel(it.id);
            await mapDel(String(m.key));
            stats.pulled.deleted++;
            localChanged = true;
          }
        }
        if (next) {
          cfg[tokenKey] = next;
          await setConfig({ [tokenKey]: next });
        }
      }

      // ── מערכת → גוגל ──
      const wanted = new Map<string, { cal: string; body: Row }>();
      for (const it of items.values()) {
        const m = map.get("item:" + it.id);
        if (it.source === "google" && !m) continue; // הגיע מגוגל בלי מיפוי (לא אמור לקרות): לא משכפלים
        wanted.set("item:" + it.id, { cal: m ? String(m.cal) : sysCal, body: itemBody(it, colors.colorOf) });
      }
      for (const l of leads) {
        if (l.status !== "won" || !l.event_date || l.archived_at) continue;
        wanted.set("lead:" + l.id, { cal: sysCal, body: leadBody(l, colors.colorOf) });
      }
      for (const [key, w] of wanted) {
        const m = map.get(key);
        const h = bodyHash(w.body);
        if (m && m.local_hash === h) continue; // בלי שינוי מאז הסנכרון האחרון
        const body = { ...w.body, extendedProperties: { private: { rever: key } } };
        let res: Row | null = null;
        if (m) {
          const r = await g(cfg, "PATCH", `/calendars/${enc(String(m.cal))}/events/${enc(String(m.gcal_id))}`, body);
          if (r.status === 404 || r.status === 410) await mapDel(key); // נמחק בגוגל: נוצר מחדש
          else {
            res = ok(r, "update event");
            stats.pushed.updated++;
          }
        }
        if (!res) {
          res = ok(await g(cfg, "POST", `/calendars/${enc(w.cal)}/events`, body), "create event");
          stats.pushed.created++;
          if (key.startsWith("item:")) {
            await itemSave(key.slice(5), { gcal_id: String(res.id) }, false);
            localChanged = true;
          }
        }
        await mapPut({ key, cal: m && map.has(key) ? String(m.cal) : w.cal, gcal_id: String(res.id), etag: String(res.etag ?? ""), local_hash: h });
      }
      // נמחק במערכת / האירוע כבר לא סגור / בלי תאריך / בארכיון = נמחק בגוגל
      for (const m of [...map.values()]) {
        if (wanted.has(String(m.key))) continue;
        const r = await g(cfg, "DELETE", `/calendars/${enc(String(m.cal))}/events/${enc(String(m.gcal_id))}`);
        if (r.status >= 300 && r.status !== 404 && r.status !== 410) ok(r, "delete event");
        await mapDel(String(m.key));
        stats.pushed.deleted++;
      }

      await setConfig({ gcal_last_sync: now().toISOString(), gcal_last_result: JSON.stringify({ ...stats, conflicts: stats.conflicts.slice(0, 10) }), gcal_error: null });
      if (localChanged && opts.realtime && cfg.SECRET) opts.realtime.broadcast(officeTopicOf(cfg.SECRET), "changed", { tables: ["calendar_items"] }).catch(log);
      return { ok: true, ...stats };
    } catch (e) {
      const msg = e instanceof GcalAuthError ? e.message : "הסנכרון עם Google נכשל. ננסה שוב בעוד כמה דקות";
      if (!(e instanceof GcalAuthError)) log(e);
      await setConfig({ gcal_error: msg, gcal_error_at: now().toISOString() }).catch(log);
      return { error: msg };
    } finally {
      await db.rpc("rever_unlock", { p_key: "gcal-sync" });
    }
  }

  /* ───────── חיבור ───────── */
  function connectUrl(me: Row, cfg: Record<string, string>) {
    const payload = b64u(te.encode(JSON.stringify({ m: me.id, v: Number(me.pin_ver) || 0, exp: Date.now() + 10 * 60000, n: deps.uuid() })));
    const state = payload + "." + sign("gcal-state:" + payload, cfg.SECRET);
    const q = new URLSearchParams({ client_id: opts.clientId ?? "", redirect_uri: redirectUri, response_type: "code", scope: SCOPE, access_type: "offline", prompt: "consent", include_granted_scopes: "true", state });
    return `${G.auth}?${q}`;
  }
  async function callback(url: URL): Promise<Response> {
    const back = (status: string) => new Response(null, { status: 302, headers: { Location: `${opts.siteUrl.replace(/\/$/, "")}/settings?gcal=${status}`, "Cache-Control": "no-store" } });
    try {
      const cfg = await config();
      const [payload, sig] = String(url.searchParams.get("state") ?? "").split(".");
      if (!payload || !sig || !cfg.SECRET || !safeEq(sign("gcal-state:" + payload, cfg.SECRET), sig)) return back("denied");
      const st = JSON.parse(new TextDecoder().decode(unb64u(payload))) as { m: string; v: number; exp: number };
      if (!(st.exp > Date.now())) return back("expired");
      const { data: m } = await db.from("members").select("id,name,role,active,pin_ver").eq("id", st.m).maybeSingle();
      const member = m as Row | null;
      if (!member || member.active === false || member.role !== "admin" || (Number(member.pin_ver) || 0) !== st.v) return back("denied");
      if (url.searchParams.get("error") || !url.searchParams.get("code")) return back("cancelled");
      const r = await f(G.token, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code: String(url.searchParams.get("code")), client_id: opts.clientId ?? "", client_secret: opts.clientSecret ?? "", redirect_uri: redirectUri, grant_type: "authorization_code" }) });
      const j = (await r.json().catch(() => ({}))) as Row;
      if (!r.ok || !j.refresh_token) {
        log(new Error(`gcal token exchange: ${r.status} ${String(j.error ?? "no refresh_token")}`));
        return back("error");
      }
      await secretSet("gcal_refresh", await seal(String(j.refresh_token), cfg.SECRET));
      access = { token: String(j.access_token), exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 - 60000 };
      // חשבון אחר מזה שהיה מחובר: מתחילים מאפס (המיפוי שייך לחשבון הקודם)
      const primary = ok(await g(cfg, "GET", "/calendars/primary"), "primary");
      const account = sha("acct:" + String(primary.id));
      if (cfg.gcal_account && cfg.gcal_account !== account) {
        for (const row of await all("gcal_map", "key")) await db.from("gcal_map").delete().eq("key", String(row.key));
        await setConfig({ gcal_sys_cal: null, gcal_sync_primary: null, gcal_sync_sys: null });
      }
      await setConfig({ gcal_account: account, gcal_connected_by: String(member.name), gcal_connected_at: now().toISOString(), gcal_error: null });
      sync("connect").catch(log); // סנכרון ראשון ברקע
      return back("connected");
    } catch (e) {
      log(e);
      return back("error");
    }
  }
  async function disconnect(cfg: Record<string, string>) {
    const box = await secretGet("gcal_refresh");
    if (box) {
      try {
        const token = await unseal(box, cfg.SECRET);
        await f(`${G.revoke}?token=${enc(token)}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" } });
      } catch (e) {
        log(e); // הביטול בגוגל לא הצליח: עדיין מוחקים אצלנו
      }
    }
    access = null;
    await secretSet("gcal_refresh", null);
    await setConfig({ gcal_connected_by: null, gcal_connected_at: null, gcal_error: null });
  }
  async function status(cfg: Record<string, string>) {
    const connected = !!(await secretGet("gcal_refresh"));
    let last: unknown = null;
    try {
      last = cfg.gcal_last_result ? JSON.parse(cfg.gcal_last_result) : null;
    } catch {
      /* */
    }
    return { ok: true, configured: !!(opts.clientId && opts.clientSecret), connected, connected_by: cfg.gcal_connected_by ?? null, connected_at: cfg.gcal_connected_at ?? null, last_sync: cfg.gcal_last_sync ?? null, last_result: last, error: cfg.gcal_error ?? null, calendar: SYS_CAL_NAME };
  }

  /* ───────── HTTP ───────── */
  return {
    sync,
    async handle(req: Request): Promise<Response> {
      const cors = corsHeaders(req.headers.get("origin"), !!opts.devOrigins);
      const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
      const url = new URL(req.url);
      try {
        if (req.method === "GET" && url.pathname.endsWith("/auth/callback")) return await callback(url);
        if (req.method !== "POST") return json({ error: "בקשה לא תקינה" }, 405);
        if (url.pathname.endsWith("/cron")) {
          const got = req.headers.get("x-cron-secret") ?? "";
          if (!opts.cronSecret || !safeEq(got, opts.cronSecret)) return json({ error: "unauthorized" }, 401);
          if (!(await secretGet("gcal_refresh"))) return json({ ok: true, skipped: "not connected" });
          const r = await sync("cron");
          return json({ ok: !("error" in r), busy: "busy" in r });
        }
        const ip = (req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || "?").slice(0, 64);
        const hit = await db.rpc("rever_hit", { p_key: `gcal:${ip}:${Math.floor(Date.now() / 60000)}`, p_limit: 60 });
        if (hit.data === false) return json({ error: "יותר מדי בקשות כרגע. נסו שוב בעוד דקה" }, 429);
        let body: Row = {};
        try {
          body = JSON.parse(await req.text());
        } catch {
          return json({ error: "בקשה לא תקינה" }, 400);
        }
        const action = url.pathname.endsWith("/auth/start") ? "gcal_connect" : String(body.action ?? "");
        const a = await admin(body.token);
        if ("error" in a) return json(a.error);
        if (action === "gcal_status") return json(await status(a.cfg));
        if (action === "gcal_connect") {
          if (!opts.clientId || !opts.clientSecret) return json({ error: "חסרים פרטי החיבור של Google (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET). ראו docs/GOOGLE-CALENDAR.md" });
          return json({ ok: true, url: connectUrl(a.me, a.cfg) });
        }
        if (action === "gcal_sync") {
          const r = await sync("manual");
          return json("busy" in r ? { error: "סנכרון כבר רץ. נסו שוב בעוד דקה" } : r);
        }
        if (action === "gcal_disconnect") {
          await disconnect(a.cfg);
          return json({ ok: true });
        }
        return json({ error: "בקשה לא תקינה" }, 400);
      } catch (e) {
        log(e);
        return json({ error: "תקלה זמנית. נסו שוב בעוד רגע", code: "net" }, 500);
      }
    },
  };
}
