// סקירת מובייל ("פסיכולוגיית אגודל"): כל מסך ב-390x844 (ו-1280), צילום + מדדים אוטומטיים.
// הרצה: scripts/build-demo.sh /demo/rever && node <serve out-demo on :4555 under /demo/rever> && OUT=<dir> node tests/e2e/mobile-audit.cjs
// מדדים: גלילה לרוחב, מטרות מגע מתחת ל-44px, לשוניות שגוללות ושהלשונית הפעילה נראית, כפתור ראשי בשליש התחתון,
// שדות טלפון / מספר / תאריך בלי type / inputmode מתאים, אורך הדף (מסכים). נתונים סינתטיים של הדמו.
// AUDIT_STRICT=1: נכשל אם יש גלילה לרוחב או מטרות מגע קטנות (אחרי התיקונים).
const { chromium } = require('playwright');
const fs = require('fs');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const OUT = process.env.OUT || '/tmp';
const STRICT = process.env.AUDIT_STRICT === '1';
const SCREENS = [
  ['home', '/today'], ['tasks', '/tasks'], ['leads', '/leads'], ['lead', '/leads/view?id=l3'],
  ['events', '/events'],
  ...['timeline', 'suppliers', 'prep', 'tasks', 'guests', 'docs', 'payments', 'portal'].map((t) => ['event-' + t, '/events/view?id=l3#' + t]),
  ['cal-list', '/calendar', 'רשימה'], ['cal-day', '/calendar', 'יום'], ['cal-week', '/calendar', 'שבוע'], ['cal-month', '/calendar', 'חודש'],
  ['suppliers', '/suppliers'], ['supplier', '/suppliers/view?id=sp2'], ['messages', '/messages'], ['finance', '/finance'], ['balance', '/balance'], ['settings', '/settings'],
];
// מטרות מגע: מה שנלחץ. מתג (switch) נמדד לפי ה-label שעוטף אותו
const MEASURE = () => {
  const W = document.documentElement.clientWidth, H = innerHeight;
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !el.closest('[aria-hidden=true]'); };
  const name = (el) => (el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.title || el.className || el.tagName).toString().trim().replace(/\s+/g, ' ').slice(0, 40);
  const targets = [...document.querySelectorAll('a[href],button,select,input:not([type=hidden]):not([type=checkbox]):not([type=radio]),textarea,summary,[role=tab],label.switch,label:has(>input[type=checkbox]),label:has(>input[type=radio])')]
    .filter((el) => vis(el) && !el.closest('.side') && !(el.matches('label.switch') === false && el.closest('label.switch')));
  // לא נספרים: קישור בתוך שורת טקסט (שם של זוג בתוך משפט) ותאי לוח שנה צפוף (חודש / שבוע בשעות), שהם נתונים ולא כפתורים
  const dense = (el) => el.closest('.cal .d,.tg-body,.tg-allday,.mcal') || el.matches('.num,.ev,.tg-ev') ||
    (el.tagName === 'A' && !el.className && (el.parentElement?.innerText || '').trim().length > (el.innerText || '').trim().length + 2);
  // מטרת מגע = הגודל + הרחבה שקופה (::after עם inset שלילי: כפתור קטן / צ'יפ 40 נראה ו-44 למגע — מערכת הגדלים, כמו ui-scale.e2e)
  const hit = (el) => { const r = el.getBoundingClientRect(); const a = getComputedStyle(el, '::after'); const on = a.content !== 'none' && a.position === 'absolute'; const y = on ? Math.max(0, -parseFloat(a.top)) : 0, x = on ? Math.max(0, -parseFloat(a.left)) : 0; return { h: r.height + 2 * y, w: r.width + 2 * x }; };
  const small = targets.filter((el) => !dense(el)).filter((el) => { const r = hit(el); return r.h < 43.5 || (r.w < 43.5 && !el.matches('input,select,textarea')); })
    .map((el) => { const r = el.getBoundingClientRect(); return `${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).split(' ')[0] : ''} "${name(el)}" ${Math.round(r.width)}x${Math.round(r.height)}`; });
  const nav = [...document.querySelectorAll('.side .nav')].filter(vis).map((el) => { const r = el.getBoundingClientRect(); return Math.round(r.width) + 'x' + Math.round(r.height); });
  const tabs = document.querySelector('.tabs');
  const active = tabs && tabs.querySelector('.on,[aria-selected=true]');
  const ar = active && active.getBoundingClientRect();
  const fields = [...document.querySelectorAll('input')].filter(vis).filter((i) => {
    const hint = (i.getAttribute('aria-label') || '') + ' ' + (i.placeholder || '') + ' ' + (i.closest('label,.field')?.innerText || '');
    if (/טלפון|נייד|phone/i.test(hint)) return i.type !== 'tel' && i.inputMode !== 'tel';
    if (/סכום|מחיר|עלות|מוזמנים|כמות|₪|%/.test(hint) && !/תג/.test(hint)) return i.type !== 'number' && i.inputMode !== 'numeric' && i.inputMode !== 'decimal';
    return false;
  }).map((i) => `"${(i.getAttribute('aria-label') || i.placeholder || '').slice(0, 30)}" type=${i.type}`);
  const pri = [...document.querySelectorAll('.btn.pri')].filter(vis).map((el) => el.getBoundingClientRect());
  return {
    hscroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    pageScreens: +(document.documentElement.scrollHeight / H).toFixed(1),
    targets: targets.length, small: small.length, smallEx: [...new Set(small)].slice(0, 12),
    nav,
    tabs: tabs ? { overflow: tabs.scrollWidth > tabs.clientWidth + 1, activeVisible: !!ar && ar.left >= 0 && ar.right <= W } : null,
    priInThumb: pri.length ? pri.some((r) => r.top > H * 0.66 && r.bottom < H) : null,
    priFirstTop: pri.length ? Math.round(pri[0].top) : null,
    fields,
  };
};

