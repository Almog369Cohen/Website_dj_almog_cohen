// משימת לילה dev1, ב-1366×768 (המסך של ליאל): 🔑 רק לעצמי (לא מנהל) · טבלת לידים בגובה אחד, שם בשורה אחת, ⭐ אייקון, "ללא שם" + מייל ·
// משימה ביומן = חלון קטן עם "✓ הושלם" · "X פגישות" רק לקוח חדש / קיים עם פירוט · תפריט צד נגלל, שורת המשתמש בתחתית. סינתטי, דמו
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const bad = [];
const check = (c, m) => (console.log((c ? '✓ ' : '✗ ') + m), c || bad.push(m));
const login = async (p, who = 'גל', pin = '1111') => {
  await p.goto(B + '/'); await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: who }).first().click();
  for (const d of pin) await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);
};
const seed = (LS) => {
  const db = JSON.parse(localStorage.getItem(LS));
  const D = 864e5, now = Date.now();
  const base = { phone: '0500000000', event_type: 'חתונה', source: 'פייסבוק', status: 'talk', created_at: new Date(now - 3 * D).toISOString(), inquiry_at: new Date(now - 3 * D).toISOString().slice(0, 10) };
  db.leads.unshift(
    { ...base, id: 'n1', name: 'זוג עם שם ארוך מאוד מאוד מאוד שלא נגמר אף פעם ועוד ועוד', handling_status: 'לא זמין', last_contact: new Date(now - D).toISOString() },
    { ...base, id: 'n2', name: 'someone@example.com', email: '' },
    { ...base, id: 'n3', name: '', email: 'noname@example.com' },
  );
  const t = new Date(); t.setHours(12, 0, 0, 0);
  const at = (h) => new Date(t.getFullYear(), t.getMonth(), t.getDate(), h).toISOString();
  db.calendar_items.push(
    { id: 'nc1', kind: 'meeting', title: 'פגישה א', start: at(9), cat: 'new_client', source: 'system' },
    { id: 'nc2', kind: 'meeting', title: 'פגישה ב', start: at(10), cat: 'new_client', source: 'system' },
    { id: 'ec1', kind: 'meeting', title: 'סבב אולמות', start: at(11), cat: 'existing_client', source: 'system' },
    { id: 'sc1', kind: 'meeting', title: 'לקוח וספק', start: at(13), cat: 'supplier_client', source: 'system' },
    { id: 'tk1', kind: 'meeting', title: 'לבדוק הצעת מחיר', start: at(14), cat: 'tasks', source: 'google' },
    { id: 'tk2', kind: 'meeting', title: 'משימה: להזמין צלם', start: at(15), cat: 'meeting', source: 'google' },
  );
  // הקטגוריות של המשרד האמיתי (לקוח חדש / קיים / לקוח & ספק), בנוסף למה שבדמו
  const cats = JSON.parse(db.settings[0].calendar_cats || '[]');
  for (const c of [{ id: 'new_client', label: 'פגישה עם לקוח חדש', color: 'violet' }, { id: 'supplier_client', label: 'פגישת לקוח & ספק', color: 'blue' }, { id: 'existing_client', label: 'סבב אולמות\\פגישת לקוח', color: 'gold' }]) if (!cats.some((x) => x.id === c.id)) cats.push(c);
  db.settings[0].calendar_cats = JSON.stringify(cats);
  localStorage.setItem(LS, JSON.stringify(db));
  for (const k of Object.keys(localStorage)) if (k.startsWith('rever-leads-grid') || k.startsWith('rever-cal-tasks') || k === 'rever-cal-hidden') localStorage.removeItem(k);
};

