"use client";
import { BackBar } from "@/components/BackBar";
import { friendlyError } from "@/lib/errors";
import { SupplierLayoutDefault } from "@/components/SupplierLayoutPicker";
import { askConfirm } from "@/lib/confirm";
import { Fold, useFolds } from "@/components/Fold";
import { AccJump, useNarrow } from "@/components/SectionJump";
import { SystemHealthCard, healthSummary, useSystemHealth } from "@/components/SystemHealth";
import { SUPPLIER_LAYOUTS, resolveLayout } from "@/lib/supplierView";
import { useCallback, useEffect, useState } from "react";
import { useStore } from "@/lib/store";
import { memberCan, type Settings } from "@/lib/types";
import { Field, FieldLabel } from "@/components/ui";
import { onServer, sheetsUrl, supabase } from "@/lib/repo";
import { RulesSettings } from "@/components/RulesSettings";
import Team from "@/components/Team";
import { LabelsSettings } from "@/components/Labels";
import { LeadStatusesSettings } from "@/components/LeadSheet";
import { EventTemplatesSettings } from "@/components/EventTemplatesSettings";
import { TaskViewSettings } from "@/components/TaskBoard";
import { AiKeysSettings } from "@/components/AiKeys";
import { LogoutAll } from "@/components/LogoutAll";
import { ClientErrorsSettings } from "@/components/ClientErrors";
import { GcalSettings } from "@/components/Gcal";
import { ClosedEvents } from "@/components/ClosedEvents";
import { DEFAULT_CLOSED_SHEET } from "../../../../supabase/functions/_shared/closedDates";
import { BackupSettings } from "@/components/BackupSettings";
import ImportSheet from "@/components/ImportSheet";
import { relDay } from "@/lib/format";
import type { DB } from "@/lib/types";
import { HELP, HelpTip, OnboardingReset } from "@/components/Onboarding";

const SECTION_IDS = ["system", "team", "connections", "templates", "custom", "business", "maintenance"];
/** פתוח כברירת מחדל: מצב המערכת וצוות (בטלפון צוות סגור). המכשיר זוכר מה פתחת */
const SETTINGS_FOLDS: Record<string, boolean> = { system: true, team: true, connections: false, templates: false, custom: false, business: false, maintenance: false };
const SETTINGS_FOLDS_PHONE: Record<string, boolean> = { ...SETTINGS_FOLDS, team: false };

