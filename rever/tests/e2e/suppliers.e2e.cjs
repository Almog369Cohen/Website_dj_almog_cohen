// הרצה: scripts/build-demo.sh /demo/rever && node <serve out-demo on :4555 under /demo/rever> && OUT=<dir> node tests/e2e/suppliers.e2e.cjs
// ספקים בדף הזוג: מנהל בוחר תצוגה בכרטיס האירוע (קישור ללקוח), ו-4 התצוגות בדף הזוג ב-390 וב-1280 + חלונית פרטים.
// בדמו (נתונים סינתטיים): האירוע של שירן ועומר. הספק "תאורה והגברה" מוסתר מהזוג ולא אמור להופיע באף תצוגה.
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const OUT = process.env.OUT || '/tmp';
const K = 'demo-shiran-omer-xxxxxxxxxxxxxxx';
const LAYOUTS = [['cards', 'כרטיסים'], ['list', 'רשימה'], ['timeline', 'ציר זמן'], ['domains', 'לפי תחומים']];
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);

(async () => {
  const br = await chromium.launch();
  for (const [dev, vp] of [['390', { width: 390, height: 844 }], ['1280', { width: 1280, height: 900 }]]) {
    const ctx = await br.newContext({ viewport: vp, deviceScaleFactor: 2, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: dev === '390', hasTouch: dev === '390' });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    const tag = `[${dev}]`;
    // מנהל (גל) נכנס, פותח את האירוע ← קישור ללקוח
    await p.goto(B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    // מאז שדף הלקוח כבוי כברירת מחדל: מדליקים את חלק הספקים (ולו"ז) באירוע של הדמו
    await p.evaluate(() => {
      const K = 'rever-crm-demo-v13', db = JSON.parse(localStorage.getItem(K));
      const pl = db.event_plans.find((x) => x.id === 'l3');
      pl.portal_sections = JSON.stringify({ ...JSON.parse(pl.portal_sections || '{}'), suppliers: true, timeline: true });
      localStorage.setItem(K, JSON.stringify(db));
    });
    const staff = p; // הכניסה של העובד בדמו נשמרת בלשונית (sessionStorage)
    const couple = await ctx.newPage(); couple.on('pageerror', (e) => errs.push(e.message));
    let logged = false;
    for (const [id, label] of LAYOUTS) {
      await staff.goto(B + '/events/view?id=l3#portal');
      // בחירת התצוגה: בתוך חלק "ספקים" של "מה הלקוח רואה" (נפתח בקליק)
      const supSec = staff.locator('[data-board=client-control] [data-sec=suppliers]');
      await supSec.waitFor();
      if ((await supSec.getAttribute('data-open')) === null) await supSec.locator('.bsec-tog').click();
      await staff.waitForSelector('.slp');
      await staff.locator('.slp-opt', { hasText: label }).click();
      await staff.waitForTimeout(400);
      check(await staff.locator('.slp-opt.on', { hasText: label }).count() === 1, `${tag} המנהל בחר "${label}"`);
      if (id === 'cards' && dev === '1280') {
        await staff.locator('.slp-wrap').scrollIntoViewIfNeeded();
        await staff.locator('.slp-wrap').screenshot({ path: `${OUT}/picker-${dev}.png` });
      }
      // הזוג
      await couple.goto(`${B}/e?k=${K}`);
      if (!logged) {
        await couple.locator('input[autocomplete=one-time-code]').fill('482913');
        await couple.locator('.p-btn').click();
        logged = true;
      }
      const sec = couple.locator(`section[data-layout=${id}]`);
      await sec.waitFor({ timeout: 8000 });
      const text = await sec.innerText();
      check(!text.includes('תאורה והגברה'), `${tag} ${label}: ספק מוסתר לא מופיע`);
      check(['אולם הגן', 'סטודיו לדוגמה', "די ג'יי לדוגמה", 'מירב איפור ושיער'].every((n) => text.includes(n)), `${tag} ${label}: כל הספקים הגלויים מופיעים`);
      check(!/050-|cost|עלות/.test(text), `${tag} ${label}: בלי טלפון / עלות`);
      if (id === 'timeline') {
        const order = await sec.locator('.sv-tl time').allInnerTexts();
        check(JSON.stringify(order) === JSON.stringify(['15:30', '17:00', '18:00']), `${tag} ציר זמן בסדר: ${order.join(' ')}`);
        check(text.includes('בלי שעה'), `${tag} ציר זמן: "בלי שעה" בסוף`);
      }
      if (id === 'domains') check(/1 מתוך 1 סגורים/.test(text) && /0 מתוך 1 סגורים/.test(text), `${tag} תחומים: X מתוך Y סגורים`);
      if (id === 'cards') check(await sec.locator('.sv-chip.ok').count() === 3 && await sec.locator('.sv-chip.wait').count() === 3, `${tag} כרטיסים: 3 "סגור", 3 "בבחירה" (כולל ספקים מוצעים מהקטלוג)`);
      const noScroll = await couple.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
      check(noScroll, `${tag} ${label}: בלי גלילה לרוחב`);
      await sec.scrollIntoViewIfNeeded();
      await sec.screenshot({ path: `${OUT}/${id}-${dev}.png` });
      if (id === 'list' || (id === 'cards' && dev === '390')) {
        await sec.locator(id === 'list' ? '.sv-row' : '.sv-card', { hasText: 'מירב איפור ושיער' }).click();
        const sheet = couple.locator('.sv-sheet');
        await sheet.waitFor();
        await couple.waitForTimeout(300);
        const st = await sheet.innerText();
        check(st.includes('מה כולל') && st.includes('₪3,200') && !st.includes('050-'), `${tag} ${label}: חלונית עם מה כולל + מחיר (שהוזן), בלי טלפון`);
        await couple.screenshot({ path: `${OUT}/${id}-sheet-${dev}.png` });
        await couple.keyboard.press('Escape');
        check(await couple.locator('.sv-sheet').count() === 0, `${tag} Escape סוגר את החלונית`);
      }
    }
    check(errs.length === 0, `${tag} בלי שגיאות JS ${errs.join(' | ')}`);
    await ctx.close();
  }
  await br.close();
  console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
