// צוות + זוג מקצה לקצה, על הדמו המקומי (שני הקשרי דפדפן נפרדים):
// 1. גל (1111) פותח את כרטיס l3, מדליק את דף הזוג ואת החלקים לו״ז / משימות / ספקים, ומעתיק את ההודעה (קישור + קוד) מהדף.
// 2. הזוג פותח את הקישור בהקשר נפרד ומקיש קוד: רואה רק את החלקים הדלוקים (משימות הגאנט לקריאה בלבד, לו״ז, ספקים),
//    ולא רואה הערות פנימיות, כסף, טלפונים של ספקים או משימות צוות.
// 3. הצוות משנה שורת לו״ז → הזוג רואה אחרי רענון. 4. כיבוי "ספקים" → נעלם מהזוג.
// 5. קוד שגוי → שגיאה; כמה קודים שגויים → נעילה אם קיימת (בשרת: 5 ניסיונות → רבע שעה; בדמו אין מונה, ונבדקת האזהרה).
// 6. "🔗 לינקים לזוגות" מציג את אותו קישור ואותו קוד כמו הכרטיס, ואותה הודעה בהעתקה. ופריסה ב-1366×657, 1093×560, 820 ו-390.
// בדמו הנתונים בדפדפן (localStorage). בשרת האמיתי שני המכשירים קוראים מאותו מסד; כאן "השרת" = העתקת הנתונים מהצוות לזוג (sync).
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo under /demo/rever> && E2E_BASE=http://localhost:4555/demo/rever node tests/e2e/e2e-staff-couple.e2e.cjs
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const NEW_TITLE = 'קבלת פנים בגן (E2E)';

