// הרצה: scripts/build-demo.sh /demo/rever, מגישים את out-demo ב-:4555 תחת /demo/rever, ואז node tests/e2e/event-suppliers.e2e.cjs after
// ספקי האירוע: 8 ספקים, כמה נכנסים במסך (1280 / 390). TAG=before|after. אחרי: פתיחה (אקורדיון) ועריכה שנשמרת
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const TAG = process.argv[2] || 'after';
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
const SUP = [['venue', 'אולם וקייטרינג', 'אולם הגן'], ['photo', 'צילום', 'סטודיו אור'], ['dj', 'DJ', 'די ג׳יי רון'], ['design', 'עיצוב ופרחים', 'פרחי בר'], ['video', 'וידאו', 'קליפים בע״מ'], ['makeup', 'איפור', 'מאיה מייקאפ'], ['band', 'להקה', 'להקת הגרוב'], ['other', 'הסעות', 'הסעות הצפון']];
(async () => {
  const br = await chromium.launch();
  for (const [dev, vp] of [['1280', { width: 1280, height: 860 }], ['390', { width: 390, height: 844 }]]) {
    const ctx = await br.newContext({ viewport: vp, deviceScaleFactor: 2, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: dev === '390', hasTouch: dev === '390' });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    await p.evaluate(({ LS, SUP }) => {
      const db = JSON.parse(localStorage.getItem(LS));
      const plan = db.event_plans.find((x) => x.id === 'l3');
      plan.suppliers = JSON.stringify(SUP.map(([category, role, name], i) => ({ id: 'sp' + i, category, role, name, phone: '050-00000' + (10 + i), confirmed: i % 3 !== 2, show_client: i % 2 === 0, client_price: i === 0 ? '₪320 למנה' : undefined, includes: i === 1 ? 'מגנטים + אלבום' : undefined, contract_url: i === 2 ? 'https://example.com/c.pdf' : undefined })));
      localStorage.setItem(LS, JSON.stringify(db));
      localStorage.setItem('rever-evs-view', 'cards'); // ברירת המחדל טבלה (ב20); כאן בודקים את הכרטיסים
    }, { LS, SUP });
    await p.goto(B + '/events/view?id=l3#suppliers'); await p.waitForSelector('.evs');
    const card = p.locator('.evs');
    await card.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await p.waitForTimeout(200);
    const rows = TAG === 'before' ? p.locator('.evs-card') : p.locator('.evs-row');
    const n = await rows.count();
    const vh = vp.height;
    const visible = await rows.evaluateAll((els, vh) => els.filter((e) => { const b = e.getBoundingClientRect(); return b.top >= 0 && b.bottom <= vh; }).length, vh);
    const h = Math.round((await card.boundingBox()).height);
    check(n === 8, `${dev} ${TAG}: 8 ספקים (${n})`);
    out.push(`  ${dev} ${TAG}: גובה הרשימה ${h}px · נכנסים במסך בלי גלילה: ${visible}/8`);
    await p.screenshot({ path: `sup-${TAG}-${dev}.png` });
    if (TAG === 'after') {
      if (dev === '1280') check(visible >= 8, `${dev}: כל 8 הספקים נכנסים במסך (${visible})`);
      else check(visible >= 5, `${dev}: לפחות 5 ספקים במסך בטלפון (${visible})`);
      // שורה: אייקון, שם, מחיר, צ'יפים
      const r0 = await rows.nth(0).innerText();
      check(r0.includes('אולם הגן') && r0.includes('₪320 למנה') && r0.includes('אישר') && r0.includes('הזוג רואה'), `${dev}: שורה = שם + מחיר + צ'יפים (${r0.replace(/\n/g, ' | ')})`);
      check(!(await rows.nth(1).innerText()).includes('הזוג רואה'), `${dev}: ספק שהזוג לא רואה: בלי הצ'יפ`);
      // פתיחה ועריכה
      await rows.nth(1).locator('.evs-head').click();
      const ed = p.locator('.evs-row.open');
      check(await ed.count() === 1, `${dev}: לחיצה פותחת עריכה מלאה (אקורדיון)`);
      await ed.locator('input[aria-label="טלפון"]').fill('052-7777777');
      await ed.locator('input[aria-label="טלפון"]').press('Tab');
      await ed.locator('.evs-l', { hasText: 'הזוג רואה' }).locator('.switch').click();
      await p.waitForTimeout(500);
      if (dev === '1280') await p.screenshot({ path: `sup-after-open-${dev}.png` });
      const saved = await p.evaluate((LS) => JSON.parse(JSON.parse(localStorage.getItem(LS)).event_plans.find((x) => x.id === 'l3').suppliers).find((s) => s.id === 'sp1'), LS);
      check(saved.phone === '052-7777777' && saved.show_client === true, `${dev}: העריכה נשמרה (טלפון ${saved.phone}, הזוג רואה ${saved.show_client})`);
      await p.reload(); await p.waitForSelector('.evs');
      check((await p.locator('.evs-row', { hasText: 'סטודיו אור' }).innerText()).includes('הזוג רואה'), `${dev}: אחרי רענון: הצ'יפ מעודכן`);
    }
    if (TAG === 'after') {
      // ב20: טבלה עם וואטסאפ לכל ספק עם טלפון (wa.me בלבד)
      await p.locator('.evs-mode button', { hasText: 'טבלה' }).click();
      const t = p.getByTestId('evs-table');
      await t.waitFor();
      const was = await t.getByTestId('evs-wa').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
      check(was.length === 8 && was.every((h) => /^https:\/\/wa\.me\/9725\d{8}$/.test(h)), `${dev}: טבלה: וואטסאפ לכל 8 הספקים (${was[0]})`);
      const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      check(over <= 1, `${dev}: טבלה בלי גלילה לרוחב (${over}px)`);
    }
    check(errs.length === 0, `${dev}: בלי שגיאות JS ${errs.join('|')}`);
    await ctx.close();
  }
  await br.close(); console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.log(out.join('\n')); console.error(e); process.exit(1); });
