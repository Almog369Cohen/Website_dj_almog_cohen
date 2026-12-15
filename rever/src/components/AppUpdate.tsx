"use client";
import { useEffect, useState } from "react";
import { APP_VERSION } from "@/lib/errorReport";

const BASE = process.env.NEXT_PUBLIC_REVER_BASE || "";

/**
 * עבודה בלי רשת (public/sw.js) + "גרסה חדשה ↻": כשיש גרסה חדשה היא מחכה עד שלוחצים, כדי לא לרענן באמצע הקלדה.
 * רק בבנייה (לא ב-next dev), ורק בדפדפן שתומך.
 */
export function AppUpdate() {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    let reloading = false;
    // התקנה ראשונה: sw.js עושה clients.claim, וזה מפעיל controllerchange גם בלי שום עדכון. אז לא מרעננים:
    // אחרת הדף נטען מחדש לבד כמה שניות אחרי הכניסה הראשונה (באמצע הקלדה / ניווט). רענון רק כשהתחלפה גרסה קיימת
    let hadController = !!navigator.serviceWorker.controller;
    const onCtl = () => {
      if (!hadController) {
        hadController = true;
        return;
      }
      if (reloading) return;
      reloading = true;
      location.reload();
    };
    let reg: ServiceWorkerRegistration | undefined;
    const watch = (r: ServiceWorkerRegistration) => {
      reg = r;
      // רק עדכון: בהתקנה הראשונה אין controller, ואין מה להציע
      if (r.waiting && navigator.serviceWorker.controller) setWaiting(r.waiting);
      r.addEventListener("updatefound", () => {
        const w = r.installing;
        w?.addEventListener("statechange", () => {
          if (w.state === "installed" && navigator.serviceWorker.controller) setWaiting(w);
        });
      });
    };
    navigator.serviceWorker
      .register(`${BASE}/sw.js?v=${encodeURIComponent(APP_VERSION)}`, { scope: `${BASE}/` })
      .then(watch)
      .catch(() => {});
    navigator.serviceWorker.addEventListener("controllerchange", onCtl);
    // אפליקציה שנשארת פתוחה ימים: בדיקה כשחוזרים אליה
    const onVis = () => document.visibilityState === "visible" && reg?.update().catch(() => {});
    document.addEventListener("visibilitychange", onVis);
    return () => {
      navigator.serviceWorker.removeEventListener("controllerchange", onCtl);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);
  if (!waiting) return null;
  return (
    <div className="app-update" role="status">
      <button type="button" className="btn sm pri" onClick={() => waiting.postMessage("SKIP_WAITING")}>
        גרסה חדשה <span aria-hidden="true">↻</span>
      </button>
    </div>
  );
}
