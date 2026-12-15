// מטריצת שוויון מלאה ("כל הכפתורים, בכל העמודים, בכל המשתמשים, בכל המכשירים"): לא רשימה ידנית של פקדים מרכזיים.
// לכל מסך × תפקיד: אוספים במחשב (1366×768) את כל הפקדים (כפתורים, קישורים, שדות, בחירות, תיבות סימון, לשוניות, פריטי תפריט),
// אחרי שפותחים כל קיפול, כל לשונית וכל "⋯" / ☰ / תפריט שבאותו מסך. אותו איסוף בכל מכשיר, ובודקים שכל פקד מהמחשב קיים
// (ישר או מאחורי תפריט / גיליון / קיפול שנפתח) לאותו תפקיד. פקד שמוסתר בגלל הרשאה = בסדר, כל עוד ההסתרה זהה בכל המכשירים.
// בנוסף: מגע ≥44px, לא עולה על פקד אחר, לא יוצא מהמסך, בלי גלילה הצידה של הדף; ולחיצה בטוחה על כל פקד עם "תוצאה נראית"
// תוך 1.5 שניות (מעבר כתובת, חלון / גיליון / תפריט, קיפול נפתח, גלילה, הודעה, ערך / מצב שהשתנה, פוקוס). בלי תוצאה = "פקד מת".
// אישורים הרסניים מבוטלים, "ביטול" ב-toast מחזיר. tel: / wa.me / mailto / הורדה: בודקים את הקישור במקום ללחוץ.
//
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo under /demo/rever> && E2E_BASE=http://localhost:4555/demo/rever node tests/e2e/parity-matrix.e2e.cjs
//   PARITY_PAGES=today,leads   רק חלק מהמסכים        PARITY_ROLES=admin,team   רק חלק מהתפקידים
//   PARITY_DEVICES=p390,i820   רק חלק מהמכשירים (המחשב 1366 תמיד נאסף כבסיס)
//   PARITY_CLICK=all|base|off  על אילו מכשירים לוחצים (ברירת מחדל all = כל המכשירים)
//   PARITY_REPORT=docs/parity/PARITY-REPORT.md   כותב את טבלת הסיכום לדוח (בין הסמנים MATRIX:START / MATRIX:END)
//   PARITY_JSON=<path>         כל הממצאים כ-JSON        PARITY_WORKERS=3   הרצה במקביל
//   PARITY_PREV=<json>         ריצה חוזרת של חלק מהמטריצה: שאר התאים (והבסיס במחשב, אם לא רץ) נלקחים מהריצה הקודמת, והדוח מאוחד
//   כל הריצה (5 תפקידים × 9 מכשירים × 39 מסכים, עם לחיצות) לוקחת בערך שעה וחצי ב-4 ליבות
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const PORTAL = '/e?k=demo-shiran-omer-xxxxxxxxxxxxxxx';
const PORTAL_CODE = '482913';
const list = (v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : null);

// ── מכשירים ──
const DEVICES = {
  d1366: { w: 1366, h: 768, label: 'מחשב 1366×768', short: 'מחשב 1366' },
  d1093: { w: 1093, h: 560, label: 'מחשב 1093×560', short: 'מחשב 1093' },
  p390: { w: 390, h: 844, mobile: true, touch: true, label: 'טלפון 390×844', short: 'טלפון 390' },
  p375: { w: 375, h: 667, mobile: true, touch: true, label: 'טלפון 375×667', short: 'טלפון 375' },
  i820: { w: 820, h: 1180, touch: true, label: 'iPad לאורך 820×1180', short: 'iPad 820' },
  i1180: { w: 1180, h: 820, touch: true, label: 'iPad לרוחב 1180×820', short: 'iPad 1180' },
  i1024: { w: 1024, h: 1366, touch: true, label: 'iPad Pro 1024×1366', short: 'iPad Pro' },
  i744: { w: 744, h: 1133, touch: true, label: 'iPad mini 744×1133', short: 'iPad mini' },
  s678: { w: 678, h: 1024, touch: true, label: 'Split View 678', short: 'Split 678' },
};
const BASE_DEV = 'd1366';

// ── תפקידים (קודי הדמו, src/lib/seed.ts) ──
const ROLES = {
  am: { who: 'גל', pin: '1111', am: true, label: 'מנהל + מצב מנהל' },
  admin: { who: 'גל', pin: '1111', label: 'מנהל (בלי מצב מנהל)' },
  team: { who: 'נועה', pin: '5555', label: 'צוות בלי הרשאות' },
  prices: { who: 'ארד', pin: '3333', label: 'צוות + מחירים ולינקים' },
  couple: { couple: true, label: 'הזוג (דף האירוע)' },
};
const STAFF = ['am', 'admin', 'team', 'prices'];

// ── עזרים למסכים ──
const vis = (p, sel) => p.locator(sel).filter({ visible: true }).first();
const tryClick = async (p, sel) => {
  const l = vis(p, sel);
  if (await l.count()) await l.click({ timeout: 3000 }).catch(() => {});
  await p.waitForTimeout(350);
};
// התצוגה נקבעת בכתובת (?view=), שגוברת על מה שנזכר במכשיר
const calView = (v) => async (p) => {
  await go(p, '/calendar?view=' + v);
};
const taskView = (t) => async (p) => {
  const b = p.locator('.tb-views button', { hasText: t }).filter({ visible: true }).first();
  if (await b.count()) await b.click();
  else {
    // בטלפון: בורר התצוגות יכול להיות ב-select
    const s = vis(p, '.tb-views select, select[aria-label*="תצוגה"]');
    if (await s.count()) await s.selectOption({ label: t }).catch(() => {});
  }
  await p.waitForTimeout(400);
};
const DIALOG = '[role=dialog], [role=alertdialog], .modal, .sheet, .fab-menu, .sp';
/** "+ ליד חדש" (מחשב) או ＋ צף → "ליד" (טלפון / אייפד לאורך) */
const newLead = async (p) => {
  const b = vis(p, '.top .dup-fab');
  if (await b.count()) return tryClick(p, '.top .dup-fab');
  await tryClick(p, '.fab');
  await tryClick(p, '.fab-menu [role=menuitem]:has-text("ליד")');
};

/**
 * המסכים. scope = איסוף רק בתוך האזור (חלון / תפריט), אחרת כל הדף בלי מסגרת האפליקציה (תפריט צד / סרגל תחתון — נבדקים ב"מסגרת").
 * roles = לאילו תפקידים המסך שייך. prep = פעולה לפני האיסוף (פתיחת מצב / חלון).
 */
