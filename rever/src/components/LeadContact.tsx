"use client";
/**
 * ב7: בכל ליד 📞 חיוג (tel:) ו-💬 וואטסאפ. וואטסאפ פותח חלון כתיבה; "שלח" פותח את וואטסאפ (wa.me) עם הטקסט מוכן.
 * השליחה עצמה ידנית בוואטסאפ: המערכת לא שולחת כלום לבד.
 */
import { useState } from "react";
import { useStore } from "@/lib/store";
import { cleanPhone } from "@/lib/format";
import { waLink } from "@/lib/whatsapp";
import type { Lead } from "@/lib/types";
import { Modal } from "./ui";
import { markStep } from "@/lib/onboarding";

const firstName = (n: string) => String(n || "").trim().split(/\s+/)[0] || "";
/** טלפון תקין לוואטסאפ: 972 + 8–9 ספרות */
export const waReady = (phone?: string) => /^972\d{8,9}$/.test(cleanPhone(phone ?? ""));

export function LeadContactButtons({ l, size = "sm" }: { l: Lead; size?: "sm" | "md" }) {
  const [open, setOpen] = useState(false);
  const has = !!String(l.phone ?? "").replace(/\D/g, "");
  const cls = "ib" + (size === "sm" ? " sm" : "");
  return (
    // לחיצה כאן לא פותחת את השורה / הכרטיס שמסביב (גם מתוך החלון: אירועי React עוברים דרך ה-portal)
    <span className="lc-btns" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.currentTarget.contains(e.target as Node) && e.stopPropagation() /* רק הכפתורים עצמם: חלון הכתיבה (portal) ממשיך ל-Enter של המסמך */} data-testid="lead-contact">
      {has ? (
        <a className={cls} href={`tel:${String(l.phone).replace(/[^\d+]/g, "")}`} aria-label={`חיוג: ${l.name}`} title="חיוג">
          📞
        </a>
      ) : (
        <span className={cls + " lc-off"} aria-label="אין טלפון" title="אין טלפון" role="img">
          📞
        </span>
      )}
      <button type="button" className={cls + " wa"} disabled={!has} aria-label={`וואטסאפ: ${l.name}`} title={has ? "כתיבת הודעה בוואטסאפ" : "אין טלפון"} onClick={() => setOpen(true)}>
        💬
      </button>
      {open && <WaCompose l={l} onClose={() => setOpen(false)} />}
    </span>
  );
}

export function WaCompose({ l, onClose }: { l: Lead; onClose(): void }) {
  const { log } = useStore();
  const [text, setText] = useState(() => `היי ${firstName(l.name)}, `);
  const ok = waReady(l.phone);
  const href = waLink(l.phone, text.trim());
  return (
    <Modal title={`💬 וואטסאפ ל${l.name}`} onClose={onClose}>
      <div className="wa-compose" data-testid="wa-compose">
        <p className="muted" dir="ltr" style={{ textAlign: "right" }}>
          {l.phone}
        </p>
        {/* הודעה = תוכן רב-שורתי: Enter = שורה חדשה, Ctrl/⌘+Enter = שלח (src/lib/enterSubmit.ts) */}
        <textarea className="compose" data-enter="newline" maxLength={5000} rows={5} value={text} onChange={(e) => setText(e.target.value)} aria-label="ההודעה" autoFocus />
        <p className="muted wa-note">"שלח" פותח את וואטסאפ עם ההודעה מוכנה. השליחה עצמה נעשית בוואטסאפ, בלחיצה שלכם.</p>
        {!ok && <p className="banner">מספר הטלפון לא נראה תקין לוואטסאפ ({l.phone || "ריק"})</p>}
        <div className="mfoot row">
          <button type="button" className="btn" onClick={onClose}>
            ביטול
          </button>
          <a
            className={"btn wa ml" + (!ok || !text.trim() ? " disabled" : "")}
            aria-disabled={!ok || !text.trim()}
            href={ok && text.trim() ? href : undefined}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="wa-send"
            data-enter-primary
            title="שלח (Ctrl/⌘+Enter)"
            onClick={(e) => {
              if (!ok || !text.trim()) return e.preventDefault();
              void log(l.id, "message", text.trim());
              markStep("wa"); // היכרות: "שליחת וואטסאפ מליד"
              onClose();
            }}
          >
            שלח ➤
          </a>
        </div>
      </div>
    </Modal>
  );
}