(async () => {
  const br = await chromium.launch();
  const bad = [];
  const check = (c, m, extra) => (console.log((c ? '✓ ' : '✗ ') + m + (c || extra === undefined ? '' : ' ' + JSON.stringify(extra))), c || bad.push(m));
  const info = (m) => console.log('ℹ ' + m);
  const ctxOpts = { locale: 'he-IL', timezoneId: 'Asia/Jerusalem' };
  // ניווט אחרי כניסה: אם ניווט פנימי של האפליקציה עוד רץ, goto מתבטל (ERR_ABORTED). מנסים שוב
  const go = async (pg, url) => {
    for (let i = 0; ; i++) {
      try {
        return await pg.goto(url);
      } catch (e) {
        if (i >= 3 || !/ERR_ABORTED|interrupted/.test(e.message)) throw e;
        await pg.waitForTimeout(500);
      }
    }
  };

  // ── הצוות ──
  const staffCtx = await br.newContext({ ...ctxOpts, viewport: { width: 1366, height: 768 } });
  await staffCtx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(B).origin });
  const s = await staffCtx.newPage();
  const errs = [];
  s.on('pageerror', (e) => errs.push('staff: ' + e.message));
  s.on('dialog', (d) => d.accept());
  await go(s, B + '/');
  await s.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); // מסך הפתיחה נבדק ב-onboarding.e2e
  await s.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await s.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await s.waitForTimeout(700);
  // נקודת פתיחה: הדף כבוי, שום חלק לא דלוק. שורת לו״ז אחת וספק אחד מסומנים "ללקוח"; שורת כסף אחת בלי "להראות ללקוח"
  const d = await s.evaluate((LS) => {
    const db = JSON.parse(localStorage.getItem(LS));
    const l = db.leads.find((x) => x.id === 'l3');
    const pl = db.event_plans.find((x) => x.id === 'l3');
    pl.portal_enabled = false;
    pl.portal_sections = '{}';
    const tl = JSON.parse(pl.timeline);
    const t = tl.find((x) => x.id === 't3');
    t.show_client = true;
    pl.timeline = JSON.stringify(tl);
    const sup = JSON.parse(pl.suppliers);
    const sp = sup.find((x) => x.id === 's2');
    sp.show_client = true;
    pl.suppliers = JSON.stringify(sup);
    const items = JSON.parse(l.money_items);
    items[3].show_client = false;
    l.money_items = JSON.stringify(items);
    localStorage.setItem(LS, JSON.stringify(db));
    return { t: t.title, s: sp.name, sPhone: sp.phone, hiddenMoney: items[3].service, internal: pl.internal_notes, code: pl.portal_code, token: pl.portal_token };
  }, LS);

  // 1. כרטיס האירוע → "קישור ללקוח": הפעלה + חלקים
  await go(s, B + '/events/view?id=l3#portal');
  await s.waitForSelector('[data-testid=client-control]');
  for (const f of await s.locator('.ev-main > details.fold[open]').evaluateAll((els) => els.map((e) => e.dataset.fold).filter((x) => x !== 'portal')))
    await s.locator(`.ev-main > details.fold[data-fold="${f}"] > summary`).click();
  const on = s.getByRole('button', { name: /הפעלת הדף והנפקת קוד/ });
  check(await on.isVisible(), '1. הדף כבוי: כפתור "הפעלת הדף והנפקת קוד"');
  await on.click();
  await s.waitForSelector('.codebox');
  const sw = (name) => s.locator(`label.switch:has(input[aria-label="${name}"])`).first();
  const isOn = (name) => s.locator(`input[aria-label="${name}"]`).first().isChecked();
  for (const n of ['הלקוח רואה: 🕒 לו״ז הערב', 'הלקוח רואה: ✅ המשימות שלנו', 'הלקוח רואה: 🤝 ספקים']) {
    await sw(n).click();
    await s.waitForTimeout(500);
  }
  check((await isOn('הלקוח רואה: 🕒 לו״ז הערב')) && (await isOn('הלקוח רואה: ✅ המשימות שלנו')) && (await isOn('הלקוח רואה: 🤝 ספקים')) && !(await isOn('הלקוח רואה: 💳 התשלומים')), '1. דלוקים: לו״ז, משימות, ספקים (תשלומים כבוי)');
  const cardUrl = (await s.locator('.codebox b[dir=ltr]').first().innerText()).trim();
  const cardCode = (await s.locator('.codebox b.code').innerText()).trim();
  await s.getByRole('button', { name: /העתקת ההודעה לזוג/ }).click();
  await s.waitForTimeout(300);
  const cardMsg = await s.evaluate(() => navigator.clipboard.readText()).catch(() => '');
  const link = (cardMsg.match(/🔗 (\S+)/) || [])[1] || '';
  check(cardCode === d.code && cardUrl.endsWith('/e?k=' + d.token), `1. הקישור והקוד לא השתנו בהפעלה (${cardUrl} · ${cardCode})`);
  check(!!link && link.replace(/^https?:\/\//, '') === cardUrl && cardMsg.includes('🔑 קוד כניסה: ' + cardCode) && /הלו״ז, המשימות שלכם והספקים/.test(cardMsg), '1. ההודעה שהועתקה: אותו קישור, אותו קוד, ומה דלוק', cardMsg);
  const saved = await s.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).event_plans.find((x) => x.id === 'l3'), LS);
  check(saved.portal_enabled === true && saved.portal_token === d.token && saved.portal_code === d.code, '1. נשמר: פעיל, אותו קישור ואותו קוד');

  // ── הזוג: הקשר נפרד. "השרת" = הנתונים של הצוות ──
  const coupleCtx = await br.newContext({ ...ctxOpts, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const c = await coupleCtx.newPage();
  c.on('pageerror', (e) => errs.push('couple: ' + e.message));
  const sync = async () => {
    const raw = await s.evaluate((LS) => localStorage.getItem(LS), LS);
    await c.evaluate(([LS, raw]) => localStorage.setItem(LS, raw), [LS, raw]);
  };
  await go(c, new URL(B).origin + new URL(B).pathname + '/e');
  await sync();
  const enter = async (code) => {
    await c.locator('input[autocomplete="one-time-code"]').fill(code);
    await c.locator('.p-btn').click();
    await c.waitForTimeout(900);
  };
  await go(c, link);
  await enter(cardCode);
  const body = async () => c.locator('body').innerText();
  let ct = await body();
  check(ct.includes('הלו״ז של הערב') && ct.includes(d.t), `2. הזוג רואה את הלו״ז ("${d.t}")`);
  check((await c.getByTestId('couple-gantt').isVisible()) && ct.includes('הושבה') && ct.includes('תיק אישי'), '2. הזוג רואה את משימות הגאנט שלו');
  check((await c.locator('.tk-chk, .tk-plus, [data-testid=tk-hint]').count()) === 0, '2. משימות לקריאה בלבד (בלי סימון והוספה)');
  check(ct.includes('הספקים שלכם') && ct.includes(d.s), `2. הזוג רואה את הספקים ("${d.s}")`);
  const leaks = [
    ['הערה פנימית', d.internal],
    ['הערה פנימית (חלק)', 'לתאם הכל דרך הכלה'],
    ['טלפון ספק', d.sPhone],
    ['שורת כסף מוסתרת', d.hiddenMoney],
    ['חלק התשלומים', 'התשלומים'],
    ['סכום', '₪'],
    ['משימת צוות בגאנט', 'יום טעימות'],
    ['הערת גאנט', 'ע"י הזוג'],
    ['משימת צוות', 'לאשר שעת הגעה עם התאורה'],
    ['הערת צ׳קליסט', 'התאורה עוד לא אישרה'],
    ['חוזה', 'חוזה שירן ועומר'],
    ['מוזמנים (כבוי)', 'משפחת דוגמה'],
  ].filter(([, t]) => t && ct.includes(t));
  check(leaks.length === 0, '2. בלי הערות פנימיות, כסף, טלפוני ספקים ונתוני צוות', leaks.map(([n]) => n));

  // 3. הצוות משנה כותרת שורת לו״ז → הזוג רואה (בדמו: אחרי רענון)
  const tlSec = s.locator('[data-board=client-control] [data-sec="timeline"]');
  await tlSec.locator('.bsec-tog').click();
  await s.waitForTimeout(300);
  const idx = await tlSec.locator('input.tl-title').evaluateAll((els, t) => els.findIndex((e) => e.value === t), d.t);
  const inp = tlSec.locator('input.tl-title').nth(idx);
  await inp.fill(NEW_TITLE);
  await inp.press('Enter');
  await inp.blur().catch(() => {});
  await s.waitForTimeout(700);
  const savedTl = await s.evaluate((LS) => JSON.parse(JSON.parse(localStorage.getItem(LS)).event_plans.find((x) => x.id === 'l3').timeline).find((x) => x.id === 't3').title, LS);
  check(savedTl === NEW_TITLE, `3. הצוות שמר כותרת חדשה ללו״ז (${savedTl})`);
  await sync();
  await c.reload();
  await c.waitForTimeout(900);
  ct = await body();
  check(ct.includes(NEW_TITLE) && !ct.includes(d.t + '\n'), `3. הזוג רואה את הכותרת החדשה ("${NEW_TITLE}")`);

  // 4. הצוות מכבה "ספקים" → הזוג לא רואה
  await sw('הלקוח רואה: 🤝 ספקים').click();
  await s.waitForTimeout(600);
  check(!(await isOn('הלקוח רואה: 🤝 ספקים')), '4. "ספקים" כבוי בכרטיס');
  await sync();
  await c.reload();
  await c.waitForTimeout(900);
  ct = await body();
  check(!ct.includes('הספקים שלכם') && !ct.includes(d.s) && ct.includes(NEW_TITLE), '4. הזוג כבר לא רואה את הספקים (הלו״ז נשאר)');

  // 5. קוד שגוי
  const c2 = await coupleCtx.newPage();
  await go(c2, link);
  await c2.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('rever-client-')).forEach((k) => localStorage.removeItem(k)));
  await go(c2, link);
  await c2.locator('input[autocomplete="one-time-code"]').fill('000000');
  await c2.locator('.p-btn').click();
  await c2.waitForTimeout(600);
  const err1 = (await c2.locator('.p-err').innerText().catch(() => '')).trim();
  check(/הקוד לא נכון/.test(err1) && !/נעילה|ננעלת/.test(err1) && !(await c2.getByTestId('couple-gantt').count()), `5. קוד שגוי: שגיאה, בלי כניסה ובלי אזהרת נעילה בטעות הראשונה (${err1})`);
  let last = err1;
  for (let i = 0; i < 5; i++) {
    await c2.locator('input[autocomplete="one-time-code"]').fill(String(100000 + i));
    await c2.locator('.p-btn').click();
    await c2.waitForTimeout(400);
    last = (await c2.locator('.p-err').innerText().catch(() => '')).trim();
  }
  if (/יותר מדי ניסיונות/.test(last)) check(true, '5. אחרי כמה קודים שגויים: נעילה');
  else {
    check(/הקוד לא נכון/.test(last), `5. כמה קודים שגויים: עדיין שגיאה (${last})`);
  }
  await c2.close();

  // 6. "🔗 לינקים לזוגות": אותו קישור, אותו קוד ואותה הודעה
  await go(s, B + '/events');
  const lb = s.getByTestId('ev-links-btn');
  check(await lb.isVisible(), '6. כפתור "🔗 לינקים לזוגות" בראש מסך האירועים');
  await lb.click();
  await s.waitForSelector('[data-testid=cl-row]');
  const row = s.locator('[data-testid=cl-row][data-id=l3]');
  const rUrl = (await row.getByTestId('cl-url').innerText()).trim();
  const rCode = (await row.getByTestId('cl-code').innerText()).trim();
  check(rUrl === cardUrl && rCode === cardCode, `6. ברשימה: אותו קישור ואותו קוד כמו בכרטיס (${rUrl} · ${rCode})`);
  check((await row.innerText()).includes('פעיל') && (await row.innerText()).includes('לו״ז הערב') && !(await row.innerText()).includes('ספקים'), '6. ברשימה: פעיל, ומה הזוג רואה (בלי ספקים אחרי הכיבוי)');
  const ids = await s.locator('[data-testid=cl-row]').evaluateAll((els) => els.map((e) => e.dataset.id));
  check(ids.join(',') === 'l3,l4,l5', `6. כל האירועים הסגורים, לפי תאריך (${ids.join(',')})`);
  await row.getByTestId('cl-copy').click();
  await s.waitForTimeout(300);
  const listMsg = await s.evaluate(() => navigator.clipboard.readText()).catch(() => '');
  await go(s, B + '/events/view?id=l3#portal');
  await s.waitForSelector('.codebox');
  await s.getByRole('button', { name: /העתקת ההודעה לזוג/ }).click();
  await s.waitForTimeout(300);
  const cardMsg2 = await s.evaluate(() => navigator.clipboard.readText()).catch(() => '');
  check(!!listMsg && listMsg === cardMsg2, '6. "📋 העתקה" ברשימה = אותה הודעה כמו בכרטיס');
  await go(s, B + '/events/links');
  await s.waitForSelector('[data-testid=cl-row]');
  // וואטסאפ ופתיחת הכרטיס בתפריט "⋯" (פעולה ראשית אחת בשורה: 📋 העתקה)
  await s.locator('[data-testid=cl-row][data-id=l3] [data-testid=cl-more]').click();
  const wa = await s.locator('.rowm-menu [data-testid=cl-wa]').getAttribute('href');
  await s.keyboard.press('Escape');
  check(/^https:\/\/wa\.me\/\d+\?text=/.test(wa) && decodeURIComponent(wa.split('text=')[1]) === listMsg, '6. "💬 וואטסאפ": קישור wa.me עם אותה הודעה (לא נשלח לבד)');
  const l5 = s.locator('[data-testid=cl-row][data-id=l5]');
  check((await l5.getByTestId('cl-copy').isDisabled()) && (await l5.innerText()).includes('כבוי'), '6. דף כבוי (l5): בלי העתקה');
  check((await s.locator('.cl-search').count()) === 1, '6. חיפוש');
  await s.locator('.cl-bar .seg button', { hasText: 'כבוי' }).click();
  check((await s.locator('[data-testid=cl-row]').evaluateAll((els) => els.map((e) => e.dataset.id))).join(',') === 'l5', '6. סינון "כבוי"');
  await s.locator('.cl-bar .seg button', { hasText: 'פעיל' }).click();
  check((await s.locator('[data-testid=cl-row]').evaluateAll((els) => els.map((e) => e.dataset.id))).join(',') === 'l3,l4', '6. סינון "פעיל"');
  await s.locator('.cl-bar .seg button', { hasText: 'הכל' }).click();
  await s.locator('.cl-search').fill('הגפן');
  check((await s.locator('[data-testid=cl-row]').evaluateAll((els) => els.map((e) => e.dataset.id))).join(',') === 'l4', '6. חיפוש לפי מקום');
  await s.locator('.cl-search').fill('');
  // חי: שינוי בנתונים מופיע ברשימה בלי לרענן (אותו store)
  await row.getByTestId('cl-more').click();
  await s.locator('.rowm-menu [data-testid=cl-open]').click();
  await s.waitForSelector('.codebox');
  await s.locator('label.switch:has(input[aria-label="הדף פעיל"])').click();
  await s.waitForTimeout(700);
  await s.goBack();
  await s.waitForSelector('[data-testid=cl-row]');
  check((await s.locator('[data-testid=cl-row][data-id=l3]').innerText()).includes('כבוי'), '6. כיבוי בכרטיס → "כבוי" ברשימה (מאותו store)');
  check((await s.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).event_plans.find((x) => x.id === 'l3').portal_token, LS)) === d.token, '6. הקישור לא השתנה (הרשימה לא נוגעת בקוד ובקישור)');
  // הקישור כבוי: הזוג לא נכנס גם עם הקוד הנכון
  await sync();
  await c.reload();
  await c.waitForTimeout(900);
  check(!(await c.getByTestId('couple-gantt').count()) && !(await body()).includes(NEW_TITLE), '6. הדף כובה: הזוג כבר לא רואה את התוכן');

  // פריסה ונגישות: הרשימה ב-1366×657, 1093×560, 820 ו-390
  for (const [dev, vp] of [['1366x657', { width: 1366, height: 657 }], ['1093x560', { width: 1093, height: 560 }], ['820', { width: 820, height: 1180 }], ['390', { width: 390, height: 844 }]]) {
    const phone = dev === '390' || dev === '820';
    const ctx = await br.newContext({ ...ctxOpts, viewport: vp, isMobile: phone, hasTouch: phone });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(dev + ': ' + e.message));
    await go(p, B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} });
    await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const k of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + k + '$') }).first().click();
    await p.waitForTimeout(700);
    await go(p, B + '/events/links');
    await p.waitForSelector('[data-testid=cl-row]');
    await p.waitForTimeout(300);
    const lay = await p.evaluate(() => {
      const se = document.scrollingElement;
      const small = [...document.querySelectorAll('.main .cl-acts .btn, .main .cl-bar button, .main .cl-search, .main .cl-name')].filter((e) => e.getBoundingClientRect().height < 43.5).map((e) => e.textContent.trim().slice(0, 20));
      return { over: se.scrollWidth - se.clientWidth, table: !!document.querySelector('[data-testid=cl-table]'), cards: document.querySelectorAll('.cl-card').length, small };
    });
    check(lay.over <= 1, `[${dev}] בלי גלילה הצידה (${lay.over})`);
    if (vp.width < 1280) check(!lay.table && lay.cards === 3, `[${dev}] כרטיסים במקום טבלה`, lay);
    else check(lay.table, `[${dev}] טבלה`, lay);
    check(lay.small.length === 0, `[${dev}] כפתורים ושדות 44px לפחות`, lay.small);
    await p.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
    const ax = await p.evaluate(async () => (await window.axe.run('.main', { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] }, resultTypes: ['violations'] })).violations.filter((v) => v.impact === 'critical' || v.impact === 'serious').map((v) => v.id + ':' + v.nodes.length));
    check(ax.length === 0, `[${dev}] axe (ניגודיות ועוד): בלי הפרות חמורות`, ax);
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/couple-links-${dev}.png`, fullPage: true });
    await ctx.close();
  }

  check(errs.length === 0, 'בלי שגיאות JS', errs.slice(0, 3));
  await br.close();
  console.log(bad.length ? `\n✗ ${bad.length} נכשלו` : '\n✓ הכל עבר');
  process.exit(bad.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