export default function SettingsPage() {
  const { db, allDb, settings, save, mode, resetDemo, cleanDemo, restoreDemo, toast, me } = useStore();
  const [importing, setImporting] = useState(false);
  const sheet = db.settings[0];
  const [f, setF] = useState<Settings>(db.settings[0] ?? settings);
  const [opened] = useState<Settings>(db.settings[0] ?? settings); // כפי שהיה כשנפתח: נשמר רק מה ששיניתי
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const set = (p: Partial<Settings>) => setF((x) => ({ ...x, ...p }));
  const live = onServer(); // המערכת האמיתית: בלי שום פרט טכני על המסך

  // חלקים מקופלים בסדר קבוע, עם שורת קיצורים דביקה (AccJump). בטלפון "צוות" סגור. קישור עם # פותח את החלק וגולל אליו
  const narrow = useNarrow();
  const admin = me?.role === "admin";
  const canRules = memberCan(me, "rules");
  const SECTIONS = [
    { id: "system", label: "מצב המערכת", show: admin },
    { id: "team", label: "צוות והרשאות", show: true },
    { id: "connections", label: "חיבורים", show: true },
    { id: "templates", label: "תבניות", show: admin },
    { id: "custom", label: "התאמות", show: admin || canRules },
    { id: "business", label: "פרטי העסק", show: true },
    { id: "maintenance", label: "תחזוקה ואבטחה", show: true },
  ].filter((x) => x.show);
  const folds = useFolds(narrow ? SETTINGS_FOLDS_PHONE : SETTINGS_FOLDS);
  const openSection = useCallback(
    (id: string, smooth = true) => {
      folds.set(id, true);
      history.replaceState(null, "", "#" + id);
      requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector(`[data-fold="${id}"]`)?.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "auto" })));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [folds.set],
  );
  useEffect(() => {
    if (!folds.ready) return;
    const read = () => {
      const h = window.location.hash.slice(1);
      if (SECTION_IDS.includes(h)) openSection(h, false);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folds.ready]);
  const health = useSystemHealth();
  const fold = (id: string) => ({ id, lazy: true, open: folds.isOpen(id), onToggle: (o: boolean) => folds.set(id, o) });

  return (
    <>
      <BackBar parent="/today" parentLabel="היום" title="הגדרות" mobileOnly />
      <div className="top">
        <div>
          <h1>הגדרות</h1><HelpTip text={HELP.settings} />
          <div className="sub">מצב המערכת, צוות, חיבורים והתאמות</div>
        </div>
        <OnboardingReset />
      </div>
      <AccJump items={SECTIONS.map((x) => ({ id: x.id, label: x.label, on: folds.isOpen(x.id) }))} onJump={(id) => openSection(id)} />
      {admin && (
        <Fold {...fold("system")} title={<>🩺 מצב המערכת{health.red && <span className="nav-red" aria-hidden="true" />}</>} summary={healthSummary(health.rows)}>
          <div className="card">
            <SystemHealthCard />
          </div>
        </Fold>
      )}
      <Fold {...fold("team")} title="👥 צוות והרשאות" summary={`${db.members.filter((m) => m.active).length} פעילים`}>
        <Team />
      </Fold>
      <Fold {...fold("connections")} title="🔗 חיבורים" summary={live ? "Google · גיליון · תיקי אירוע · גיבוי" : "מצב דמו"}>
        {live ? (
          <>
            <GcalSettings />
            <BackupSettings />
          </>
        ) : (
          <>
            <DemoConnections origin={origin} onImport={() => setImporting(true)} />
            {admin && <ClosedEvents demo status={{ link: DEFAULT_CLOSED_SHEET, undo: null }} />}
          </>
        )}
      </Fold>
      {admin && (
        <Fold {...fold("templates")} title="📋 תבניות לכל אירוע" summary="צ'קליסט · משימות הזוג · משימות צוות · מקבצים">
          <EventTemplatesSettings />
        </Fold>
      )}
      {(admin || canRules) && (
        <Fold {...fold("custom")} title="🎛 התאמות" summary={admin ? "חוקים אוטומטיים, טקסטים, מצבי טיפול, משימות, תצוגות" : "חוקים אוטומטיים"}>
          <RulesSettings />
          {admin && (
          <>
          <LabelsSettings />
          <LeadStatusesSettings />
          <div className="card" style={{ marginBottom: 20 }}>
            <h2>🤝 תצוגת ספקים לזוג</h2>
            <SupplierLayoutDefault />
          </div>
          <TaskViewSettings />
          {/* חיבור ChatGPT מוסתר עד שאלמוג יחבר את רבר (הקוד נשאר: AiKeys.tsx). להחזרה: NEXT_PUBLIC_REVER_AI=1 */}
          {process.env.NEXT_PUBLIC_REVER_AI === "1" && <AiKeysSettings />}
          </>
          )}
        </Fold>
      )}
      <Fold {...fold("business")} title="🏷 פרטי העסק" summary={f.business_name}>
                <form
          className="card form"
          onSubmit={async (e) => {
            e.preventDefault();
            await save("settings", { ...f, labels: db.settings[0]?.labels }, { ...opened, labels: db.settings[0]?.labels }); // הטקסטים נשמרים בנפרד: לא דורסים אותם מעותק ישן
            toast("ההגדרות נשמרו");
          }}
        >
          <h2 className="full">פרטי העסק</h2>
          <Field label="שם העסק">
            <input value={f.business_name} onChange={(e) => set({ business_name: e.target.value })} />
          </Field>
          <Field label="טלפון לפניות לקוחות (בקישור ללקוח)">
            <input dir="ltr" type="tel" inputMode="tel" autoComplete="tel" value={f.contact_phone ?? ""} placeholder="050-0000000" onChange={(e) => set({ contact_phone: e.target.value })} />
          </Field>
          <Field label='מע"מ (%)'>
            <input type="number" value={f.vat_rate} onChange={(e) => set({ vat_rate: Number(e.target.value) })} />
          </Field>

          {!live && <h2 className="full" style={{ marginTop: 10 }}>שליחת וואטסאפ</h2>}
          {!live && <div className="full" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <label className="radio">
              <input type="radio" checked={f.whatsapp_mode === "link"} onChange={() => set({ whatsapp_mode: "link" })} />
              <span>
                <b>פתיחת וואטסאפ עם הודעה מוכנה</b>
                <span className="muted"> · עובד מיד, בלי שום חיבור. לוחצים "שליחה" בוואטסאפ.</span>
              </span>
            </label>
            <label className="radio">
              <input type="radio" checked={f.whatsapp_mode === "webhook"} onChange={() => set({ whatsapp_mode: "webhook" })} />
              <span>
                <b>שליחה אוטומטית</b>
                <span className="muted"> · ההודעה יוצאת לבד, בלי לפתוח וואטסאפ. כולל תזמון.</span>
              </span>
            </label>
          </div>}
          {!live && f.whatsapp_mode === "webhook" && (
            <details className="full" data-tech>
              <summary>פרטים טכניים</summary>
              <Field label="כתובת Webhook של Make" full>
                <input
                  dir="ltr"
                  value={f.make_webhook_url ?? ""}
                  onChange={(e) => set({ make_webhook_url: e.target.value || undefined })}
                  placeholder="https://hook.eu1.make.com/…"
                />
              </Field>
            </details>
          )}
          <div className="mfoot full">
            <button className="btn pri">שמירה</button>
          </div>
        </form>
      </Fold>
      <Fold {...fold("maintenance")} title="🛠 תחזוקה ואבטחה" summary="גיבוי ידני, התנתקות מכל המכשירים, תקלות">
        <LogoutAll />
        {admin && <ClientErrorsSettings />}
          <div className="card">
            <h2>💾 הנתונים</h2>
            {mode === "demo" && (
              <p className="muted" style={{ fontSize: 13.5, lineHeight: 1.6, marginBottom: 10 }}>
                כרגע הנתונים נשמרים בדפדפן של המכשיר הזה בלבד. מומלץ לשמור גיבוי פעם ביום.
              </p>
            )}
            <div className="row" style={{ flexWrap: "wrap" }}>
              <button
                className="btn sm"
                onClick={() => {
                  const blob = new Blob([JSON.stringify(allDb, null, 1)], { type: "application/json" });
                  const a = document.createElement("a");
                  a.href = URL.createObjectURL(blob);
                  a.download = `rever-backup-${new Date().toISOString().slice(0, 10)}.json`;
                  a.click();
                  URL.revokeObjectURL(a.href);
                }}
              >
                ⬇ {live ? "הורדת גיבוי" : "שמירת גיבוי"}
              </button>
              {restoreDemo && !live && (
                <label className="btn sm" style={{ cursor: "pointer" }}>
                  ⬆ שחזור מגיבוי
                  <input
                    type="file"
                    accept=".json,application/json"
                    hidden
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f || !(await askConfirm({ title: "לשחזר מהגיבוי?", body: "השחזור מחליף את כל הנתונים הנוכחיים.", verb: "שחזור" }))) return;
                      try {
                        await restoreDemo(JSON.parse(await f.text()) as DB);
                      } catch (x) {
                        toast("השחזור נכשל: " + friendlyError(x));
                      }
                    }}
                  />
                </label>
              )}
            </div>
            {mode === "demo" && cleanDemo && resetDemo && (
              <div className="danger-zone" role="group" aria-labelledby="danger-zone-h">
                <h3 id="danger-zone-h">⚠️ אזור מסוכן</h3>
                <p className="muted">מוחק נתונים. אין ביטול.</p>
                <div className="row" style={{ flexWrap: "wrap" }}>
                <button
                  className="btn sm danger"
                  onClick={async () => (await askConfirm({ title: "למחוק את כל נתוני הדוגמה?", body: "לידים, יומן וכספים יימחקו כדי להתחיל לעבוד עם נתונים אמיתיים. הצוות, הקודים והתבניות נשארים.", verb: "מחיקה" })) && cleanDemo()}
                >
                  🧹 התחלה נקייה לעבודה אמיתית
                </button>
                <button className="btn sm danger" onClick={async () => (await askConfirm({ title: "להחזיר את נתוני הדוגמה?", body: "כל מה שהוזן יימחק.", verb: "החזרה" })) && resetDemo()}>
                  החזרת נתוני דוגמה
                </button>
                </div>
              </div>
            )}
          </div>
      </Fold>
      {importing && <ImportSheet onClose={() => setImporting(false)} />}
    </>
  );
}

