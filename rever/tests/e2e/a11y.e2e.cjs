// נגישות (WCAG 2.2 AA) עם axe-core על כל המסכים, ב-390 וב-1440. נכשל על כל הפרה ברמת critical / serious.
// הרצה: scripts/build-demo.sh /demo/rever && node <serve out-demo on :4555 under /demo/rever> && node tests/e2e/a11y.e2e.cjs [--all]
//   --all: מדפיס גם הפרות moderate / minor (לדוח), בלי להיכשל עליהן
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const AXE = require.resolve('axe-core/axe.min.js');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const ALL = process.argv.includes('--all');
// כל מסכי הצוות (נתוני הדמו). כרטיס אירוע: גם עם "קישור ללקוח" פתוח (מתגים, תצוגה מקדימה)
const SCREENS = ['/today', '/tasks', '/leads', '/leads/view?id=l3', '/calendar', '/events', '/events/view?id=l3', '/events/view?id=l3#portal', '/suppliers', '/messages', '/finance', '/balance', '/settings'];
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

(async () => {
  const br = await chromium.launch();
  const bad = [];
  const checks = [];
  const check = (c, m) => (checks.push((c ? '✓ ' : '✗ ') + m), c || bad.push('✗ ' + m));
  const seen = new Map();
  for (const [dev, vp] of [['390', { width: 390, height: 844 }], ['1440', { width: 1440, height: 900 }]]) {
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: dev === '390', hasTouch: dev === '390' });
    const p = await ctx.newPage();
    await p.goto(B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    for (const s of [...SCREENS, 'login']) {
      if (s === 'login') {
        // מסך הכניסה (בלי עובד מחובר)
        const c2 = await br.newContext({ viewport: vp, locale: 'he-IL', isMobile: dev === '390', hasTouch: dev === '390' });
        const q = await c2.newPage();
        await q.goto(B + '/'); await q.waitForSelector('.staffbtn');
        await run(q, dev, 'כניסה');
        await c2.close();
        continue;
      }
      await p.goto(B + s); await p.waitForTimeout(1200);
      await run(p, dev, s);
    }
    // ── חלון (מודאל אמיתי): פוקוס בפנים, Tab לא יוצא, הרקע inert, Esc סוגר והפוקוס חוזר למי שפתח ──
    await p.goto(B + '/tasks'); await p.waitForSelector('.tb-views');
    await p.getByRole('tab', { name: /לפי זמן/ }).click();
    const opener = p.locator('.tb-row .tb-title').first();
    await opener.focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(400);
    const dlg = p.locator('[role=dialog][aria-modal=true]');
    check(await dlg.count() === 1, `[${dev}] חלון משימה: role=dialog + aria-modal`);
    // מסך מגע (pointer:coarse): הפוקוס על כותרת החלון (tabIndex=-1), כדי שהמקלדת לא תקפוץ ותסתיר את הבחירות
    check(await p.evaluate(() => !!document.activeElement?.closest('[role=dialog]') && (matchMedia('(pointer:coarse)').matches ? /^H[1-3]$/.test(document.activeElement.tagName) : /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName))), `[${dev}] חלון: הפוקוס בתוך החלון (שדה ראשון; במגע: הכותרת)`);
    check(await p.evaluate(() => [...document.body.children].filter((e) => !e.classList.contains('layer-host')).every((e) => e.hasAttribute('inert') || e.tagName === 'SCRIPT' || e.tagName === 'NEXT-ROUTE-ANNOUNCER')), `[${dev}] חלון: כל השאר inert`);
    let out = false;
    for (let i = 0; i < 25; i++) { await p.keyboard.press('Tab'); if (!(await p.evaluate(() => !!document.activeElement?.closest('[role=dialog]')))) out = true; }
    for (let i = 0; i < 5; i++) { await p.keyboard.press('Shift+Tab'); if (!(await p.evaluate(() => !!document.activeElement?.closest('[role=dialog]')))) out = true; }
    check(!out, `[${dev}] חלון: Tab / Shift+Tab נשארים בתוך החלון`);
    await run(p, dev, 'חלון משימה');
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    check(await dlg.count() === 0 && await p.evaluate(() => document.activeElement?.classList.contains('tb-title')), `[${dev}] חלון: Esc סוגר והפוקוס חוזר למי שפתח`);
    check(await p.evaluate(() => ![...document.body.children].some((e) => e.hasAttribute('inert'))), `[${dev}] חלון: אחרי הסגירה שום דבר לא נשאר inert`);
    // ⌘K / Ctrl+K: אותו חלון
    await p.keyboard.press('Control+k'); await p.waitForTimeout(300);
    check(await p.locator('[role=dialog][aria-modal=true]').count() === 1 && await p.evaluate(() => document.activeElement?.getAttribute('type') === 'search'), `[${dev}] חיפוש (⌘K): חלון עם פוקוס בשדה החיפוש`);
    await run(p, dev, 'חיפוש ⌘K');
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    check(await p.locator('[role=dialog]').count() === 0, `[${dev}] חיפוש: Esc סוגר`);
    await ctx.close();
  }
  // ── מקלדת: "דלג לתוכן" הוא הטאב הראשון ומעביר את הפוקוס לתוכן; מסגרת פוקוס גלויה ──
  {
    const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
    const p = await ctx.newPage();
    await p.goto(B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    await p.goto(B + '/leads');
    await p.waitForTimeout(700);
    await p.keyboard.press('Tab');
    const sk = await p.evaluate(() => { const a = document.activeElement; const b = a.getBoundingClientRect(); return { cls: a.className, txt: a.textContent, vis: b.top >= 0 && b.height > 20, outline: getComputedStyle(a).outlineStyle }; });
    check(sk.cls === 'skip-link' && sk.txt === 'דלג לתוכן' && sk.vis, '[1440] Tab ראשון: "דלג לתוכן" גלוי');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(200);
    check(await p.evaluate(() => document.activeElement?.id === 'main-content'), '[1440] Enter: הפוקוס עובר לתוכן');
    await p.keyboard.press('Tab');
    const f = await p.evaluate(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2; });
    check(f, '[1440] הטאב הבא: מסגרת פוקוס גלויה (2px)');
    await ctx.close();
  }
  // ── 320px (WCAG 1.4.10 Reflow): אין גלילה לרוחב באף מסך ──
  {
    const ctx = await br.newContext({ viewport: { width: 320, height: 640 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    await p.goto(B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    for (const s of SCREENS) {
      await p.goto(B + s);
      await p.waitForTimeout(700);
      await p.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true))); // כולל חלקים סגורים (הגדרות)
      await p.waitForTimeout(200);
      const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      check(over <= 0, `[320] ${s}: בלי גלילה לרוחב${over > 0 ? ` (+${over}px)` : ''}`);
    }
    await ctx.close();
  }
  async function run(page, dev, name) {
    await page.addScriptTag({ path: AXE });
    const r = await page.evaluate(async (tags) => {
      const res = await window.axe.run(document, { runOnly: { type: 'tag', values: tags }, iframes: false, resultTypes: ['violations'] });
      return res.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 4).map((n) => n.target.join(' ') + (n.failureSummary ? ' :: ' + n.failureSummary.split('\n').slice(1, 2).join(' ').slice(0, 140) : '')), n: v.nodes.length }));
    }, TAGS);
    for (const v of r) {
      const serious = v.impact === 'critical' || v.impact === 'serious';
      if (!serious && !ALL) continue;
      const line = `${serious ? '✗' : '·'} [${dev}] ${name} · ${v.impact} · ${v.id} (${v.n}) ${v.help}\n      ${v.nodes.join('\n      ')}`;
      if (serious) bad.push(line);
      seen.set(v.id, (seen.get(v.id) ?? 0) + v.n);
      console.log(line);
    }
  }
  await br.close();
  console.log(checks.join('\n'));
  console.log('\nסיכום לפי כלל:', JSON.stringify(Object.fromEntries(seen)));
  console.log(bad.length ? `✗ ${bad.length} הפרות critical/serious` : '✓ אפס הפרות critical/serious בכל המסכים (390 + 1440)');
  process.exit(bad.length ? 1 : 0);
})();
