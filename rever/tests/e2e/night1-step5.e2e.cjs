// משימת לילה dev1, שלב 5, ב-1366×768: עמודת הפולואפ נשמרת ל-next_followup, מופיעה ביומן כפולואפ ולא נחתכת ·
// 💬 בתא הטלפון פותח wa.me · ההודעה מה-composer בכרטיס עוברת ל-?text= · מקרא ⭐ מעל הטבלה. סינתטי, דמו
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const bad = [];
const check = (c, m) => (console.log((c ? '✓ ' : '✗ ') + m), c || bad.push(m));
const seed = (LS) => {
  const db = JSON.parse(localStorage.getItem(LS));
  const now = Date.now();
  db.leads.unshift({ id: 'w1', name: 'זוג וואטסאפ בדיקה', phone: '050-1234567', event_type: 'חתונה', source: 'פייסבוק', status: 'talk', handling_status: 'פולו אפ', created_at: new Date(now - 864e5).toISOString(), inquiry_at: new Date(now - 864e5).toISOString().slice(0, 10) });
  localStorage.setItem(LS, JSON.stringify(db));
  for (const k of Object.keys(localStorage)) if (k.startsWith('rever-leads-grid') || k.startsWith('rever-cal-tasks') || k === 'rever-cal-hidden') localStorage.removeItem(k);
  // הצגת עמודת הטלפון (מוסתרת כברירת מחדל)
};

