// ⭐ חשוב: "לא זמין" עם פולואפ עתידי עדיין ב"נופלים בין הכיסאות", ראשון, עם ⭐ וספירה לאחור; תג בכרטיס וברשימה; צ'יפ "⭐ חשובים". 390, 1440. סינתטי
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo on :4555 under /demo/rever> && node tests/e2e/important.e2e.cjs
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const bad = [];
const check = (c, m) => (console.log((c ? '✓ ' : '✗ ') + m), c || bad.push(m));
const login = async (p) => {
  await p.goto(B + '/'); await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);
};
const seed = (LS) => {
  const db = JSON.parse(localStorage.getItem(LS));
  const me = db.members.find((m) => m.name.startsWith('גל'));
  const D = 864e5, now = Date.now();
  const base = { phone: '0500000000', event_type: 'חתונה', source: 'בדיקה', status: 'talk', assigned_to: me.id, created_at: new Date(now - 40 * D).toISOString() };
  db.leads.push({ ...base, id: 'imp1', name: 'זוג חשוב לבדיקה', handling_status: 'לא זמין', last_contact: new Date(now - 2 * D - 36e5).toISOString(), next_followup: new Date(now + 5 * D).toISOString() });
  db.leads.push({ ...base, id: 'imp2', name: 'זוג פולואפ ישן', handling_status: 'פולו  אפ', last_contact: new Date(now - 30 * D).toISOString() });
  localStorage.setItem(LS, JSON.stringify(db));
};

(async () => {
  const br = await chromium.launch();
  for (const [dev, vp] of [['390', { width: 390, height: 844 }], ['1440', { width: 1440, height: 900 }]]) {
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', ...(dev === '390' ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await login(p); await p.evaluate(seed, LS);
    await p.goto(B + '/today'); await p.waitForSelector('#card-stuck');
    await p.locator('details[data-fold="stuck"]').evaluate((d) => (d.open = true)).catch(() => {});
    const row = p.locator('.ag.stuck', { hasText: 'זוג חשוב לבדיקה' });
    await row.waitFor();
    const first = (await p.locator('#card-stuck .ag.stuck').first().innerText()).includes('זוג חשוב לבדיקה');
    check(first && (await row.getAttribute('data-imp')) === '1', `[${dev}] "לא זמין" עם פולואפ עתידי: ב"נופלים בין הכיסאות", ראשון`);
    const badge = row.locator('.imp-tag');
    const bg = await badge.evaluate((e) => getComputedStyle(e).backgroundColor);
    check((await badge.innerText()).includes('⭐ חשוב') && bg !== 'rgba(0, 0, 0, 0)', `[${dev}] תג "⭐ חשוב" צבוע (${bg})`);
    check((await row.locator('.imp-left').innerText()).trim() === 'נשאר 12 ימים', `[${dev}] ספירה לאחור: "${(await row.locator('.imp-left').innerText()).trim()}"`);
    const head = await p.locator('#card-stuck').innerText();
    check(/\(\d+ חשובים\)/.test(head), `[${dev}] כותרת: "(N חשובים)"`);
    const old = p.locator('.ag.stuck', { hasText: 'זוג פולואפ ישן' });
    check((await old.count()) === 0 || ((await old.first().getAttribute('data-imp')) !== '1' && (await old.first().locator('.imp-tag').count()) === 0), `[${dev}] אחרי 14 יום: בלי ⭐`);
    check((await row.locator('button:not(.stuck-body)').count()) >= 1, `[${dev}] הפעולות בשורה נשארו (${(await row.locator('button:not(.stuck-body)').allInnerTexts()).join(' · ').replace(/\s+/g, ' ')})`);

    // רשימת הלידים: צ'יפ "⭐ חשובים" + תג ליד השם
    await p.goto(B + '/leads'); await p.waitForSelector('.lg-count', { state: 'attached' });
    const chip = p.locator('.fb-chips .fl', { hasText: '⭐ חשובים' });
    check(await chip.isVisible(), `[${dev}] צ'יפ "${(await chip.innerText()).replace(/\s+/g, ' ')}"`);
    await chip.click(); await p.waitForTimeout(300);
    const n = +(await p.locator('.lg-count').textContent()).replace(/\D/g, '');
    const names = await p.locator(dev === '390' ? '.lead-card' : '.lg-row, [role=row]').allInnerTexts();
    check(n >= 1 && names.some((t) => t.includes('זוג חשוב לבדיקה') && t.includes('⭐')) && !names.some((t) => t.includes('זוג פולואפ ישן')), `[${dev}] סינון חשובים: ${n}, עם ⭐ ליד השם`);

    // כרטיס הליד
    await p.goto(B + '/leads/view?id=imp1'); await p.waitForSelector('.lead-hero');
    check((await p.locator('.lead-hero .imp-tag').innerText()).includes('⭐ חשוב') && (await p.locator('.lead-hero .imp-left').innerText()).includes('12'), `[${dev}] כרטיס: "⭐ חשוב · נשאר 12 ימים"`);
    if (process.env.OUT) await p.screenshot({ path: `${process.env.OUT}/important-${dev}.png` });
    check(!errs.length, `[${dev}] בלי שגיאות JS ${errs.join(' | ')}`);
    await ctx.close();
  }
  await br.close();
  if (bad.length) { console.log(`✗ ${bad.length} נכשלו`); process.exit(1); }
  console.log('כל הבדיקות עברו');
})();
