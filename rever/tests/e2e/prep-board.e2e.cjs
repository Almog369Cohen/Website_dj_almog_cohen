// טאב "הכנה" על Board (חוק הפריסה): חלקים ברוחב מלא אחד מתחת לשני, הערות פנימיות מקופלות בתחתית,
// פתח / סגור הכל, הזזה במקלדת (↑↓ + הודעה), גרירה בעכבר, סדר נזכר ואיפוס, משימת צוות עם אחראי ותאריך, "רק הצוות רואה",
// צ'קליסט: שם הפריט לפחות 200px ו"מקדמה התקבלה" בשורה רחבה.
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo on :4555 under /demo/rever> && node tests/e2e/prep-board.e2e.cjs
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';

(async () => {
  const br = await chromium.launch();
  const bad = [];
  const check = (c, m) => (console.log((c ? '✓ ' : '✗ ') + m), c || bad.push(m));
  for (const [dev, vp] of [['1366', { width: 1366, height: 768 }], ['390', { width: 390, height: 844 }], ['1920', { width: 1920, height: 1080 }]]) {
    const phone = dev === '390';
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: phone, hasTouch: phone });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('dialog', (d) => d.accept());
    await p.goto(B + '/');
    await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    const go = async () => {
      await p.goto(B + '/events/view?id=l3#prep');
      await p.waitForSelector('[data-board=ev-prep] [data-sec]');
      await p.waitForTimeout(300);
    };
    await go();
    const order = () => p.locator('[data-board=ev-prep] [data-sec]').evaluateAll((els) => els.map((e) => e.dataset.sec).join(','));
    const opened = () => p.locator('[data-board=ev-prep] [data-sec]').evaluateAll((els) => els.filter((e) => e.hasAttribute('data-open')).map((e) => e.dataset.sec).join(','));

    // ── 1. סדר ורוחב ──
    const o0 = await order();
    check(/^checklist,team-tasks,contract(,after)?,internal$/.test(o0), `[${dev}] סדר: צ'קליסט, משימות צוות, חוזה, (אחרי), הערות בתחתית (${o0})`);
    const widths = await p.locator('[data-board=ev-prep] [data-sec]').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
    const xs = await p.locator('[data-board=ev-prep] [data-sec]').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
    check(widths.every((w) => Math.abs(w - widths[0]) <= 1) && xs.every((x) => x === xs[0]), `[${dev}] כל החלקים ברוחב מלא, אחד מתחת לשני (${widths.join('/')})`);
    check(!/internal/.test(await opened()) && /checklist/.test(await opened()), `[${dev}] הערות פנימיות וביום האירוע: סגור כברירת מחדל`);
    check((await p.locator('[data-sec=checklist] .fold-body h2').count()) === 0, `[${dev}] צ'קליסט: בלי כותרת כפולה`);

    // ── 2. צ'קליסט: השם לפחות 200px; "מקדמה התקבלה" בשורה רחבה ──
    const lbl = await p.locator('.ck-row', { hasText: 'מקדמה התקבלה' }).locator('.ck-label').boundingBox();
    const line = await p.locator('.ck-row', { hasText: 'מקדמה התקבלה' }).locator('.ck-line').boundingBox();
    check(lbl && lbl.width >= Math.min(200, line.width - 60) && lbl.height < 60, `[${dev}] "מקדמה התקבלה": שם ${Math.round(lbl?.width)}px מתוך ${Math.round(line?.width)}, גובה ${Math.round(lbl?.height)}`);
    const narrowLabels = await p.locator('[data-sec=checklist] .ck-label').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width).filter((w) => w > 0 && w < 150).length);
    check(narrowLabels === 0, `[${dev}] אין שם פריט צר מ-150px (${narrowLabels})`);

    // ── 3. פתח / סגור הכל ──
    await p.locator('[data-board=ev-prep] .board-tools button', { hasText: 'פתח הכל' }).click();
    await p.waitForTimeout(150);
    check((await opened()).split(',').length === o0.split(',').length, `[${dev}] "פתח הכל" פותח את כל החלקים`);
    await p.locator('[data-board=ev-prep] .board-tools button', { hasText: 'סגור הכל' }).click();
    await p.waitForTimeout(150);
    check((await opened()) === '', `[${dev}] "סגור הכל" סוגר`);
    await p.locator('[data-sec=checklist] .bsec-tog').click();
    await p.locator('[data-sec=team-tasks] .bsec-tog').click();
    check((await p.locator('[data-sec=checklist] .bsec-tog').getAttribute('aria-expanded')) === 'true', `[${dev}] כפתור הכותרת: aria-expanded`);

    // ── 4. מקלדת: ↓ על הצ'קליסט ──
    const down = p.getByRole('button', { name: "הזזה למטה: ✅ צ'קליסט הכנה" });
    await down.focus();
    await p.keyboard.press('Enter');
    await p.waitForTimeout(500);
    check((await order()).startsWith('team-tasks,checklist'), `[${dev}] ↓ במקלדת מזיז למטה (${await order()})`);
    check(/הועבר למקום 2 מתוך/.test(await p.locator('[data-board=ev-prep] [role=status]').innerText()), `[${dev}] הודעה לקורא מסך`);
    check(await p.evaluate(() => document.activeElement?.getAttribute('aria-label') || ''), `[${dev}] המיקוד נשאר על הכפתור`);
    check((await p.getByRole('button', { name: "הזזה למעלה: 📋 משימות צוות" }).isDisabled()), `[${dev}] ↑ בחלק הראשון: מושבת`);

    // ── 5. נזכר אחרי טעינה, ואיפוס ──
    await go();
    check((await order()).startsWith('team-tasks,checklist'), `[${dev}] הסדר נזכר אחרי טעינה`);
    await p.locator('[data-board=ev-prep] .board-tools button', { hasText: 'איפוס סידור' }).click();
    await p.waitForTimeout(500);
    check((await order()) === o0 && !(await p.locator('[data-board=ev-prep] .board-tools button', { hasText: 'איפוס סידור' }).count()), `[${dev}] "איפוס סידור" מחזיר לסדר המקורי ונעלם`);

    // ── 6. גרירה (עכבר / מגע): החוזה מעל הצ'קליסט. סגורים, כדי ששניהם על המסך ──
    await p.locator('[data-board=ev-prep] .board-tools button', { hasText: /סגור הכל|פתח הכל/ }).click();
    if (await p.locator('[data-board=ev-prep] .board-tools button', { hasText: 'סגור הכל' }).count()) await p.locator('[data-board=ev-prep] .board-tools button', { hasText: 'סגור הכל' }).click();
    await p.locator('[data-sec=checklist]').scrollIntoViewIfNeeded();
    await p.waitForTimeout(200);
    if (!phone) {
      await p.locator('[data-sec=contract]').hover();
      const g = await p.locator('[data-sec=contract] .bsec-grip').boundingBox();
      const t = await p.locator('[data-sec=checklist] > .bsec-h').boundingBox();
      await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
      await p.mouse.down();
      await p.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 8 });
      check((await p.locator('[data-sec=checklist].drop-to').count()) === 1, `[${dev}] בזמן גרירה: היעד מסומן`);
      await p.mouse.up();
      await p.waitForTimeout(500);
      check((await order()).startsWith('contract,checklist'), `[${dev}] גרירה: החוזה עבר למעלה (${await order()})`);
    } else {
      const g = await p.locator('[data-sec=contract] .bsec-grip').boundingBox();
      const t = await p.locator('[data-sec=checklist] > .bsec-h').boundingBox();
      // מגע: Pointer Events עם pointerType=touch
      await p.evaluate(([gx, gy, tx, ty]) => {
        const grip = document.querySelector('[data-sec=contract] .bsec-grip');
        const ev = (type, x, y) => new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1, clientX: x, clientY: y });
        grip.dispatchEvent(ev('pointerdown', gx, gy));
        grip.dispatchEvent(ev('pointermove', tx, ty));
        grip.dispatchEvent(ev('pointerup', tx, ty));
      }, [g.x + g.width / 2, g.y + g.height / 2, t.x + t.width / 2, t.y + t.height / 2]);
      await p.waitForTimeout(500);
      check((await order()).startsWith('contract,checklist'), `[${dev}] גרירה במגע: החוזה עבר למעלה (${await order()})`);
    }
    await p.locator('[data-board=ev-prep] .board-tools button', { hasText: 'איפוס סידור' }).click();
    await p.waitForTimeout(400);

    await p.locator('[data-sec=team-tasks] .bsec-tog').click();
    // ── 7. משימת צוות עם אחראי ותאריך; "רק הצוות רואה" ──
    check(await p.locator('[data-sec=team-tasks] [data-testid=tt-private]').isVisible(), `[${dev}] "רק הצוות רואה"`);
    const title = 'משימת בדיקה ' + dev;
    const box = p.locator('[data-sec=team-tasks]');
    await box.getByLabel('משימת צוות חדשה').fill(title);
    await box.getByLabel('אחראי').selectOption({ label: 'ליאל' });
    await box.getByLabel('עד מתי').fill('2030-01-15');
    await box.getByRole('button', { name: 'הוספה' }).click();
    await p.waitForTimeout(500);
    const row = box.locator('.tt-row', { hasText: title });
    check((await row.count()) === 1 && /ליאל/.test(await row.innerText()) && /15/.test(await row.innerText()), `[${dev}] משימה נוספה עם אחראי ותאריך`);
    const saved = await p.evaluate(([LS, title]) => JSON.parse(localStorage.getItem(LS)).tasks.find((t) => t.title === title), [LS, title]);
    check(saved && saved.lead_id === 'l3' && saved.due === '2030-01-15' && saved.assignee, `[${dev}] נשמרה לאירוע (lead_id, due, assignee)`);

    // ── 8. הערות פנימיות בחלק המקופל ──
    await p.locator('[data-sec=internal] .bsec-tog').click();
    check(await p.locator('[data-sec=internal] .internal-notes').isVisible() && await p.locator('[data-sec=internal]').getByText('איש קשר').isVisible(), `[${dev}] בחלק המקופל: הערות פנימיות + ביום האירוע`);

    check(errs.length === 0, `[${dev}] בלי שגיאות בדף${errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''}`);
    await ctx.close();
  }
  await br.close();
  console.log(bad.length ? `\n✗ ${bad.length} נכשלו` : '\n✓ הכל עבר');
  process.exit(bad.length ? 1 : 0);
})();
