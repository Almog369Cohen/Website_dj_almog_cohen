// ב5 + ב7 + ב8 + ארכיון משימות. 1366×657, 1093×560, 390. נתונים סינתטיים.
// הרצה: scripts/build-demo.sh /demo/rever, מגישים את out-demo תחת /demo/rever, ואז E2E_BASE=http://localhost:<port>/demo/rever node tests/e2e/cal-star.e2e.cjs
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const bad = [];
const check = (c, m) => (console.log((c ? '✓ ' : '✗ ') + m), c || bad.push(m));
const pad = (n) => String(n).padStart(2, '0');
const t = new Date(); t.setDate(t.getDate() + 1);
const D = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
const lsDb = (p) => p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)), LS);

(async () => {
  const br = await chromium.launch();
  for (const [dev, vp] of [['1366', { width: 1366, height: 657 }], ['1093', { width: 1093, height: 560 }], ['390', { width: 390, height: 844 }]]) {
    const mob = dev === '390';
    const tag = `[${dev}]`;
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', ...(mob ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    await p.evaluate(({ LS, D }) => {
      const db = JSON.parse(localStorage.getItem(LS));
      const at = (hm) => new Date(`${D}T${hm}:00`).toISOString();
      const now = Date.now(), DAY = 864e5;
      // ב5: פריט מהיומן הכללי של רבר (גוגל) שהפך למשימת צוות
      db.calendar_items.push({ id: 'cs_g1', kind: 'meeting', title: 'פולואפ: זוג מהיומן', start: at('10:00'), ends_at: at('10:30'), cat: 'tasks', source: 'google', gcal_id: 'gcs1' });
      db.tasks.push({ id: 'cs_t1', title: 'פולואפ: זוג מהיומן', status: 'open', due: D, cal_item_id: 'cs_g1', created_at: new Date().toISOString() });
      db.tasks.push({ id: 'cs_t2', title: 'משימה רגילה לבדיקה', status: 'open', due: D, created_at: new Date().toISOString() });
      db.tasks.push({ id: 'cs_done', title: 'משימה שהושלמה לארכיון', status: 'done', done_at: new Date().toISOString(), due: D, created_at: new Date().toISOString() });
      // ב8: ליד בטיפול (בלי חוק) וליד "לא זמין" (חוק)
      const base = { phone: '050-1234567', event_type: 'חתונה', source: 'בדיקה', status: 'talk', created_at: new Date(now - 40 * DAY).toISOString(), last_contact: new Date(now - 2 * DAY).toISOString() };
      db.leads.push({ ...base, id: 'cs_plain', name: 'זוג ידני לבדיקה', handling_status: 'בטיפול' });
      db.leads.push({ ...base, id: 'cs_auto', name: 'זוג אוטומטי לבדיקה', handling_status: 'לא זמין', phone: '052-7654321' });
      localStorage.setItem(LS, JSON.stringify(db));
      localStorage.setItem('rever-cal-view', 'list');
      localStorage.removeItem('rever-tasks-archive');
    }, { LS, D });

    // ── ב5: יומן ──
    await p.goto(B + '/calendar'); await p.waitForSelector('.cal-aday');
    const url0 = p.url();
    const card = p.locator('.sch-card', { hasText: 'זוג מהיומן' }).first();
    check(await p.locator('.sch-card', { hasText: 'זוג מהיומן' }).count() === 1, `${tag} ב5: משימה מגוגל מוצגת פעם אחת`);
    await card.scrollIntoViewIfNeeded(); await card.click(); await p.waitForSelector('.modal');
    const m = p.locator('.modal');
    check(p.url() === url0 && (await m.locator('input[required]').inputValue()) === 'פולואפ: זוג מהיומן' && await m.getByRole('button', { name: '✓ הושלם' }).isVisible() && (await p.locator('.gc-esheet').count()) === 0, `${tag} ב5: לחיצה פותחת את המשימה עצמה (לא תיק / פרטי אירוע)`);
    await p.keyboard.press('Escape'); await p.waitForTimeout(150);
    // ✓ ישר מהלו״ז
    const tick = p.locator('.sch-row', { hasText: 'משימה רגילה לבדיקה' }).locator('.sch-tick');
    check(await tick.isVisible(), `${tag} ב5: כפתור ✓ ליד משימה בלו״ז`);
    const box = await tick.boundingBox();
    check(box && box.width >= 40 && box.height >= 40, `${tag} ב5: ✓ בגודל מגע (${box && Math.round(box.width)}×${box && Math.round(box.height)})`);
    await tick.click(); await p.waitForTimeout(400);
    check((await lsDb(p)).tasks.find((x) => x.id === 'cs_t2').status === 'done' && p.url() === url0 && (await p.locator('.modal').count()) === 0, `${tag} ב5: ✓ בלו״ז מסמן "הושלם" בלי חלון ובלי לצאת`);
    const gtick = p.locator('.sch-row', { hasText: 'זוג מהיומן' }).locator('.sch-tick');
    await gtick.click(); await p.waitForTimeout(400);
    check((await lsDb(p)).tasks.find((x) => x.id === 'cs_t1').status === 'done', `${tag} ב5: ✓ על פריט מגוגל מסמן את משימת הצוות`);
    if (mob) { const ow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); check(ow <= 1, `${tag} יומן: בלי גלילה לרוחב (${ow})`); }

    // ── ב8 + ב7: כרטיס ליד ──
    await p.goto(B + '/leads/view?id=cs_plain'); await p.waitForSelector('.lead-hero');
    const rule = await p.locator('.lead-hero [data-testid=imp-rule]').innerText();
    check(rule.includes('פולואפ') && rule.includes('לא זמין') && rule.includes('ידנית'), `${tag} ב8: הסבר החוק על המסך`);
    check(await p.locator('.lead-hero .imp-tag').count() === 0, `${tag} ב8: "בטיפול" לא חשוב אוטומטית`);
    await p.locator('.lead-hero [data-testid=star-toggle]').click(); await p.waitForTimeout(300);
    check((await p.locator('.lead-hero .imp-tag').innerText()).includes('ידני'), `${tag} ב8: סימון ידני → "⭐ חשוב · ידני"`);
    await p.reload(); await p.waitForSelector('.lead-hero');
    check(await p.locator('.lead-hero .imp-tag').count() === 1 && (await p.locator('.lead-hero [data-testid=star-toggle]').getAttribute('aria-pressed')) === 'true', `${tag} ב8: נשמר אחרי רענון`);
    // ב7: 📞 + 💬
    const tel = await p.locator('.lead-hero [data-testid=lead-contact] a[href^="tel:"]').getAttribute('href');
    check(tel === 'tel:0501234567', `${tag} ב7: 📞 ${tel}`);
    await p.locator('.lead-hero [data-testid=lead-contact] button.wa').click(); await p.waitForSelector('[data-testid=wa-compose]');
    const msg = 'היי! בדיקה & סימנים ?=#';
    await p.locator('[data-testid=wa-compose] textarea').fill(msg);
    const href = await p.locator('[data-testid=wa-send]').getAttribute('href');
    check(href === 'https://wa.me/972501234567?text=' + encodeURIComponent(msg), `${tag} ב7: "שלח" → ${href}`);
    const acts0 = (await lsDb(p)).activities.filter((a) => a.lead_id === 'cs_plain' && a.kind === 'message').length;
    await p.locator('.modal').getByRole('button', { name: 'ביטול' }).click();
    check(await p.locator('[data-testid=wa-compose]').count() === 0 && (await lsDb(p)).activities.filter((a) => a.lead_id === 'cs_plain' && a.kind === 'message').length === acts0, `${tag} ב7: ביטול = לא נשלח ולא נרשם כלום`);
    // ⭐ אוטומטי → הורדה ידנית
    await p.goto(B + '/leads/view?id=cs_auto'); await p.waitForSelector('.lead-hero');
    check(await p.locator('.lead-hero .imp-tag').count() === 1, `${tag} ב8: "לא זמין" חשוב אוטומטית`);
    await p.locator('.lead-hero [data-testid=star-toggle]').click(); await p.waitForTimeout(300);
    check(await p.locator('.lead-hero .imp-tag').count() === 0, `${tag} ב8: הורדה ידנית גוברת על החוק`);
    if (mob) { const ow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); check(ow <= 1, `${tag} כרטיס ליד: בלי גלילה לרוחב (${ow})`); }

    // ── ב7: רשימת הלידים (שורה / כרטיס) ──
    await p.goto(B + '/leads'); await p.waitForSelector('.lg-count', { state: 'attached' });
    await p.locator('input.search').first().fill('זוג ידני'); await p.waitForTimeout(400);
    const row = mob ? p.locator('.lead-card', { hasText: 'זוג ידני לבדיקה' }).first() : p.locator('.lg-tr', { hasText: 'זוג ידני לבדיקה' }).first();
    check(await row.locator('a[href^="tel:"]').count() >= 1, `${tag} ב7: 📞 בשורת הליד`);
    const url1 = p.url();
    await row.getByRole('button', { name: /^וואטסאפ:/ }).click(); await p.waitForSelector('[data-testid=wa-compose]');
    check(p.url() === url1 && (await p.locator('[data-testid=wa-compose] textarea').inputValue()).startsWith('היי זוג'), `${tag} ב7: 💬 בשורה פותח חלון כתיבה (בלי לעבור דף)`);
    await p.keyboard.press('Escape'); await p.waitForTimeout(150);
    check(p.url() === url1, `${tag} ב7: סגירת החלון לא פותחת את הליד`);
    // ⭐ ידני גם ברשימה
    check((await row.innerText()).includes('⭐'), `${tag} ב8: ⭐ ידני ברשימה`);

    // ── ארכיון משימות ──
    await p.goto(B + '/tasks'); await p.waitForSelector('.tb-views');
    await p.getByRole('tab', { name: /לפי שלב/ }).click(); await p.waitForSelector('.tb-cols.kanban');
    const arch = p.locator('[data-testid=tasks-archive]');
    check((await arch.getAttribute('aria-pressed')) === 'true', `${tag} ארכיון: ברירת מחדל מוצג (${(await arch.innerText()).trim()})`);
    const doneCard = p.locator('.tb-card[data-task="cs_done"]');
    check(await doneCard.count() === 1 && (await doneCard.locator('.tb-title').evaluate((e) => getComputedStyle(e).textDecorationLine)) === 'line-through', `${tag} ארכיון: מה שהושלם מחוק`);
    await arch.click(); await p.waitForTimeout(200);
    check(await doneCard.count() === 0 && (await arch.getAttribute('aria-pressed')) === 'false', `${tag} ארכיון: כבוי → מה שהושלם מוסתר`);
    await p.getByRole('tab', { name: /לפי זמן/ }).click(); await p.waitForSelector('.tb-list');
    check(await p.locator('.tb-row[data-task="cs_done"]').count() === 0 && await p.locator('[data-bucket=archive]').count() === 0, `${tag} ארכיון כבוי: גם ברשימה`);
    await p.reload(); await p.waitForSelector('.tb-views');
    check((await p.locator('[data-testid=tasks-archive]').getAttribute('aria-pressed')) === 'false', `${tag} ארכיון: הבחירה נשמרת אחרי רענון`);
    await p.locator('[data-testid=tasks-archive]').click();
    await p.locator('[data-bucket=archive] summary').click();
    check(await p.locator('[data-bucket=archive] .tb-row[data-task="cs_done"]').count() === 1, `${tag} ארכיון פתוח: המשימה עדיין קיימת (לא נמחקה)`);
    check((await lsDb(p)).tasks.some((x) => x.id === 'cs_done'), `${tag} ארכיון: שום משימה לא נמחקה`);
    const ow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check(ow <= 1, `${tag} משימות: בלי גלילה לרוחב (${ow})`);
    if (process.env.OUT) await p.screenshot({ path: `${process.env.OUT}/cal-star-${dev}.png` });
    check(!errs.length, `${tag} בלי שגיאות JS ${errs.join(' | ')}`);
    await ctx.close();
  }
  await br.close();
  if (bad.length) { console.log(`✗ ${bad.length} נכשלו`); process.exit(1); }
  console.log('כל הבדיקות עברו');
})();