const PAGES = [
  { id: 'shell', label: 'מסגרת: ניווט, חיפוש, החלפת עובד', path: '/today', shell: true },
  { id: 'today', label: 'היום', path: '/today' },
  // היכרות (בלי rever-onboarding-off): מסך הפתיחה, ואחריו "צעדים ראשונים" + סיור הדמו
  { id: 'onboarding-welcome', label: 'היכרות: מסך הפתיחה', path: '/today', guide: true, scope: '[data-testid=onb-welcome], [role=dialog]' },
  { id: 'onboarding', label: 'היכרות: צעדים ראשונים + סיור הדמו', path: '/today', guide: true, scope: '.guide, .onb-steps', prep: (p) => tryClick(p, '[data-testid=onb-go]') },
  { id: 'leads', label: 'לידים: טבלה / כרטיסים + סינון', path: '/leads' },
  {
    id: 'leads-bulk', label: 'לידים: בחירה מרובה', path: '/leads', scope: '.bulk-bar',
    prep: async (p) => {
      const c = vis(p, '.lg-pick');
      if (await c.count()) await c.click().catch(() => {});
      await p.waitForTimeout(400);
    },
  },
  { id: 'leads-archive', label: 'לידים: ארכיון', path: '/leads?view=archive' },
  { id: 'lead-new', label: 'ליד חדש (חלון)', path: '/leads', scope: DIALOG, prep: (p) => newLead(p) },
  { id: 'lead-view', label: 'כרטיס ליד', path: '/leads/view?id=l1' },
  { id: 'events', label: 'אירועים (קרובים)', path: '/events' },
  { id: 'events-past', label: 'אירועים (עברו)', path: '/events', prep: (p) => tryClick(p, 'button:has-text("עברו")') },
  { id: 'event-new', label: 'אירוע חדש (חלון)', path: '/events', scope: DIALOG, prep: (p) => tryClick(p, '.ev-new') },
  { id: 'event-view', label: 'כרטיס אירוע (כל החלקים)', path: '/events/view?id=l3', am: true },
  { id: 'events-links', label: 'לינקים לזוגות', path: '/events/links' },
  { id: 'events-print', label: 'הדפסה ללקוח', path: '/events/print?id=l3' },
  { id: 'events-print-staff', label: 'הדפסה לצוות', path: '/events/print?id=l3&mode=staff' },
  { id: 'cal-list', label: 'יומן: לו״ז', path: '/calendar', prep: calView('list'), noTabs: true },
  { id: 'cal-day', label: 'יומן: יום', path: '/calendar', prep: calView('day'), noTabs: true },
  { id: 'cal-3day', label: 'יומן: 3 ימים', path: '/calendar', prep: calView('3day'), noTabs: true },
  { id: 'cal-week', label: 'יומן: שבוע', path: '/calendar', prep: calView('week'), noTabs: true },
  { id: 'cal-month', label: 'יומן: חודש', path: '/calendar', prep: calView('month'), noTabs: true },
  {
    id: 'cal-item', label: 'יומן: גיליון פריט', path: '/calendar', scope: DIALOG, noTabs: true,
    prep: async (p) => {
      await calView('list')(p);
      await tryClick(p, '.sch-card:has-text("דנה ויובל"), .ev:has-text("דנה ויובל")');
    },
  },
  { id: 'tasks', label: 'משימות: לפי זמן', path: '/tasks', prep: taskView('לפי זמן') },
  { id: 'tasks-stage', label: 'משימות: לפי שלב (קנבן)', path: '/tasks', prep: taskView('לפי שלב') },
  { id: 'tasks-event', label: 'משימות: לפי אירוע', path: '/tasks', prep: taskView('לפי אירוע') },
  { id: 'tasks-person', label: 'משימות: לפי אדם', path: '/tasks', prep: taskView('לפי אדם') },
  { id: 'tasks-day', label: 'משימות: היום שלי', path: '/tasks', prep: taskView('היום שלי') },
  { id: 'tasks-archive', label: 'משימות: ארכיון', path: '/tasks', prep: async (p) => { await taskView('לפי זמן')(p); await tryClick(p, 'button:has-text("ארכיון")'); } },
  {
    id: 'task-sheet', label: 'משימות: גיליון משימה', path: '/tasks', scope: DIALOG,
    prep: async (p) => {
      await taskView('לפי זמן')(p);
      await tryClick(p, '.tb-row .tb-title');
    },
  },
  { id: 'suppliers', label: 'ספקים: כרטיסים', path: '/suppliers' },
  { id: 'suppliers-table', label: 'ספקים: טבלה', path: '/suppliers', prep: (p) => tryClick(p, '.sp-view button:has-text("טבלה")') },
  { id: 'supplier-view', label: 'כרטיס ספק', path: '/suppliers/view?id=sp2', am: true },
  { id: 'balance', label: 'יתרה / מאזן (כספת)', path: '/balance', vault: true },
  { id: 'finance', label: 'כספים', path: '/finance', vault: true },
  { id: 'messages', label: 'תבניות הודעה', path: '/messages' },
  { id: 'settings', label: 'הגדרות (כל החלקים)', path: '/settings' },
  {
    id: 'search', label: 'חיפוש (⌘K)', path: '/today', scope: '.sp',
    prep: async (p) => {
      await tryClick(p, '.nav-search, .mb-search');
      await p.keyboard.type('שירן');
      await p.waitForTimeout(400);
    },
  },
  {
    // במחשב "+ ליד חדש" בראש המסך; בטלפון / אייפד לאורך ＋ צף → "ליד" (אותו חלון)
    id: 'quickadd', label: 'הוספה מהירה (＋ / ליד חדש)', path: '/today', scope: DIALOG, prep: (p) => newLead(p),
  },
  {
    id: 'shortcuts', label: 'קיצורי מקלדת (?)', path: '/today', scope: DIALOG,
    prep: async (p) => {
      await p.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {});
      await p.keyboard.press('Shift+Slash');
      await p.waitForTimeout(300);
    },
  },
  { id: 'portal', label: 'דף הזוג (/e)', path: PORTAL, couple: true },
];

// ── איסוף בדפדפן ──
// מפתח יציב: שם נגיש → טקסט → aria-label / title → data-testid. מנורמל: בלי אימוג'י / סימנים / מספרים (ספירות משתנות)
const COLLECT = ({ scope, shell, W, H, tag, mark }) => {
  const CTL = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=menuitem], [role=switch], [role=checkbox], [role=radio], [contenteditable=true]';
  const SHELL = '.side, .tabbar, .more-back, .mobilebar, .av-back';
  const NOISE = '.skip-link, .toast, .save-status, .savestat, .lbl-bar, .app-update, .appupd, nextjs-portal';
  const txt = (s) => (s || '').replace(/\s+/g, ' ').trim();
  // טקסט נראה בלי מה שמוסתר מקורא מסך (aria-hidden, למשל ראשי התיבות באווטאר)
  const vtext = (e) => {
    const out = [];
    const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const el = n.parentElement;
      if (!el || (el !== e && el.closest('[aria-hidden=true]') && e.contains(el.closest('[aria-hidden=true]')))) continue;
      if (!el.checkVisibility()) continue;
      out.push(n.nodeValue);
    }
    return out.join(' ');
  };
  const accName = (e) => {
    let n = e.getAttribute('aria-label');
    if (!txt(n) && e.getAttribute('aria-labelledby')) n = e.getAttribute('aria-labelledby').split(/\s+/).map((id) => document.getElementById(id)?.innerText || '').join(' ');
    const field = /^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName);
    if (!txt(n) && field) {
      if (/^(button|submit|reset)$/.test(e.type)) n = e.value;
      if (!txt(n) && e.id) { const l = document.querySelector(`label[for="${CSS.escape(e.id)}"]`); if (l) n = l.innerText; }
      if (!txt(n)) { const l = e.closest('label'); if (l) n = l.innerText; }
      if (!txt(n)) n = e.getAttribute('placeholder');
      if (!txt(n)) { const f = e.closest('.f, .field, .row'); const l = f && f.querySelector('label'); if (l) n = l.innerText; }
    }
    if (!txt(n) && !field) n = vtext(e);
    if (!txt(n)) n = e.getAttribute('title');
    if (!txt(n) && e.dataset.testid) n = 'tid:' + e.dataset.testid;
    if (!txt(n) && e.tagName === 'SELECT') n = 'select:' + [...e.options].slice(0, 3).map((o) => o.text).join('/');
    return txt(n);
  };
  const norm = (s) => {
    const a = s.replace(/tid:/, '').replace(/[\d₪%:.,·()\[\]{}"'׳״!?\/\\|+\-–—_*#@&=<>~^`]/g, ' ').replace(/[^\p{L}\s]/gu, ' ').replace(/(^|\s)[A-Za-z](?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
    return (a || s.replace(/\s+/g, '')).slice(0, 48);
  };
  const kind = (e) => {
    if (e.matches('input[type=checkbox], input[type=radio], [role=switch], [role=checkbox], [role=radio]')) return 'c';
    if (e.matches('select, textarea, input:not([type=button]):not([type=submit]):not([type=reset]), [contenteditable=true]')) return 'f';
    return 'a';
  };
  const visible = (e) => {
    const t = e.matches('input[type=checkbox], input[type=radio]') && e.closest('label') ? e.closest('label') : e;
    const b = t.getBoundingClientRect();
    if (e.matches('input[type=file]')) return !!e.closest('label') && e.closest('label').getBoundingClientRect().width > 0;
    return t.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && b.width > 0 && b.height > 0 && !e.closest('[inert],[aria-hidden=true]');
  };
  const roots = scope ? [...document.querySelectorAll(scope)] : [document.body];
  const out = [];
  const seen = new Set();
  for (const r of roots) for (const e of r.querySelectorAll(CTL)) {
    if (seen.has(e)) continue;
    seen.add(e);
    if (e.closest(NOISE)) continue;
    if (shell) { if (!e.closest(SHELL)) continue; }
    else if (!scope && e.closest(SHELL)) continue;
    if (!visible(e)) continue;
    const name = accName(e);
    const k = kind(e) + ':' + norm(name || e.tagName.toLowerCase());
    if (mark) {
      if (k === mark) { document.querySelectorAll('[data-pmc]').forEach((x) => x.removeAttribute('data-pmc')); e.setAttribute('data-pmc', '1'); return [{ k }]; }
      continue;
    }
    out.push({ k, name: name.slice(0, 60), via: tag, href: e.getAttribute('href') || '', type: e.getAttribute('type') || '' });
  }
  return out;
};

// פריסה: אותו כלל כמו ב-ipad-parity (חריגים מכוונים: תאי לוח השנה הצפופים, קישור בתוך טקסט, שם הליד בטבלה)
const LAYOUT = ({ W, H, touch, scope }) => {
  const CTL = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab]';
  const DENSE = '.num, .ev, .tg-ev, .tg-slot, .tg-more, .cal-moreday, .gc-dense, .mm-d, .lg-name, .cal .d';
  const vis = (e) => { const b = e.getBoundingClientRect(); return e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && b.width > 0 && b.height > 0 && !e.closest('[inert],[aria-hidden=true]'); };
  const clip = (e) => { const b = e.getBoundingClientRect(); let l = b.left, r = b.right, t = b.top, bt = b.bottom; for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) { const s = getComputedStyle(a); const c = a.getBoundingClientRect(); if (s.overflowX !== 'visible') { l = Math.max(l, c.left); r = Math.min(r, c.right); } if (s.overflowY !== 'visible') { t = Math.max(t, c.top); bt = Math.min(bt, c.bottom); } } return { left: l, right: r, top: t, bottom: bt, w: r - l, h: bt - t }; };
  const floating = (e) => { for (let a = e; a && a !== document.body; a = a.parentElement) { const p = getComputedStyle(a).position; if (p === 'fixed' || p === 'sticky') return a; } return null; };
  const name = (e) => e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : '') + ' "' + (e.getAttribute('aria-label') || (e.innerText || '').split('\n')[0] || e.value || '').trim().slice(0, 26) + '"';
  const roots = scope ? [...document.querySelectorAll(scope)] : [document];
  const els = roots.flatMap((r) => [...r.querySelectorAll(CTL)]).filter((e) => vis(e) && !e.closest('.skip-link')).map((e) => [e, clip(e)]).filter(([, c]) => c.w > 2 && c.h > 2);
  const small = [], over = [], overlap = [];
  for (const [e, c] of els) {
    if (e.closest('.side, .tabbar, .more-sheet')) continue;
    if (c.right > W + 1 || c.left < -1) over.push(name(e));
    if (!touch) continue;
    if (e.matches(DENSE) || e.closest('.cal .d, .mm-g')) continue;
    if (e.matches('a[href]:not(.btn):not(.gl-btn):not(.ib)') && e.closest('p, li, small, .muted, td, .sub') && !e.matches('[class]')) continue;
    const t = e.matches('input[type=checkbox], input[type=radio]') && e.closest('label') ? e.closest('label') : e.matches('.switch input') ? e.closest('.switch') : e;
    const b = t.getBoundingClientRect();
    const ext = ['::before', '::after'].map((ps) => getComputedStyle(t, ps)).find((s) => s.content !== 'none' && s.position === 'absolute' && parseFloat(s.top) < 0);
    const h = ext ? b.height - 2 * parseFloat(ext.top) : b.height;
    if (h + 0.5 < 44) small.push(`${name(e)} ${Math.round(b.width)}×${Math.round(h)}`);
  }
  const inView = els.filter(([, c]) => c.bottom > 0 && c.top < H);
  for (let i = 0; i < inView.length; i++) for (let j = i + 1; j < inView.length; j++) {
    const [a, ra] = inView[i], [c, rc] = inView[j];
    if (a.contains(c) || c.contains(a) || (a.closest('label') && a.closest('label') === c.closest('label'))) continue;
    if (floating(a) !== floating(c)) continue;
    if (a.matches(DENSE) || c.matches(DENSE)) continue;
    const x = Math.min(ra.right, rc.right) - Math.max(ra.left, rc.left), y = Math.min(ra.bottom, rc.bottom) - Math.max(ra.top, rc.top);
    if (x > 3 && y > 3) overlap.push(`${name(a)} ⨯ ${name(c)}`);
  }
  return { sw: document.documentElement.scrollWidth, small, over, overlap };
};

