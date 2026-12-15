// "📅 פולואפ" בטבלת הלידים: עמודה ליד מצב הטיפול, "+ לקבוע פולואפ" / "מחר 10:00" / אדום באיחור; חלון ליד התא (מחשב) / גיליון (טלפון);
// צ'יפ מהיר נשמר + ביטול; יום בלוח + שעה נשמרים; Enter פותח, Esc סוגר. 1440, 390. סינתטי
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo on :4555 under /demo/rever> && node tests/e2e/followup-col.e2e.cjs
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
  const y = new Date(); y.setDate(y.getDate() - 1); y.setHours(10, 0, 0, 0);
  const base = { phone: '0500000001', event_type: 'חתונה', source: 'בדיקה', status: 'talk', created_at: new Date().toISOString() };
  db.leads.unshift({ ...base, id: 'fu1', name: 'זוג טבלה ריק' }, { ...base, id: 'fu2', name: 'זוג טבלה באיחור', next_followup: y.toISOString() });
  localStorage.setItem(LS, JSON.stringify(db));
};
const fuOf = (p, id) => p.evaluate(({ LS, id }) => JSON.parse(localStorage.getItem(LS)).leads.find((l) => l.id === id)?.next_followup ?? null, { LS, id });
const local = (iso) => { const d = new Date(iso); return [d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()]; };