(async () => {
  const br = await chromium.launch();
  const errs = [];
  {
    // ── 1. 🔑 לעובד שאינו מנהל: רק בשורה שלו ──
    const c1 = await br.newContext({ viewport: { width: 1366, height: 768 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
    const p1 = await c1.newPage(); p1.on('pageerror', (e) => errs.push(e.message));
    await login(p1, 'ארד', '3333');
    await p1.goto(B + '/settings#team'); await p1.waitForTimeout(800);
    const keys = await p1.locator('button', { hasText: '🔑' }).evaluateAll((els) => els.map((b) => b.closest('tr')?.textContent ?? ''));
    check(keys.length <= 1 && keys.every((t) => t.includes('ארד')), `1. 🔑 לא מנהל: ${keys.length} כפתורים, רק בשורה של עצמו`);
    await c1.close();
  }
  const ctx = await br.newContext({ viewport: { width: 1366, height: 768 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message));

  // ── 9. טבלת הלידים ──
  await login(p);
  await p.evaluate(seed, LS);
  await p.goto(B + '/leads'); await p.waitForSelector('.lg-tr');
  const nameW = await p.locator('.lg-th.pin').evaluate((e) => Math.round(e.getBoundingClientRect().width));
  check(nameW >= 215, `9. עמודת השם ברירת מחדל ${nameW}px (220, בלי גלילה הצידה ב-1366)`);
  const heights = await p.locator('.lg-tr').evaluateAll((els) => [...new Set(els.slice(0, 40).map((e) => Math.round(e.getBoundingClientRect().height)))]);
  check(heights.length === 1, `9. כל השורות בגובה אחד (${heights.join(',')})`);
  const long = p.locator('.lg-tr', { hasText: 'זוג עם שם ארוך' });
  const l1 = await long.locator('.lg-nm1').evaluate((e) => ({ h: Math.round(e.getBoundingClientRect().height), sw: e.scrollWidth, cw: e.clientWidth }));
  const ico = await long.locator('.imp-ico').count();
  check(l1.h <= 28 && ico === 1, `9. שם ארוך בשורה אחת (${l1.h}px, נחתך ב-…), ⭐ כאייקון`);
  const mail = p.locator('.lg-tr', { hasText: 'someone@example.com' });
  check((await mail.locator('.lg-name').innerText()).trim() === 'ללא שם' && (await mail.locator('.lg-mail').innerText()).trim() === 'someone@example.com', '9. שם שהוא מייל → "ללא שם" + המייל באפור');
  const nn = p.locator('.lg-tr', { hasText: 'noname@example.com' });
  check((await nn.count()) === 1 && (await nn.locator('.lg-name').innerText()).trim() === 'ללא שם', '9. בלי שם → "ללא שם" + המייל');
  const stored = await p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).leads.find((l) => l.id === 'n2').name, LS);
  check(stored === 'someone@example.com', '9. רק תצוגה: הנתון לא השתנה');

  // ── 10. משימה ביומן: חלון קטן עם "✓ הושלם" ──
  await p.evaluate(() => localStorage.setItem('rever-cal-view', 'list'));
  await p.goto(B + '/calendar'); await p.waitForSelector('.gc[data-view="list"]'); await p.waitForTimeout(300);
  for (const [title, id] of [['לבדוק הצעת מחיר', 'tk1'], ['להזמין צלם', 'tk2']]) {
    await p.locator('.sch-card', { hasText: title }).first().click();
    const dlg = p.locator('.modal .tsheet');
    const ok1 = await dlg.waitFor({ timeout: 3000 }).then(() => true, () => false);
    const btn = p.locator('.modal').getByRole('button', { name: '✓ הושלם' });
    const hasBtn = ok1 && (await btn.count()) === 1;
    if (hasBtn) await btn.click();
    await p.waitForTimeout(400);
    const done = await p.evaluate(({ LS, id }) => !!JSON.parse(localStorage.getItem(LS)).calendar_items.find((c) => c.id === id).done_at, { LS, id });
    check(hasBtn && done && p.url().includes('/calendar'), `10. "${title}": חלון קטן, "✓ הושלם" נשמר אצלנו, נשארים ביומן`);
  }

  // ── 12. "X פגישות" ──
  await p.goto(B + '/today'); await p.waitForSelector('.today-grid');
  const sub = await p.locator('.top .sub').innerText();
  const n = /פגישה אחת/.test(sub) ? 1 : /אין פגישות/.test(sub) ? 0 : +(sub.match(/(\d+)\s*פגישות/)?.[1] ?? -1);
  const parts = await p.locator('[data-testid=meet-break] .tag').allInnerTexts();
  const sum = parts.reduce((s, t) => s + +(t.match(/\d+/)?.[0] ?? 0), 0);
  const exp = await p.evaluate((LS) => {
    const db = JSON.parse(localStorage.getItem(LS));
    const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());
    return db.calendar_items.filter((c) => ['new_client', 'existing_client', 'supplier_client', 'meeting'].includes(c.cat || c.kind) && !/^\s*משימה\s*:/.test(c.title) && new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date(c.start)) === d).length;
  }, LS);
  check(n === exp && sum === n && parts.some((t) => t.includes('לקוח חדש')) && parts.some((t) => t.includes('לקוח קיים')) && parts.some((t) => t.includes('לקוח & ספק')), `12. "${n} פגישות" = כל קטגוריות הפגישה (${parts.join(' · ')}); בלי משימות / "משימה: …"`);
  const kpi = await p.locator('.today-kpis .tk', { hasText: /פגיש/ }).locator('b').first().innerText();
  check(+kpi === n, `12. כרטיס "פגישות היום" = ${kpi}`);

  // ── B4: צ'יפים בצבע הקטגוריה; יחיד = "פגישה אחת" ──
  const chipBg = await p.locator('[data-testid=meet-break] .meet-chip').evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
  check(chipBg.length === 3 && new Set(chipBg).size === 3 && !chipBg.includes('rgba(0, 0, 0, 0)'), `B4. צ'יפים בצבעי הקטגוריות (${chipBg.join(' / ')})`);
  await p.screenshot({ path: 'b4-today-seeded.png', clip: { x: 0, y: 0, width: 1366, height: 200 } });
  // פגישה כללית אחת היום (cat=meeting, "פגישה במשרד…"): "פגישה אחת" + צ'יפ "1 כללית", בכרטיס 1
  await p.evaluate((LS) => {
    const db = JSON.parse(localStorage.getItem(LS));
    const t = new Date(); t.setHours(16, 30, 0, 0);
    db.calendar_items = db.calendar_items.filter((c) => !['nc1', 'nc2', 'ec1', 'sc1'].includes(c.id));
    db.calendar_items.push({ id: 'gm1', kind: 'meeting', title: 'פגישה במשרד עם רואה החשבון', start: t.toISOString(), cat: 'meeting', source: 'google' });
    localStorage.setItem(LS, JSON.stringify(db));
  }, LS);
  for (const [w, h] of [[1366, 768], [1093, 560]]) {
    await p.setViewportSize({ width: w, height: h });
    await p.reload(); await p.waitForSelector('.today-grid');
    const sub1 = await p.locator('.top .sub').innerText();
    const chips1 = await p.locator('[data-testid=meet-break] .meet-chip').allInnerTexts();
    const tile = p.locator('.today-kpis .tk', { hasText: /פגיש/ }).first();
    const tileN = (await tile.locator('b').innerText()).trim(), tileL = (await tile.locator('span').first().innerText()).trim();
    check(/פגישה אחת/.test(sub1) && !/0 פגישות|אין פגישות|1 פגישות/.test(sub1) && chips1.map((t) => t.trim()).join('|') === '1 כללית' && tileN === '1' && tileL === 'פגישה היום', `B4/${w}: פגישה כללית נספרת: "${sub1.replace(/\s+/g, ' ')}" · כרטיס ${tileN} "${tileL}"`);
    await p.screenshot({ path: `today-general-${w}.png`, clip: { x: 0, y: 0, width: w, height: 200 } });
  }
  await p.setViewportSize({ width: 1366, height: 768 });

  // ── B7: מקרא היומן ב-1366×768 ──
  await p.evaluate(() => localStorage.setItem('rever-cal-view', 'week'));
  await p.goto(B + '/calendar'); await p.waitForSelector('.gc[data-view="week"]'); await p.waitForTimeout(400);
  const leg = p.locator('.gc-side [data-testid=cal-legend]');
  const lb = await leg.boundingBox();
  const calsTop = (await p.locator('.gc-side .gc-cals').boundingBox()).y;
  const legLabels = (await leg.locator('.gc-leg').allInnerTexts()).map((t) => t.trim());
  const myLabels = (await p.locator('.gc-side .gc-cals .gc-cal').allInnerTexts()).map((t) => t.trim());
  check(lb && lb.y + lb.height <= 768 && lb.height <= 64 && lb.y < calsTop, `B7. מקרא קומפקטי בראש העמודה (${Math.round(lb.height)}px, עד 3 שורות, לפני "היומנים שלי")`);
  check(legLabels.length > 0 && legLabels.every((t) => myLabels.includes(t)), `B7. שמות המקרא כמו ב"היומנים שלי" (${legLabels.join(' · ')})`);
  const lock = await p.evaluate(() => { const e = document.querySelector('.gc [data-gsrc]'); return e ? getComputedStyle(e, '::after').content : 'none-found'; });
  check(lock === '"🔒"', `B7. 🔒 על פריט מגוגל בלי מעבר עכבר (${lock})`);
  await p.screenshot({ path: 'b7-cal-seeded.png' });

  // ── 13. תפריט הצד ב-1366×768 ──
  const navs = await p.locator('.side-nav a.nav').allInnerTexts();
  const vi = navs.findIndex((t) => t.includes('כספת')), si = navs.findIndex((t) => t.includes('הגדרות'));
  check(vi >= 0 && si > vi, `13. הכספת מעל ההגדרות (${navs.map((t) => t.trim()).join(' · ')})`);
  let reach = true;
  for (const t of ['כספת', 'ספקים', 'תבניות', 'הגדרות']) {
    const a = p.locator('.side-nav a.nav', { hasText: t }).first();
    await a.scrollIntoViewIfNeeded();
    const bb = await a.boundingBox();
    if (!bb || bb.y < 0 || bb.y + bb.height > 768) reach = false;
  }
  const foot = await p.locator('.side .userbox').boundingBox();
  check(reach && foot && foot.y + foot.height <= 768, `13. כל הפריטים נגישים בגלילה פנימית, שורת המשתמש בתחתית (${Math.round(foot.y + foot.height)}px)`);
  const pageScroll = await p.evaluate(() => document.querySelector('.side').scrollHeight <= window.innerHeight + 1);
  check(pageScroll, '13. התפריט לא חורג מגובה המסך');
  check(!errs.length, `בלי שגיאות JS ${errs.join(' | ')}`);
  await br.close();
  if (bad.length) { console.log(`✗ ${bad.length} נכשלו`); process.exit(1); }
  console.log('כל הבדיקות עברו');
})();
