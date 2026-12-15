// הרצה: scripts/build-demo.sh /demo/rever, מגישים את out-demo ב-:4555 תחת /demo/rever, ואז node tests/e2e/qa-b.e2e.cjs
// ממצאי בודק ב-1366×768: B2 צוות (בלי גלילה הצידה, 🔑 גלוי, placeholder של מייל גוגל), B6 "+ ספק ידני" = טיוטה עד שיש שם,
// B9 דף ספק בלי היסטוריה ריקה / "נסגר ב-0", "פתח בגוגל ↗" במשימה מגוגל, תאריכים lang=he-IL
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const SHOT = process.env.SHOT_DIR;
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
(async () => {
  const br = await chromium.launch();
  const ctx = await br.newContext({ viewport: { width: 1366, height: 768 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(B + '/'); await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);

  // ── B2 צוות ──
  await p.goto(B + '/settings#team'); await p.waitForTimeout(900);
  const tbl = p.locator('table.team-tbl');
  await tbl.scrollIntoViewIfNeeded();
  const w = await tbl.evaluate((t) => ({ t: Math.round(t.getBoundingClientRect().width), c: Math.round(t.closest('.tablewrap').clientWidth), sw: t.closest('.tablewrap').scrollWidth }));
  check(w.sw <= w.c + 1, `B2 טבלת הצוות נכנסת בלי גלילה הצידה (טבלה ${w.t}px, מיכל ${w.c}px)`);
  const keyBtns = p.locator('table.team-tbl button', { hasText: '🔑' });
  const inView = await keyBtns.evaluateAll((els) => els.every((b) => { const r = b.getBoundingClientRect(), c = b.closest('.tablewrap').getBoundingClientRect(); return r.width > 0 && r.left >= c.left - 1 && r.right <= c.right + 1; }));
  check(await keyBtns.count() > 0 && inView, `B2 כל כפתורי 🔑 גלויים בתוך הטבלה (${await keyBtns.count()})`);
  const nameCut = await p.locator('table.team-tbl tbody tr td:first-child b').evaluateAll((els) => els.some((b) => b.scrollWidth > b.clientWidth + 1));
  check(!nameCut, 'B2 שמות העובדים לא חתוכים');
  check(await p.locator('table.team-tbl input[type="checkbox"][aria-label^="רואה מחירים:"]').count() > 0, 'B2 ההרשאות עדיין מתג לכל אחת');
  const ph = await p.locator('table.team-tbl input[type="email"]').first().getAttribute('placeholder');
  check(ph === 'מייל גוגל (לשם היוצר ביומן)', `B2 placeholder: "${ph}"`);
  if (SHOT) await tbl.screenshot({ path: SHOT + '/team-1366.png' });

  // ── B6 "+ ספק ידני" ──
  await p.evaluate((LS) => {
    const db = JSON.parse(localStorage.getItem(LS));
    db.event_plans.find((x) => x.id === 'l3').suppliers = JSON.stringify([{ id: 'a1', category: 'venue', role: 'אולם', name: 'אולם דמו', confirmed: true }]);
    localStorage.setItem(LS, JSON.stringify(db));
  }, LS);
  const sup = () => p.evaluate((LS) => JSON.parse(JSON.parse(localStorage.getItem(LS)).event_plans.find((x) => x.id === 'l3').suppliers), LS);
  await p.goto(B + '/events/view?id=l3#suppliers'); await p.waitForSelector('.evs');
  const cnt0 = (await p.locator('.evs h2').innerText()).match(/\d+\/\d+/)?.[0];
  await p.locator('.evs button', { hasText: '+ ספק שלא ברשימה' }).click();
  check(await p.getByTestId('evs-draft').isVisible() && (await sup()).length === 1, 'B6 לחיצה = טיוטה מקומית, לא נשמרה');
  const cnt1 = (await p.locator('.evs h2').innerText()).match(/\d+\/\d+/)?.[0];
  check(cnt0 === cnt1, `B6 הספירה לא השתנתה (${cnt0} → ${cnt1})`);
  await p.getByLabel('שם הספק החדש').evaluate((e) => e.blur()); await p.waitForTimeout(300); // יציאה בלי שם
  check(await p.getByTestId('evs-draft').count() === 0 && (await sup()).length === 1, 'B6 יציאה בלי שם: הטיוטה נעלמה, כלום לא נשמר');
  await p.locator('.evs button', { hasText: '+ ספק שלא ברשימה' }).click();
  await p.getByLabel('שם הספק החדש').fill('צלם דמו חדש'); await p.getByLabel('שם הספק החדש').press('Enter'); await p.waitForTimeout(400);
  const s2 = await sup();
  check(s2.length === 2 && s2[1].name === 'צלם דמו חדש', `B6 עם שם: נשמר (${s2.map((x) => x.name).join(', ')})`);
  await p.locator('.evs button', { hasText: '+ ספק שלא ברשימה' }).click();
  await p.getByLabel('ביטול הספק החדש').click(); await p.waitForTimeout(200);
  check(await p.getByTestId('evs-draft').count() === 0 && (await sup()).length === 2, 'B6 ✕: הטיוטה בוטלה');

  // ── B9 (א) דף ספק בלי היסטוריה ──
  await p.evaluate((LS) => {
    const db = JSON.parse(localStorage.getItem(LS));
    db.suppliers.push({ id: 'sp-empty', category: 'dj', name: 'ספק בלי היסטוריה', active: true });
    localStorage.setItem(LS, JSON.stringify(db));
  }, LS);
  await p.goto(B + '/suppliers/view?id=sp-empty'); await p.waitForTimeout(700);
  check(await p.getByTestId('vs-history').count() === 0 && await p.locator('h2', { hasText: '🗂️ היסטוריה' }).count() === 0, 'B9א בלי "היסטוריה" ריקה');
  check(await p.getByTestId('vs-chip').count() === 0 && await p.getByText('נסגר ב-0').count() === 0, 'B9א בלי "נסגר ב-0 אירועים"');
  await p.goto(B + '/suppliers/view?id=sp2'); await p.waitForTimeout(700);
  check(await p.getByTestId('vs-history').count() === 1, 'B9א ספק עם היסטוריה: עדיין מוצגת');

  // ── B9 (ב) משימה מגוגל: "פתח בגוגל ↗" גם בלי html_link ──
  await p.evaluate((LS) => {
    const db = JSON.parse(localStorage.getItem(LS));
    const s = new Date(); s.setHours(11, 0, 0, 0);
    db.calendar_items.push({ id: 'g-task-1', kind: 'followup', title: 'משימה מגוגל בלי קישור', start: s.toISOString(), cat: 'tasks', source: 'google', gcal_id: 'gtask1' });
    localStorage.setItem(LS, JSON.stringify(db));
    localStorage.setItem('rever-cal-view', 'list');
  }, LS);
  await p.goto(B + '/calendar'); await p.waitForTimeout(800);
  await p.locator('.sch-card', { hasText: 'משימה מגוגל בלי קישור' }).first().click(); await p.waitForTimeout(400);
  const og = p.getByTestId('open-in-google').first();
  const href = await og.getAttribute('href').catch(() => null);
  check(!!href && /^https:\/\/(www|calendar)\.google\.com\//.test(href) && (await og.getAttribute('target')) === '_blank', `B9ב "פתח בגוגל ↗": ${href}`);

  // ── B9 (ג) תאריכים ──
  check(await p.evaluate(() => document.documentElement.lang) === 'he-IL', 'B9ג <html lang="he-IL">');
  await p.goto(B + '/tasks'); await p.waitForTimeout(600);
  const dates = await p.evaluate(() => [...document.querySelectorAll('input[type="date"]')].map((i) => i.lang));
  check(dates.every((l) => l === 'he-IL'), `B9ג שדות תאריך עם lang="he-IL" (${dates.length})`);
  check(errs.length === 0, `בלי שגיאות JS ${errs.join('|')}`);
  await br.close(); console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.log(out.join('\n')); console.error(e); process.exit(1); });