// מצב נראה לפני / אחרי לחיצה (תוצאה נראית)
const SNAP = () => {
  const d = document.querySelectorAll('[role=dialog], [role=alertdialog], .modal, .sheet, .fab-menu, .sp, .mact.open, .more-back, .av-back, .layer-host, .pop, .popover, [role=menu], [role=listbox]');
  const open = [...document.querySelectorAll('details')].filter((x) => x.open).length;
  const ae = document.activeElement;
  return {
    url: location.href,
    sy: Math.round(scrollY),
    dialogs: [...d].filter((x) => x.checkVisibility()).length,
    open,
    toast: !!document.querySelector('.toast'),
    focus: ae && ae !== document.body ? (ae.id || ae.className || ae.tagName) + '' : '',
    mut: window.__mut || 0,
    calls: window.__calls || 0,
    pm: window.__pm || 0,
  };
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function newCtx(br, dev, roleId, opts = {}) {
  const d = DEVICES[dev];
  const ctx = await br.newContext({ viewport: { width: d.w, height: d.h }, deviceScaleFactor: 1, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: !!d.mobile, hasTouch: !!d.touch, acceptDownloads: true });
  // רק השרת המקומי: וואטסאפ / גוגל / אינסטגרם לא נפתחים באמת (הקישור נבדק במקום)
  const origin = new URL(B).origin;
  await ctx.route((u) => !u.href.startsWith(origin) && /^https?:/.test(u.href), (r) => r.abort());
  await ctx.addInitScript(({ guide }) => {
    try {
      // סיור הדמו (onboarding) כבוי, חוץ מבדיקת הסיור עצמו (pm-guide)
      if (!localStorage.getItem('pm-guide')) {
        localStorage.setItem('rever-onboarding-off', '1');
        localStorage.setItem('rever-demo-guide-hidden', '1');
      }
    } catch {}
    // הדפסה / חלון חדש / העתקה: נספרים כתוצאה (בלי לפתוח באמת)
    window.__calls = 0;
    window.print = () => { window.__calls++; };
    const wo = window.open;
    window.open = (...a) => { window.__calls++; return null; };
    try { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => { window.__calls++; }, write: async () => { window.__calls++; }, readText: async () => '' }, configurable: true }); } catch {}
    window.__mut = 0;
    const start = () => {
      new MutationObserver((ms) => {
        for (const m of ms) {
          const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
          if (t && t.closest && t.closest('.save-status, .savestat, [aria-live=off], .gc-now, .clock')) continue;
          window.__mut++;
        }
      }).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['open', 'aria-expanded', 'aria-pressed', 'aria-checked', 'aria-selected', 'aria-current', 'class', 'value', 'checked', 'hidden', 'data-state', 'style'] });
    };
    if (document.documentElement) start();
    else document.addEventListener('DOMContentLoaded', start);
  }, { guide: !!opts.guide });
  return ctx;
}

