// הרצה: scripts/build-demo.sh /demo/rever && node <serve out-demo on :4555 under /demo/rever> && node tests/e2e/today.e2e.cjs
// מסך הבית: אקורדיון (גם במחשב) שזוכר מצב, כרטיס ריק = שורה אחת, יומן עם 6 + "עוד", בלי מתיחה;
// "נופלים בין הכיסאות": "מחר" / "לא רלוונטי" מורידים את השורה, נשמר ברענון, "ביטול" מחזיר. 1440, 1920, 390.
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const out = []; const check = (c, m, extra) => out.push((c ? '✓ ' : '✗ ') + m + (c || !extra ? '' : '\n    ' + JSON.stringify(extra)));
const seed = (LS) => {
  const db = JSON.parse(localStorage.getItem(LS));
  for (const l of db.leads) if (l.next_followup) delete l.next_followup; // 0 "לחזור היום" = כרטיס ריק
  for (let i = 0; i < 20; i++) { const d = new Date(); d.setDate(d.getDate() + (i % 2)); d.setHours(8 + (i % 12), 0, 0, 0); db.calendar_items.push({ id: 'z' + i, kind: 'meeting', title: 'פגישה ' + i, start: d.toISOString(), ends_at: new Date(+d + 3600e3).toISOString(), cat: 'meeting', source: 'system' }); }
  localStorage.setItem(LS, JSON.stringify(db));
};
const login = async (p) => {
  await p.goto(B + '/'); await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);
};
const leadOf = (p, name) => p.evaluate(({ LS, name }) => JSON.parse(localStorage.getItem(LS)).leads.find((l) => l.name === name), { LS, name });

