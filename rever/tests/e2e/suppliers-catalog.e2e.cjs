// קטלוג הספקים "pro max" (/suppliers) על בניית הדמו, עם 150 ספקים סינתטיים, ב-390 וב-1280:
// סינון לפי סוג (צ'יפ + ספירה), חיפוש, "פנוי בתאריך", עריכה מהירה עם "✓ נשמר", הוסף לאירוע ("הזוג רואה" כבוי),
// "＋ ספק" עם "קיים כבר", טבלה (מיון, רוחב, נזכר אחרי רענון), איחוד + ביטול (מנהל), בלי גלילה לרוחב, 44px, בלי שגיאות JS.
// הרצה: scripts/build-demo.sh /demo/rever && node <serve out-demo on :4555 under /demo/rever> && OUT=docs/screenshots/suppliers node tests/e2e/suppliers-catalog.e2e.cjs
const { chromium } = require('playwright');
const B = process.env.BASE || 'http://localhost:4555/demo/rever';
const OUT = process.env.OUT;
const LS = 'rever-crm-demo-v13';
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);

const login = async (p) => {
  await p.goto(B + '/');
  await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);
};
// 150 ספקים סינתטיים: כל הסוגים, אזורים, מחירים, חלק לא פעילים; זוג כפול (אותו טלפון) לאיחוד; אחד משובץ ל"שירן ועומר" (l3)
const seed = (p) => p.evaluate((LS) => {
  const db = JSON.parse(localStorage.getItem(LS));
  const types = ['dj', 'photo', 'video', 'design', 'flowers', 'catering', 'venue', 'makeup', 'transport', 'other'];
  const regions = ['מרכז', 'צפון', 'דרום', 'שרון', 'ירושלים'];
  db.suppliers = db.suppliers.filter((s) => !s.id.startsWith('syn'));
  for (let i = 0; i < 150; i++) {
    db.suppliers.push({ id: 'syn' + i, category: types[i % types.length], name: `ספק בדיקה ${i}`, phone: '054-' + String(1000000 + i * 13).padStart(7, '0'), instagram: 'syn_' + i,
      region: regions[i % 5], price_min: 1000 + (i % 20) * 500, price_max: 3000 + (i % 20) * 500, notes: i % 7 === 0 ? 'הערה מיוחדת ' + i : undefined, active: i % 11 !== 5,
      created_at: new Date(Date.UTC(2026, 0, 1) + i * 86400e3).toISOString() });
  }
  db.suppliers.push({ id: 'synDup', category: 'dj', name: 'כפול של ספק בדיקה 0', phone: '+972 54 100 0000', active: true });
  const l3 = db.event_plans.find((x) => x.id === 'l3');
  const list = JSON.parse(l3.suppliers || '[]').filter((x) => x.supplier_id !== 'syn1');
  list.push({ id: 'synEv', supplier_id: 'syn1', category: 'photo', role: 'צילום', name: 'ספק בדיקה 1', confirmed: true });
  l3.suppliers = JSON.stringify(list);
  localStorage.setItem(LS, JSON.stringify(db));
  for (const k of Object.keys(localStorage)) if (k.startsWith('rever-suppliers:') || k.startsWith('rever-fold:')) localStorage.removeItem(k);
}, LS);
const db = (p) => p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)), LS);
const noHScroll = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const shot = async (p, name) => OUT && p.screenshot({ path: `${OUT}/${name}.png` });

