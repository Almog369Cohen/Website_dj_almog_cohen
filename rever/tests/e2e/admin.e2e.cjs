// הרצה: scripts/build-demo.sh /demo/rever, מגישים את out-demo ב-:4555 תחת /demo/rever, ואז node tests/e2e/admin.e2e.cjs
// הגדרות / ניהול: מצב המערכת (+ נקודה אדומה), חלקים מקופלים עם קיצורים, חלון אישור של המערכת (במקום confirm),
// מחיקת תבנית עם ביטול, השבתת עובד, כספים בלי "₪0" כעובדה, אווטאר בטלפון. 390 / 1440 / 1920
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
(async () => {
  const br = await chromium.launch();
  for (const [dev, vp] of [['390', { width: 390, height: 844 }], ['1440', { width: 1440, height: 900 }], ['1920', { width: 1920, height: 1080 }]]) {
    const phone = dev === '390';
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: phone, hasTouch: phone });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    let native = 0; p.on('dialog', (d) => (native++, d.dismiss()));
    await p.goto(B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    // 25 אירועים סגורים, רק לאחד סכום; 2 עובדים בלי מייל Google; זוג "אולי כפול"
    await p.evaluate((LS) => {
      const db = JSON.parse(localStorage.getItem(LS));
      const now = new Date().toISOString();
      for (let i = 0; i < 25; i++) db.leads.push({ id: 'W' + i, name: 'זוג סגור ' + i, phone: '05' + (20000000 + i), status: 'won', handling_status: 'אירוע נסגר', event_type: 'חתונה', source: 'שאלון', created_at: now, event_date: '2027-0' + (1 + (i % 9)) + '-1' + (i % 9), ...(i === 0 ? { money_items: JSON.stringify([{ id: 'a', service: 'הפקה', price: 12000 }]) } : {}) });
      db.leads.push({ id: 'D1', name: 'כפול א', phone: '0501111111', status: 'new', event_type: 'חתונה', source: 'שאלון', created_at: now, dup_suspect: JSON.stringify([{ id: 'D2', reason: 'אותו טלפון' }]) });
      db.leads.push({ id: 'D2', name: 'כפול ב', phone: '0501111111', status: 'new', event_type: 'חתונה', source: 'פייסבוק', created_at: now, dup_suspect: JSON.stringify([{ id: 'D1', reason: 'אותו טלפון' }]) });
      localStorage.setItem(LS, JSON.stringify(db));
    }, LS);
    const tag = `[${dev}]`;

    // ── הגדרות: מצב המערכת ──
    await p.goto(B + '/settings'); await p.waitForSelector('[data-testid=system-health] .sh-row');
    const rows = await p.locator('.sh-row').evaluateAll((els) => els.map((e) => [e.dataset.row, e.className.split(' ')[1], e.querySelector('.sh-t').textContent]));
    const r = (id) => rows.find((x) => x[0] === id) || [];
    check(rows.length === 8, `${tag} מצב המערכת: 8 שורות (${rows.map((x) => x[0]).join(',')})`);
    check(r('backup')[1] === 'red' && r('backup')[2] === 'הגיבוי הלילי לא רץ – חסר מפתח בשרת', `${tag} גיבוי: אדום "חסר מפתח בשרת"`);
    check(r('dups')[2].includes('1 זוגות'), `${tag} כפולים: "1 זוגות" (${r('dups')[2]})`);
    check(/בלי מייל Google/.test(r('team')[2]), `${tag} צוות: ${r('team')[2]}`);
    check(r('events')[2] === 'לא הורץ', `${tag} תיקי אירוע: "לא הורץ"`);
    const dupHref = await p.locator('.sh-row[data-row=dups] .sh-a').getAttribute('href');
    check(/\/leads\?status=dup$/.test(dupHref), `${tag} כפולים → רשימת הלידים מסוננת (${dupHref})`);
    check((await p.locator('.nav-red').count()) >= 1, `${tag} נקודה אדומה ליד ⚙️ (יש שורה אדומה)`);
    // חלקים מקופלים בסדר + קיצורים; פתיחה מקיצור לא מזיזה את מה שמעליו
    const order = await p.locator('details[data-fold]').evaluateAll((els) => els.map((e) => e.dataset.fold));
    check(order.join(',') === 'system,team,connections,templates,custom,business,maintenance', `${tag} סדר החלקים (${order.join(',')})`);
    check((await p.locator('details[data-fold=team]').evaluate((d) => d.open)) === !phone, `${tag} צוות ${phone ? 'סגור' : 'פתוח'}`);
    await p.locator('.acc-jump-b[data-jump=connections]').click(); await p.waitForTimeout(500);
    check(await p.locator('details[data-fold=connections]').evaluate((d) => d.open) && p.url().endsWith('#connections'), `${tag} קיצור "חיבורים" פותח וגולל (#connections)`);
    await p.screenshot({ path: `admin-settings-${dev}.png` });

    // ── צוות: "השבתה" עם חלון אישור של המערכת (הפוקוס על "ביטול") ──
    await p.locator('.acc-jump-b[data-jump=team]').click(); await p.waitForTimeout(400);
    const deact = p.locator('details[data-fold=team] button', { hasText: 'השבתה' }).first();
    check(await deact.count() === 1 && !(await p.locator('details[data-fold=team] button', { hasText: /^הסרה$/ }).count()), `${tag} צוות: "השבתה" במקום "הסרה"`);
    await deact.click();
    const dlg = p.locator('.confirm-dlg');
    await dlg.waitFor();
    check(native === 0 && /^להשבית את /.test(await p.locator('.modal h3').last().textContent()) && /לידים/.test(await dlg.textContent()), `${tag} חלון אישור של המערכת: כותרת = הפעולה, שורה עם מספרים`);
    check(await p.evaluate(() => document.activeElement?.dataset.testid) === 'confirm-no', `${tag} הפוקוס על "ביטול"`);
    await p.keyboard.press('Enter'); await p.waitForTimeout(200); // Enter = ביטול (לא מאשר בטעות)
    check(!(await dlg.count()) && (await p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).members.every((m) => m.active !== false), LS)), `${tag} Enter על "ביטול": לא הושבת`);

    // ── מחיקת תבנית: מיד, עם "ביטול" ──
    await p.goto(B + '/messages'); await p.waitForTimeout(800);
    const n0 = await p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).templates.length, LS);
    await p.locator('main button.card').first().click();
    await p.waitForTimeout(300);
    const del = p.locator('.modal .btn.danger', { hasText: 'מחיקה' });
    if (await del.count()) {
      await del.click(); await p.waitForTimeout(300);
      const n1 = await p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).templates.length, LS);
      const t = p.locator('.toast.has-undo');
      check(n1 === n0 - 1 && (await t.innerText()).includes('נמחקה'), `${tag} תבנית: נמחקה מיד + "ביטול"`);
      await t.getByRole('button', { name: 'ביטול' }).click(); await p.waitForTimeout(400);
      check((await p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).templates.length, LS)) === n0, `${tag} "ביטול": התבנית חזרה`);
    } else check(false, `${tag} תבנית: לא נמצא כפתור מחיקה`);

    // ── כספים: בלי ₪0 כעובדה ──
    await p.goto(B + '/finance'); await p.waitForTimeout(600);
    await p.getByRole('button', { name: 'פתיחת הכספת' }).click();
    await p.locator('.modal input').first().fill('1111'); await p.keyboard.press('Enter'); await p.waitForTimeout(600);
    const cov = p.getByTestId('money-coverage');
    await cov.waitFor({ timeout: 5000 }).catch(() => {});
    check(await cov.isVisible() && /אירועים סגורים · \d+ עם סכום · \d+ עם תוכנית תשלומים/.test(await cov.textContent()), `${tag} כספים: כרטיס כיסוי`);
    check(!(await p.locator('.kpi .v').allTextContents()).some((x) => /₪0$/.test(x.trim())) && (await p.locator('.kpi .v').first().textContent()).trim() === '—', `${tag} כספים: "—" ולא ₪0`);
    check(/חסר ב-\d+ אירועים/.test(await p.locator('.kpis').textContent()), `${tag} כספים: "חסר ב-N אירועים"`);
    check(/#payments$/.test(await cov.locator('a', { hasText: '+ סכום' }).first().getAttribute('href')), `${tag} "+ סכום" → #payments`);
    await p.screenshot({ path: `admin-finance-${dev}.png` });

    // ── טלפון: אווטאר בכותרת (לא התנתקות בלחיצה אחת) ──
    if (phone) {
      await p.goto(B + '/today'); await p.waitForTimeout(500);
      check(!(await p.locator('.mobilebar button', { hasText: /^התנתקות$|^החלפה/ }).count()), `${tag} בלי כפתור התנתקות בלחיצה אחת`);
      await p.getByTestId('mb-avatar').click();
      check(await p.locator('.av-sheet').isVisible() && (await p.locator('.av-sheet').textContent()).includes('החלפת עובד'), `${tag} אווטאר → גיליון "החלפת עובד"`);
      await p.screenshot({ path: `admin-avatar-${dev}.png` });
      await p.locator('.av-item', { hasText: 'סגירה' }).click();
    }
    check(native === 0, `${tag} בלי confirm של הדפדפן`);
    check(!errs.length, `${tag} בלי שגיאות ${errs.join(' | ')}`);
    await ctx.close();
  }
  await br.close();
  console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})();
