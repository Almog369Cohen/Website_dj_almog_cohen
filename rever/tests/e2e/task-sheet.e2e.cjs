// הרצה: scripts/build-demo.sh /demo/rever, מגישים את out-demo ב-:4555 תחת /demo/rever, ואז node tests/e2e/task-sheet.e2e.cjs
// יומן: לחיצה על משימה פותחת חלון במקום (לא עוברת דף); סימון "בוצע" רק בחלון, נשמר אחרי רענון; משימה מגוגל מסומנת רק במערכת; פגישה = חלון פרטים
process.env.TZ = 'Asia/Jerusalem'; // "היום" / "מחר" כמו בדף (timezoneId), גם סביב חצות כשהמכונה ב-UTC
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
      db.tasks.push({ id: 'tk_e2e', title: 'לשלוח לזוג את הלו״ז הסופי', status: 'open', due: D, lead_id: 'l3', created_at: new Date().toISOString() });
      db.calendar_items.push({ id: 'g_e2e', kind: 'meeting', title: 'להזמין תאורה', start: at('10:00'), ends_at: at('11:00'), cat: 'tasks', source: 'google', gcal_id: 'gx1' });
      db.calendar_items.push({ id: 'm_e2e', kind: 'meeting', title: 'פגישת היכרות עם זוג', start: at('13:00'), ends_at: at('14:00'), cat: 'meeting', location: 'המשרד', lead_id: 'l3' });
      localStorage.setItem(LS, JSON.stringify(db));
      localStorage.setItem('rever-cal-view', 'list');
    }, { LS, D });
    await p.goto(B + '/calendar'); await p.waitForSelector('.cal-aday');
    const tag = `[${dev}]`;
    const mob = dev === '390';
    const url0 = p.url();
    const card = (t) => p.locator('.sch-card', { hasText: t }).first();
    // מה שבוצע מתקפל ל"N בוצעו ▾" (כשיש 2+ ביום): פותחים
    const openDone = async () => { const b = p.locator('.sch-done-btn').first(); if ((await b.count()) && (await b.getAttribute('aria-expanded')) !== 'true') await b.click(); };
    // משימת צוות: לחיצה = חלון המשימה (עריכה במקום), בלי ניווט
    await card('לשלוח לזוג את הלו״ז הסופי').scrollIntoViewIfNeeded();
    await card('לשלוח לזוג את הלו״ז הסופי').click();
    await p.waitForSelector('.modal');
    check(p.url() === url0, `${tag} משימה: לחיצה פותחת חלון ולא עוברת דף`);
    const m = p.locator('.modal');
    check(await m.locator('input[required]').inputValue() === 'לשלוח לזוג את הלו״ז הסופי' && await m.getByRole('button', { name: '✓ הושלם' }).isVisible() && await m.getByRole('link', { name: 'לכרטיס האירוע ←' }).isVisible(), `${tag} משימה: כותרת לעריכה, "✓ הושלם" וקישור לכרטיס`);
    await p.screenshot({ path: `ts-task-${dev}.png` });
    await m.getByRole('button', { name: '✓ הושלם' }).click(); await p.waitForTimeout(400);
    await p.reload(); await p.waitForSelector('.cal-aday');
    check((await card('לשלוח לזוג את הלו״ז הסופי').getAttribute('class')).includes('st-done'), `${tag} אחרי רענון: המשימה מסומנת (שקופה ומחוקה)`);
    // משימה מגוגל: החלון הקטן (TaskSheet), "✓ הושלם" נשמר רק במערכת, בלי עריכה
    await card('להזמין תאורה').scrollIntoViewIfNeeded(); await card('להזמין תאורה').click(); await p.waitForSelector('.modal .tsheet');
    const gm = p.locator('.modal');
    const gt = await gm.innerText();
    check(gt.includes('נשמר רק במערכת') && (await gm.getByRole('button', { name: '✏️ עריכה' }).count()) === 0 && (await gm.getByRole('button', { name: '✓ הושלם' }).count()) === 1 && (await p.locator('.gc-esheet').count()) === 0, `${tag} מגוגל: חלון קטן, "✓ הושלם" נשמר רק במערכת, בלי עריכה`);
    await p.screenshot({ path: `ts-google-${dev}.png` });
    await gm.getByRole('button', { name: '✓ הושלם' }).click(); await p.waitForTimeout(400);
    await p.reload(); await p.waitForSelector('.cal-aday'); await openDone();
    check((await card('להזמין תאורה').getAttribute('class')).includes('st-done'), `${tag} מגוגל: מסומן אחרי רענון`);
    await card('להזמין תאורה').click(); await p.waitForSelector('.modal .tsheet');
    check((await p.locator('.modal').getByRole('button', { name: '↺ להחזיר לפתוח' }).count()) === 1, `${tag} מגוגל: "↺ להחזיר לפתוח" בחלון`);
    await p.keyboard.press('Escape');
    // פגישה: חלון פרטים + עריכה
    await card('פגישת היכרות עם זוג').scrollIntoViewIfNeeded(); await card('פגישת היכרות עם זוג').click(); await p.waitForSelector('.gc-esheet');
    const mtxt = await p.locator('.gc-esheet').innerText();
    check(p.url().includes('/calendar') && mtxt.includes('המשרד') && mtxt.includes('13:00–14:00') && !mtxt.includes('משימה ביומן') && await p.locator('.gc-esheet a[href*="?id=l3"]').count() === 1, `${tag} פגישה: חלון פרטים (שעות, מקום, קישור לזוג)`);
    await p.locator('.gc-esheet').getByRole('button', { name: '✏️ עריכה' }).click();
    check(await p.locator('.modal input[type=datetime-local]').count() === 1, `${tag} פגישה: "עריכה" פותח את טופס העריכה`);
    await p.keyboard.press('Escape');
    if (dev === '1280') await p.screenshot({ path: `ts-list-${dev}.png` });
    // יום: בלי תיבות סימון בבלוקים (מפרט: סימון רק בחלון)
    const pick = async (name) => { if (mob && !(await p.locator('.gc-drawer').count())) await p.locator('.gc-menu-btn').click(); await p.getByRole('tab', { name, exact: true }).click(); };
    await pick('יום');
    check(await p.locator('.gc-main input[type=checkbox], .gc-main [role=checkbox]').count() === 0, `${tag} יום: אין תיבות סימון`);
    await p.screenshot({ path: `ts-day-${dev}.png` });
    // "הצג משימות שבוצעו" כבוי = מה שבוצע נעלם
    await pick('לו״ז'); await p.waitForSelector('.cal-aday');
    if (mob) await p.locator('.gc-menu-btn').click();
    await p.getByLabel('הצג משימות שבוצעו').uncheck(); await p.waitForTimeout(200);
    if (mob) await p.locator('.gc-drawer [aria-label=סגירה]').click();
    check(await p.locator('.sch-card', { hasText: 'לשלוח לזוג את הלו״ז הסופי' }).count() === 0, `${tag} "הצג משימות שבוצעו" כבוי: מה שבוצע לא מוצג`);
    if (mob) await p.locator('.gc-menu-btn').click();
    await p.getByLabel('הצג משימות שבוצעו').check();
    check(errs.length === 0, `${tag} בלי שגיאות JS ${errs.join('|')}`);
    await ctx.close();
  }
  await br.close(); console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.log(out.join('\n')); console.error(e); process.exit(1); });
