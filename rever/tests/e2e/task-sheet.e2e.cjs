// הרצה: scripts/build-demo.sh /demo/rever, מגישים את out-demo ב-:4555 תחת /demo/rever, ואז node tests/e2e/task-sheet.e2e.cjs
// יומן: לחיצה על משימה פותחת חלון במקום (לא עוברת דף); "✓ הושלם" מהרשימה נשמר אחרי רענון; פריט ⓖ מסומן מקומית; פגישה = חלון פרטים
process.env.TZ = 'Asia/Jerusalem'; // "היום" / "מחר" כמו בדף (timezoneId), גם סביב חצות כשהמכונה ב-UTC
const { chromium } = require('playwright');
const B = 'http://localhost:4555/demo/rever';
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
    await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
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
    const url0 = p.url();
    // משימה: לחיצה = חלון, בלי ניווט
    const row = p.locator('.cal-ag', { hasText: 'לשלוח לזוג את הלו״ז הסופי' });
    await row.scrollIntoViewIfNeeded();
    await row.locator('b').click();
    await p.waitForSelector('.modal');
    check(p.url() === url0, `${tag} משימה: לחיצה פותחת חלון ולא עוברת דף`);
    const m = p.locator('.modal');
    check(await m.locator('input[required]').inputValue() === 'לשלוח לזוג את הלו״ז הסופי' && await m.getByRole('button', { name: '✓ הושלם' }).isVisible() && await m.getByRole('link', { name: 'לכרטיס האירוע ←' }).isVisible(), `${tag} חלון המשימה: כותרת לעריכה, "✓ הושלם" בולט, קישור משני לכרטיס`);
    await p.screenshot({ path: `ts-task-${dev}.png` });
    await m.getByRole('button', { name: 'סגירה' }).click();
    // סימון מהרשימה בלי לפתוח
    const chk = row.locator('input.cal-chk');
    await chk.click(); await p.waitForTimeout(400);
    check(await p.locator('.modal').count() === 0, `${tag} סימון מהרשימה לא פותח חלון`);
    await p.reload(); await p.waitForSelector('.cal-aday');
    const row2 = p.locator('.cal-ag', { hasText: 'לשלוח לזוג את הלו״ז הסופי' });
    check(await row2.locator('input.cal-chk').isChecked() && (await row2.getAttribute('class')).includes('st-done'), `${tag} אחרי רענון: מסומן ומחוק`);
    // פריט ⓖ: הסימון מקומי
    const g = p.locator('.cal-ag', { hasText: 'להזמין תאורה' });
    await g.scrollIntoViewIfNeeded(); await g.locator('b').click(); await p.waitForSelector('.modal');
    check((await p.locator('.modal').innerText()).includes('הסימון נשמר רק במערכת') && await p.locator('.modal').getByRole('button', { name: '✏️ עריכה' }).count() === 0, `${tag} ⓖ: "הסימון נשמר רק במערכת", בלי עריכת כותרת / שעה`);
    await p.screenshot({ path: `ts-google-${dev}.png` });
    await p.locator('.modal').getByRole('button', { name: '✓ הושלם' }).click(); await p.waitForTimeout(400);
    await p.reload(); await p.waitForSelector('.cal-aday');
    check(await p.locator('.cal-ag', { hasText: 'להזמין תאורה' }).locator('input.cal-chk').isChecked(), `${tag} ⓖ: מסומן אחרי רענון`);
    // פגישה: חלון פרטים + עריכה
    const mt = p.locator('.cal-ag', { hasText: 'פגישת היכרות עם זוג' });
    check(await mt.locator('input.cal-chk').count() === 0, `${tag} פגישה: בלי תיבת סימון`);
    await mt.scrollIntoViewIfNeeded(); await mt.locator('b').click(); await p.waitForSelector('.modal');
    const mtxt = await p.locator('.modal').innerText();
    check(p.url().includes('/calendar') && mtxt.includes('פרטי הפגישה') && mtxt.includes('המשרד') && await p.locator('.modal').getByRole('link', { name: /לכרטיס/ }).count() === 1, `${tag} פגישה: חלון פרטים (מקום, קישור לכרטיס), בלי ניווט`);
    await p.locator('.modal').getByRole('button', { name: '✏️ עריכה' }).click();
    check(await p.locator('.modal input[type=datetime-local]').count() === 1, `${tag} פגישה: "עריכה" פותח את טופס העריכה`);
    await p.keyboard.press('Escape');
    if (dev === '1280') await p.screenshot({ path: `ts-list-${dev}.png` });
    // יום: תיבת סימון בבלוק
    // בטלפון התצוגות בתפריט (כמו ☰ בגוגל)
    const pick = async (name) => { if (dev === '390' && !(await p.locator('.gc-sheet').count())) await p.locator('.gc-menu-btn').click(); await p.getByRole('tab', { name, exact: true }).click(); };
    await pick('יום'); await p.getByRole('button', { name: 'היום', exact: true }).click(); await p.getByRole('button', { name: 'הבא', exact: true }).click(); await p.waitForTimeout(300);
    const gchk = p.getByRole('checkbox', { name: 'הושלם: להזמין תאורה' });
    check(await gchk.getAttribute('aria-checked') === 'true', `${tag} יום: תיבת סימון בבלוק (ⓖ מסומן)`);
    await gchk.click(); await p.waitForTimeout(400);
    check(await p.getByRole('checkbox', { name: 'הושלם: להזמין תאורה' }).getAttribute('aria-checked') === 'false', `${tag} יום: ביטול סימון מהבלוק`);
    await p.screenshot({ path: `ts-day-${dev}.png` });
    // להציג מה שהושלם: כבוי = המשימה שבוצעה נעלמת
    await pick('לו״ז'); await p.waitForSelector('.cal-aday');
    if (dev === '390') await p.locator('.gc-menu-btn').click(); // בטלפון: בתפריט
    await p.getByLabel('להציג מה שהושלם').uncheck(); await p.waitForTimeout(200);
    check(await p.locator('.cal-ag', { hasText: 'לשלוח לזוג את הלו״ז הסופי' }).count() === 0, `${tag} "להציג מה שהושלם" כבוי: מה שהושלם לא מוצג`);
    await p.getByLabel('להציג מה שהושלם').check();
    check(errs.length === 0, `${tag} בלי שגיאות JS ${errs.join('|')}`);
    await ctx.close();
  }
  await br.close(); console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.log(out.join('\n')); console.error(e); process.exit(1); });
