// הרצה: scripts/build-demo.sh /demo/rever, מגישים את out-demo ב-:4555 תחת /demo/rever, ואז node tests/e2e/couple-tasks.e2e.cjs
// שלב 7: דף הזוג "סמנו ✓ כשהשלמתם" + הזוג מסמן משימה (נשמר, ושורד רענון), ו-🖨 הדפסת הלו״ז (דף A4 נקי). 1366×768 ו-390
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
(async () => {
  const br = await chromium.launch();
  for (const [dev, vp] of [['1366', { width: 1366, height: 768 }], ['390', { width: 390, height: 844 }]]) {
    const tag = `[${dev}]`;
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: dev === '390', hasTouch: dev === '390' });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(B + '/'); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    await p.evaluate((LS) => {
      const db = JSON.parse(localStorage.getItem(LS));
      const plan = db.event_plans.find((x) => x.id === 'l3');
      plan.portal_sections = JSON.stringify({ tasks: true, timeline: true });
      localStorage.setItem(LS, JSON.stringify(db));
    }, LS);

    // 🖨 הדפסת הלו״ז (כרטיס האירוע)
    await p.goto(B + '/events/view?id=l3#timeline'); await p.waitForTimeout(600);
    const pr = p.getByTestId('tl-print');
    if (dev === '390') check(!(await pr.isVisible()), `${tag} 🖨 רק במחשב (בטלפון מוסתר)`);
    else check(await pr.isVisible(), `${tag} כפתור 🖨 בלו״ז`);
    await pr.evaluate((b) => b.click()); await p.waitForTimeout(30);
    const html = await p.evaluate(() => { const f = [...document.querySelectorAll('iframe[aria-hidden="true"]')].pop(); return f ? f.contentDocument.documentElement.outerHTML : ''; });
    check(/@page\{size:A4/.test(html) && html.includes('שירן ועומר') && /<tr><td class="t">/.test(html) && !/class="(btn|nav|sidebar)/.test(html), `${tag} דף הדפסה: A4, שם האירוע, שורות הלו״ז, בלי כפתורים (${html.length} תווים)`);

    // דף הזוג
    await p.goto(B + '/e?k=demo-shiran-omer-xxxxxxxxxxxxxxx'); await p.waitForTimeout(500);
    await p.locator('input[autocomplete="one-time-code"]').fill('482913');
    await p.locator('.p-btn').click(); await p.waitForTimeout(900);
    const hint = p.getByTestId('tk-hint');
    check(await hint.isVisible() && (await hint.innerText()).trim() === 'סמנו ✓ כשהשלמתם', `${tag} דף הזוג: "${(await hint.innerText().catch(() => '')).trim()}"`);
    const chk = p.locator('.tk-chk[aria-checked="false"]').first();
    const lbl = await chk.getAttribute('aria-label');
    await chk.click(); await p.waitForTimeout(700);
    const title = (lbl || '').replace(/^סימון כבוצע: /, '');
    const saved = await p.evaluate(({ LS, title }) => JSON.parse(JSON.parse(localStorage.getItem(LS)).event_plans.find((x) => x.id === 'l3').client_tasks).find((t) => t.title === title), { LS, title });
    check(saved && saved.done === true, `${tag} הזוג סימן ✓ "${title}" (נשמר)`);
    await p.reload(); await p.waitForTimeout(900);
    check(await p.locator(`.tk-chk[aria-checked="true"][aria-label="לבטל סימון: ${title}"]`).count() === 1, `${tag} אחרי רענון: עדיין מסומן`);
    check(errs.length === 0, `${tag} בלי שגיאות JS ${errs.join('|')}`);
    await ctx.close();
  }
  await br.close(); console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.log(out.join('\n')); console.error(e); process.exit(1); });
