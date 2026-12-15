// שורת הקיצורים בכרטיס אירוע: הקיצור המודגש = החלק שעל המסך (בקפיצה, בקישור עם #, ובגלילה),
// והשורה נכנסת כולה, או גוללת עם דהייה רק בקצה שיש אחריו עוד (בלי צ'יפ חתוך בלי סימן).
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo on :4555 under /demo/rever> && node tests/e2e/acc-jump.e2e.cjs
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';

(async () => {
  const br = await chromium.launch();
  const bad = [];
  const check = (c, m) => (console.log((c ? '✓ ' : '✗ ') + m), c || bad.push(m));
  for (const [dev, vp] of [['1366', { width: 1366, height: 768 }], ['1440', { width: 1440, height: 900 }], ['1920', { width: 1920, height: 1080 }], ['390', { width: 390, height: 844 }]]) {
    const phone = dev === '390';
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: phone, hasTouch: phone });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    await p.goto(B + '/events/view?id=l3');
    await p.waitForSelector('.acc-jump');
    await p.waitForTimeout(400);
    const ids = await p.locator('.acc-jump-b').evaluateAll((els) => els.map((e) => e.dataset.jump));
    const cur = () => p.locator('.acc-jump-b.cur').getAttribute('data-jump').catch(() => null);
    // החלק שעל המסך: הראשון שהתחתית שלו מתחת לשורת הקיצורים (מה שרואים ממש מתחת לשורה)
    const onScreen = () => p.evaluate(() => {
      const bar = document.querySelector('.acc-jump').getBoundingClientRect().bottom;
      const f = [...document.querySelectorAll('.ev-main > details.fold')].find((d) => d.getBoundingClientRect().bottom > bar + 24);
      return f?.dataset.fold ?? null;
    });

    // ── 1. לחיצה על כל קיצור ──
    const wrong = [];
    for (const id of ids) {
      await p.locator(`.acc-jump-b[data-jump="${id}"]`).click();
      await p.waitForTimeout(1600);
      // החלק נוחת מתחת לשורה; בסוף הדף (אין לאן לגלול) מספיק שהוא על המסך
      const c = await cur(), s = await onScreen();
      const vis = await p.locator(`details.fold[data-fold="${id}"]`).evaluate((d) => { const r = d.getBoundingClientRect(); const bar = document.querySelector('.acc-jump').getBoundingClientRect().bottom; const end = innerHeight + scrollY >= document.documentElement.scrollHeight - 4; return r.top < innerHeight && r.bottom > bar && (end || Math.abs(r.top - parseFloat(getComputedStyle(d).scrollMarginTop)) <= 8); });
      if (c !== id || !vis || (s !== id && !(await p.evaluate(() => innerHeight + scrollY >= document.documentElement.scrollHeight - 4)))) wrong.push(`${id}: מודגש ${c}, על המסך ${s}`);
    }
    check(wrong.length === 0, `[${dev}] קפיצה לכל חלק: הקיצור המודגש = החלק שעל המסך${wrong.length ? ' · ' + wrong.join(' | ') : ''}`);

    // ── 2. קישור עם # ──
    for (const id of ['suppliers', 'payments']) {
      if (!ids.includes(id)) continue;
      await p.goto(B + '/events/view?id=l3#' + id);
      await p.waitForTimeout(1000);
      const c = await cur(), s = await onScreen();
      check(c === s, `[${dev}] #${id}: מודגש ${c}, על המסך ${s}`);
    }

    // ── 3. גלילה: אחרי גלילה ידנית, המודגש = מה שעל המסך ──
    await p.goto(B + '/events/view?id=l3');
    await p.waitForTimeout(600);
    const mism = [];
    for (let i = 0; i < 6; i++) {
      await p.mouse.move(vp.width / 2, vp.height / 2);
      await p.mouse.wheel(0, 350);
      await p.waitForTimeout(250);
      const c = await cur(), s = await onScreen();
      if (c && s && c !== s) mism.push(`${c}≠${s}`);
    }
    check(mism.length === 0, `[${dev}] בגלילה: המודגש תואם${mism.length ? ' · ' + mism.join(' ') : ''}`);

    // ── 4. השורה: נכנסת, או דהייה בקצה שיש אחריו עוד ──
    await p.evaluate(() => window.scrollTo(0, 0));
    await p.waitForTimeout(300);
    const nav = await p.locator('.acc-jump').evaluate((n) => {
      const r = n.getBoundingClientRect();
      const chips = [...n.querySelectorAll('.acc-jump-b')].map((c) => c.getBoundingClientRect());
      const cut = chips.filter((c) => (c.left < r.left - 1 && c.right > r.left + 1) || (c.right > r.right + 1 && c.left < r.right - 1)).length;
      return { over: n.scrollWidth - n.clientWidth, fade: n.dataset.fade || '', mask: getComputedStyle(n).maskImage || getComputedStyle(n).webkitMaskImage, cut };
    });
    if (nav.over <= 1) check(nav.fade === '' && nav.cut === 0, `[${dev}] שורת הקיצורים נכנסת כולה`);
    else check(/end/.test(nav.fade) && nav.mask && nav.mask !== 'none', `[${dev}] שורה גוללת (${nav.over}px): דהייה בקצה "${nav.fade}"`);
    if (nav.over > 1) {
      await p.locator('.acc-jump').evaluate((n) => (n.scrollLeft = -n.scrollWidth));
      await p.waitForTimeout(200);
      const f2 = await p.locator('.acc-jump').getAttribute('data-fade');
      check(f2 === 'start', `[${dev}] בסוף הגלילה: דהייה רק בהתחלה (${f2})`);
    }
    check(errs.length === 0, `[${dev}] בלי שגיאות בדף${errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''}`);
    await ctx.close();
  }
  await br.close();
  console.log(bad.length ? `\n✗ ${bad.length} נכשלו` : '\n✓ הכל עבר');
  process.exit(bad.length ? 1 : 0);
})();