async function staffLogin(p, role) {
  await p.goto(B + '/');
  await p.locator('.staffbtn', { hasText: role.who }).first().click();
  for (const d of role.pin) await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForURL(/\/today/, { timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(600);
}

async function coupleSetup(p) {
  // הצוות מדליק לזוג את כל החלקים (כמו couple-portal-ux), ואז הזוג נכנס עם הקוד
  await staffLogin(p, ROLES.admin);
  await p.waitForLoadState('load').catch(() => {});
  await p.waitForTimeout(500);
  await p.evaluate((LS) => {
    const db = JSON.parse(localStorage.getItem(LS));
    const plan = db.event_plans.find((x) => x.id === 'l3');
    plan.portal_sections = JSON.stringify({ status: true, tasks: true, guests: true, timeline: true, payments: true, payment_plan: true, suppliers: true, details: true, producer: true, producer_phone: true });
    plan.portal_fails = 0;
    plan.portal_locked_until = '';
    localStorage.setItem(LS, JSON.stringify(db));
  }, LS);
  await p.goto(B + PORTAL);
  await p.locator('input[autocomplete="one-time-code"]').waitFor({ timeout: 8000 });
  await p.locator('input[autocomplete="one-time-code"]').fill(PORTAL_CODE);
  await p.locator('.p-btn').click();
  await p.waitForTimeout(900);
}

async function go(p, url) {
  try {
    await p.goto(B + url, { timeout: 15000 });
  } catch {
    await sleep(500);
    await p.goto(B + url, { timeout: 15000 }).catch(() => {});
  }
  // האפליקציה נטענה (לא "טוען…")
  await p.waitForFunction(() => document.querySelector('#main-content, .portal, .p-wrap, .p-login, input[autocomplete="one-time-code"]'), null, { timeout: 10000 }).catch(() => {});
  await p.waitForTimeout(700);
}

/** מצב מנהל: "🔒 מצב מנהל" → הקוד האישי (כרטיס אירוע / ספק) */
async function enterAM(p, role) {
  if (!role.am) return;
  let b = vis(p, 'button:has-text("🔒 מצב מנהל")');
  if (!(await b.count())) {
    const t = vis(p, '.mact-t');
    if (await t.count()) {
      await t.click();
      await p.waitForTimeout(150);
      b = vis(p, '.mact.open button:has-text("🔒 מצב מנהל")');
    }
  }
  if (!(await b.count())) return;
  await b.click();
  await p.locator('#am-pin').fill(role.pin);
  await p.locator('#am-pin').press('Enter');
  await p.waitForTimeout(400);
}

/** פותח כל קיפול (details) בדף, כולל מקוננים */
async function openFolds(p) {
  for (let i = 0; i < 3; i++) {
    const n = await p.evaluate(() => {
      let c = 0;
      for (const d of document.querySelectorAll('details:not([open])')) {
        if (d.closest('.side, .tabbar')) continue;
        d.open = true;
        c++;
      }
      return c;
    });
    if (!n) break;
    await p.waitForTimeout(250);
  }
}

const OVERLAY = '[role=dialog], [role=alertdialog], [aria-modal=true], .modal, .mact.open, .more-back, .av-back, .fab-menu, .sp, .layer-host, .gc-drawer-bg, .gc-sheet-bg, .fp-ov, .wa-sheet.open, .tb-mv-menu, [role=menu]';
async function closeOverlays(p) {
  for (let i = 0; i < 4; i++) {
    const open = await p.evaluate((sel) => [...document.querySelectorAll(sel)].some((e) => e.checkVisibility()), OVERLAY);
    if (!open) return;
    if (i < 2) await p.keyboard.press('Escape');
    else {
      // חלון בלי Esc: כפתור הסגירה שלו, ואחרת לחיצה על הרקע
      const x = p.locator('.gc-drawer [aria-label="סגירה"], [role=dialog] [aria-label="סגירה"], .more-x, .wa-close').filter({ visible: true }).first();
      if (await x.count()) await x.click({ timeout: 1000 }).catch(() => {});
      else await p.mouse.click(3, 3);
    }
    await p.waitForTimeout(150);
  }
}

/** מכין מסך: טעינה + (מנהל) מצב מנהל + prep + קיפולים */
async function loadPage(p, pg, role, dev) {
  if (role.couple) await coupleSetupIfNeeded(p);
  // כל מסך מתחיל ממצב נקי: האחסון כמו מיד אחרי הכניסה (נתוני דמו, מסננים, מיון, תצוגה, קיפולים שנזכרו)
  if (p.__pristine) await p.evaluate(({ l, s, LS, keepDb }) => {
    try {
      const db = localStorage.getItem(LS);
      localStorage.clear();
      for (const k in l) localStorage.setItem(k, l[k]);
      if (keepDb && db) localStorage.setItem(LS, db);
      else if (!keepDb) localStorage.removeItem(LS);
      sessionStorage.clear();
      for (const k in s) sessionStorage.setItem(k, s[k]);
    } catch {}
  }, { ...p.__pristine, LS, keepDb: !!role.couple }).catch(() => {});
  await p.evaluate((g) => {
    if (g) { localStorage.setItem('pm-guide', '1'); localStorage.removeItem('rever-demo-guide-hidden'); localStorage.removeItem('rever-onboarding-off'); }
    else localStorage.removeItem('pm-guide');
  }, !!pg.guide).catch(() => {});
  await go(p, pg.path);
  if (pg.am) await enterAM(p, role);
  // הכספת: במנהל עם מצב מנהל פותחים אותה (הקוד שוב), ואז נאסף כל מה שבפנים (מאזן, הוצאות, תובנות)
  if (pg.vault && role.am) {
    const b = vis(p, 'button:has-text("פתיחת הכספת")');
    if (await b.count()) {
      await b.click();
      await p.locator('#am-pin').fill(role.pin);
      await p.locator('#am-pin').press('Enter');
      await p.waitForTimeout(500);
    }
  }
  if (pg.prep) await pg.prep(p, DEVICES[dev]);
  if (!pg.scope) await openFolds(p);
}
let coupleReady = new WeakSet();
async function coupleSetupIfNeeded(p) {
  if (coupleReady.has(p)) return;
  await coupleSetup(p);
  coupleReady.add(p);
}

/**
 * איסוף מלא של מסך: הבסיס + כל קיפול + כל "⋯" / ☰ / מרחיב (aria-expanded) + כל לשונית.
 * מחזיר { keys: Map<key, {name, via}>, layout, menuLayout }
 */
async function explore(p, pg, role, dev) {
  const d = DEVICES[dev];
  const keys = new Map();
  const add = (arr, via) => { for (const c of arr) if (!keys.has(c.k)) keys.set(c.k, { ...c, via }); };
  const scope = pg.scope || null;
  const collect = (via) => p.evaluate(COLLECT, { scope, shell: !!pg.shell, W: d.w, H: d.h, tag: via }).then((r) => add(r, via));
  await collect('');
  const layout = await p.evaluate(LAYOUT, { W: d.w, H: d.h, touch: !!d.touch, scope: pg.shell ? '.mobilebar, .side, .tabbar' : scope });
  const extraLayout = { small: [], over: [] };
  // מרחיבים: aria-expanded=false (⋯, ☰, "סינון", שורה מקופלת, גיליונות). עד 3 לכל שם. אחרי טעינה מחדש — מחפשים שוב
  const SKIP_EXP = /התנתק|החלפת עובד|החלפה/;
  const done = new Map();
  const MENU_SCOPE = pg.shell ? '.more-sheet, .av-sheet' : scope ? scope + ', [role=dialog], .mact.open, .more-back, .av-back, [role=menu]' : null;
  const findTriggers = () => p.evaluate(({ scope, shell }) => {
      const SHELL = '.side, .tabbar, .more-back, .mobilebar, .av-back';
      const root = scope ? [...document.querySelectorAll(scope)] : [document.body];
      const r = [];
      root.forEach((x) => x.querySelectorAll('[aria-expanded=false], [aria-haspopup]:not([aria-expanded=true])').forEach((e) => {
        if (shell ? !e.closest(SHELL) : !scope && e.closest(SHELL)) return;
        if (e.tagName === 'SUMMARY' || e.closest('.toast')) return;
        const b = e.getBoundingClientRect();
        if (!b.width || !e.checkVisibility()) return;
        if (!e.dataset.pmx) e.dataset.pmx = String(Math.random()).slice(2);
        r.push({ id: e.dataset.pmx, name: (e.getAttribute('aria-label') || e.innerText || e.title || '').replace(/\s+/g, ' ').trim().slice(0, 40) });
      }));
      return r;
    }, { scope, shell: !!pg.shell });
  for (let guard = 0; guard < 80; guard++) {
    const triggers = await findTriggers();
    const t = triggers.find((x) => !SKIP_EXP.test(x.name) && (done.get(x.name) || 0) < 3 && !done.has('#' + x.id));
    if (!t) break;
    done.set(t.name, (done.get(t.name) || 0) + 1);
    done.set('#' + t.id, 1);
    const el = p.locator(`[data-pmx="${t.id}"]`);
    const url = p.url();
    const tt = Date.now();
    // גלילה אל המרחיב קודם (עמודה בקנבן שגוללת לרוחב): גלילה אחרי הפתיחה סוגרת תפריטים צפים
    await el.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {});
    await p.waitForTimeout(400);
    await el.click({ timeout: 1500 }).catch(() => {});
    await p.waitForTimeout(250);
    // תפריט שנסגר מיד (גלילה שעוד לא נרגעה, למשל עמודת קנבן עם snap): ניסיון נוסף אחרי רגע
    if (p.url() === url && (await el.getAttribute('aria-expanded', { timeout: 500 }).catch(() => null)) === 'false') {
      await p.waitForTimeout(600);
      await el.click({ timeout: 1500 }).catch(() => {});
      await p.waitForTimeout(300);
    }
    if (p.url() === url) await openFolds(p);
    const via = '⋯ ' + t.name;
    add(await p.evaluate(COLLECT, { scope: MENU_SCOPE, shell: false, W: d.w, H: d.h, tag: via }), via);
    const ml = await p.evaluate(LAYOUT, { W: d.w, H: d.h, touch: !!d.touch, scope: '.mact.open .mact-m, [role=dialog], .more-sheet, .av-sheet, [role=menu]' });
    extraLayout.small.push(...ml.small.map((x) => `${via}: ${x}`));
    extraLayout.over.push(...ml.over.map((x) => `${via}: ${x}`));
    if (process.env.PARITY_TRACE) console.error('  trigger', t.name, Date.now() - tt, 'ms', p.url() !== url ? 'NAV' : '');
    // מרחיבים שנחשפו רק בתוך מה שנפתח (למשל "🔒 פרטי מנהל" בתוך שורה מקופלת בטלפון): פותחים גם אותם, ואז סוגרים
    if (p.url() === url) {
      const before = new Set(triggers.map((x) => x.id));
      const inner = (await findTriggers()).filter((x) => !before.has(x.id) && x.id !== t.id && !SKIP_EXP.test(x.name)).slice(0, 6);
      for (const x of inner) {
        if (done.has('#' + x.id)) continue;
        done.set('#' + x.id, 1);
        const xl = p.locator(`[data-pmx="${x.id}"]`);
        await xl.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {});
        await xl.click({ timeout: 1500 }).catch(() => {});
        await p.waitForTimeout(250);
        const v2 = via + ' › ' + x.name;
        add(await p.evaluate(COLLECT, { scope: MENU_SCOPE, shell: false, W: d.w, H: d.h, tag: v2 }), v2);
        if (p.url() !== url) break;
        if ((await xl.getAttribute('aria-expanded', { timeout: 500 }).catch(() => null)) === 'true') await xl.click({ timeout: 1000 }).catch(() => {});
      }
    }
    if (p.url() !== url) {
      await loadPage(p, pg, role, dev);
      continue;
    }
    // סגירה: אותו מרחיב שוב (אם עדיין פתוח), ואז Esc רק אם נשאר חלון פתוח (Esc בכרטיס בלי חלון = חזרה)
    if ((await el.count()) && (await el.getAttribute('aria-expanded', { timeout: 500 }).catch(() => null)) === 'true' && (await el.isVisible().catch(() => false))) await el.click({ timeout: 1000 }).catch(() => {});
    await closeOverlays(p);
    if (p.url() !== url || (pg.scope && !(await p.locator(pg.scope).filter({ visible: true }).count()))) await loadPage(p, pg, role, dev);
  }
  // מצבים (aria-pressed=false, למשל "↕ סידור"): מדליקים, אוספים, ומכבים חזרה
  if (!pg.shell) {
    const modes = await p.locator('button[aria-pressed=false]').filter({ visible: true }).evaluateAll((es) => es.map((e) => (e.getAttribute('aria-label') || e.innerText || '').replace(/\s+/g, ' ').trim()).filter(Boolean));
    for (const nm of [...new Set(modes)].slice(0, 8)) {
      if (/מטפל|שלי|כולם/.test(nm)) continue; // מסננים של רשימה, לא מצב שמגלה פקדים
      const b = p.locator('button[aria-pressed=false]').filter({ visible: true }).filter({ hasText: nm }).first();
      if (!(await b.count())) continue;
      await b.evaluate((e) => e.setAttribute('data-pmm', '1')).catch(() => {});
      await b.click({ timeout: 1000 }).catch(() => {});
      await p.waitForTimeout(250);
      await collect('מצב ' + nm.slice(0, 30));
      const on = p.locator('[data-pmm="1"][aria-pressed=true]');
      if (await on.count()) await on.click({ timeout: 1000 }).catch(() => {});
      await p.evaluate(() => document.querySelectorAll('[data-pmm]').forEach((e) => e.removeAttribute('data-pmm'))).catch(() => {});
      await p.waitForTimeout(150);
    }
  }
  // לשוניות: כל לשונית שלא נבחרה (לפי שם; ביומן כל תצוגה היא מסך נפרד)
  if (!pg.shell && !pg.noTabs) {
    const names = await p.locator('[role=tab][aria-selected=false]').filter({ visible: true }).evaluateAll((es) => es.map((e) => (e.innerText || '').trim()).filter(Boolean));
    for (const nm of [...new Set(names)].slice(0, 12)) {
      const t = p.locator('[role=tab]').filter({ visible: true }).filter({ hasText: nm }).first();
      await t.click({ timeout: 1000 }).catch(() => {});
      await p.waitForTimeout(300);
      await openFolds(p);
      await collect('לשונית ' + nm.replace(/\s+/g, ' ').slice(0, 30));
    }
  }
  return { keys, layout, extraLayout };
}

