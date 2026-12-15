// טבלת הלידים עם 1,200 לידים סינתטיים (דמו): רוחב / סדר / הסתרה נשמרים אחרי רענון, מיון, חיפוש מתחת ל-200ms,
// חלון גלילה (רק השורות שעל המסך ב-DOM), כותרת דביקה ועמודת שם קבועה, עריכת סטאטוס בתוך הטבלה, ובטלפון כרטיסים.
// הרצה: scripts/build-demo.sh /demo/rever && node <serve out-demo on :4555 under /demo/rever> && node tests/e2e/leads-grid.e2e.cjs
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const OUT = process.env.OUT;
const LS = 'rever-crm-demo-v13';
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
const login = async (p) => {
  await p.goto(B + '/');
  await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);
};
const seed = (p) => p.evaluate((LS) => {
  const db = JSON.parse(localStorage.getItem(LS));
  const first = ['נועה', 'דנה', 'שירה', 'מאיה', 'רוני', 'יעל', 'טל', 'הילה'], second = ['אורי', 'יובל', 'עומר', 'איתי', 'רועי', 'גיל', 'עידו', 'נדב'];
  const st = ['פולו אפ', 'לא זמין', 'נקבעה פגישה', 'בוצעה פגישה', ''];
  for (let i = 0; i < 1200; i++) {
    const d = new Date(Date.UTC(2027, i % 12, 1 + (i % 28)));
    db.leads.push({ id: 'syn' + i, name: `${first[i % 8]} ו${second[(i >> 3) % 8]} ${i}`, phone: '05' + String(10000000 + i * 7).padStart(8, '0'), status: 'new', event_type: 'חתונה', source: 'שאלון',
      created_at: new Date(Date.UTC(2026, 0, 1) + i * 3600e3).toISOString(), handling_status: st[i % 5], preferred_date: `${d.getUTCDate()}/${d.getUTCMonth() + 1}/${d.getUTCFullYear()}`,
      guests_text: 'בין 200-300', regions: 'מרכז (רחובות עד הרצליה)', venue: i === 1111 ? 'גן המחט הסודי' : 'אולם ' + (i % 40) });
  }
  localStorage.setItem(LS, JSON.stringify(db));
  for (const k of Object.keys(localStorage)) if (k.startsWith('rever-leads-grid:')) localStorage.removeItem(k);
}, LS);

