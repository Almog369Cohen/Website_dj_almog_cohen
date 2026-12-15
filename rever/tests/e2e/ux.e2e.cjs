// UX (סקירת המועצה): "בוצע · ביטול", פולואפ בלחיצה אחת, כרטיס ליד בטלפון, משימות בטלפון, דהייה בשורות גוללות.
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo on :4555 under /demo/rever> && node tests/e2e/ux.e2e.cjs
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const lsDb = (p) => p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)), LS);

(async () => {
  const br = await chromium.launch();
  const bad = [];
  const check = (c, m) => (console.log((c ? '✓ ' : '✗ ') + m), c || bad.push(m));
  for (const [dev, vp] of [['390', { width: 390, height: 844 }], ['1440', { width: 1440, height: 900 }]]) {
    const phone = dev === '390';
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: phone, hasTouch: phone });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);

    // ── משימות: הוספה בשורה אחת, "בוצע · ביטול" ──
    await p.goto(B + '/tasks');
    await p.getByRole('tab', { name: /היום שלי/ }).click();
    await p.waitForSelector('.tb-day');
    check(await p.locator('.tb-add-chips').isHidden(), `[${dev}] הוספה מהירה: שורה אחת (האפשרויות מוסתרות)`);
    await p.getByLabel('משימה חדשה').focus();
    check(await p.locator('.tb-add-chips').isVisible(), `[${dev}] בפוקוס: אירוע / מי / מתי מופיעים`);
    await p.getByLabel('משימה חדשה').blur();
    await p.locator('h1').click();
    await p.waitForTimeout(400); // השורה מתקפלת 250ms אחרי היציאה מהשדה
    const firstRow = await p.locator('.tb-day .tb-row').first().boundingBox();
    const pageY = (sel) => p.locator(sel).first().evaluate((e) => Math.round(e.getBoundingClientRect().top + scrollY));
    if (phone) {
      const fy = await pageY('.tb-day>.tb-filters'), sy = await pageY('.tb-strip'), ry = await pageY('.tb-day .tb-row');
      check(fy < sy && sy < ry && ry <= 420, `[${dev}] בטלפון: סינון → שבוע → משימות (משימה ראשונה y=${ry})`);
      // בחירת יום לא מזיזה את הפקדים (אפס קפיצות)
      await p.locator('.tb-strip-d').nth(1).click();
      await p.waitForTimeout(150);
      const fy2 = await pageY('.tb-day>.tb-filters'), sy2 = await pageY('.tb-strip');
      check(fy2 === fy && sy2 === sy, `[${dev}] בחירת יום: הפס והסינון לא זזים (${sy}→${sy2})`);
      await p.locator('.tb-strip-d').nth(1).click();
      await p.waitForTimeout(150);
      // לפי אדם: אדם מתחת לאדם, בלי גלילה הצידה
      await p.getByRole('tab', { name: /לפי אדם/ }).click();
      await p.waitForSelector('.tb-cols.people');
      const sw = await p.locator('.tb-cols.people').evaluate((e) => e.scrollWidth - e.clientWidth);
      const doc = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      check(sw <= 1 && doc <= 1, `[${dev}] לפי אדם: בלי גלילה הצידה (${sw}/${doc})`);
      await p.getByRole('tab', { name: /היום שלי/ }).click();
      await p.waitForSelector('.tb-day');
    }
    const row = p.locator('.tb-day .tb-row').first();
    const id = await row.getAttribute('data-task');
    await row.locator('input[type=checkbox]').click(); // משימה שבוצעה יוצאת מ"היום שלי": לא מחכים לסימון
    const toast = p.locator('.toast.has-undo');
    await toast.waitFor({ timeout: 3000 });
    check((await toast.innerText()).includes('✓ בוצע'), `[${dev}] סימון: הודעה "✓ בוצע" עם "ביטול"`);
    if (phone) {
      const tb = await toast.boundingBox(), bar = await p.locator('.tabbar').boundingBox();
      check(tb.y + tb.height <= bar.y && bar.y - (tb.y + tb.height) < 80, `[${dev}] ההודעה מעל הסרגל התחתון, ליד האגודל`);
    }
    check((await lsDb(p)).tasks.find((t) => t.id === id).status === 'done', `[${dev}] המשימה נשמרה כבוצעה`);
    await toast.getByRole('button', { name: 'ביטול' }).click();
    await p.waitForTimeout(300);
    check((await lsDb(p)).tasks.find((t) => t.id === id).status !== 'done' && !(await p.locator('.toast').count()), `[${dev}] "ביטול": המשימה חזרה לפתוחה`);

    // ── כרטיס ליד: פולואפ בראש, "בוצע" / "דחה", הודעה מקופלת בטלפון, בלי ＋ צף ──
    await p.goto(B + '/leads/view?id=l1');
    // הפולואפ בתקציר מתחת לשם (LeadHero), עם "✓ בוצע" / "↻ דחה"
    const strip = p.locator('.lead-hero');
    await strip.waitFor();
    const sb = await strip.boundingBox();
    check(sb.y < (phone ? 420 : 400), `[${dev}] כרטיס ליד: הפולואפ הבא בראש הכרטיס (y=${Math.round(sb.y)})`);
    check(!(await p.locator('.fab').count()) || !(await p.locator('.fab').isVisible()), `[${dev}] כרטיס ליד: בלי ＋ צף`);
    if (phone) {
      check(!(await p.locator('textarea.compose').isVisible()), `[${dev}] טלפון: חלון ההודעה סגור (גיליון)`);
      await p.locator('.lead-bar button.wa').click();
      await p.waitForTimeout(400);
      check(await p.locator('#wa.wa-sheet.open textarea.compose').isVisible(), `[${dev}] "וואטסאפ" בפס פותח את חלון ההודעה כגיליון מלמטה`);
      await p.locator('.wa-close').click();
      check(await p.locator('details[data-fold="details"]').evaluate((d) => !d.open), `[${dev}] טלפון: פרטי הליד מקופלים`);
    } else check(await p.locator('textarea.compose').isVisible(), `[${dev}] מחשב: חלון ההודעה פתוח`);

    // פולואפ: "↻ דחה" → "מחר" נשמר מיד → "ביטול" מחזיר
    const before = (await lsDb(p)).leads.find((l) => l.id === 'l1').next_followup;
    await strip.getByRole('button', { name: /דחה/ }).click();
    const modal = p.locator('.modal');
    await modal.waitFor();
    if (phone) {
      const mb = await modal.boundingBox();
      check(Math.abs(mb.y + mb.height - vp.height) < 2 && mb.width >= vp.width - 1, `[${dev}] פולואפ: גיליון מלמטה`);
    }
    await modal.getByRole('button', { name: 'מחר', exact: true }).click();
    await p.waitForTimeout(300);
    const t = new Date(); t.setDate(t.getDate() + 1); t.setHours(10, 0, 0, 0);
    const after = (await lsDb(p)).leads.find((l) => l.id === 'l1').next_followup;
    check(!(await modal.count()) && new Date(after).getTime() === t.getTime(), `[${dev}] "מחר": נשמר מיד ל-10:00 והחלון נסגר`);
    check((await p.locator('.toast.has-undo').innerText()).includes('נקבע למחר 10:00'), `[${dev}] הודעה "נקבע למחר 10:00 · ביטול"`);
    await p.locator('.toast.has-undo').getByRole('button', { name: 'ביטול' }).click();
    await p.waitForTimeout(300);
    check((await lsDb(p)).leads.find((l) => l.id === 'l1').next_followup === before, `[${dev}] "ביטול": הפולואפ הקודם חזר`);
    // "✓ בוצע" בראש הכרטיס מנקה את הפולואפ
    await strip.getByRole('button', { name: /בוצע/ }).click();
    await p.waitForTimeout(300);
    check(!(await lsDb(p)).leads.find((l) => l.id === 'l1').next_followup && !(await strip.getByTestId('hero-fu').count()) && (await strip.innerText()).includes('פולואפ:'), `[${dev}] "✓ בוצע": הפולואפ נוקה (בתקציר: מחר / 3 ימים / שבוע)`);
    await p.locator('.toast.has-undo').getByRole('button', { name: 'ביטול' }).click();
    await p.waitForTimeout(300);
    check((await lsDb(p)).leads.find((l) => l.id === 'l1').next_followup === before, `[${dev}] "ביטול" אחרי "בוצע": הפולואפ חזר`);

    // ── כרטיס אירוע: בלי ＋ צף; "✓ הושלם" עם ביטול; בטלפון שורת הקיצורים דוהה בקצה ──
    await p.goto(B + '/events/view?id=l3');
    await p.waitForSelector('.acc-jump');
    check(!(await p.locator('.fab').count()) || !(await p.locator('.fab').isVisible()), `[${dev}] כרטיס אירוע: בלי ＋ צף`);
    if (phone) check(/gradient/.test(await p.locator('.acc-jump').evaluate((e) => getComputedStyle(e).maskImage || getComputedStyle(e).webkitMaskImage)), `[${dev}] שורת הקיצורים: דהייה בקצה`);
    await p.locator('.nx-done').click();
    await p.waitForTimeout(300);
    check((await p.locator('.toast.has-undo').innerText()).includes('✓ בוצע'), `[${dev}] כרטיס אירוע: "✓ הושלם" → "בוצע · ביטול"`);

    check(!errs.length, `[${dev}] בלי שגיאות JS${errs.length ? ': ' + errs.join(' | ') : ''}`);
    await ctx.close();
  }
  await br.close();
  console.log(bad.length ? `\n✗ ${bad.length} נכשלו` : '\nכל הבדיקות עברו');
  process.exit(bad.length ? 1 : 0);
})();