// ── לחיצה בטוחה על כל פקד, עם בדיקת תוצאה נראית ──
const EXTERNAL = /^(tel:|mailto:|sms:|https?:\/\/(wa\.me|api\.whatsapp\.com|web\.whatsapp\.com|calendar\.google|docs\.google|drive\.google|maps\.|www\.google|waze))/i;
const ROUTES = new Set(['/', '/today', '/leads', '/leads/view', '/events', '/events/view', '/events/links', '/events/print', '/calendar', '/tasks', '/suppliers', '/suppliers/view', '/balance', '/finance', '/messages', '/settings', '/e']);
const SKIP_CLICK = /התנתק|החלפת עובד|החלפה|החזרת נתוני דוגמה|מחיקה סופית|למחוק לצמיתות/;

async function clickAll(p, pg, role, dev, keys, allKeys = keys) {
  const d = DEVICES[dev];
  const res = { clicked: 0, verified: 0, skipped: 0, dead: [], errors: [], hrefBad: [], notFound: [] };
  const entries = [...keys.values()];
  // פקדים שחוזרים לכל רשומה (שדות של כל ספק / כל שורה): לוחצים על עד 2 מכל סוג (אותו קוד, אותה תוצאה)
  const seenGrp = new Map();
  const failedVia = new Set();
  const here = new URL(p.url());
  // פקד שמופיע גם בלי המצב (למשל כותרת חלק במצב "↕ סידור"): כבר נלחץ במצב הרגיל — אותו כפתור עם שם קצר יותר
  const f2 = (k) => k.split(' ').slice(0, 2).join(' ');
  const plain = new Set([...allKeys.values()].filter((x) => !x.via).map((x) => f2(x.k)));
  for (const c of entries) {
    if (c.via && c.via.startsWith('מצב ') && plain.has(f2(c.k))) { res.verified++; continue; }
    const w = c.k.split(' ');
    const grp = c.k[0] === 'a' ? w.slice(0, 2).join(' ') : w[0];
    const lim = c.k[0] === 'a' ? 2 : 1;
    if ((seenGrp.get(grp) || 0) >= lim) { res.skipped++; continue; }
    seenGrp.set(grp, (seenGrp.get(grp) || 0) + 1);
    if (SKIP_CLICK.test(c.name)) { res.skipped++; continue; }
    if (c.type === 'file') { res.skipped++; continue; }
    if (c.href && (EXTERNAL.test(c.href) || /^https?:\/\//.test(c.href) && !c.href.startsWith(B))) {
      // מאמתים את הקישור במקום ללחוץ
      if (!/^(tel:\+?[\d-]{6,}|mailto:.+@|sms:|https?:\/\/\S+\.\S+)/.test(c.href)) res.hrefBad.push(`${c.name} → ${c.href}`);
      res.verified++;
      continue;
    }
    if (c.href && !c.href.startsWith('#') && !c.href.startsWith('javascript')) {
      // קישור פנימי למסך אחר: הדפדפן עובר אליו (בודקים שהמסך קיים). קישור לאותו מסך (# / ?) — לוחצים: שם הייתה התקלה של "לחיבור"
      const u = new URL(c.href, p.url());
      const route = u.pathname.replace(/^\/demo\/rever/, '').replace(/\/$/, '') || '/';
      if (u.pathname !== here.pathname) {
        if (!ROUTES.has(route)) res.hrefBad.push(`${c.name} → ${c.href} (אין מסך כזה)`);
        res.verified++;
        continue;
      }
    }
    // מאתרים מחדש לפי המפתח (ומסמנים data-pmc); אם הוא בתוך תפריט / לשונית — פותחים קודם
    const inMenu = c.via.startsWith('⋯ ');
    const sc = inMenu ? (pg.scope ? pg.scope + ', ' : '') + '[role=dialog], .mact.open, .more-back, .av-back, [role=menu]' : pg.scope || null;
    const mark = () => p.evaluate(COLLECT, { scope: sc, shell: !!pg.shell && !inMenu, W: d.w, H: d.h, tag: '', mark: c.k }).then((r) => r.length > 0).catch(() => false);
    let present = inMenu ? false : await mark();
    if (!present && inMenu) {
      for (const tn of c.via.slice(2).split(' › ')) await openTrigger(p, tn);
      present = await mark();
    }
    if (!present && c.via.startsWith('לשונית ')) {
      const tab = p.locator('[role=tab]').filter({ visible: true }).filter({ hasText: c.via.slice(7) }).first();
      if (await tab.count()) {
        await tab.click().catch(() => {});
        await p.waitForTimeout(250);
        await openFolds(p);
      }
      present = await mark();
    }
    if (!present) {
      // קיפול שנסגר בלחיצה קודמת (summary): פותחים שוב ומחפשים
      await openFolds(p);
      present = await mark();
    }
    if (!present && failedVia.has(c.via)) { res.notFound.push(c.name || c.k); continue; }
    if (!present) {
      // לחיצה קודמת שינתה את המסך (מסנן, מיון, פאנל פתוח): מסך נקי ומחפשים שוב
      await loadPage(p, pg, role, dev);
      if (inMenu) for (const tn of c.via.slice(2).split(' › ')) await openTrigger(p, tn);
      else if (c.via.startsWith('לשונית ') || c.via.startsWith('מצב ')) {
        const nm = c.via.replace(/^(לשונית|מצב) /, '');
        const b = p.locator('[role=tab], button[aria-pressed=false]').filter({ visible: true }).filter({ hasText: nm }).first();
        if (await b.count()) { await b.click({ timeout: 1000 }).catch(() => {}); await p.waitForTimeout(250); await openFolds(p); }
      }
      present = await mark();
    }
    if (!present && c.via) failedVia.add(c.via); // אותו תפריט לא נפתח: לא טוענים שוב לכל פריט שלו
    if (process.env.PARITY_TRACE) console.error('   click?', c.name, present ? '' : 'NOT FOUND', p.url().slice(-40));
    if (process.env.PARITY_TRACE && !present) console.error('     now:', (await p.evaluate(COLLECT, { scope: sc, shell: false, W: d.w, H: d.h, tag: '' })).map((x) => x.k).filter((x) => x.includes(c.k.split(' ')[0].slice(2))).slice(0, 5).join(' | '), ' want', c.k);
    if (!present) { res.notFound.push(c.name || c.k); continue; }
    const url0 = p.url();
    await p.evaluate(() => (window.__pm = Math.random())).catch(() => {}); // טעינה מחדש של הדף (location.reload) מאפסת את זה
    const before = await p.evaluate(SNAP);
    const errN = p.__errs.length;
    const loc = p.locator('[data-pmc="1"]').first();
    const meta = await loc.evaluate((e) => ({
      tag: e.tagName, type: e.type || '', checked: !!e.checked, value: e.value ?? '',
      // תיבת סימון / מתג מוסתר (0×0, למשל .switch): לוחצים על התווית שעוטפת אותו, כמו אצבע
      zero: e.getBoundingClientRect().width < 2 && !!e.closest('label'),
      disabled: !!e.disabled || e.getAttribute('aria-disabled') === 'true',
      // כבר במצב הזה (לשונית / תצוגה / כפתור במקטע שנבחר): לחיצה שוב לא אמורה לשנות כלום
      active: e.getAttribute('aria-pressed') === 'true' || e.getAttribute('aria-selected') === 'true' || ['page', 'true'].includes(e.getAttribute('aria-current')) || (e.type === 'radio' && e.checked) || (e.tagName === 'BUTTON' && /(^|\s)(on|active)(\s|$)/.test(e.className) && !!e.closest('.seg, [role=group], [role=tablist]')),
    })).catch(() => null);
    if (!meta) { res.notFound.push(c.name || c.k); continue; }
    if (meta.disabled || meta.active) { res.verified++; continue; }
    res.clicked++;
    let download = false;
    const dl = (x) => { download = true; x.cancel().catch(() => {}); };
    p.on('download', dl);
    // בחירת קובץ (ייבוא) / חלון של הדפדפן (prompt / confirm): גם זו תוצאה נראית
    const fc = () => { download = true; };
    p.on('filechooser', fc);
    const dlgN = p.__dialogs || 0;
    if (meta.tag === 'SELECT') await loc.focus().catch(() => {});
    else {
      const tgt = meta.zero ? loc.locator('xpath=ancestor::label[1]') : loc;
      await tgt.click({ timeout: 2500, noWaitAfter: true }).catch(async () => { await tgt.click({ timeout: 1500, force: true, noWaitAfter: true }).catch(() => {}); });
    }
    // תוצאה נראית תוך 1.5 שניות
    let effect = '';
    for (let t = 0; t < 15 && !effect; t++) {
      await p.waitForTimeout(100);
      const a = await p.evaluate(SNAP).catch(() => null);
      if (!a) { effect = 'ניווט'; break; }
      if (a.pm !== before.pm) { effect = 'טעינה מחדש'; break; }
      const v = meta.tag === 'INPUT' ? await loc.evaluate((e) => [!!e.checked, e.value ?? ''], null, { timeout: 300 }).catch(() => null) : null;
      if (download) effect = 'הורדה / בחירת קובץ';
      else if ((p.__dialogs || 0) > dlgN) effect = 'חלון של הדפדפן';
      else if (v && (v[0] !== meta.checked || v[1] !== meta.value)) effect = 'ערך';
      else if (a.url !== before.url) {
        // קישור לאותו דף עם # (התקלה של "לחיבור"): רק שינוי כתובת בלי שינוי בדף = לא נחשב
        const sameDoc = a.url.split('#')[0] === before.url.split('#')[0];
        if (!sameDoc || a.sy !== before.sy || a.open !== before.open || a.mut > before.mut) effect = 'כתובת';
      } else if (a.dialogs !== before.dialogs) effect = 'חלון / תפריט';
      else if (a.open !== before.open) effect = 'קיפול';
      else if (a.toast !== before.toast) effect = 'הודעה';
      else if (a.calls !== before.calls) effect = 'הדפסה / העתקה / חלון';
      else if (Math.abs(a.sy - before.sy) > 2) effect = 'גלילה';
      else if (a.mut > before.mut) effect = 'שינוי בדף';
      else if (meta.tag !== 'BUTTON' && meta.tag !== 'A' && a.focus && a.focus !== before.focus) effect = 'פוקוס';
      else if ((meta.tag === 'INPUT' || meta.tag === 'TEXTAREA' || meta.tag === 'SELECT') && a.focus) effect = 'פוקוס';
    }
    p.off('download', dl);
    p.off('filechooser', fc);
    if (!effect) res.dead.push(`${c.name || c.k}${c.via ? ' [' + c.via + ']' : ''}`);
    if (p.__errs.length > errN) res.errors.push(`${c.name}: ${p.__errs.slice(errN).join(' | ').slice(0, 160)}`);
    // שחזור: אישור הרסני → ביטול; toast עם "ביטול" → ביטול; תיבת סימון → חזרה; חלון → Esc; ניווט → חזרה למסך
    await recover(p, pg, role, dev, url0, meta);
  }
  return res;
}

/** פותח מרחיב לפי השם שלו (aria-label / טקסט) */
async function openTrigger(p, name) {
  const all = p.locator('[aria-expanded=false], [aria-haspopup]').filter({ visible: true });
  const n = await all.count();
  for (let i = 0; i < n; i++) {
    const e = all.nth(i);
    const nm = await e.evaluate((x) => (x.getAttribute('aria-label') || x.innerText || x.title || '').replace(/\s+/g, ' ').trim().slice(0, 40)).catch(() => '');
    if (nm === name) {
      await e.click({ timeout: 2000 }).catch(() => {});
      await p.waitForTimeout(220);
      await openFolds(p);
      return true;
    }
  }
  return false;
}

async function recover(p, pg, role, dev, url0, meta) {
  await p.waitForTimeout(100);
  // אישור (ConfirmHost / alertdialog): לוחצים "ביטול"
  const cancel = p.locator('[role=alertdialog] button, .confirm button, .modal .mfoot button').filter({ hasText: /^(ביטול|לא|סגירה)$/ }).filter({ visible: true }).first();
  if (await cancel.count()) await cancel.click({ timeout: 1500 }).catch(() => {});
  const undo = p.locator('.toast-undo').filter({ visible: true }).first();
  if (await undo.count()) await undo.click({ timeout: 1500 }).catch(() => {});
  if (p.url() !== url0) {
    await loadPage(p, pg, role, dev);
    return;
  }
  await closeOverlays(p);
  if (meta.tag === 'INPUT' && (meta.type === 'checkbox' || meta.type === 'radio')) {
    // תיבת סימון: מחזירים למצב הקודם
    const now = await p.locator('[data-pmc="1"]').first().isChecked().catch(() => meta.checked);
    const el = p.locator('[data-pmc="1"]').first();
    if (now !== meta.checked && meta.type === 'checkbox') await (meta.zero ? el.locator('xpath=ancestor::label[1]') : el).click({ timeout: 1500 }).catch(() => {});
    await p.waitForTimeout(100);
    // השבתת עובד / פעולה עם אישור: האישור בוטל למעלה; ואם בכל זאת השתנה — ביטול ב-toast
    const undo2 = p.locator('.toast-undo').filter({ visible: true }).first();
    if (await undo2.count()) await undo2.click({ timeout: 1000 }).catch(() => {});
  }
  await p.locator('body').evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur()).catch(() => {});
  if (pg.scope && !(await p.locator(pg.scope).filter({ visible: true }).count())) await loadPage(p, pg, role, dev);
}


