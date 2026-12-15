// הרצה: scripts/build-demo.sh /demo/rever, מגישים את out-demo ב-:4555 תחת /demo/rever, ואז node tests/e2e/couple-tasks.e2e.cjs
// ב23 / ג7 (14.12): דף הזוג מציג רק את שורות הגאנט "ע"י הזוג" (שם, סטטוס, תאריך יעד), לקריאה בלבד, "אנחנו מעדכנים את הסטטוס. סיימתם משימה? כתבו לנו".
// בלי צ'קליסט ההכנה (ג3). ו-🖨 הדפסת הלו״ז (דף A4 נקי). 1366×768, 1366×657, 1093×560 ו-390
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const out = []; const check = (c, m, extra) => out.push((c ? '✓ ' : '✗ ') + m + (c || !extra ? '' : ' ' + JSON.stringify(extra)));
(async () => {
  const br = await chromium.launch();
  for (const [dev, vp] of [['1366', { width: 1366, height: 768 }], ['1366x657', { width: 1366, height: 657 }], ['1093', { width: 1093, height: 560 }], ['390', { width: 390, height: 844 }]]) {
    const tag = `[${dev}]`;
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: dev === '390', hasTouch: dev === '390' });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(B + '/'); await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700); await p.waitForLoadState('networkidle');
    await p.evaluate((LS) => {
      const db = JSON.parse(localStorage.getItem(LS));
      const plan = db.event_plans.find((x) => x.id === 'l3');
      plan.portal_sections = JSON.stringify({ tasks: true, timeline: true, status: true });
      plan.client_steps = JSON.stringify(['contract']);
      localStorage.setItem(LS, JSON.stringify(db));
    }, LS);

    // 🖨 הדפסת הלו״ז (כרטיס האירוע)
    await p.goto(B + '/events/view?id=l3#timeline'); await p.waitForTimeout(600);
    const pr = p.getByTestId('tl-print');
    check(await pr.isVisible(), `${tag} כפתור 🖨 בלו״ז (גם בטלפון: כל כפתור שבמחשב זמין בטלפון)`);
    await pr.evaluate((b) => b.click()); await p.waitForTimeout(30);
    const html = await p.evaluate(() => { const f = [...document.querySelectorAll('iframe[aria-hidden="true"]')].pop(); return f ? f.contentDocument.documentElement.outerHTML : ''; });
    check(/@page\{size:A4/.test(html) && html.includes('שירן ועומר') && /<tr><td class="t">/.test(html) && !/class="(btn|nav|sidebar)/.test(html), `${tag} דף הדפסה: A4, שם האירוע, שורות הלו״ז, בלי כפתורים (${html.length} תווים)`);

    // דף הזוג
    await p.goto(B + '/e?k=demo-shiran-omer-xxxxxxxxxxxxxxx'); await p.waitForTimeout(500);
    await p.locator('input[autocomplete="one-time-code"]').fill('482913');
    await p.locator('.p-btn').click(); await p.waitForTimeout(900);
    const sec = p.getByTestId('couple-gantt');
    check(await sec.isVisible(), `${tag} דף הזוג: "המשימות שלנו" מהגאנט`);
    check((await p.getByTestId('couple-gantt-src').innerText()).trim() === 'אנחנו מעדכנים את הסטטוס. סיימתם משימה? כתבו לנו', `${tag} "אנחנו מעדכנים את הסטטוס"`);
    const rows = await sec.locator('li').evaluateAll((els) => els.map((e) => ({ t: e.querySelector('b').textContent, s: e.querySelector('.gs').textContent, d: (e.querySelector(':scope > div > span') || {}).textContent || '' })));
    check(rows.length === 2 && rows[0].t === 'הושבה' && rows[1].t === 'תיק אישי' && rows.every((r) => r.s === 'לא התחילה' && /^עד \d+\.\d+/.test(r.d)), `${tag} רק 2 משימות "ע"י הזוג": שם, סטטוס ותאריך`, rows);
    const body = await p.locator('body').innerText();
    check(!body.includes('יום טעימות') && !body.includes('סגירת שאר הספקים') && !body.includes('ע"י הזוג') && !body.includes('מיידי'), `${tag} בלי שורות הצוות ובלי הערות הגאנט`);
    check(await p.locator('.tk-chk, .tk-plus, [data-testid=tk-hint]').count() === 0, `${tag} לקריאה בלבד: בלי סימון ובלי הצעות`);
    check(await p.locator('ul.steps, .ring').count() === 0 && !body.includes('איפה אנחנו עומדים'), `${tag} בלי צ'קליסט ההכנה (ג3), גם כש"סטטוס" נשמר דלוק`);
    check(/הושבה/.test(await p.getByTestId('client-trust').innerText().catch(() => '')), `${tag} "הצעד הבא שלכם" = משימת הגאנט הקרובה`);
    const lay = await sec.evaluate((s) => {
      const r = s.getBoundingClientRect();
      return { over: document.documentElement.scrollWidth - document.documentElement.clientWidth, out: [...s.querySelectorAll('li *')].filter((e) => { const b = e.getBoundingClientRect(); return b.right > r.right + 1 || b.left < r.left - 1; }).length };
    });
    check(lay.over <= 0 && lay.out === 0, `${tag} פריסה: בלי גלילה לרוחב, הכל בתוך הכרטיס`, lay);
    // נגישות: axe על "המשימות שלנו" (ניגודיות וכו', critical / serious)
    await p.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
    const ax = await p.evaluate(async () => (await window.axe.run('#tasks', { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] }, resultTypes: ['violations'] })).violations.filter((v) => v.impact === 'critical' || v.impact === 'serious').map((v) => v.id));
    check(ax.length === 0, `${tag} axe: בלי הפרות חמורות ב"המשימות שלנו"`, ax);
    await sec.screenshot({ path: `${process.env.SHOTS || '/tmp'}/couple-gantt-${dev}.png` }).catch(() => {});
    check(errs.length === 0, `${tag} בלי שגיאות JS ${errs.join('|')}`);
    await ctx.close();
  }
  await br.close(); console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.log(out.join('\n')); console.error(e); process.exit(1); });