(async () => {
  const br = await chromium.launch();
  for (const w of [1440, 1920]) {
    const tag = `[${w}]`;
    const ctx = await br.newContext({ viewport: { width: w, height: 900 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await login(p); await p.evaluate(seed, LS);
    await p.goto(B + '/today'); await p.waitForSelector('.today-grid');
    // אין כרטיס שגבוה מהתוכן שלו (בלי מתיחה לגובה העמודה השנייה)
    const tall = await p.locator('.today-main > *, .today-side > *').evaluateAll((els) => els.map((el) => {
      const card = el.matches('.card') ? el : el.querySelector('.card');
      const kids = [...card.children].filter((k) => k.getBoundingClientRect().height > 0);
      const content = kids.reduce((s, k) => s + k.getBoundingClientRect().height, 0) + 48;
      return { id: el.id, h: Math.round(card.getBoundingClientRect().height), content: Math.round(content) };
    }).filter((x) => x.h > x.content * 1.3));
    check(!tall.length, `${tag} אין כרטיס גבוה מ-1.3× התוכן שלו`, tall);
    const empty = await p.locator('.today-empty').evaluateAll((els) => els.map((e) => [e.textContent.trim().slice(0, 30), Math.round(e.getBoundingClientRect().height)]));
    check(empty.length > 0 && empty.every(([, h]) => h < 80), `${tag} כרטיס ריק = שורה אחת (<80px): ${empty.map((e) => e.join(' ')).join(' | ')}`);
    // ריקים בסוף העמודה
    const order = await p.locator('.today-main > *').evaluateAll((els) => els.map((e) => e.classList.contains('today-empty')));
    check(order.indexOf(true) === -1 || order.slice(order.indexOf(true)).every(Boolean), `${tag} כרטיסים ריקים בסוף העמודה`);
    // יומן: היום עד 6 + "עוד"; מחר מקופל עם מספר
    const ag = p.locator('#card-agenda');
    const todayRows = await ag.locator('[data-fold=agenda] > .fold-body > .ag').count();
    check(todayRows <= 6 && (await ag.locator('.today-more').first().innerText()).startsWith('עוד'), `${tag} יומן: ${todayRows} פריטים של היום + "${await ag.locator('.today-more').first().innerText()}"`);
    check(!(await ag.locator('[data-fold=agenda-tomorrow]').getAttribute('open') !== null) && /\d/.test(await ag.locator('[data-fold=agenda-tomorrow] .fold-t').innerText()), `${tag} יומן: "מחר" מקופל, עם מספר`);
    // כל כותרת עם מספר
    const heads = await p.locator('.today-main .fold-t, .today-side .fold > .fold-h .fold-t').allInnerTexts();
    check(heads.every((t) => /\d/.test(t)), `${tag} מספר בכל כותרת: ${heads.map((t) => t.replace(/\s+/g, ' ')).join(' · ')}`);
    // מצב האקורדיון נזכר
    await p.locator('[data-fold=stuck] > summary').click(); await p.waitForTimeout(150);
    await p.reload(); await p.waitForSelector('.today-grid');
    check((await p.locator('[data-fold=stuck]').getAttribute('open')) === null, `${tag} "נופלים בין הכיסאות" נשאר סגור אחרי רענון`);
    await p.locator('[data-fold=stuck] > summary').click();
    // מדד פותח את הכרטיס שלו
    await p.locator('[data-fold=agenda] > summary').click(); await p.waitForTimeout(100);
    { const tile = (await p.locator('.tk', { hasText: 'פגישות היום' }).innerText()).replace(/\s+/g, ' ');
      check(/\b10\b/.test(tile), `${tag} פגישות כלליות נספרות במדד (10 היום): ${tile}`); }
    await p.locator('.tk', { hasText: 'פגישות היום' }).click(); await p.waitForTimeout(300);
    check((await p.locator('[data-fold=agenda]').getAttribute('open')) !== null, `${tag} מדד "פגישות היום" פותח את היומן`);
    if (w === 1440) {
      // שורת "נופלים": מידע + פעולות בשורה
      const row = p.locator('.ag.stuck').first();
      const name = (await row.locator('.stuck-body b').innerText()).trim();
      check(await row.locator('.lead-info .tag').count() >= 3 && await row.getByRole('button', { name: 'מחר' }).isVisible() && await row.getByRole('button', { name: 'לא רלוונטי' }).isVisible(), `${tag} "${name}": מידע + מחר / לא רלוונטי בשורה`);
      await p.screenshot({ path: 'today-1440.png', fullPage: true });
      // "מחר": יוצא מהרשימה, נשמר ברענון; "ביטול" מחזיר
      await row.getByRole('button', { name: 'מחר' }).click(); await p.waitForTimeout(300);
      check(await p.locator('.ag.stuck', { hasText: name }).count() === 0 && /^\d{4}-/.test((await leadOf(p, name)).next_followup || ''), `${tag} "מחר": "${name}" יצא מהרשימה עם פולואפ`);
      await p.locator('.toast-undo').click(); await p.waitForTimeout(300);
      check(await p.locator('.ag.stuck', { hasText: name }).count() === 1 && !(await leadOf(p, name)).next_followup, `${tag} "ביטול" מחזיר את השורה`);
      await p.locator('.ag.stuck', { hasText: name }).getByRole('button', { name: 'מחר' }).click(); await p.waitForTimeout(300);
      await p.reload(); await p.waitForSelector('.today-grid');
      check(await p.locator('.ag.stuck', { hasText: name }).count() === 0, `${tag} "מחר" נשמר אחרי רענון`);
      // "לא רלוונטי"
      const row2 = p.locator('.ag.stuck').first();
      const name2 = (await row2.locator('.stuck-body b').innerText()).trim();
      await row2.getByRole('button', { name: 'לא רלוונטי' }).click(); await p.waitForTimeout(300);
      check(await p.locator('.ag.stuck', { hasText: name2 }).count() === 0 && (await leadOf(p, name2)).status === 'lost', `${tag} "לא רלוונטי": "${name2}" יצא, השלב "ירד מהפרק"`);
      await p.locator('.toast-undo').click(); await p.waitForTimeout(300);
      check((await leadOf(p, name2)).status !== 'lost' && await p.locator('.ag.stuck', { hasText: name2 }).count() === 1, `${tag} "ביטול" מחזיר את "${name2}"`);
      await p.locator('.ag.stuck', { hasText: name2 }).getByRole('button', { name: 'לא רלוונטי' }).click(); await p.waitForTimeout(300);
      await p.reload(); await p.waitForSelector('.today-grid');
      check(await p.locator('.ag.stuck', { hasText: name2 }).count() === 0, `${tag} "לא רלוונטי" נשמר אחרי רענון`);
    }
    check(errs.length === 0, `${tag} בלי שגיאות JS ${errs.join('|')}`);
    await ctx.close();
  }
  // טלפון
  {
    const tag = '[390]';
    const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: true, hasTouch: true });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await login(p); await p.evaluate(seed, LS);
    await p.goto(B + '/today'); await p.waitForSelector('.today-stack');
    // 14.12 (כל מה שבמחשב גם בטלפון): "ביומן" מוצג גם בטלפון, אבל מתחת לכרטיסים. "הבא בתור" ראשון
    const nu = await p.locator('.next-up').boundingBox(), side = await p.locator('.today-side').boundingBox();
    check(await p.locator('.next-up').isVisible() && (!side || side.y > nu.y), `${tag} "הבא בתור" ראשון, "ביומן" מתחת`);
    const sw = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(sw <= 0, `${tag} בלי גלילה לרוחב (${sw})`);
    const row = p.locator('.ag.stuck').first();
    check(await row.locator('a[href^="tel:"]').isVisible() && await row.locator('.mact-t').isVisible() && !(await row.getByRole('button', { name: 'מחר' }).isVisible()), `${tag} שורה: 📞 💬 גלויים, השאר מאחורי ⋯`);
    const name = (await row.locator('.stuck-body b').innerText()).trim();
    await row.locator('.mact-t').click(); await row.getByRole('button', { name: 'מחר' }).click(); await p.waitForTimeout(300);
    check(await p.locator('.ag.stuck', { hasText: name }).count() === 0, `${tag} ⋯ → "מחר": השורה יוצאת`);
    await p.screenshot({ path: 'today-390.png', fullPage: true });
    check(errs.length === 0, `${tag} בלי שגיאות JS ${errs.join('|')}`);
    await ctx.close();
  }
  await br.close(); console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.log(out.join('\n')); console.error(e); process.exit(1); });
