// הרצה: scripts/build-demo.sh /demo/rever, מגישים את out-demo ב-:4555 תחת /demo/rever, ואז node tests/e2e/gcal-details.e2e.cjs
// פריט מגוגל, בחלון האירוע: התיאור (עם קישור לחיץ), "נוצר ע״י" לפי מייל גוגל של עובד, "פתח בגוגל ↗", 🔁 הכלל של החזרה; בלו״ז: שעות
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
const pad = (n) => String(n).padStart(2, '0');
const t = new Date(); t.setDate(t.getDate() + 1);
const D = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
(async () => {
  const br = await chromium.launch();
  for (const [dev, vp] of [['1280', { width: 1280, height: 860 }], ['390', { width: 390, height: 844 }]]) {
    const ctx = await br.newContext({ viewport: vp, deviceScaleFactor: 2, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: dev === '390', hasTouch: dev === '390' });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    await p.evaluate(({ LS, D }) => {
      const db = JSON.parse(localStorage.getItem(LS));
      const at = (hm) => new Date(`${D}T${hm}:00`).toISOString();
      const gal = db.members.find((m) => m.name === 'גל'); gal.google_email = 'gal@example.com';
      db.calendar_items.push({ id: 'g_d1', kind: 'meeting', title: 'להזמין תאורה לאולם', start: at('10:00'), ends_at: at('11:00'), cat: 'tasks', source: 'google', gcal_id: 'gd1',
        description: 'לבדוק מול הספק את מספר הפנסים\nהצעה: https://example.com/offer-123\nלחזור עד חמישי', creator_email: 'gal@example.com', html_link: 'https://www.google.com/calendar/event?eid=demo', recurring_event_id: 'r1' });
      db.calendar_items.push({ id: 'g_m1', kind: 'meeting', title: 'פגישה מגוגל עם ספק', start: at('16:00'), ends_at: at('17:00'), cat: 'supplier_client', source: 'google', gcal_id: 'gm1', description: 'פרטים: https://example.com/m', html_link: 'https://www.google.com/calendar/event?eid=meet' });
      db.calendar_items.push({ id: 'g_d2', kind: 'meeting', title: 'להזמין תאורה לאולם', start: new Date(new Date(at('10:00')).getTime() + 7 * 864e5).toISOString(), cat: 'tasks', source: 'google', gcal_id: 'gd2', recurring_event_id: 'r1' });
      localStorage.setItem(LS, JSON.stringify(db));
      localStorage.setItem('rever-cal-view', 'list');
    }, { LS, D });
    await p.goto(B + '/calendar'); await p.waitForSelector('.cal-aday');
    const tag = `[${dev}]`;
    // לו״ז (מפרט): כרטיס = כותרת + שעות; התיאור בחלון
    const row = p.locator('.sch-card', { hasText: 'להזמין תאורה לאולם' }).first();
    await row.scrollIntoViewIfNeeded();
    check((await row.innerText()).includes('10:00–11:00'), `${tag} לו״ז: כרטיס עם שעות`);
    await p.screenshot({ path: `gd-list-${dev}.png` });
    await row.click();
    // משימה מגוגל (קטגוריית משימות): החלון הקטן (TaskSheet), בלי לצאת מהיומן
    await p.waitForSelector('.modal .tsheet');
    const m = p.locator('.modal');
    const link = m.locator('[data-testid=tsheet-desc] a');
    check(await link.getAttribute('href') === 'https://example.com/offer-123' && await link.getAttribute('target') === '_blank', `${tag} חלון: קישור לחיץ בתיאור (בכרטיסייה חדשה)`);
    check((await m.getByTestId('tsheet-desc').textContent()).includes('לחזור עד חמישי'), `${tag} חלון: כל התיאור`);
    check((await m.getByTestId('tsheet-creator').textContent()).trim() === '✍️ נוצר ע״י גל', `${tag} חלון: "נוצר ע״י גל" (לפי מייל גוגל)`);
    const mt = await m.innerText();
    check(mt.includes('🔁 כל שבוע') && !mt.includes('מופעים') && !mt.includes('@'), `${tag} חלון: הכלל של החזרה ("🔁 כל שבוע"), בלי מספר מופעים ובלי מייל`);
    check(await m.getByRole('link', { name: 'פתח בגוגל ↗' }).getAttribute('href') === 'https://www.google.com/calendar/event?eid=demo', `${tag} חלון: "פתח בגוגל ↗"`);
    await p.screenshot({ path: `gd-sheet-${dev}.png` });
    // פגישה מגוגל (לא משימה): עדיין החלון המלא של היומן
    await p.keyboard.press('Escape'); await p.waitForTimeout(200);
    await p.locator('.sch-card', { hasText: 'פגישה מגוגל עם ספק' }).first().click();
    const full = await p.locator('.gc-esheet').waitFor({ timeout: 3000 }).then(() => true, () => false);
    check(full && (await p.locator('.gc-esheet .gc-ev-desc a').getAttribute('href')) === 'https://example.com/m' && (await p.locator('.modal .tsheet').count()) === 0, `${tag} פגישה מגוגל: החלון המלא (gc-esheet), לא החלון הקטן`);
    await p.keyboard.press('Escape');
    check(!errs.length, `${tag} בלי שגיאות בדף ${errs.join(' | ')}`);
    await ctx.close();
  }
  await br.close();
  console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})();