// ── שקילויות מכוונות: אותה פעולה בצורה אחרת במכשיר אחר (לא פער). כל שורה = [מפתח במחשב (regex), מה שמספק אותו במכשיר (regex), למה]
// a = מפתח במחשב, b = מפתח שחייב להיות במכשיר, page / via = רק במסך / מצב מסוים
const EQUIV = [
  { a: /^a:חיפוש$/, b: /^a:חיפוש/, why: 'חיפוש: "🔍 חיפוש ⌘K" בתפריט הצד ↔ 🔍 בסרגל העליון' },
  { a: /^a:החלפה$/, b: /^a:החלפת עובד/, why: 'החלפת עובד: "החלפה ⇄" בתחתית תפריט הצד ↔ "⇄ החלפת עובד" בגיליון "עוד" / בגיליון האווטאר' },
  { a: /^a:מיון לפי /, b: /^f:מיון$/, page: /^leads/, why: 'לידים: מיון בלחיצה על כותרת עמודה בטבלה ↔ "מיון" בתפריט "⋯" של הכרטיסים' },
  { a: /^a:סינון /, b: /^a:סינון$/, page: /^leads/, why: 'לידים: מסנן בכותרת עמודה ↔ "🎚 סינון" (אותו מסנן לכל שדה)' },
  { a: /^f:בטיפול של$/, b: /^a:מטפל /, page: /^leads$/, why: 'לידים: "בטיפול של" בתא הטבלה ↔ "מטפל: …" בכרטיס (גיליון בחירה)' },
  { a: /^a:(מרווח|צפוף|עמודות|איפוס עמודות ברירת המחדל)$/, b: /^f:מיון$/, page: /^leads$/, why: 'לידים: צפיפות ובחירת עמודות שייכות לטבלה בלבד; כשהמסך צר הלידים מוצגים ככרטיסים (אין עמודות)' },
  { a: /^c:/, via: /עמודות/, b: /^f:מיון$/, page: /^leads$/, why: 'לידים: צפיפות ובחירת עמודות שייכות לטבלה בלבד; כשהמסך צר הלידים מוצגים ככרטיסים (אין עמודות)' },
  { a: /^a:יצירה$/, b: /^a:(הוספה ליומן|הוספה)$/, page: /^cal-/, why: 'יומן: "＋ יצירה" בצד ↔ ＋ "הוספה ליומן" צף (טלפון) / "+ הוספה" בראש היומן (אייפד)' },
  { a: /^a:\S+ \S+ /, via: /^$/, bf: (x, k) => x.startsWith('a:' + k.slice(2).split(' ').slice(0, 2).join(' ') + ' '), page: /^today$/, why: 'היום: שורת פולואפ במחשב (שם · סוג · תאריך) ↔ שורה ב"הבא בתור" בטלפון (שם · מה לעשות), פותחת את אותו ליד' },
  { a: /^a:ללידים$/, b: /^a:לידים חדשים השבוע$/, page: /^today$/, why: 'היום: "ללידים ←" כשאין למי לחזור (כרטיס "לחזור היום" במחשב) ↔ בטלפון הכרטיס מאוחד ב"הבא בתור" שכולל גם יומן ומשימות, והמעבר ללידים באריח "לידים חדשים השבוע" ובסרגל התחתון' },
  { a: /^a:להתקשר$/, b: /^a:שיחה$/, page: /^lead-view$/, why: 'כרטיס ליד: "📞 להתקשר" בראש הכרטיס ↔ "📞 שיחה" בסרגל הפעולות התחתון' },
];

