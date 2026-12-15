// עבודה בלי רשת (public/sw.js): רענון בלי רשת מציג את האפליקציה, דף שלא נפתח → דף "אין חיבור", ו"גרסה חדשה ↻".
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo on :4555 under /demo/rever> && node tests/e2e/offline.e2e.cjs
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';

(async () => {
  const br = await chromium.launch();
  const bad = [];
  const check = (c, m) => (console.log((c ? '✓ ' : '✗ ') + m), c || bad.push(m));
  const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(B + '/');
  await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(500);
  await p.goto(B + '/today');
  const ready = await p.evaluate(async () => {
    const r = await Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise((ok) => setTimeout(() => ok(false), 10000))]);
    return r && (await navigator.serviceWorker.getRegistration()).scope;
  });
  check(ready && ready.endsWith('/demo/rever/'), `service worker פעיל (scope ${ready})`);
  check(!(await p.locator('.app-update').count()), 'בהתקנה ראשונה אין "גרסה חדשה"');
  // ההתקנה שומרת מראש: היום, לידים, יומן, משימות, אירועים + דף "אין חיבור"
  await p.waitForFunction(async () => (await caches.keys()).some((k) => k.startsWith('rever-shell-')) && (await (await caches.open((await caches.keys()).find((k) => k.startsWith('rever-shell-')))).keys()).length >= 6, null, { timeout: 15000 });
  await p.reload(); // עכשיו הדף בשליטת ה-worker
  await p.waitForTimeout(800);
  check(await p.evaluate(() => !!navigator.serviceWorker.controller), 'הדף בשליטת ה-worker');

  await ctx.setOffline(true);
  await p.reload();
  await p.waitForTimeout(1200);
  check((await p.locator('h1').first().textContent().catch(() => '')).length > 0 && !(await p.getByText('אין חיבור לאינטרנט').count()), 'בלי רשת: רענון של "היום" מציג את האפליקציה');
  await p.goto(B + '/leads').catch(() => {});
  await p.waitForTimeout(1200);
  check(await p.locator('h1', { hasText: /לידים/ }).count(), 'בלי רשת: "לידים" (נשמר מראש, לא נפתח קודם) נפתח');
  await p.goto(B + '/leads/view?id=l3').catch(() => {});
  await p.waitForTimeout(500);
  check(await p.getByText('אין חיבור לאינטרנט').count(), 'בלי רשת: דף שלא נשמר → "אין חיבור לאינטרנט"');
  const a11y = await p.evaluate(() => ({ lang: document.documentElement.lang, dir: document.documentElement.dir, btn: document.querySelector('a')?.getBoundingClientRect().height }));
  check(a11y.lang === 'he' && a11y.dir === 'rtl' && a11y.btn >= 44, 'דף "אין חיבור": עברית, RTL, כפתור 44px');
  await ctx.setOffline(false);

  // גרסה חדשה: worker עם גרסה אחרת → מחכה → "גרסה חדשה ↻" → לחיצה מרעננת לגרסה החדשה
  await p.goto(B + '/today');
  await p.waitForTimeout(800);
  await p.evaluate(() => navigator.serviceWorker.register('/demo/rever/sw.js?v=e2e-next', { scope: '/demo/rever/' }));
  const banner = p.locator('.app-update button', { hasText: 'גרסה חדשה' });
  await banner.waitFor({ timeout: 15000 }).catch(() => {});
  check(await banner.count(), 'גרסה חדשה מותקנת ברקע → "גרסה חדשה ↻"');
  await p.evaluate(() => (window.__before = 1));
  await Promise.all([p.waitForEvent('load', { timeout: 15000 }).catch(() => {}), banner.click().catch(() => {})]);
  await p.waitForTimeout(800);
  const v = await p.evaluate(() => navigator.serviceWorker.controller?.scriptURL || '');
  check(v.includes('v=e2e-next'), 'לחיצה → הגרסה החדשה פעילה והדף רוענן');
  check(await p.evaluate(() => !window.__before), 'הדף נטען מחדש');
  // (אחרי הרענון הדמו רושם שוב את גרסת הבנייה שלו, אז כאן לא בודקים שהכפתור נעלם)
  const keys = await p.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith('rever-shell-')));
  check(keys.includes('rever-shell-e2e-next'), 'מטמון לגרסה החדשה: ' + keys.join(', '));
  check(!errs.length, 'בלי שגיאות JS' + (errs.length ? ': ' + errs.join(' | ') : ''));

  await br.close();
  console.log(bad.length ? `\n✗ ${bad.length} נכשלו` : '\nכל הבדיקות עברו');
  process.exit(bad.length ? 1 : 0);
})();