(async () => {
  const br = await chromium.launch();
  for (const [dev, vp] of [['1280', { width: 1280, height: 900 }], ['390', { width: 390, height: 844 }]]) {
    const mobile = dev === '390';
    const ctx = await br.newContext({ viewport: vp, deviceScaleFactor: 2, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: mobile, hasTouch: mobile });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
    p.on('dialog', (d) => d.accept());
    const tag = `[${dev}]`;
    await login(p); await seed(p);
    await p.goto(B + '/suppliers'); await p.waitForSelector('.sc');
    const count = async () => Number((await p.locator('.sp-count').innerText()).replace(/[^\d]/g, ''));
    const all = await count();
    check(all >= 140, `${tag} ${all} ספקים פעילים בקטלוג (150 סינתטיים, בלי הלא פעילים)`);
    check(await noHScroll(p), `${tag} בלי גלילה לרוחב (קטלוג)`);
    await shot(p, `catalog-${dev}`);

    // "נקה הכל": בשורה (מחשב), ובטלפון בתחתית הסינון המתקדם (FilterBar)
    const clearAll = async () => {
      if (!mobile) await p.locator('.fb-clear').click();
      else { await p.locator('.fb-adv').click(); await p.locator('.fb-foot .btn', { hasText: 'נקה הכל' }).click(); await p.locator('.fb-foot .btn.pri').click(); }
      await p.waitForTimeout(150);
    };

    // צ'יפ סוג (FilterBar): הספירה בצ'יפ = מה שמוצג, וכל הכרטיסים מהסוג הזה
    const chip = p.locator('.fb-chips .fl', { hasText: 'צילום' });
    const chipN = Number((await chip.locator('i').innerText()).replace(/[^\d]/g, ''));
    await chip.click(); await p.waitForTimeout(150);
    const shown = await count();
    const labels = await p.locator('.sc .sc-id small').allInnerTexts();
    check(shown === chipN && labels.length === shown && labels.every((t) => t.startsWith('צילום')), `${tag} סינון לפי סוג: צילום (${chipN}) = ${shown} כרטיסים, כולם צילום`);
    if (mobile) check(await p.locator('.fold[data-fold="type-photo"]').count() === 1, `${tag} קיבוץ לפי סוג (טלפון): כותרת "צילום" מתקפלת`);
    else check(await p.locator('.sc-grid > .sc-ghead[data-group=photo]').count() === 1 && await p.locator('.fold[data-fold^="type-"]').count() === 0, `${tag} קיבוץ לפי סוג (מחשב): תווית "צילום" ברשת אחת, בלי אקורדיון`);
    check((await p.locator('.fb-adv i').innerText()) === '1' && (await p.locator('.fb-tag').innerText()).includes('צילום'), `${tag} מונה סינונים פעילים (1) ותגית "סוג: צילום"`);
    // שני סוגים = או
    const dj = p.locator('.fb-chips .fl', { hasText: 'DJ' });
    const djN = Number((await dj.locator('i').innerText()).replace(/[^\d]/g, ''));
    await dj.click(); await p.waitForTimeout(150);
    check(await count() === chipN + djN, `${tag} צילום או DJ: ${await count()} = ${chipN} + ${djN}`);
    await clearAll();
    check(await count() === all, `${tag} "נקה הכל" אחרי סינון סוג`);

    // חיפוש: שם, טלפון בלי מקפים, אינסטגרם, הערות
    const search = p.locator('.fb-search');
    // "123" הוא גם חלק ממספר טלפון של ספק אחר: התוצאה הרצויה ברשימה, והרשימה קצרה
    for (const [q, name, max] of [['ספק בדיקה 123', 'ספק בדיקה 123', 2], ['0541001599', 'ספק בדיקה 123', 1], ['@syn_42', 'ספק בדיקה 42', 1], ['הערה מיוחדת 70', 'ספק בדיקה 70', 1]]) {
      await search.fill(q); await p.waitForTimeout(150);
      const got = await p.locator('.sc .sc-name').allInnerTexts();
      check(got.includes(name) && got.length <= max, `${tag} חיפוש "${q}": ${got.length} תוצאות, כולל "${name}"`);
    }
    await clearAll();
    check(await count() === all && (await search.inputValue()) === '', `${tag} "נקה הכל" מחזיר את כל הקטלוג`);

    // סינון מתקדם (בטלפון מלמטה): "עבדנו איתו השנה", רצועת מחיר, אזור
    await p.locator('.fb-adv').click();
    const panel = p.locator('.fb-panel');
    await panel.waitFor();
    if (mobile) {
      const bb = await panel.boundingBox();
      check(bb && Math.abs(bb.y + bb.height - vp.height) < 3 && bb.width >= vp.width - 1, `${tag} הסינון המתקדם נפתח מלמטה`);
    }
    check(await panel.locator('[data-fkey=price]').count() === 1 && await panel.locator('[data-fkey=region] .fl').count() >= 5, `${tag} בסינון המתקדם: טווח מחיר ואזורים`);
    await panel.locator('[data-fkey=region] .fl', { hasText: 'צפון' }).click();
    await shot(p, `filter-sheet-${dev}`);
    await panel.locator('.fb-foot .btn.pri').click(); await p.waitForTimeout(150);
    const regs = await p.locator('.sc .sc-id small').allInnerTexts();
    check(regs.length > 0 && regs.every((t) => t.includes('צפון')), `${tag} סינון לפי אזור: ${regs.length} ספקים, כולם בצפון`);
    await clearAll();

    // פנוי בתאריך (בשורת הסינון): syn1 משובץ ל"שירן ועומר"
    const evDate = (await db(p)).leads.find((l) => l.id === 'l3').event_date;
    // צ'יפ "השבוע": מסנן ונספר; לחיצה נוספת מבטלת
    await p.locator('.sp-avail .fl', { hasText: 'השבוע' }).click(); await p.waitForTimeout(150);
    check(await p.locator('.fb-chips .fl', { hasText: 'פנוי השבוע' }).count() === 1 && await count() <= all, `${tag} "פנוי השבוע": צ'יפ פעיל, ${await count()} ספקים`);
    await p.locator('.sp-avail .fl', { hasText: 'השבוע' }).click(); await p.waitForTimeout(150);
    check(await count() === all, `${tag} לחיצה נוספת על "השבוע" מבטלת`);
    await p.locator('.sp-avail-date').click();
    await p.locator('.sp-avail input').fill(evDate); await p.waitForTimeout(150);
    check((await p.locator('.fb-adv i').innerText()) === '1' && await p.locator('.fb-chips .fl', { hasText: 'פנוי ב-' }).count() === 1, `${tag} "פנוי בתאריך" נספר בסינונים ומוצג כצ'יפ`);
    await search.fill('ספק בדיקה 1'); await p.waitForTimeout(150);
    const names = await p.locator('.sc .sc-name').allInnerTexts();
    check(!names.includes('ספק בדיקה 1') && names.includes('ספק בדיקה 10'), `${tag} פנוי ב-${evDate}: "ספק בדיקה 1" (משובץ) לא מופיע`);
    await clearAll();
    check(await count() === all && (await p.locator('.sp-avail input').count()) === 0, `${tag} "נקה הכל" מנקה גם את התאריך`);

    // עריכה מהירה: חלונית, שדה נשמר ביציאה ממנו, "✓ נשמר"
    await search.fill('ספק בדיקה 3'); await p.waitForTimeout(150);
    const card = p.locator('.sc[data-supplier=syn3]');
    await card.locator('.sc-main').click();
    const drawer = p.locator('.sd');
    await drawer.waitFor();
    const notes = drawer.locator('textarea').first();
    await notes.click(); await notes.fill('נערך בבדיקה ' + dev);
    await drawer.locator('h3').click(); await p.waitForTimeout(400);
    check((await drawer.locator('.sd-state').innerText()).includes('✓ נשמר'), `${tag} עריכה מהירה: "✓ נשמר"`);
    check((await db(p)).suppliers.find((s) => s.id === 'syn3').notes === 'נערך בבדיקה ' + dev, `${tag} ההערה נשמרה`);
    await shot(p, `edit-${dev}`);
    await drawer.locator('button[aria-label=סגירה]').click();
    check((await card.innerText()).includes('נערך בבדיקה'), `${tag} הכרטיס מתעדכן מיד`);

    // הוסף לאירוע: בחירת אירוע בחיפוש → בספקי האירוע, "הזוג רואה" כבוי
    await card.locator('.sc-add').click();
    const modal = p.locator('.modal');
    await modal.locator('input[type=search]').fill('שירן');
    await modal.locator('.ae-row').first().click(); await p.waitForTimeout(400);
    const plan = (await db(p)).event_plans.find((x) => x.id === 'l3');
    const added = JSON.parse(plan.suppliers).find((x) => x.supplier_id === 'syn3');
    check(added && added.show_client === false && added.name === 'ספק בדיקה 3', `${tag} הוסף לאירוע: נכנס לספקי "שירן ועומר", הזוג לא רואה`);
    await card.locator('.sc-add').click();
    await modal.locator('input[type=search]').fill('שירן');
    check(await modal.locator('.ae-row .tag', { hasText: 'כבר באירוע' }).count() === 1, `${tag} באירוע שכבר יש בו את הספק: "כבר באירוע"`);
    await shot(p, `add-to-event-${dev}`);
    await modal.locator('button[aria-label=סגירה]').click();
    await clearAll();

    // ＋ ספק: סוג קודם, אחר כך שם וטלפון; טלפון קיים = "קיים כבר"
    await p.locator('.sp-new').click();
    const add = p.locator('.modal');
    check(await add.locator('#as-name').count() === 0, `${tag} טופס קצר: קודם בוחרים סוג`);
    await add.locator('.as-type[data-type=makeup]').click();
    await add.locator('#as-name').fill('מאפרת חדשה ' + dev);
    await add.locator('#as-phone').fill('054-1000013');
    check((await add.locator('.as-dup').innerText()).includes('ספק בדיקה 1'), `${tag} "קיים כבר: ספק בדיקה 1" (אותו טלפון)`);
    check(await add.locator('details.as-more').getAttribute('open') === null, `${tag} שאר השדות באקורדיון סגור`);
    await shot(p, `add-${dev}`);
    await add.locator('.mfoot .btn.pri').click(); await p.waitForTimeout(400);
    const made = (await db(p)).suppliers.find((s) => s.name === 'מאפרת חדשה ' + dev);
    check(made && made.category === 'makeup' && made.created_at, `${tag} ספק חדש נשמר (סוג, created_at)`);

    // מצב ריק עם פעולה
    await search.fill('אין כזה ספק בכלל'); await p.waitForTimeout(150);
    check(await p.locator('.sp-empty .btn.pri', { hasText: '＋ ספק' }).count() === 1, `${tag} מצב ריק עם "＋ ספק"`);
    await p.locator('.sp-empty .btn', { hasText: 'נקה הכל' }).click();

    if (!mobile) {
      // טבלה: מיון ורוחב, נזכר אחרי רענון
      await p.locator('.seg button', { hasText: 'טבלה' }).click();
      await p.locator('.sp-bar .sp-group input').uncheck();
      await p.waitForSelector('.sp-table');
      await p.locator('.lg-th[data-key=events] .lg-sort').click(); await p.locator('.lg-th[data-key=events] .lg-sort').click(); await p.waitForTimeout(150);
      check(await p.locator('.lg-th[data-key=events]').getAttribute('aria-sort') === 'descending', `${tag} טבלה: מיון לפי אירועים (יורד)`);
      const first = await p.locator('.sp-table .lg-tr').first().getAttribute('data-supplier');
      check(first === 'syn1' || first === 'sp1' || first === 'sp4' || first === 'sp2', `${tag} הראשון במיון יורד משובץ לאירוע (${first})`);
      const th = p.locator('.lg-th[data-key=phone]');
      await p.evaluate(() => { window.scrollTo(0, 0); document.querySelector('.sp-table').scrollLeft = 0; }); await p.waitForTimeout(100);
      const w0 = (await th.boundingBox()).width;
      const h = await th.locator('.lg-resize').boundingBox();
      await p.mouse.move(h.x + h.width / 2, h.y + h.height / 2); await p.mouse.down();
      await p.mouse.move(h.x - 70, h.y + h.height / 2, { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(150);
      const w1 = (await th.boundingBox()).width;
      check(w1 > w0 + 50, `${tag} טבלה: רוחב עמודת טלפון ${Math.round(w0)} → ${Math.round(w1)}`);
      check(await noHScroll(p), `${tag} בלי גלילה לרוחב (טבלה; גלילה רק בתוך הטבלה)`);
      await shot(p, `table-${dev}`);
      await p.reload(); await p.waitForSelector('.sp-table');
      const w2 = (await p.locator('.lg-th[data-key=phone]').boundingBox()).width;
      check(Math.abs(w2 - w1) < 2 && (await p.locator('.lg-th[data-key=events]').getAttribute('aria-sort')) === 'descending', `${tag} טבלה, רוחב ומיון נזכרים אחרי רענון`);
      await p.locator('.seg button', { hasText: 'כרטיסים' }).click();
      await p.locator('.sp-bar .sp-group input').check();

      // איחוד (מנהל) + ביטול
      await p.locator('.top .btn', { hasText: 'איחוד ספקים' }).click();
      const mg = p.locator('.modal');
      const pair = mg.locator('.mg-pair[data-pair*="synDup"]');
      check(await pair.count() === 1, `${tag} איחוד: הזוג הכפול (אותו טלפון) מוצע`);
      await shot(p, `merge-${dev}`);
      await pair.locator('button', { hasText: 'להשאיר את ספק בדיקה 0' }).click(); await p.waitForTimeout(400);
      let d = await db(p);
      check(d.suppliers.find((s) => s.id === 'synDup').merged_into === 'syn0', `${tag} איחוד: הכפול אוחד לתוך "ספק בדיקה 0"`);
      check(await p.locator('.sp-undo').count() === 1, `${tag} איחוד: פס "ביטול"`);
      await p.locator('.sp-undo .btn').click(); await p.waitForTimeout(400);
      d = await db(p);
      check(!d.suppliers.find((s) => s.id === 'synDup').merged_into, `${tag} ביטול איחוד: הספק חזר`);

      // ספקים מתיקי האירוע שעוד לא בקטלוג (מ"שירן ועומר" בדמו): הוספה = ספק בקטלוג + חיבור השורה באירוע
      const efs = p.locator('[data-fold="event-file-suppliers"]');
      check(await efs.count() === 1 && /ספקים מתיקי האירוע שעוד לא בקטלוג/.test(await efs.locator('summary').innerText()), `${tag} פאנל "ספקים מתיקי האירוע שעוד לא בקטלוג"`);
      if (!(await efs.getAttribute('open'))) await efs.locator('summary').click();
      const row = efs.locator('.efs-row[data-orphan="מירב איפור ושיער"]');
      check(await row.count() === 1 && (await row.locator('select').inputValue()) === 'makeup', `${tag} "מירב איפור ושיער" מוצע, סוג לפי התפקיד: איפור ושיער`);
      check(await efs.locator('.efs-row[data-orphan="די ג\'יי לדוגמה"]').count() === 0, `${tag} "די ג'יי לדוגמה" (גרש שונה מהקטלוג) לא מוצע שוב`);
      await shot(p, `event-file-suppliers-${dev}`);
      await row.locator('.btn').click(); await p.waitForTimeout(500);
      d = await db(p);
      const meirav = d.suppliers.find((s) => s.name === 'מירב איפור ושיער');
      const s5 = JSON.parse(d.event_plans.find((x) => x.id === 'l3').suppliers).find((x) => x.id === 's5');
      check(meirav && meirav.category === 'makeup' && s5.supplier_id === meirav.id && s5.show_client === true, `${tag} נוסף לקטלוג ומחובר באירוע (supplier_id), "הזוג רואה" לא השתנה`);
      check(await efs.locator('.efs-row[data-orphan="מירב איפור ושיער"]').count() === 0, `${tag} הספק יצא מהפאנל`);

      // ייבוא: הדבקה של רשימה
      await p.locator('.top .btn', { hasText: 'ייבוא' }).click();
      const imp = p.locator('.modal');
      await imp.locator('.imp-paste summary').click();
      await imp.locator('.imp-paste textarea').fill('הסעות הבדיקה · 053-9990001 · הסעות\nפרחי הבדיקה, 053-9990002, פרחים\nספק בדיקה 5');
      check((await imp.locator('[data-testid=paste-preview]').innerText()).includes('2 ספקים חדשים'), `${tag} הדבקה: תצוגה מקדימה (2 חדשים, אחד כבר בקטלוג)`);
      await imp.locator('[data-testid=paste-preview] .btn.pri').click(); await p.waitForTimeout(500);
      d = await db(p);
      check(d.suppliers.some((s) => s.name === 'הסעות הבדיקה' && s.category === 'transport' && s.phone === '053-9990001') && d.suppliers.some((s) => s.name === 'פרחי הבדיקה' && s.category === 'flowers'), `${tag} הדבקה: נוספו לקטלוג עם סוג וטלפון`);
    } else {
      // 44px מגע בטלפון, טקסט 14px ומעלה
      const small = await p.evaluate(() => [...document.querySelectorAll('.sp-page button, .sp-page a.ib, .sp-page a.btn, .sp-page select, .sp-page input:not([type=checkbox]), .sp-page a.sc-ig')]
        .filter((e) => e.offsetParent)
        // מטרת מגע: הגובה + הרחבה שקופה (::after עם inset שלילי — צ'יפים 40 נראים / 44 למגע, מערכת הגדלים)
        .map((e) => { const a = getComputedStyle(e, '::after'); const x = a.content !== 'none' && a.position === 'absolute' ? Math.max(0, -parseFloat(a.top)) : 0; return [e.textContent.trim().slice(0, 20) || e.getAttribute('aria-label'), Math.round(e.getBoundingClientRect().height + 2 * x)]; })
        .filter(([, h]) => h < 44));
      check(small.length === 0, `${tag} כל הכפתורים והשדות 44px ומעלה ${small.length ? JSON.stringify(small.slice(0, 5)) : ''}`);
      const tiny = await p.evaluate(() => [...document.querySelectorAll('.sp-page .sc *')].filter((e) => e.childNodes.length && [...e.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 14).length);
      check(tiny === 0, `${tag} טקסט בכרטיסים 14px ומעלה (${tiny} קטנים)`);
      const callBtn = p.locator('.sc[data-supplier=syn0] a.ib').first();
      check((await callBtn.getAttribute('href')).startsWith('tel:'), `${tag} כפתור 📞 בכרטיס`);
      check((await p.locator('.sc[data-supplier=syn0] a.ib.wa').getAttribute('href')).startsWith('https://wa.me/'), `${tag} כפתור 💬 וואטסאפ בכרטיס`);
    }
    check(await noHScroll(p), `${tag} בלי גלילה לרוחב בסוף`);
    check(errs.length === 0, `${tag} בלי שגיאות JS ${errs.slice(0, 3).join(' | ')}`);
    await ctx.close();
  }
  // מסך רחב: טבלה כברירת מחדל (יותר מ-20 ספקים); כרטיסים = רשת אחת בלי כרטיסי ענק
  for (const w of [1440, 1920]) {
    const ctx = await br.newContext({ viewport: { width: w, height: 1000 }, locale: 'he-IL' });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    const tag = `[${w}]`;
    await login(p); await seed(p);
    await p.goto(B + '/suppliers'); await p.waitForSelector('.sp-table, .sc');
    check(await p.locator('.sp-table').count() > 0, `${tag} ברירת מחדל: טבלה (יותר מ-20 ספקים)`);
    await shot(p, `table-default-${w}`);
    await p.locator('.seg button', { hasText: 'כרטיסים' }).click(); await p.waitForSelector('.sc');
    const g = await p.evaluate(() => { const grid = document.querySelector('.sc-grid'); const cards = [...grid.querySelectorAll('.sc')].slice(0, 8).map((c) => c.getBoundingClientRect()); const tops = new Set(cards.map((r) => Math.round(r.top))); return { cols: cards.filter((r) => Math.round(r.top) === Math.round(cards[0].top)).length, maxW: Math.max(...cards.map((r) => r.width)), grids: document.querySelectorAll('.sc-grid').length, rows: tops.size }; });
    check(g.grids === 1 && g.cols >= 3 && g.maxW < 520, `${tag} כרטיסים: רשת אחת, ${g.cols} בשורה, רוחב כרטיס ${Math.round(g.maxW)}px`);
    check(await noHScroll(p), `${tag} בלי גלילה לרוחב`);
    await shot(p, `cards-${w}`);
    await p.reload(); await p.waitForSelector('.sc');
    check(await p.locator('.sp-table').count() === 0, `${tag} הבחירה (כרטיסים) נזכרת אחרי רענון`);
    check(errs.length === 0, `${tag} בלי שגיאות JS ${errs.slice(0, 3).join(' | ')}`);
    await ctx.close();
  }
  await br.close();
  console.log(out.join('\n'));
  const bad = out.filter((x) => x.startsWith('✗')).length;
  console.log(bad ? `\n✗ ${bad} נכשלו` : `\nכל ${out.length} בדיקות הקטלוג (דפדפן) עברו`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
