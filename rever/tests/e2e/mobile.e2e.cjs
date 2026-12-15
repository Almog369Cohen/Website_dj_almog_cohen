// מובייל (390x844): סרגל תחתון עם "עוד", תצוגה מקדימה של דף הלקוח במסך מלא, הודעה קופצת מעל הסרגל,
// לשונית פעילה נראית, ובמחשב (1280 / 1100) התצוגה המקדימה דביקה ליד ההגדרות. נתוני הדמו.
// הרצה: scripts/build-demo.sh /demo/rever && node <serve out-demo on :4555 under /demo/rever> && node tests/e2e/mobile.e2e.cjs
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const OUT = process.env.OUT;
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
const login = async (p) => {
  await p.goto(B + '/');
  await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);
};
(async () => {
  const br = await chromium.launch();
  const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'he-IL', isMobile: true, hasTouch: true });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await login(p);
  // הסרגל התחתון, "עוד", הכפתור הצף והמקלדת: tests/e2e/nav.e2e.cjs
  const nav = p.locator('.tabbar');
  // קישור ללקוח: טלפון מוקטן דביק למעלה (תמיד על המסך בזמן העריכה) + "מסך מלא"
  await p.goto(B + '/events/view?id=l3#portal');
  { const t = p.locator('[data-testid=pv-toggle][aria-expanded=false]'); await p.waitForTimeout(600); if (await t.count()) await t.first().click(); }
  const pv = p.locator('.pv-open');
  await pv.waitFor();
  // הכרטיס בנוי מחלקים מקופלים עם שורת קיצורים דביקה (במקום לשוניות): הקיצור של החלק שנפתח נראה בשורה
  const tab = await p.locator('.acc-jump-b[data-jump=portal]').boundingBox();
  check(tab && tab.x >= 0 && tab.x + tab.width <= 390, 'הקיצור הפעיל ("קישור ללקוח") נראה בשורת הקיצורים');
  await p.evaluate(() => window.scrollBy(0, 1600)); await p.waitForTimeout(400);
  const mini = await p.locator('.phone-wrap .phone').boundingBox();
  const jump = await p.locator('.acc-jump').boundingBox(); // דביקה מתחת לשורת הקיצורים (שגם היא דביקה למעלה)
  check(mini && mini.y >= jump.y + jump.height - 2 && mini.y < jump.y + jump.height + 40 && mini.height <= 844 * 0.42 && mini.height > 200, `תצוגה מקדימה מוקטנת דביקה למעלה גם אחרי גלילה (y=${Math.round(mini?.y)}, גובה ${Math.round(mini?.height)})`);
  // מתג → התצוגה מתעדכנת מהכרטיס (postMessage), בלי לטעון את ה-iframe מחדש
  // couple-ux: כשהכל כבוי יש חלק "הדף יתמלא…", ולכן משווים את כותרות החלקים ולא רק את מספרם
  const secs = () => p.locator('.phone-wrap iframe').evaluate((f) => [...f.contentDocument.querySelectorAll('section h2')].map((h) => h.textContent.trim()).join('|'));
  const before = await secs(), origin = await p.locator('.phone-wrap iframe').evaluate((f) => f.contentWindow.performance.timeOrigin);
  const sw = p.locator('label.switch:has(input[aria-label="הלקוח רואה: 🤝 ספקים"])').first(); // מתג החלק ב"מה הלקוח רואה"
  await sw.scrollIntoViewIfNeeded(); await sw.click(); await p.waitForTimeout(1500);
  const after = await secs(), origin2 = await p.locator('.phone-wrap iframe').evaluate((f) => f.contentWindow.performance.timeOrigin);
  check(after !== before && origin2 === origin, `שינוי מתג מעדכן את התצוגה המקדימה בלי טעינה מחדש (${before}→${after})`);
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

  // ראש כרטיס האירוע בטלפון: הכפתור הראשי בחוץ, השאר מאחורי "⋯"
  await p.goto(B + '/events/view?id=l3#timeline'); await p.locator('.mact-t').first().waitFor();
  const hdrHidden = !(await p.locator('.top a.btn', { hasText: 'PDF' }).isVisible());
  await p.locator('.mact-t').first().click();
  const menuOk = await p.locator('.mact.open .mact-m').isVisible() && await p.locator('.mact.open a', { hasText: 'PDF' }).isVisible();
  check(hdrHidden && menuOk, 'כרטיס אירוע בטלפון: "PDF ללקוח" ו"כרטיס לקוח" מאחורי "⋯"');
  if (OUT) await p.screenshot({ path: `${OUT}/event-header-390.png` });
  await p.keyboard.press('Escape');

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
  await p.goto(B + '/events/view?id=l3#portal'); { const t = p.locator('[data-testid=pv-toggle][aria-expanded=false]'); await p.waitForTimeout(600); if (await t.count()) await t.first().click(); } await p.locator('.pv-open').waitFor();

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

  // מחשב: חלק רחב (1280, פאנל הצד יורד) = התצוגה לצד ודביקה; חלק צר (1100) = התצוגה מעל, מוקטנת, עם "מסך מלא" (חוק הפריסה)
  for (const w of [1280, 1100]) {
    const c = await br.newContext({ viewport: { width: w, height: 800 }, locale: 'he-IL' });
    const d = await c.newPage();
    await login(d);
    await d.goto(B + '/events/view?id=l3#portal');
    await d.locator('.phone-wrap').waitFor();
    await d.waitForTimeout(600);
    if (w === 1280) {
      // גלילה בתוך החלק (לא מעבר לסופו): התצוגה נשארת על המסך
      const room = await d.locator('.portalgrid').evaluate((g) => g.getBoundingClientRect().height - document.querySelector('.phone-wrap').getBoundingClientRect().height);
      await d.mouse.move(w / 2, 400);
      await d.mouse.wheel(0, Math.max(100, Math.min(400, room - 50))); await d.waitForTimeout(400);
      const ph = await d.locator('.phone').boundingBox();
      check(ph && ph.y >= 0 && ph.y < 200 && (await d.locator('.pv-open').isHidden()), `${w}: התצוגה המקדימה לצד, נשארת על המסך בגלילה (y=${Math.round(ph?.y)})`);
    } else {
      const ph = await d.locator('.phone-wrap').boundingBox(), cc = await d.locator('[data-testid=client-control]').boundingBox();
      check(ph.y + ph.height <= cc.y && (await d.locator('.pv-open').isVisible()), `${w}: התצוגה המקדימה מעל "מה הלקוח רואה", עם "מסך מלא"`);
    }
    await c.close();
  }
  await br.close();
  console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
