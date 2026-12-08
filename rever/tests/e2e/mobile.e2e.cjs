// מובייל (390x844): סרגל תחתון עם "עוד", תצוגה מקדימה של דף הלקוח במסך מלא, הודעה קופצת מעל הסרגל,
// לשונית פעילה נראית, ובמחשב (1280 / 1100) התצוגה המקדימה דביקה ליד ההגדרות. נתוני הדמו.
// הרצה: scripts/build-demo.sh /demo/rever && node <serve out-demo on :4555 under /demo/rever> && node tests/e2e/mobile.e2e.cjs
const { chromium } = require('playwright');
const B = process.env.BASE || 'http://localhost:4555/demo/rever';
const OUT = process.env.OUT;
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
const login = async (p) => {
  await p.goto(B + '/');
  await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);
};
(async () => {
  const br = await chromium.launch();
  const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'he-IL', isMobile: true, hasTouch: true });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await login(p);
  await p.goto(B + '/today');
  const nav = p.locator('.side');
  const items = await nav.locator('.nav').evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().width > 0).map((e) => { const r = e.getBoundingClientRect(); return { t: e.innerText.trim(), l: r.left, r: r.right, h: r.height }; }));
  check(items.length === 6 && items.every((i) => i.l >= 0 && i.r <= 390 && i.h >= 44), `סרגל תחתון: 6 פריטים בתוך המסך, גובה ≥44 (${items.map((i) => i.t.replace(/\s+/g, ' ')).join(' | ')})`);
  await p.locator('.nav-more').click();
  const sheet = p.locator('.more-sheet');
  check(await sheet.isVisible() && (await sheet.innerText()).includes('הגדרות'), '"עוד" פותח חלונית עם הגדרות, ספקים, הודעות, כספת');
  if (OUT) await p.screenshot({ path: `${OUT}/more-390.png` });
  await sheet.getByRole('link', { name: /הגדרות/ }).click();
  await p.waitForURL(/settings/);
  check(await p.locator('.more-sheet').count() === 0 && (await p.locator('.nav-more').getAttribute('class')).includes('on'), 'מעבר להגדרות: החלונית נסגרת, "עוד" מסומן');

  // קישור ללקוח: טלפון מוקטן דביק למעלה (תמיד על המסך בזמן העריכה) + "מסך מלא"
  await p.goto(B + '/events/view?id=l3#portal');
  const pv = p.locator('.pv-open');
  await pv.waitFor();
  // הכרטיס בנוי מחלקים מקופלים עם שורת קיצורים דביקה (במקום לשוניות): הקיצור של החלק שנפתח נראה בשורה
  const tab = await p.locator('.acc-jump-b[data-jump=portal]').boundingBox();
  check(tab && tab.x >= 0 && tab.x + tab.width <= 390, 'הקיצור הפעיל ("קישור ללקוח") נראה בשורת הקיצורים');
  await p.mouse.wheel(0, 1600); await p.waitForTimeout(400);
  const mini = await p.locator('.phone-wrap .phone').boundingBox();
  const jump = await p.locator('.acc-jump').boundingBox(); // דביקה מתחת לשורת הקיצורים (שגם היא דביקה למעלה)
  check(mini && mini.y >= jump.y + jump.height - 2 && mini.y < jump.y + jump.height + 40 && mini.height <= 844 * 0.42 && mini.height > 200, `תצוגה מקדימה מוקטנת דביקה למעלה גם אחרי גלילה (y=${Math.round(mini?.y)}, גובה ${Math.round(mini?.height)})`);
  // מתג → התצוגה מתרעננת (ה-iframe נטען מחדש)
  const before = await p.locator('.phone-wrap iframe').evaluate((f) => f.contentWindow.performance.timeOrigin);
  const sw = p.locator('.trow', { hasText: 'ספקים' }).first().locator('label.switch');
  await sw.scrollIntoViewIfNeeded(); await sw.click(); await p.waitForTimeout(1500);
  const after = await p.locator('.phone-wrap iframe').evaluate((f) => f.contentWindow.performance.timeOrigin);
  check(after !== before, 'שינוי מתג מרענן את התצוגה המקדימה');
  if (OUT) await p.screenshot({ path: `${OUT}/portal-sticky-390.png` });
  const pb = await pv.boundingBox();
  check(pb && pb.height >= 44 && pb.y >= 0, '"מסך מלא" זמין ליד התצוגה');
  await pv.click();
  const frame = p.locator('.pv-sheet iframe');
  await frame.waitFor();
  const fr = await frame.boundingBox();
  check(fr.width >= 389 && fr.height > 700, `תצוגה מקדימה במסך מלא (${Math.round(fr.width)}x${Math.round(fr.height)})`);
  await p.frameLocator('.pv-sheet iframe').locator('.hero').waitFor({ timeout: 8000 });
  check(true, 'דף הלקוח נטען בתצוגה המקדימה');
  if (OUT) await p.screenshot({ path: `${OUT}/preview-sheet-390.png` });
  await p.locator('.pv-bar button', { hasText: 'סגירה' }).click();
  check(await p.locator('.pv-sheet').count() === 0, 'סגירת התצוגה המקדימה');

  // אקורדיון: נסגר / נפתח ונזכר אחרי רענון
  await p.goto(B + '/events/view?id=l3#suppliers');
  const fold = p.locator('details[data-fold=ev-suppliers]');
  await fold.waitFor();
  check(await fold.evaluate((d) => d.open) && !(await p.locator('details[data-fold=ev-catalog]').evaluate((d) => d.open)), 'ספקים: ספקי האירוע פתוחים, הקטלוג סגור (ברירת מחדל)');
  check(/\d+ · \d+ סגורים/.test(await fold.locator('.fold-sum').innerText()), 'שורת סיכום: "N · M סגורים"');
  await fold.locator('summary').click(); await p.waitForTimeout(200);
  await p.reload(); await fold.waitFor(); await p.waitForTimeout(500);
  check(!(await fold.evaluate((d) => d.open)), 'מצב האקורדיון נזכר אחרי רענון');
  await fold.locator('summary').click();
  await p.goto(B + '/events/view?id=l3#portal'); await p.locator('.pv-open').waitFor();

  // הודעה קופצת לא מסתירה את הסרגל התחתון
  await p.evaluate(() => { try { Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.resolve() } }); } catch {} });
  await p.locator('button', { hasText: 'העתקת ההודעה לזוג' }).click();
  const toast = p.locator('.toast');
  await toast.waitFor();
  const tb = await toast.boundingBox(), nb = await nav.boundingBox();
  check(tb.y + tb.height <= nb.y, `הודעה קופצת מעל הסרגל (${Math.round(tb.y + tb.height)} ≤ ${Math.round(nb.y)})`);
  if (OUT) await p.screenshot({ path: `${OUT}/toast-390.png` });
  check(errs.length === 0, 'בלי שגיאות JS ' + errs.join(' | '));
  await ctx.close();

  // מחשב: התצוגה המקדימה דביקה (1280 וגם 1100)
  for (const w of [1280, 1100]) {
    const c = await br.newContext({ viewport: { width: w, height: 800 }, locale: 'he-IL' });
    const d = await c.newPage();
    await login(d);
    await d.goto(B + '/events/view?id=l3#portal');
    await d.locator('.phone-wrap').waitFor();
    await d.mouse.wheel(0, 900); await d.waitForTimeout(400);
    const ph = await d.locator('.phone').boundingBox();
    check(ph && ph.y >= 0 && ph.y < 200 && (await d.locator('.pv-open').isHidden()), `${w}: התצוגה המקדימה נשארת על המסך בגלילה (y=${Math.round(ph?.y)})`);
    await c.close();
  }
  await br.close();
  console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