let ONLY_PAGES = list(process.env.PARITY_PAGES);
const ONLY_ROLES = list(process.env.PARITY_ROLES);
const ONLY_DEV = list(process.env.PARITY_DEVICES);
const CLICK = process.env.PARITY_CLICK || 'all';
const WORKERS = +(process.env.PARITY_WORKERS || 3);
const pagesFor = (r) => PAGES.filter((pg) => (ROLES[r].couple ? pg.couple : !pg.couple) && (!ONLY_PAGES || ONLY_PAGES.includes(pg.id)));
let roles = Object.keys(ROLES).filter((r) => (!ONLY_ROLES || ONLY_ROLES.includes(r)) && pagesFor(r).length);
const PREV = process.env.PARITY_PREV ? JSON.parse(fs.readFileSync(process.env.PARITY_PREV, 'utf8')).R : null;
// עם ריצה קודמת (PARITY_PREV) אפשר להריץ מכשיר בלי להריץ שוב את המחשב: הבסיס נלקח מהריצה הקודמת
let devs = Object.keys(DEVICES).filter((d) => (d === BASE_DEV && !(PREV && ONLY_DEV && !ONLY_DEV.includes(BASE_DEV))) || !ONLY_DEV || ONLY_DEV.includes(d));
const clickOn = (d) => CLICK === 'all' || (CLICK === 'base' && ['d1366', 'p390', 'i820'].includes(d));

const R = {}; // R[role][page][dev] = { keys, layout, click }
// תוצאת המחשב לכל מסך (המכשירים מחכים לה לפני הלחיצות)
const waiters = {};
const slot = (r, pg) => (waiters[r + '/' + pg] ||= (() => { let res; const pr = new Promise((x) => (res = x)); return { pr, res }; })());
const baseDone = (r, pg, cell) => slot(r, pg).res(cell);
const baseCell = (r, pg) => (devs.includes(BASE_DEV) ? slot(r, pg).pr : Promise.resolve(PREV?.[r]?.[pg]?.[BASE_DEV] ?? null));
const log = (...a) => process.env.PARITY_VERBOSE && console.error(...a);

async function job(br, roleId, dev) {
  const role = ROLES[roleId];
  const ctx = await newCtx(br, dev, roleId);
  const p = await ctx.newPage();
  p.setDefaultTimeout(3000); // פקד שנעלם אחרי לחיצה: לא מחכים 30 שניות
  p.__errs = [];
  p.on('pageerror', (e) => p.__errs.push(e.message));
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource|favicon|ERR_ABORTED|net::|Failed to fetch RSC payload/.test(m.text()) && p.__errs.push('console: ' + m.text().slice(0, 200)));
  p.on('dialog', (dlg) => { p.__dialogs = (p.__dialogs || 0) + 1; dlg.dismiss().catch(() => {}); });
  if (!role.couple) await staffLogin(p, role);
  else await coupleSetupIfNeeded(p);
  // אחרי הכניסה האפליקציה עוד מנווטת לבד (/today): מחכים שהדף יתייצב לפני שמצלמים את האחסון
  for (let i = 0; i < 5 && !p.__pristine; i++) {
    await p.waitForLoadState('load').catch(() => {});
    p.__pristine = await p.evaluate(() => ({ l: { ...localStorage }, s: { ...sessionStorage } })).catch(() => null);
    if (!p.__pristine) await p.waitForTimeout(500);
  }
  for (const pg of pagesFor(roleId)) {
    const t0 = Date.now();
    let cell;
    for (let attempt = 0; attempt < 2; attempt++) {
    cell = { keys: {}, layout: null, click: null, errs: [] };
    try {
      const e0 = p.__errs.length;
      await loadPage(p, pg, role, dev);
      const ex = await explore(p, pg, role, dev);
      for (const [k, v] of ex.keys) cell.keys[k] = v;
      cell.layout = { ...ex.layout, small: [...ex.layout.small, ...ex.extraLayout.small], over: [...ex.layout.over, ...ex.extraLayout.over] };
      cell.errs = p.__errs.slice(e0);
      if (clickOn(dev)) {
        // מכשיר שאינו המחשב: לוחצים על מה שייחודי לו (תפריט "⋯", גיליון, צף, מגירה, פקד במקום אחר).
        // פקד זהה (אותו שם, באותו מקום) כבר נלחץ במחשב — אותו קוד, אותה תוצאה
        let keys = ex.keys;
        if (dev !== BASE_DEV) {
          const base = await baseCell(roleId, pg.id);
          if (base) keys = new Map([...ex.keys].filter(([k, v]) => !(base.keys[k] && (base.keys[k].via || '') === (v.via || ''))));
        }
        await loadPage(p, pg, role, dev);
        cell.click = await clickAll(p, pg, role, dev, keys, ex.keys);
      }
    } catch (e) {
      cell.fatal = String(e && e.message || e).slice(0, 300);
    }
      // קובץ שלא נטען בזמן ניווט מהיר של הבדיקה (ChunkLoadError): ניסיון חוזר אחד למסך
      // או חלון שלא נפתח (מסך עם scope ואפס פקדים)
      if (!cell.fatal && !cell.errs.some((x) => /Loading chunk|ChunkLoadError|Loading CSS chunk/.test(x)) && Object.keys(cell.keys).length) break;
    }
    ((R[roleId] ||= {})[pg.id] ||= {})[dev] = cell;
    if (dev === BASE_DEV) baseDone(roleId, pg.id, cell);
    if (process.env.PARITY_VERBOSE && cell.click && (cell.click.dead.length || cell.click.errors.length)) log(`  ✗ ${roleId} ${dev} ${pg.id}: ${[...cell.click.dead.map((x) => 'פקד מת: ' + x), ...cell.click.errors.map((x) => 'שגיאה: ' + x)].join(' | ')}`);
    if (process.env.PARITY_VERBOSE && cell.errs.length) log(`  ✗ ${roleId} ${dev} ${pg.id}: שגיאות: ${cell.errs.join(' | ').slice(0, 300)}`);
    log(`${roleId} ${dev} ${pg.id}: ${Object.keys(cell.keys).length} פקדים, ${Math.round((Date.now() - t0) / 1000)}s${cell.click ? `, נלחצו ${cell.click.clicked}, אומתו ${cell.click.verified}, דולגו ${cell.click.skipped}, לא נמצאו ${cell.click.notFound.length}${cell.click.notFound.length ? ' (' + cell.click.notFound.slice(0, 6).join(' | ') + ')' : ''}` : ''}`);
  }
  await ctx.close();
}