(async () => {
  const br = await chromium.launch();
  const ctx = await br.newContext({ viewport: { width: 1280, height: 900 }, locale: 'he-IL' });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await login(p); await seed(p);
  await p.goto(B + '/leads'); await p.waitForSelector('.lg-tr');
  const total = await p.locator('.lg-count').innerText();
  check(/1,2\d\d/.test(total), `${total} בטבלה`);
  const cols0 = await p.locator('.lg-th').evaluateAll((els) => els.map((e) => e.dataset.key));
  check(JSON.stringify(cols0) === JSON.stringify(['name', 'phone', 'handling_status', 'next_followup', 'assigned_to', 'preferred_date', 'source']), 'עמודות ברירת המחדל: שם, טלפון (📞 / 💬), סטאטוס, 📅 פולואפ, מטפל, תאריך מועדף, מקור');
  const domRows = await p.locator('.lg-tr').count();
  check(domRows < 60, `חלון גלילה: ${domRows} שורות ב-DOM מתוך 1,200+`);

  // גלילה: כותרת דביקה, עמודת שם קבועה בגלילה לרוחב
  await p.locator('.lg-wrap').evaluate((el) => { el.scrollTop = 30000; el.scrollLeft = -800; });
  await p.waitForTimeout(300);
  const head = await p.locator('.lg-head').boundingBox(), wrap = await p.locator('.lg-wrap').boundingBox();
  check(Math.abs(head.y - wrap.y) < 3, 'כותרת דביקה בגלילה למטה');
  const pin = await p.locator('.lg-tr .lg-td.pin').first().boundingBox();
  check(pin && pin.x + pin.width > wrap.x + wrap.width - 6, 'עמודת השם נשארת בגלילה לרוחב');
  const idx = Number(await p.locator('.lg-tr').first().getAttribute('aria-rowindex'));
  check(idx > 500, `אחרי גלילה מצוירות שורות מהאמצע (שורה ${idx})`);
  await p.locator('.lg-wrap').evaluate((el) => { el.scrollTop = 0; el.scrollLeft = 0; });

  // מיון לפי שם (עברית) ואז הפוך
  await p.locator('.lg-th[data-key=name] .lg-sort').click(); await p.waitForTimeout(200);
  const a1 = await p.locator('.lg-tr .lg-td.pin b').first().innerText();
  await p.locator('.lg-th[data-key=name] .lg-sort').click(); await p.waitForTimeout(200);
  const z1 = await p.locator('.lg-tr .lg-td.pin b').first().innerText();
  check(a1 !== z1 && a1.localeCompare(z1, 'he') < 0, `מיון לפי שם: "${a1}" ← → "${z1}"`);
  // מיון לפי תאריך מועדף (מספרי)
  await p.locator('.lg-th[data-key=preferred_date] .lg-sort').click(); await p.waitForTimeout(200);
  check((await p.locator('.lg-th[data-key=preferred_date]').getAttribute('aria-sort')) === 'ascending', 'מיון לפי תאריך מועדף');

  // רוחב: גרירת הקצה
  const th = p.locator('.lg-th[data-key=preferred_date]');
  await th.scrollIntoViewIfNeeded();
  const w0 = (await th.boundingBox()).width;
  const h = await th.locator('.lg-resize').boundingBox();
  await p.mouse.move(h.x + h.width / 2, h.y + h.height / 2); await p.mouse.down();
  await p.mouse.move(h.x - 80, h.y + h.height / 2, { steps: 6 }); await p.mouse.up();
  await p.waitForTimeout(200);
  const w1 = (await th.boundingBox()).width;
  check(w1 > w0 + 60, `רוחב עמודת תאריך מועדף: ${Math.round(w0)} → ${Math.round(w1)}`);
  // סדר: גרירת "בטיפול של" לפני "מצב טיפול"
  await p.locator('.lg-wrap').evaluate((el) => { el.scrollLeft = 0; }); await p.waitForTimeout(100);
  const from = await p.locator('.lg-th[data-key=assigned_to] .lg-sort').boundingBox(), to = await p.locator('.lg-th[data-key=handling_status]').boundingBox();
  await p.mouse.move(from.x + 20, from.y + from.height / 2); await p.mouse.down();
  await p.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await p.mouse.up();
  await p.waitForTimeout(200);
  const order1 = await p.locator('.lg-th').evaluateAll((els) => els.map((e) => e.dataset.key));
  check(order1.indexOf('assigned_to') < order1.indexOf('handling_status') && order1[0] === 'name', 'גרירה: "בטיפול של" עבר לפני "מצב טיפול" (השם נשאר ראשון)');
  // הסתרה: "מקור", הצגה: "תאריך פניה"
  await p.getByRole('button', { name: '⚙️ עמודות' }).click();
  await p.locator('.lg-col', { hasText: /^\s*מקור/ }).locator('input').uncheck();
  await p.locator('.lg-col', { hasText: /^\s*תאריך פניה/ }).locator('input').check();
  await p.keyboard.press('Escape');
  check(await p.locator('.lg-th[data-key=source]').count() === 0 && await p.locator('.lg-th[data-key=inquiry_at]').count() === 1, 'הסתרת "מקור" והצגת "תאריך פניה"');
  {
    const idx = (await p.locator('.lg-th').evaluateAll((els) => els.map((e) => e.dataset.key))).indexOf('inquiry_at');
    const vals = await p.locator('.lg-tr').evaluateAll((rows, i) => rows.slice(0, 10).map((r) => r.children[i]?.textContent.trim() ?? ''), idx);
    check(vals.length > 0 && vals.every((v) => /^\d{1,2}\.\d{1,2}\.\d{2}( \d{2}:\d{2})?$/.test(v)), `"תאריך פניה" מלא בכל השורות (${vals.slice(0, 3).join(', ')})`);
  }
  const order1b = await p.locator('.lg-th').evaluateAll((els) => els.map((e) => e.dataset.key));
  if (OUT) await p.screenshot({ path: `${OUT}/leads-grid-1280.png` });
  // רענון: הכל נשמר
  await p.reload(); await p.waitForSelector('.lg-tr');
  const order2 = await p.locator('.lg-th').evaluateAll((els) => els.map((e) => e.dataset.key));
  await p.locator('.lg-th[data-key=preferred_date]').scrollIntoViewIfNeeded();
  const w2 = (await p.locator('.lg-th[data-key=preferred_date]').boundingBox()).width;
  check(JSON.stringify(order2) === JSON.stringify(order1b) && Math.abs(w2 - w1) < 2 && !order2.includes('source'), 'אחרי רענון: סדר, רוחב והסתרה נשמרו');
  check((await p.locator('.lg-th[data-key=preferred_date]').getAttribute('aria-sort')) === 'ascending', 'אחרי רענון: המיון נשמר');

  // חיפוש מתחת ל-200ms (מהקלדה ועד שהשורה היחידה מופיעה)
  const ms = await p.evaluate(async () => {
    const inp = document.querySelector('input.search');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const t0 = performance.now();
    set.call(inp, 'המחט הסודי'); inp.dispatchEvent(new Event('input', { bubbles: true }));
    for (;;) {
      await new Promise((r) => requestAnimationFrame(r));
      const rows = document.querySelectorAll('.lg-tr');
      if (rows.length === 1) return performance.now() - t0;
      if (performance.now() - t0 > 3000) return 9999;
    }
  });
  check(ms < 200, `חיפוש ב-1,200+ לידים: ${Math.round(ms)}ms`);
  // עריכת סטאטוס בתוך הטבלה (בלי לעבור לכרטיס)
  const stSel = p.locator('.lg-tr').first().locator('select:not([aria-label="בטיפול של"])').first();
  await stSel.selectOption('לא זמין');
  await p.waitForTimeout(300);
  check(new URL(p.url()).pathname.endsWith('/leads') /* החיפוש / המיון בכתובת (?q / ?sort) */ && (await stSel.inputValue()) === 'לא זמין', 'עריכת סטאטוס בתוך הטבלה, בלי לצאת');
  // לחיצה על שורה פותחת את הליד
  await p.locator('.lg-tr .lg-td.pin').first().click();
  await p.waitForURL(/leads\/view/);
  check(true, 'לחיצה על שורה פותחת את הליד');
  // פולואפ בתוך הטבלה
  await p.goto(B + '/leads'); await p.waitForSelector('.lg-tr');
  await p.locator('input.search').fill('');
  // תא פולואפ = תג / "+ פולואפ" (לא שדה תאריך). לחיצה = חלון הפולואפ, בלי לעבור דף
  const firstName = await p.locator('.lg-tr').first().locator('.lg-name b').innerText();
  await p.locator('.lg-tr').first().locator('.fu-cell').click();
  await p.locator('[data-testid=fu-popover] .fu-quick').getByRole('button', { name: 'שבוע', exact: true }).click(); await p.waitForTimeout(400); // נשמר מיד
  const fuSet = await p.evaluate(({ LS, n }) => !!JSON.parse(localStorage.getItem(LS)).leads.find((l) => l.name === n)?.next_followup, { LS, n: firstName });
  check(new URL(p.url()).pathname.endsWith('/leads') /* החיפוש / המיון בכתובת (?q / ?sort) */ && fuSet, 'פולואפ מתוך הטבלה (חלון, בלי לעבור דף)');
  // סינון: סטאטוס טיפול מהסינון המתקדם (עם מספר), ושני ערכים באותו שדה = או
  await p.locator('.fb-adv').click();
  const opt = (t) => p.locator('.fb-f[data-fkey=status] button', { hasText: t }).first();
  const nFollow = Number((await opt('פולו אפ').locator('i').innerText()).replace(/\D/g, ''));
  const nNA = Number((await opt('לא זמין').locator('i').innerText()).replace(/\D/g, ''));
  await opt('פולו אפ').click(); await p.waitForTimeout(200);
  await opt('לא זמין').click(); await p.waitForTimeout(200);
  await p.locator('.fb-foot .btn.pri').click(); await p.waitForTimeout(200);
  const c2 = Number((await p.locator('.lg-count').innerText()).replace(/\D/g, ''));
  check(c2 === nFollow + nNA, `סטאטוס "פולו אפ" (${nFollow}) או "לא זמין" (${nNA}) = ${c2}`);
  check(await p.locator('.fb-tag').count() === 1 && (await p.locator('.fb-adv i').innerText()) === '1', 'סינון פעיל מוצג + מונה "1" על "סינון מתקדם"');
  // סינון מתקדם מכותרת העמודה: תאריך מועדף במרץ 2027 (וגם = AND)
  await p.locator('.lg-th[data-key=preferred_date] .lg-filter').click();
  const fp = p.locator('.fb-f[data-fkey=preferred]');
  check(await fp.evaluate((el) => el.classList.contains('focus')), '⏷ בכותרת פותח את הסינון על אותו שדה');
  await fp.locator('input[type=date]').first().fill('2027-03-01');
  await fp.locator('input[type=date]').nth(1).fill('2027-03-31');
  const show = await p.locator('.fb-foot .btn.pri').innerText();
  await p.locator('.fb-foot .btn.pri').click(); await p.waitForTimeout(300);
  const c3 = Number((await p.locator('.lg-count').innerText()).replace(/\D/g, ''));
  check(c3 > 0 && c3 < c2 && show.includes(String(c3)), `סטאטוס וגם תאריך מועדף במרץ: ${c3} ("${show}")`);
  if (OUT) await p.screenshot({ path: `${OUT}/leads-filters-1280.png` });
  // תצוגה שמורה: שמירה, ניקוי, החלה; נשארת אחרי רענון
  await p.getByRole('button', { name: /תצוגות/ }).click();
  check(await p.locator('.lv-share input').isEnabled(), 'מנהל (גל): "לשתף עם הצוות" פעיל (עובד: מושבת, והשרת דוחה: tests/lead-filters.test.ts)');
  await p.locator('.lv-name input').fill('פולואפ מרץ');
  await p.locator('.lv-save .btn.pri').click(); await p.waitForTimeout(200);
  await p.keyboard.press('Escape');
  await p.locator('.fb-clear').click(); await p.waitForTimeout(200);
  const all = Number((await p.locator('.lg-count').innerText()).replace(/\D/g, ''));
  await p.reload(); await p.waitForSelector('.lg-tr');
  await p.getByRole('button', { name: /תצוגות/ }).click();
  await p.locator('.lv-apply', { hasText: 'פולואפ מרץ' }).click(); await p.waitForTimeout(300);
  const c4 = Number((await p.locator('.lg-count').innerText()).replace(/\D/g, ''));
  check(all > c3 && c4 === c3, `תצוגה שמורה: נקה הכל → ${all}, החלת "פולואפ מרץ" אחרי רענון → ${c4}`);
  // מצב ריק עם פעולה
  await p.locator('input.search').fill('אין-כזה-ליד-בכלל');
  await p.waitForTimeout(300);
  check((await p.locator('.lg-wrap .empty').innerText()).includes('נקה הכל'), 'מצב ריק: "נקה הכל"');
  check(errs.length === 0, 'בלי שגיאות JS ' + errs.join(' | '));
  await ctx.close();

  // טלפון: כרטיסים, עם מיון
  const m = await br.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'he-IL', isMobile: true, hasTouch: true });
  const q = await m.newPage();
  await login(q); await seed(q);
  await q.goto(B + '/leads'); await q.waitForSelector('.lg-cards .lead-card');
  check(await q.locator('.lg-wrap').count() === 0, 'טלפון: בלי טבלה שגוללת לרוחב');
  const cards = await q.locator('.lg-cards .lead-card').count();
  check(cards <= 60, `טלפון: ${cards} כרטיסים ב-DOM (עוד נטענים בגלילה)`);
  await q.locator('.top .mact-t').click(); // בטלפון המיון מתחת ל-⋯
  await q.locator('select[aria-label=מיון]').selectOption('name:1'); await q.waitForTimeout(300);
  await q.keyboard.press('Escape');
  const mc1 = await q.locator('.lg-cards .lead-card .lc2-name').first().innerText();
  check(mc1.length > 0, `טלפון: מיון לפי שם ("${mc1.trim()}")`);
  await q.locator('.fb-adv').click();
  const panel = await q.locator('.fb-panel').boundingBox();
  const btn = await q.locator('.fb-foot .btn.pri').innerText();
  check(panel && Math.abs(panel.y + panel.height - 844) < 2 && /הצג [\d,]+ לידים/.test(btn), `טלפון: סינון מתקדם בחלונית מלמטה ("${btn}")`);
  if (OUT) await q.screenshot({ path: `${OUT}/leads-filters-390.png` });
  await q.locator('.fb-foot .btn.pri').click();
  const hs = await q.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(hs <= 0, 'טלפון: בלי גלילה לרוחב');
  if (OUT) await q.screenshot({ path: `${OUT}/leads-cards-390.png` });
  await m.close();
  await br.close();
  console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
