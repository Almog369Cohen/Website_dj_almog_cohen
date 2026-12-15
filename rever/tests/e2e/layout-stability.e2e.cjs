// הרצה: scripts/build-demo.sh /demo/rever && node <serve out-demo on :4555 under /demo/rever> && node tests/e2e/layout-stability.e2e.cjs
// אפס תזוזה בניווט: הכפתורים לא זזים מתחת לאגודל. יומן (יום / שבוע / חודש, 14 צעדים קדימה), פס הימים במשימות,
// ורשימת הלידים בזמן סינון: המיקום (x, y) של כל פקד ושל שורת התוכן הראשונה זהה (±1px) בכל צעד. 390 ו-1440.
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const out = []; const check = (c, m, extra) => out.push((c ? '✓ ' : '✗ ') + m + (c || extra === undefined ? '' : '\n    ' + JSON.stringify(extra).slice(0, 600)));

/** מיקומים של רשימת סלקטורים (הראשון הנראה מכל אחד) */
const snap = (p, sels) => p.evaluate((sels) => sels.map((s) => {
  const e = [...document.querySelectorAll(s)].find((x) => x.getBoundingClientRect().width > 0);
  if (!e) return [s, null];
  const r = e.getBoundingClientRect();
  return [s, [Math.round(r.left), Math.round(r.top), Math.round(r.right)]];
}), sels);
// כותרת: רק תחילת השורה (ימין ב-RTL) והגובה; האורך שלה משתנה עם הטקסט
const diff = (a, b) => a.map(([s, v], i) => [s, v, b[i][1]]).filter(([s, v, w]) => (!v !== !w) || (v && w && v.some((x, k) => (s.includes('title') && k === 0 ? false : Math.abs(x - w[k]) > 1))));

(async () => {
  const br = await chromium.launch();
  for (const [dev, vp] of [['390', { width: 390, height: 844 }], ['1440', { width: 1440, height: 900 }]]) {
    const mob = dev === '390';
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: mob, hasTouch: mob });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(B + '/'); await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);

    // ── יומן ──
    const sels = mob
      ? ['.gc-bar', '.gc-menu-btn', '.gc-title', '.gc-today', '.gc-body']
      : ['.gc-top', '.gc-todaybtn', '.gc-arrows [aria-label="הקודם"]', '.gc-arrows [aria-label="הבא"]', '.gc-title', '.cal-views', '.gc-body'];
    const next = async () => {
      if (!mob) return p.locator('.gc-arrows [aria-label="הבא"]').click();
      // בטלפון אין חצים: מחליקים
      await p.locator('.gc-body').evaluate((el) => {
        const mk = (x) => new Touch({ identifier: 1, target: el, clientX: x, clientY: 400 });
        el.dispatchEvent(new TouchEvent('touchstart', { touches: [mk(100)], changedTouches: [mk(100)], bubbles: true }));
        el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [mk(300)], bubbles: true }));
      });
    };
    for (const v of ['day', 'week', 'month']) {
      await p.evaluate((v) => localStorage.setItem('rever-cal-view', v), v);
      await p.goto(B + '/calendar'); await p.waitForSelector(`.gc[data-view="${v}"]`); await p.waitForTimeout(300);
      const s0 = await snap(p, sels);
      const bad = []; const titles = new Set(); const cursors = new Set();
      for (let i = 0; i < 14; i++) {
        await next(); await p.waitForTimeout(mob ? 300 : 60);
        titles.add(await p.locator('.gc-title').first().innerText()); cursors.add(await p.locator('.gc').getAttribute('data-cursor'));
        const d = diff(s0, await snap(p, sels));
        if (d.length) bad.push([i + 1, d]);
      }
      check(!bad.length && cursors.size === 14, `[${dev}] יומן ${v}: 14 צעדים (${cursors.size} תאריכים, ${titles.size} כותרות), הפקדים והתוכן לא זזים`, bad.slice(0, 3));
    }

    // ── משימות: פס הימים ──
    await p.evaluate(() => localStorage.removeItem('rever-tasks-view'));
    await p.goto(B + '/tasks'); await p.waitForSelector('.tb-views');
    const dayTab = p.getByRole('tab', { name: /היום שלי/ });
    if (await dayTab.count()) await dayTab.click();
    if (await p.locator('.tb-strip').count()) {
      const ts = ['.tb-strip', '.tb-strip-d', '.tb-filters'];
      const t0 = await snap(p, ts); const bad = [];
      const n = await p.locator('.tb-strip-d').count();
      for (let i = 0; i < n; i++) {
        await p.locator('.tb-strip-d').nth(i).click(); await p.waitForTimeout(60);
        const d = diff(t0, await snap(p, ts));
        if (d.length) bad.push([i, d]);
      }
      check(!bad.length, `[${dev}] משימות: ${n} ימים בפס, הפס והסינון לא זזים`, bad.slice(0, 3));
    }

    // ── לידים: סינון בצ'יפים ──
    await p.goto(B + '/leads'); await p.waitForSelector('.fb');
    const ls = ['.fb', '.fb-search', '.fb-chips', '.lg-bar'];
    const l0 = await snap(p, ls); const bad = [];
    const chips = await p.locator('.fb-chips > *').count();
    for (let i = 0; i < Math.min(chips, 6); i++) {
      const c = p.locator('.fb-chips > *').nth(i);
      await c.click(); await p.waitForTimeout(80);
      const d = diff(l0, await snap(p, ls)); if (d.length) bad.push([i, 'on', d]);
      await c.click(); await p.waitForTimeout(80);
    }
    check(!bad.length, `[${dev}] לידים: ${Math.min(chips, 6)} צ'יפים, שורת הסינון והספירה לא זזות`, bad.slice(0, 3));
    check(errs.length === 0, `[${dev}] בלי שגיאות JS ${errs.join('|')}`);
    await ctx.close();
  }
  await br.close(); console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.log(out.join('\n')); console.error(e); process.exit(1); });