/** חיבורים במצב דמו / שרת ישן (במערכת האמיתית: יומן Google, גיליון, תיקי אירוע וגיבוי בכרטיסים משלהם) */
function DemoConnections({ origin, onImport }: { origin: string; onImport(): void }) {
  const { db, settings, save, mode } = useStore();
  const sheet = db.settings[0];
  const live = false;
  const setImporting = (_: boolean) => onImport();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div className="card">
            <h2>חיבורים</h2>
            <div className="field">
              <span>{live ? "המערכת" : "מסד נתונים"}</span>
              <b>
                {live ? (
                  <span className="tag t-green">מחוברת ✓</span>
                ) : mode === "supabase" ? (
                  <span className="tag t-green">השרת מחובר</span>
                ) : mode === "sheets" ? (
                  <span className="tag t-green">{/\/functions\/v1\/rever-api/.test(sheetsUrl() ?? "") ? "השרת מחובר" : "גיליון גוגל מחובר"}</span>
                ) : (
                  <span className="tag t-gold">מצב דמו (דפדפן)</span>
                )}
              </b>
            </div>
            <div className="field">
              <span>וואטסאפ</span>
              <b>
                {settings.whatsapp_mode === "webhook" && settings.make_webhook_url ? (
                  <span className="tag t-green">שליחה אוטומטית</span>
                ) : (
                  <span className="tag t-gray">נפתח עם הודעה מוכנה</span>
                )}
              </b>
            </div>
            <div className="field">
              <span>יומן גוגל</span>
              <b><span className="tag t-gray">בשלב הבא</span></b>
            </div>
            <div className="field" style={{ border: "none" }}>
              <span>מורנינג / iCount</span>
              <b><span className="tag t-gray">בשלב הבא</span></b>
            </div>
          </div>

          {live ? (
            <div className="card">
              <h2>קליטת לידים</h2>
              <p className="muted" style={{ fontSize: 14, lineHeight: 1.6 }}>בשלב הזה לידים נפתחים ידנית: "+ ליד חדש" במסך הלידים או בבית.</p>
            </div>
          ) : (
          <div className="card">
            <h2>קליטת לידים אוטומטית</h2>
            <p className="muted" style={{ fontSize: 14, lineHeight: 1.6 }}>
              לידים מפייסבוק, מאינסטגרם או מטופס באתר נכנסים לבד, עם פולואפ להיום.
            </p>
            <details data-tech>
            <summary>פרטים טכניים</summary>
            <p className="muted" style={{ fontSize: 14, lineHeight: 1.6 }}>
              ב-Make: תרחיש שמקבל ליד מ-Meta Lead Ads / ManyChat / טופס באתר, ושולח בקשת POST לכתובת הזו.
            </p>
            <div className="f" style={{ marginTop: 10 }}>
              <FieldLabel>כתובת</FieldLabel>
              <input readOnly dir="ltr" value={`${origin}/api/leads`} onFocus={(e) => e.target.select()} />
            </div>
            <pre dir="ltr" tabIndex={0} role="region" aria-label="פרטי החיבור (טקסט להעתקה)" style={{ background: "#f5f6f8", borderRadius: 10, padding: 12, fontSize: 12.5, marginTop: 10, overflowX: "auto" }}>
{`POST /api/leads
Header: x-webhook-secret: <LEADS_WEBHOOK_SECRET>
{ "name": "דנה ויובל", "phone": "050-0000000",
  "event_type": "חתונה", "event_date": "2027-09-09",
  "guests": 280, "source": "פייסבוק" }`}
            </pre>
            </details>
            {!supabase() && <div className="banner" style={{ marginTop: 10 }}>זמין אחרי חיבור לשרת (במצב דמו אין שרת לשמור אליו).</div>}
          </div>
          )}

          {!live && <div className="card">
            <h2>📗 גיליון גוגל</h2>
            {sheet?.sheet_url ? (
              <>
                <div className="field">
                  <span>גיליון מחובר</span>
                  <a className="link" href={sheet.sheet_url} target="_blank" rel="noreferrer">
                    פתיחה ↗
                  </a>
                </div>
                <div className="field">
                  <span>משיכה אחרונה</span>
                  <b>{sheet.sheet_last_pull ? relDay(sheet.sheet_last_pull) : "—"}</b>
                </div>
                <label className="radio" style={{ padding: "10px 0" }}>
                  <input type="checkbox" checked={!!sheet.sheet_auto} onChange={(e) => save("settings", { ...sheet, sheet_auto: e.target.checked })} />
                  למשוך לידים חדשים אוטומטית בכל כניסה
                </label>
                <div className="row">
                  <button className="btn sm" onClick={() => setImporting(true)}>
                    החלפת גיליון / עמודות
                  </button>
                  <button className="btn sm danger" onClick={() => save("settings", { ...sheet, sheet_url: undefined, sheet_map: undefined, sheet_auto: false })}>
                    ניתוק
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="muted" style={{ fontSize: 14, lineHeight: 1.6, marginBottom: 10 }}>
                  מחברים את גיליון הלידים פעם אחת. אחרי זה לידים חדשים נמשכים בלחיצה, או אוטומטית בכל כניסה. בלי כפילויות.
                </p>
                <button className="btn pri" onClick={() => setImporting(true)}>
                  ⬇ חיבור גיליון
                </button>
              </>
            )}
          </div>}

    </div>
  );
}