/**
 * אותו פקד בשם קצר / ארוך יותר (ספירות, תת-כותרת שמוסתרת במסך צר): שם במכשיר שהוא תחילת השם במחשב,
 * או שם של שתי מילים ומעלה מהמחשב שמופיע כמילים שלמות בשם במכשיר ("שירן ועומר" ↔ "01.27 שירן ועומר חתונה…").
 * סוג הפקד לא חייב להיות זהה: בחירה (select) במחשב ↔ כפתור שפותח גיליון בטלפון = אותה פעולה
 */
function near(k, dk) {
  const a = k.slice(2);
  return dk.some((x) => {
    const b = x.slice(2);
    if (b === a) return true;
    if (b.length >= 2 && a.startsWith(b + ' ')) return true;
    if (a.includes(' ') && (b.startsWith(a + ' ') || b.endsWith(' ' + a) || b.includes(' ' + a + ' '))) return true;
    return false;
  });
}
const equivUsed = {};

function compare() {
  const rows = []; // { role, page, dev, missing:[], layout:[], dead:[], errors:[] }
  for (const r of roles) for (const pg of pagesFor(r)) {
    const base = R[r]?.[pg.id]?.[BASE_DEV];
    for (const d of devs) {
      const c = R[r]?.[pg.id]?.[d];
      if (!c) continue;
      const dd = DEVICES[d];
      const missing = [];
      if (d !== BASE_DEV && base) {
        const dk = Object.keys(c.keys);
        for (const [k, v] of Object.entries(base.keys)) {
          if (c.keys[k] || near(k, dk)) continue;
          const eq = EQUIV.find((e) => (!e.page || e.page.test(pg.id)) && e.a.test(k) && (!e.via || e.via.test(v.via || '')) && dk.some((x) => (e.bf ? e.bf(x, k) : e.b.test(x))));
          if (eq) { (equivUsed[eq.why] ||= new Set()).add(pg.id); continue; }
          missing.push(`${v.name || k}${v.via ? ' [' + v.via + ']' : ''}`);
        }
      }
      const L = c.layout || { sw: 0, small: [], over: [], overlap: [] };
      const layout = [];
      if (L.sw > dd.w) layout.push(`גלילה הצידה (${L.sw}px)`);
      for (const o of L.over) layout.push('יוצא מהמסך: ' + o);
      if (dd.touch) for (const o of L.small) layout.push('קטן מ-44px: ' + o);
      for (const o of L.overlap || []) layout.push('עולה על פקד: ' + o);
      const dead = c.click ? c.click.dead : [];
      const errors = [...(c.errs || []), ...(c.click ? c.click.errors : []), ...(c.fatal ? ['תקלה בבדיקה: ' + c.fatal] : [])];
      const hrefBad = c.click ? c.click.hrefBad : [];
      rows.push({ role: r, page: pg.id, dev: d, n: Object.keys(c.keys).length, missing, layout, dead, errors, hrefBad, clicked: c.click ? c.click.clicked + c.click.verified : 0 });
    }
  }
  return rows;
}

function report(rows) {
  const L = [];
  const gaps = (x) => x.missing.length + x.layout.length + x.dead.length + x.errors.length + x.hrefBad.length;
  const total = rows.reduce((a, x) => a + gaps(x), 0);
  const clicks = rows.reduce((a, x) => a + x.clicked, 0);
  L.push(`נוצר: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} · ${rows.length} תאים (מסך × מכשיר × תפקיד) · ${clicks} לחיצות · ${total ? total + ' פערים פתוחים' : 'אפס פערים פתוחים'}`);
  L.push('');
  L.push('מקרא: ✓ = כל הפקדים מהמחשב קיימים ונגישים, בגודל מגע, בלי חפיפה, בלי גלילה הצידה, וכל לחיצה עם תוצאה נראית. מספר = כמות הפערים בתא. (n) = כמה פקדים נאספו במחשב.');
  for (const r of roles) {
    L.push('');
    L.push(`### ${ROLES[r].label}`);
    L.push('');
    L.push('| מסך | ' + devs.map((d) => DEVICES[d].short).join(' | ') + ' |');
    L.push('|---|' + devs.map(() => ':-:').join('|') + '|');
    for (const pg of pagesFor(r)) {
      const cells = devs.map((d) => {
        const x = rows.find((y) => y.role === r && y.page === pg.id && y.dev === d);
        if (!x) return '–';
        const g = gaps(x);
        return g ? `**${g}**` : d === BASE_DEV ? `✓ (${x.n})` : '✓';
      });
      L.push(`| ${pg.label} | ${cells.join(' | ')} |`);
    }
  }
  const bad = rows.filter((x) => gaps(x));
  if (bad.length) {
    L.push('');
    L.push('### פערים פתוחים');
    for (const x of bad) {
      L.push(`- **${ROLES[x.role].label} · ${PAGES.find((p) => p.id === x.page).label} · ${DEVICES[x.dev].short}**`);
      for (const m of x.missing) L.push(`  - חסר: ${m}`);
      for (const m of x.layout) L.push(`  - פריסה: ${m}`);
      for (const m of x.dead) L.push(`  - פקד מת: ${m}`);
      for (const m of x.errors) L.push(`  - שגיאה: ${m}`);
      for (const m of x.hrefBad) L.push(`  - קישור לא תקין: ${m}`);
    }
  }
  return L.join('\n');
}

(async () => {
  const t0 = Date.now();
  const br = await chromium.launch();
  const queue = [];
  for (const r of roles) queue.push([r, BASE_DEV]); // המחשב קודם: הבסיס להשוואה וללחיצות של שאר המכשירים
  for (const r of roles) for (const d of devs) if (d !== BASE_DEV) queue.push([r, d]);
  await Promise.all(Array.from({ length: Math.max(1, WORKERS) }, async () => {
    while (queue.length) {
      const [r, d] = queue.shift();
      await job(br, r, d).catch((e) => console.error('job', r, d, e.message));
      if (d === BASE_DEV) for (const pg of pagesFor(r)) baseDone(r, pg.id, R[r]?.[pg.id]?.[d] ?? null); // גם אם נפל באמצע: לא תוקעים את שאר המכשירים
    }
  }));
  await br.close();
  // PARITY_PREV=<json של ריצה קודמת>: הדוח מאחד — תאים שלא רצו עכשיו נלקחים מהריצה הקודמת (ריצה חוזרת של חלק מהמטריצה)
  if (PREV) {
    const prev = PREV;
    for (const r in prev) for (const pg in prev[r]) for (const d in prev[r][pg]) if (!R[r]?.[pg]?.[d]) ((R[r] ||= {})[pg] ||= {})[d] = prev[r][pg][d];
    ONLY_PAGES = null;
    roles = Object.keys(ROLES).filter((r) => R[r]);
    devs = Object.keys(DEVICES);
  }
  const rows = compare();
  if (process.env.PARITY_JSON) fs.writeFileSync(process.env.PARITY_JSON, JSON.stringify({ rows, R }, null, 1));
  const md = report(rows);
  if (process.env.PARITY_REPORT) {
    const f = process.env.PARITY_REPORT;
    const prev = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '<!-- MATRIX:START -->\n<!-- MATRIX:END -->\n';
    const next = prev.replace(/<!-- MATRIX:START -->[\s\S]*<!-- MATRIX:END -->/, `<!-- MATRIX:START -->\n${md}\n<!-- MATRIX:END -->`);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, next);
  }
  const gapsN = rows.reduce((a, x) => a + x.missing.length + x.layout.length + x.dead.length + x.errors.length + x.hrefBad.length, 0);
  const lines = [];
  for (const x of rows) {
    const T = `[${ROLES[x.role].label} · ${x.page} · ${DEVICES[x.dev].short}]`;
    const g = [...x.missing.map((m) => 'חסר: ' + m), ...x.layout, ...x.dead.map((m) => 'פקד מת: ' + m), ...x.errors.map((m) => 'שגיאה: ' + m), ...x.hrefBad.map((m) => 'קישור: ' + m)];
    lines.push((g.length ? '✗ ' : '✓ ') + T + ` ${x.n} פקדים${x.clicked ? `, ${x.clicked} לחיצות` : ''}` + (g.length ? '\n    ' + g.slice(0, 12).join('\n    ') + (g.length > 12 ? `\n    …ועוד ${g.length - 12}` : '') : ''));
  }
  console.log(lines.join('\n'));
  const bad = rows.filter((x) => x.missing.length + x.layout.length + x.dead.length + x.errors.length + x.hrefBad.length).length;
  console.log(`\n${rows.length - bad}/${rows.length} תאים עברו · ${gapsN} פערים · ${Math.round((Date.now() - t0) / 1000)}s`);
  process.exit(bad ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
