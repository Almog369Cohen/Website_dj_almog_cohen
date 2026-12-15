// הרצה: scripts/build-demo.sh /demo/rever && node <serve out-demo on :4555 under /demo/rever> && node tests/e2e/meeting-link.e2e.cjs
// כרטיס ליד: "📅 פגישה: …" לפגישה הבאה, "הפגישה עברה: בוצעה / לא הגיעו?" (לחיצה + ביטול), והצעת קישור לפי שם (גם בחלון האירוע ביומן). 390 ו-1280
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
(async () => {
  const br = await chromium.launch();
  for (const [dev, vp] of [['1280', { width: 1280, height: 860 }], ['390', { width: 390, height: 844 }]]) {
    const tag = `[${dev}]`;
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: dev === '390', hasTouch: dev === '390' });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(B + '/'); await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    const ids = await p.evaluate((LS) => {
      const db = JSON.parse(localStorage.getItem(LS));
      const open = db.leads.filter((l) => !['won', 'lost'].includes(l.status));
      const [a, b] = open;
      const h = (n) => new Date(Date.now() + n * 3600e3).toISOString();
      a.handling_status = 'נקבעה פגישה'; a.status = 'meeting';
      db.calendar_items.push({ id: 'pm1', kind: 'meeting', title: 'פגישה שעברה', start: h(-5), ends_at: h(-4), cat: 'meeting', lead_id: a.id, source: 'system' });
      db.calendar_items.push({ id: 'nm1', kind: 'meeting', title: 'פגישה הבאה', start: h(30), ends_at: h(31), cat: 'meeting', lead_id: b.id, source: 'system' });
      db.calendar_items.push({ id: 'sg1', kind: 'meeting', title: `פגישת היכרות - ${b.name}`, start: h(50), ends_at: h(51), cat: 'meeting', source: 'google', gcal_id: 'gsg1' });
      localStorage.setItem(LS, JSON.stringify(db));
      return { a: a.id, an: a.name, b: b.id, bn: b.name };
    }, LS);
    // פגישה שעברה
    await p.goto(B + '/leads/view?id=' + ids.a); await p.waitForSelector('.lead-hero');
    check(await p.getByTestId('meeting-passed').isVisible(), `${tag} "${ids.an}": "הפגישה עברה: בוצעה / לא הגיעו?"`);
    await p.getByTestId('meeting-passed').getByRole('button', { name: '✓ בוצעה' }).click(); await p.waitForTimeout(300);
    const h1 = await p.evaluate(({ LS, id }) => JSON.parse(localStorage.getItem(LS)).leads.find((l) => l.id === id).handling_status, { LS, id: ids.a });
    check(h1 === 'בוצעה פגישה' && !(await p.getByTestId('meeting-passed').count()), `${tag} "✓ בוצעה" → מצב טיפול "${h1}", ההצעה נעלמת`);
    await p.locator('.toast-undo').click(); await p.waitForTimeout(300);
    const h2 = await p.evaluate(({ LS, id }) => JSON.parse(localStorage.getItem(LS)).leads.find((l) => l.id === id).handling_status, { LS, id: ids.a });
    check(h2 === 'נקבעה פגישה', `${tag} ביטול: חזר ל-"${h2}"`);
    // פגישה הבאה + הצעת קישור
    await p.goto(B + '/leads/view?id=' + ids.b); await p.waitForSelector('.lead-hero');
    check(/📅 פגישה: (מחר|יום)/.test(await p.getByTestId('next-meeting').innerText()), `${tag} "${ids.bn}": ${await p.getByTestId('next-meeting').innerText()}`);
    // כתיבה ליומן Google כבויה (ברירת המחדל): "📅 לקבוע פגישה" פותח את החלון הרגיל (רק במערכת), לא את הכתיבה לגוגל
    check(await p.getByTestId('schedule-meeting-btn').count() === 0 && await p.getByTestId('schedule-meeting').count() === 0 && await p.getByText('ביומן Google').count() === 0, `${tag} כתיבה ליומן כבויה: אין כפתור / טופס של כתיבה ליומן Google בכרטיס`);
    const sg = p.getByTestId('link-suggest');
    check(await sg.count() === 1 && (await sg.innerText()).includes('פגישת היכרות'), `${tag} הצעת קישור לפי שם: "${(await sg.first().innerText()).trim()}"`);
    await sg.click(); await p.waitForTimeout(300);
    const linked = await p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).calendar_items.find((c) => c.id === 'sg1').lead_id, LS);
    check(linked === ids.b && !(await p.getByTestId('link-suggest').count()), `${tag} לחיצה מקשרת (lead_id = ${linked}), ההצעה נעלמת`);
    await p.locator('.toast-undo').click(); await p.waitForTimeout(300);
    // בחלון האירוע ביומן
    await p.evaluate(() => localStorage.setItem('rever-cal-view', 'list'));
    await p.goto(B + '/calendar'); await p.waitForSelector('.cal-aday');
    await p.locator('.sch-card', { hasText: 'פגישת היכרות' }).first().click(); await p.waitForSelector('.gc-esheet');
    const esg = p.locator('.gc-esheet').getByTestId('link-suggest');
    check(await esg.count() === 1 && (await esg.innerText()).includes(ids.bn), `${tag} חלון האירוע: "${(await esg.first().innerText()).trim()}"`);
    check(await p.getByTestId('gcal-edit').count() === 0 && await p.locator('.gc-esheet').getByText('עריכה ביומן Google').count() === 0 && await p.locator('.gc-esheet .gc-gnote').isVisible(), `${tag} כתיבה ליומן כבויה: פגישה מגוגל בלי "עריכה ביומן Google", עם "העריכה … נעשית ביומן גוגל"`);
    check(errs.length === 0, `${tag} בלי שגיאות JS ${errs.join('|')}`);
    await ctx.close();
  }
  await br.close(); console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.log(out.join('\n')); console.error(e); process.exit(1); });
