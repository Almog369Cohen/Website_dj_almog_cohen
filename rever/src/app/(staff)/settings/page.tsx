"use client";
import { friendlyError } from "@/lib/errors";
import { SupplierLayoutDefault } from "@/components/SupplierLayoutPicker";
import { Fold } from "@/components/Fold";
import { SUPPLIER_LAYOUTS, resolveLayout } from "@/lib/supplierView";
import { useEffect, useState } from "react";
import { useStore } from "@/lib/store";
import type { Settings } from "@/lib/types";
import { Field, FieldLabel } from "@/components/ui";
import { onServer, sheetsUrl, supabase } from "@/lib/repo";
import Team from "@/components/Team";
import { LabelsSettings } from "@/components/Labels";
import { LeadStatusesSettings } from "@/components/LeadSheet";
import { TaskTemplateSettings } from "@/components/TaskTemplate";
import { TaskViewSettings } from "@/components/TaskBoard";
import { AiKeysSettings } from "@/components/AiKeys";
import { LogoutAll } from "@/components/LogoutAll";
import { ClientErrorsSettings } from "@/components/ClientErrors";
import { GcalSettings } from "@/components/Gcal";
import { BackupSettings } from "@/components/BackupSettings";
import ImportSheet from "@/components/ImportSheet";
import { relDay } from "@/lib/format";
import type { DB } from "@/lib/types";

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

  return (
    <>
      <div className="top">
        <div>
          <h1>הגדרות</h1>
          <div className="sub">צוות והרשאות, פרטי העסק וחיבורים</div>
        </div>
      </div>
      {/* אקורדיון: הצוות פתוח, השאר סגורים (נזכר לכל דפדפן) */}
      <Fold id="team" title="👥 צוות והרשאות" summary={`${db.members.filter((m) => m.active).length} פעילים`} defaultOpen>
        <Team />
      </Fold>
      {me?.role === "admin" && (
        <Fold id="labels" title="✏️ טקסטים במערכת" summary="שמות בתפריט, בלשוניות ובדף הזוג">
          <LabelsSettings />
        </Fold>
      )}
      {me?.role === "admin" && (
        <Fold id="lead-statuses" title="מצב טיפול (לידים)" summary="הרשימה בעמודת מצב הטיפול">
          <LeadStatusesSettings />
        </Fold>
      )}
      {me?.role === "admin" && (
        <Fold id="task-template" title="🔁 משימות לכל אירוע" summary="נוצרות לבד כשאירוע נסגר">
          <TaskTemplateSettings />
        </Fold>
      )}
      {me?.role === "admin" && (
        <Fold id="supplier-layout" title="🤝 תצוגת ספקים לזוג" summary={SUPPLIER_LAYOUTS.find((x) => x.id === resolveLayout(undefined, sheet?.supplier_layout))?.label}>
          <SupplierLayoutDefault />
        </Fold>
      )}
      {me?.role === "admin" && <TaskViewSettings />}
      {/* חיבור ChatGPT מוסתר עד שאלמוג יחבר את רבר (הקוד נשאר: AiKeys.tsx). להחזרה: NEXT_PUBLIC_REVER_AI=1 */}
      {process.env.NEXT_PUBLIC_REVER_AI === "1" && <AiKeysSettings />}
      <GcalSettings />
      <BackupSettings />
      <LogoutAll />
      {me?.role === "admin" && <ClientErrorsSettings />}
      <div className="grid2" style={{ alignItems: "start" }}>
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
                      if (!f || !confirm("השחזור מחליף את כל הנתונים הנוכחיים. להמשיך?")) return;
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
                  onClick={() => confirm("למחוק את כל נתוני הדוגמה (לידים, יומן, כספים) ולהתחיל לעבוד עם נתונים אמיתיים? הצוות, הקודים והתבניות נשארים.") && cleanDemo()}
                >
                  🧹 התחלה נקייה לעבודה אמיתית
                </button>
                <button className="btn sm danger" onClick={() => confirm("להחזיר את נתוני הדוגמה? כל מה שהוזן יימחק.") && resetDemo()}>
                  החזרת נתוני דוגמה
                </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      {importing && <ImportSheet onClose={() => setImporting(false)} />}
    </>
  );
}