(async () => {
  const br = await chromium.launch();
  const ctx = await br.newContext({ viewport: { width: 1366, height: 768 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.addInitScript(() => { window.__opened = []; window.open = (u) => (window.__opened.push(String(u)), null); });
  await p.goto(B + '/'); await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);
  await p.evaluate(seed, LS);
  await p.goto(B + '/leads'); await p.waitForSelector('.lg-tr');

  // ── B3: ברירת המחדל ב-1366: 📞/💬 גלוי, בלי גלילה הצידה, "מקור" לא חתוך ──
  const cols = await p.locator('.lg-th').evaluateAll((els) => els.map((e) => e.dataset.key));
  const sw = await p.locator('.lg-wrap').evaluate((e) => [e.scrollWidth, e.clientWidth]);
  check(cols.join(',') === 'name,phone,handling_status,next_followup,assigned_to,preferred_date,source', `B3. עמודות: ${cols.join(' · ')}`);
  check(sw[0] <= sw[1] + 1, `B3. בלי גלילה הצידה ב-1366 (${sw[0]} ≤ ${sw[1]})`);
  const srcClip = await p.locator('.lg-tr .lg-td').evaluateAll((els) => els.filter((e) => e.closest('.lg-tr') && e === e.parentElement.lastElementChild).slice(0, 20).filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
  check(srcClip.length === 0, `B3. "מקור" לא חתוך ${srcClip.join(' | ')}`);
  check((await p.locator('.lg-tr .lg-wa').count()) > 0, 'B3. 💬 בטבלה כברירת מחדל');
  await p.screenshot({ path: 'leads-1366-b3.png' });

  // ── 16. מקרא ⭐ ──
  const legend = await p.locator('[data-testid=star-legend]').innerText().catch(() => '');
  check(legend.includes('⭐') && legend.includes('פולואפ / לא זמין') && legend.includes('14 יום'), `16. מקרא: "${legend}"`);

  // ── 14. עמודת הפולואפ ב-1366 ──
  await p.locator('input.search').fill('זוג וואטסאפ'); await p.waitForTimeout(400);
  const row = p.locator('.lg-tr', { hasText: 'זוג וואטסאפ בדיקה' });
  const cell = row.locator('[data-testid=fu-cell]');
  const wrap = await p.locator('.lg-wrap').boundingBox();
  const cb = await cell.boundingBox();
  check(cb && cb.x >= wrap.x && cb.x + cb.width <= wrap.x + wrap.width, `14. תא הפולואפ גלוי בתוך הטבלה ב-1366 (x=${Math.round(cb?.x ?? -1)})`);
  await cell.click();
  await p.locator('[data-testid=fu-popover]').getByRole('button', { name: 'מחר', exact: true }).click(); await p.waitForTimeout(400);
  const txt = (await cell.innerText()).trim();
  const clip = await cell.evaluate((e) => e.scrollWidth > e.clientWidth + 1);
  const fu = await p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).leads.find((l) => l.id === 'w1').next_followup, LS);
  const tm = new Date(); tm.setDate(tm.getDate() + 1);
  check(!!fu && new Date(fu).getDate() === tm.getDate() && new Date(fu).getHours() === 10, `14. נשמר ל-next_followup (${fu})`);
  check(txt === 'מחר 10:00' && !clip, `14. בתא "${txt}", לא נחתך`);
  await p.evaluate(() => localStorage.setItem('rever-cal-view', 'list'));
  await p.goto(B + '/calendar'); await p.waitForSelector('.gc[data-view="list"]'); await p.waitForTimeout(400);
  const calCard = p.locator('.sch-card', { hasText: 'זוג וואטסאפ בדיקה' });
  check((await calCard.count()) >= 1, `14. מופיע ביומן כפולואפ ("${(await calCard.first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 50)}")`);

  // ── 15. 💬 בתא הטלפון ──
  await p.goto(B + '/leads'); await p.waitForSelector('.lg-tr');
  // עמודת הטלפון מוסתרת כברירת מחדל: מציגים אותה (סדר: אחרי השם)
  await p.evaluate(() => { const k = 'rever-leads-grid:m-gal'; const v = JSON.parse(localStorage.getItem(k) || '{}'); v.order = ['name', 'phone', ...(v.order || []).filter((x) => x !== 'phone' && x !== 'name')]; v.hidden = (v.hidden || []).filter((x) => x !== 'phone'); localStorage.setItem(k, JSON.stringify(v)); localStorage.setItem(k + ':fu', '1'); });
  await p.reload(); await p.waitForSelector('.lg-tr');
  await p.locator('input.search').fill('זוג וואטסאפ'); await p.waitForTimeout(400);
  // ב7: 💬 בשורה פותח חלון כתיבה; "שלח" = wa.me עם הטקסט
  await p.locator('.lg-tr', { hasText: 'זוג וואטסאפ בדיקה' }).locator('.lg-wa').click();
  const href = (await p.locator('[data-testid=wa-send]').getAttribute('href').catch(() => null))?.replace(/\?text=.*$/, '') ?? null;
  await p.keyboard.press('Escape');
  const tel = await p.locator('.lg-tr', { hasText: 'זוג וואטסאפ בדיקה' }).locator('a[href^="tel:"]').count();
  check(href === 'https://wa.me/972501234567' && tel === 1, `15. 💬 ליד 📞: ${href}`);

  // ── 15. composer → ?text= ──
  await p.goto(B + '/leads/view?id=w1#wa'); await p.waitForSelector('textarea.compose');
  const msg = 'היי! בדיקה עם רווחים & סימנים ?=#';
  await p.locator('textarea.compose').fill(msg);
  await p.locator('button.btn.wa', { hasText: 'שליחה' }).first().click(); await p.waitForTimeout(500);
  const opened = await p.evaluate(() => window.__opened);
  const u = opened.find((x) => x.startsWith('https://wa.me/'));
  const sent = u ? new URL(u).searchParams.get('text') : null;
  check(sent === msg && u.startsWith('https://wa.me/972501234567'), `15. composer → ?text= (${sent === msg ? 'זהה' : JSON.stringify(sent)})`);
  check(!errs.length, `בלי שגיאות JS ${errs.join(' | ')}`);

  // ── מחשב נייד קטן 1093×560 (תוכן ~800px): כל עמודות ברירת המחדל בלי גלילה ובלי חיתוך ──
  {
    const c2 = await br.newContext({ viewport: { width: 1093, height: 560 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
    const q = await c2.newPage(); const e2 = []; q.on('pageerror', (e) => e2.push(e.message));
    await q.goto(B + '/'); await q.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await q.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await q.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await q.waitForTimeout(700);
    await q.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('rever-leads-grid')) localStorage.removeItem(k); });
    await q.goto(B + '/leads'); await q.waitForSelector('.lg-tr'); await q.waitForTimeout(300);
    const r = await q.evaluate(() => {
      const wrap = document.querySelector('.lg-wrap');
      const wb = wrap.getBoundingClientRect();
      const ths = [...document.querySelectorAll('.lg-th')];
      const out = ths.filter((t) => { const b = t.getBoundingClientRect(); return b.left < wb.left - 1 || b.right > wb.right + 1; }).map((t) => t.dataset.key);
      const cutHead = ths.filter((t) => { const s = t.querySelector('.lg-sort'); return s && s.scrollWidth > s.clientWidth + 1; }).map((t) => t.dataset.key);
      const keys = ths.map((t) => t.dataset.key);
      const cutCells = [];
      for (const row of [...document.querySelectorAll('.lg-tr')].slice(0, 10))
        [...row.children].forEach((td, i) => { if (['phone', 'preferred_date', 'source'].includes(keys[i]) && td.scrollWidth > td.clientWidth + 1) cutCells.push(keys[i] + ':' + td.textContent.trim()); });
      // 📞 והמספר לא חופפים ל-💬
      for (const td of document.querySelectorAll('.lg-td.num')) {
        const a = td.querySelector('a[href^="tel:"]')?.getBoundingClientRect(), w = td.querySelector('.lg-wa')?.getBoundingClientRect(), tb = td.getBoundingClientRect();
        if (a && w && (Math.min(a.right, w.right) - Math.max(a.left, w.left) > 0.5 || a.left < tb.left - 0.5 || w.left < tb.left - 0.5)) cutCells.push('phone-overlap:' + td.textContent.trim());
      }
      return { sw: wrap.scrollWidth, cw: wrap.clientWidth, content: Math.round(wb.width), keys, out, cutHead, cutCells };
    });
    check(r.keys.join(',') === 'name,phone,handling_status,next_followup,assigned_to,preferred_date,source', `1093: כל 7 העמודות (${r.keys.join(' · ')})`);
    check(r.sw <= r.cw + 1 && r.out.length === 0, `1093: בלי גלילה הצידה (${r.sw} ≤ ${r.cw}, תוכן ${r.content}px), כל העמודות בתוך הטבלה`);
    check(r.cutHead.length === 0, `1093: כותרות לא חתוכות ${r.cutHead.join(',')}`);
    check(r.cutCells.length === 0, `1093: טלפון / תאריך מועדף / מקור לא חתוכים ${r.cutCells.join(' | ')}`);
    await q.screenshot({ path: 'leads-1093.png' });
    check(!e2.length, `1093: בלי שגיאות JS ${e2.join(' | ')}`);
    await c2.close();
  }
  await br.close();
  if (bad.length) { console.log(`✗ ${bad.length} נכשלו`); process.exit(1); }
  console.log('כל הבדיקות עברו');
})();
