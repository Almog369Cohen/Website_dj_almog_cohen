// הרצה: scripts/build-demo.sh /demo/rever, מגישים את out-demo ב-:4555 תחת /demo/rever, ואז node tests/e2e/supplier-table.e2e.cjs
// שלב 6, ספקים, ב-1366×768 (המסך של ליאל) וב-390:
// - ספקי האירוע: "טבלה / כרטיסים" (נשמר), עמודות סוג שירות / שם ספק / פירוט / לינק
// - שם מהקטלוג (datalist) ממלא קטגוריה, פירוט, לינק ומחיר ללקוח ומקשר; לינק לא תקין לא נשמר
// - כספים: ספק עם מחיר בלי שורה → "הוסף לכספים"
// - כרטיס ספק בקטלוג: קומפקטי, "עוד פרטים" מקופל
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
(async () => {
  const br = await chromium.launch();
  for (const [dev, vp] of [['1366', { width: 1366, height: 768 }], ['390', { width: 390, height: 844 }]]) {
    const tag = `[${dev}]`;
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: dev === '390', hasTouch: dev === '390' });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(B + '/'); await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    await p.evaluate((LS) => {
      const db = JSON.parse(localStorage.getItem(LS));
      db.suppliers.push({ id: 'spx', category: 'dj', name: 'די ג׳יי דמו', active: true, includes: '5 שעות + הגברה', social_url: 'https://example.com/dj-demo', price_min: 7500 });
      const plan = db.event_plans.find((x) => x.id === 'l3');
      plan.suppliers = JSON.stringify([
        { id: 'a1', category: 'venue', role: 'אולם', name: 'אולם דמו', confirmed: true, details: 'כולל חניה', link: 'https://example.com/venue', phone: '050-0000042' },
        { id: 'a2', role: '', name: '', confirmed: false, show_client: false },
      ]);
      const lead = db.leads.find((x) => x.id === 'l3');
      lead.money_items = JSON.stringify([]);
      localStorage.setItem(LS, JSON.stringify(db));
      try { localStorage.removeItem('rever-evs-view'); } catch {}
    }, LS);
    await p.goto(B + '/events/view?id=l3#suppliers'); await p.waitForSelector('.evs');
    // טבלה: ברירת המחדל (אפיון ב20)
    const table = p.getByTestId('evs-table');
    await table.waitFor();
    check(true, `${tag} טבלה היא ברירת המחדל`);
    const heads = (await table.locator('th').evaluateAll((ths) => ths.map((t) => t.textContent.trim())));
    check(JSON.stringify(heads) === JSON.stringify(['סוג שירות', 'שם ספק', 'פירוט', 'לינק לתמונות / אתר', 'וואטסאפ']), `${tag} טבלה: ${heads.join(' | ')}`);
    const wa = table.locator('tbody tr').first().getByTestId('evs-wa');
    check((await wa.getAttribute('href')) === 'https://wa.me/972500000042' && (await wa.getAttribute('target')) === '_blank', `${tag} וואטסאפ: קישור wa.me מהטלפון, בלי שליחה (${await wa.getAttribute('href')})`);
    check(await table.locator('tbody tr').nth(1).getByTestId('evs-wa').count() === 0, `${tag} בלי טלפון: בלי וואטסאפ`);
    check(await table.locator('tbody tr').count() === 2, `${tag} 2 שורות`);
    check(await table.locator('tbody tr').first().locator('input[aria-label^="פירוט"]').inputValue() === 'כולל חניה', `${tag} פירוט מוצג`);
    // שם מהקטלוג בשורה הריקה
    const nm = table.locator('tbody tr').nth(1).locator('input[aria-label^="שם ספק"]');
    check(await nm.getAttribute('list') === 'evs-catalog-names' && await p.locator('#evs-catalog-names option[value="די ג׳יי דמו"]').count() === 1, `${tag} שם הספק מציע מהקטלוג`);
    await nm.fill('די ג׳יי דמו'); await nm.press('Tab'); await p.waitForTimeout(400);
    const s2 = await p.evaluate((LS) => JSON.parse(JSON.parse(localStorage.getItem(LS)).event_plans.find((x) => x.id === 'l3').suppliers)[1], LS);
    const link2 = await table.locator('tbody tr').nth(1).locator('a[aria-label^="פתיחת הלינק"]').getAttribute('href').catch(() => '');
    check(link2 === 'https://example.com/dj-demo', `${tag} לינק לתמונות / אתר מהקטלוג (${link2})`);
    check(s2.supplier_id === 'spx' && s2.category === 'dj' && s2.details === '5 שעות + הגברה' && s2.link === 'https://example.com/dj-demo' && /7,500/.test(s2.client_price || ''), `${tag} בחירה מהקטלוג מילאה: ${s2.category} · ${s2.details} · ${s2.link} · ${s2.client_price} · ${s2.supplier_id}`);
    // לינק לא תקין
    const lk = table.locator('tbody tr').first().locator('input[aria-label^="לינק"]');
    await lk.fill('javascript:alert(1)'); await lk.press('Tab'); await p.waitForTimeout(300);
    const s1 = await p.evaluate((LS) => JSON.parse(JSON.parse(localStorage.getItem(LS)).event_plans.find((x) => x.id === 'l3').suppliers)[0], LS);
    check(s1.link === 'https://example.com/venue', `${tag} לינק לא תקין לא נשמר (${s1.link})`);
    // התצוגה נשמרת
    await p.reload(); await p.waitForSelector('.evs');
    check(await p.getByTestId('evs-table').count() === 1, `${tag} "טבלה" נשמרה אחרי רענון`);
    const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(over <= 1, `${tag} בלי גלילה לרוחב (${over}px)`);
    await p.locator('.evs-mode button', { hasText: 'כרטיסים' }).click();
    check(await p.getByTestId('evs-table').count() === 0 && await p.locator('.evs-row').count() === 2, `${tag} חזרה לכרטיסים`);
    await p.reload(); await p.waitForSelector('.evs');
    check(await p.getByTestId('evs-table').count() === 0, `${tag} "כרטיסים" נשמר אחרי רענון`);
    // כספים: "הוסף לכספים"
    await p.goto(B + '/events/view?id=l3#payments'); await p.waitForTimeout(600);
    const hint = p.getByTestId('supplier-money-hint');
    check(await hint.isVisible() && (await hint.innerText()).includes('די ג׳יי דמו'), `${tag} כספים: "${(await hint.innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 80)}"`);
    await hint.getByRole('button', { name: 'הוסף לכספים' }).click(); await p.waitForTimeout(400);
    const mi = await p.evaluate((LS) => JSON.parse(JSON.parse(localStorage.getItem(LS)).leads.find((x) => x.id === 'l3').money_items || '[]'), LS);
    check(mi.length === 1 && mi[0].supplier === 'די ג׳יי דמו' && mi[0].price === 7500 && mi[0].supplier_id === 'spx' && mi[0].show_client === false, `${tag} שורת כסף נוספה (${JSON.stringify(mi[0])})`);
    check(await p.getByTestId('supplier-money-hint').count() === 0, `${tag} ההצעה נעלמה`);
    // כרטיס ספק בקטלוג: קומפקטי
    await p.goto(B + '/suppliers/view?id=spx'); await p.waitForTimeout(600);
    await p.getByRole('button', { name: /עריכה/ }).first().click();
    const modal = p.locator('.modal');
    await modal.waitFor();
    if (dev === '1366') {
      const hs = await modal.locator('.form').first().locator('input').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
      check(hs.length >= 3 && hs.every((h) => h > 0 && h <= 34), `${tag} ב21: השדות קטנים (${hs.join(',')}px)`);
    }
    check(await modal.getByLabel('מחיר ללקוח').inputValue() === '7500' && await modal.getByLabel('עמוד לרשתות').inputValue() === 'https://example.com/dj-demo', `${tag} כרטיס: שם, מחיר ללקוח, מה כולל, עמוד לרשתות בראש`);
    check(!(await modal.locator('details.sup-more').evaluate((d) => d.open)) && !(await modal.getByLabel('קטגוריה').isVisible()), `${tag} "עוד פרטים" מקופל (קטגוריה / חוזה בפנים)`);
    await modal.getByLabel('עמוד לרשתות').fill('https://example.com/dj-new');
    await modal.getByRole('button', { name: 'שמירה' }).click(); await p.waitForTimeout(400);
    const sx = await p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).suppliers.find((x) => x.id === 'spx'), LS);
    check(sx.social_url === 'https://example.com/dj-new' && sx.category === 'dj', `${tag} עמוד לרשתות נשמר (${sx.social_url})`);
    check(errs.length === 0, `${tag} בלי שגיאות JS ${errs.join('|')}`);
    await ctx.close();
  }
  await br.close(); console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.log(out.join('\n')); console.error(e); process.exit(1); });