(async () => {
  const br = await chromium.launch();
  // ── מחשב ──
  {
    const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await login(p); await p.evaluate(seed, LS);
    await p.goto(B + '/leads'); await p.waitForSelector('.lg-tr');
    await p.locator('input.search').fill('זוג טבלה'); await p.waitForTimeout(400);
    const heads = (await p.locator('.lg-head [role=columnheader]').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
    const hi = heads.findIndex((t) => t.includes('מצב טיפול'));
    check(hi >= 0 && heads[hi + 1]?.includes('📅 פולואפ'), `[1440] "📅 פולואפ" מיד אחרי מצב הטיפול (${heads.slice(0, 5).join(' | ')})`);
    const row = (n) => p.locator('.lg-tr', { hasText: n });
    const cell = (n) => row(n).locator('[data-testid=fu-cell]');
    const empty = cell('זוג טבלה ריק');
    const border = await empty.evaluate((e) => getComputedStyle(e).borderStyle);
    check((await empty.innerText()).trim() === '+ לקבוע פולואפ' && border === 'dashed', `[1440] ריק: "+ לקבוע פולואפ" מקווקו`);
    const late = cell('זוג טבלה באיחור');
    const lateColor = await late.evaluate((e) => getComputedStyle(e).color);
    check((await late.innerText()).trim() === 'באיחור · אתמול 10:00' && lateColor === 'rgb(192, 54, 54)', `[1440] באיחור: "${(await late.innerText()).trim()}" אדום`);

    // חלון ליד התא; צ'יפ "מחר" נשמר + נסגר; ביטול מחזיר
    await empty.click();
    const pop = p.locator('[data-testid=fu-popover]');
    await pop.waitFor();
    const cb = await empty.boundingBox(), pb = await pop.boundingBox();
    // מתחת / מעל התא, או לצדו (כשאין מקום) — בלי לכסות את התא
    const vert = Math.abs(pb.y - (cb.y + cb.height)) < 12 || Math.abs(pb.y + pb.height - cb.y) < 12;
    const side = pb.y <= cb.y && pb.y + pb.height >= cb.y + cb.height && (Math.abs(pb.x + pb.width - cb.x) < 12 || Math.abs(pb.x - (cb.x + cb.width)) < 12);
    check(vert || side, `[1440] החלון ליד התא, לא מכסה אותו (${vert ? 'מתחת/מעל' : 'לצד'}; תא ${Math.round(cb.x)},${Math.round(cb.y)} · חלון ${Math.round(pb.x)},${Math.round(pb.y)} ${Math.round(pb.width)}×${Math.round(pb.height)})`);
    check((await pop.locator('h3').innerText()) === 'פולואפ: זוג טבלה ריק', '[1440] כותרת "פולואפ: <שם>"');
    await pop.getByRole('button', { name: 'מחר', exact: true }).click(); await p.waitForTimeout(400);
    const t1 = local(await fuOf(p, 'fu1')); const tm = new Date(); tm.setDate(tm.getDate() + 1);
    check(!(await pop.count()) && t1[2] === tm.getDate() && t1[3] === 10 && (await empty.innerText()).trim() === 'מחר 10:00', `[1440] "מחר": נשמר 10:00, נסגר, בתא "מחר 10:00"`);
    await p.locator('.toast-undo').click(); await p.waitForTimeout(400);
    check((await fuOf(p, 'fu1')) === null && (await empty.innerText()).trim() === '+ לקבוע פולואפ', '[1440] ביטול מחזיר לריק');

    // Enter על התא פותח; Esc סוגר
    await empty.focus(); await p.keyboard.press('Enter'); await pop.waitFor();
    await p.keyboard.press('Escape'); await p.waitForTimeout(200);
    check(!(await pop.count()), '[1440] Enter פותח, Esc סוגר');

    // יום בלוח + שעה 16:00 → שמירה
    await empty.click(); await pop.waitFor();
    const target = new Date(); target.setDate(target.getDate() + 3);
    if (target.getMonth() !== new Date().getMonth()) await pop.getByRole('button', { name: 'החודש הבא' }).click();
    await pop.locator('.fp-d', { hasText: new RegExp('^' + target.getDate() + '$') }).click();
    await pop.locator('.fp-times').getByRole('button', { name: '16:00' }).click();
    const today = pop.locator('.fp-d.today');
    const ring = (await today.count()) ? await today.evaluate((e) => getComputedStyle(e).borderTopColor) : 'n/a';
    const saveTxt = await pop.locator('[data-testid=fu-save]').innerText();
    check(saveTxt.includes(`${target.getDate()}.${target.getMonth() + 1} 16:00`) && saveTxt.startsWith('שמירה · יום'), `[1440] כפתור: "${saveTxt}"; היום מסומן בטבעת (${ring})`);
    await pop.locator('[data-testid=fu-save]').click(); await p.waitForTimeout(400);
    const t2 = local(await fuOf(p, 'fu1'));
    check(t2[2] === target.getDate() && t2[3] === 16 && t2[4] === 0, `[1440] יום + שעה נשמרו (${t2.join('/')})`);
    // ניקוי + ביטול
    await empty.click(); await pop.waitFor();
    await pop.getByRole('button', { name: 'ניקוי' }).click(); await p.waitForTimeout(300);
    const cleared = (await fuOf(p, 'fu1')) === null;
    await p.locator('.toast-undo').click(); await p.waitForTimeout(300);
    check(cleared && local(await fuOf(p, 'fu1'))[3] === 16, '[1440] ניקוי + ביטול');
    if (process.env.OUT) { await empty.click(); await pop.waitFor(); await p.screenshot({ path: `${process.env.OUT}/fu-col-1440.png` }); await p.keyboard.press('Escape'); }
    check(!errs.length, `[1440] בלי שגיאות JS ${errs.join(' | ')}`);
    await ctx.close();
  }
  // ── טלפון ──
  {
    const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: true, hasTouch: true });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await login(p); await p.evaluate(seed, LS);
    await p.goto(B + '/leads'); await p.waitForSelector('.lead-card');
    await p.locator('input.search').first().fill('זוג טבלה'); await p.waitForTimeout(400);
    const card = p.locator('.lead-card', { hasText: 'זוג טבלה ריק' });
    const c = card.locator('.lc2-l3 [data-testid=fu-cell]');
    check((await c.innerText()).trim() === '+ לקבוע פולואפ', '[390] שורה 3 בכרטיס: "+ לקבוע פולואפ"');
    check((await p.locator('.lead-card', { hasText: 'זוג טבלה באיחור' }).locator('[data-testid=fu-cell]').innerText()).trim().startsWith('באיחור · אתמול'), '[390] באיחור בכרטיס');
    await c.click();
    const sheet = p.locator('.sheet-ov .modal');
    await sheet.waitFor();
    const sb = await sheet.boundingBox();
    check(Math.round(sb.y + sb.height) >= 830 && (await sheet.locator('.fp-grid').isVisible()), `[390] גיליון מלמטה עם לוח (תחתית ${Math.round(sb.y + sb.height)})`);
    if (process.env.OUT) await p.screenshot({ path: `${process.env.OUT}/fu-col-390.png` });
    await sheet.getByRole('button', { name: 'שבוע', exact: true }).click(); await p.waitForTimeout(400);
    const t = local(await fuOf(p, 'fu1')); const wk = new Date(); wk.setDate(wk.getDate() + 7);
    check(!(await sheet.count()) && t[2] === wk.getDate() && t[3] === 10 && (await c.innerText()).trim() === `${wk.getDate()}.${wk.getMonth() + 1} 10:00`, `[390] "שבוע" נשמר: "${(await c.innerText()).trim()}"`);
    check(!errs.length, `[390] בלי שגיאות JS ${errs.join(' | ')}`);
    await ctx.close();
  }
  await br.close();
  if (bad.length) { console.log(`✗ ${bad.length} נכשלו`); process.exit(1); }
  console.log('כל הבדיקות עברו');
})();