(async () => {
  const br = await chromium.launch();
  const report = {};
  for (const [dev, vp] of [['390', { width: 390, height: 844 }], ['1280', { width: 1280, height: 900 }]]) {
    const ctx = await br.newContext({ viewport: vp, deviceScaleFactor: dev === '390' ? 2 : 1, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: dev === '390', hasTouch: dev === '390' });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    for (const [id, path, view] of SCREENS) {
      await p.goto(B + path); await p.waitForLoadState('networkidle'); await p.waitForTimeout(500);
      if (view) { await p.getByRole('tab', { name: view, exact: true }).first().click().catch(() => {}); await p.waitForTimeout(300); }
      const m = await p.evaluate(MEASURE);
      (report[id] ??= {})[dev] = m;
      if (dev === '390' || ['event-portal', 'home', 'lead'].includes(id)) await p.screenshot({ path: `${OUT}/${id}-${dev}.png`, fullPage: dev === '390' });
      if (dev === '390') await p.screenshot({ path: `${OUT}/${id}-${dev}-fold.png` }); // מה שרואים בלי לגלול
    }
    // דף הזוג
    const c = await ctx.newPage();
    await c.goto(`${B}/e?k=demo-shiran-omer-xxxxxxxxxxxxxxx`);
    await c.locator('input[autocomplete=one-time-code]').fill('482913'); await c.locator('.p-btn').click();
    await c.waitForSelector('.hero'); await c.waitForTimeout(500);
    (report['couple'] ??= {})[dev] = await c.evaluate(MEASURE);
    await c.screenshot({ path: `${OUT}/couple-${dev}.png`, fullPage: dev === '390' });
    report.errors = [...(report.errors ?? []), ...errs.map((e) => dev + ': ' + e)];
    await ctx.close();
  }
  await br.close();
  fs.writeFileSync(`${OUT}/audit.json`, JSON.stringify(report, null, 1));
  for (const [id, r] of Object.entries(report)) {
    if (id === 'errors') continue;
    const m = r['390'];
    console.log(`${id.padEnd(16)} hscroll=${m.hscroll} screens=${m.pageScreens} small=${m.small}/${m.targets} tabs=${JSON.stringify(m.tabs)} priThumb=${m.priInThumb} fields=${m.fields.length} | 1280 hscroll=${r['1280']?.hscroll}`);
  }
  console.log('errors:', report.errors);
  if (STRICT) {
    const bad = Object.entries(report).filter(([id]) => id !== 'errors').flatMap(([id, r]) => Object.entries(r).flatMap(([dev, m]) => [m.hscroll > 0 && `${id}@${dev} גלילה לרוחב ${m.hscroll}px`, dev === '390' && m.small > 0 && `${id}@390 ${m.small} מטרות מגע קטנות: ${m.smallEx.slice(0, 4).join(' · ')}`].filter(Boolean)));
    bad.forEach((b) => console.log('✗ ' + b));
    if (bad.length || report.errors.length) process.exit(1);
    console.log('✓ בלי גלילה לרוחב ובלי מטרות מגע קטנות מ-44px בכל המסכים');
  }
})().catch((e) => { console.error(e); process.exit(1); });
