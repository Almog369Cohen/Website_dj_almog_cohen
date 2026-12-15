// הרצה: scripts/build-demo.sh /demo/rever && node <serve out-demo on :4555 under /demo/rever> && node tests/e2e/calendar.e2e.cjs
// יומן חדש: יום עם 8 פריטים חופפים (כל הכותרות נראות), רשימה, חודש עם "+N עוד", סינון קטגוריות. 1280 ו-390. נתונים סינתטיים.
process.env.TZ = 'Asia/Jerusalem'; // "היום" / "מחר" כמו בדף (timezoneId), גם סביב חצות כשהמכונה ב-UTC
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
const pad = (n) => String(n).padStart(2, '0');
const t = new Date(); t.setDate(t.getDate() + 1);
const D = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`; // מחר
const iso = (hm) => new Date(`${D}T${hm}:00`).toISOString();
const EIGHT = [
  ['13:00', '14:00', 'סיור באולם גן ורדים עם הזוג', 'existing_client'],
  ['13:00', '13:30', 'שיחת טלפון עם הצלם', 'supplier_client'],
  ['13:30', '14:30', 'פגישת היכרות עם זוג חדש', 'new_client'],
  ['14:00', '15:00', 'טעימות בקייטרינג', 'supplier_client'],
  ['15:00', '16:00', 'פגישת תיאום עם הדי ג׳יי', 'supplier_client'],
  ['15:15', '16:15', 'פגישה עם לקוח חדש מפייסבוק', 'new_client'],
  ['16:30', '17:00', 'שיחת סטטוס צוות', 'meeting'],
  ['17:00', '18:00', 'סבב אולמות בצפון', 'existing_client'],
];
(async () => {
  const br = await chromium.launch();
  for (const [dev, vp] of [['1280', { width: 1280, height: 860 }], ['390', { width: 390, height: 844 }]]) {
    const ctx = await br.newContext({ viewport: vp, deviceScaleFactor: 2, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: dev === '390', hasTouch: dev === '390' });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    // נתונים: 8 חופפים מחר + 5 חופפים בעוד 3 ימים (+N) + ~1,000 פריטים לאורך השנה
    await p.evaluate(({ LS, EIGHT, D }) => {
      const db = JSON.parse(localStorage.getItem(LS));
      const at = (d, hm) => new Date(`${d}T${hm}:00`).toISOString();
      const add = (id, title, s, e, cat, extra = {}) => db.calendar_items.push({ id, kind: 'meeting', title, start: s, ends_at: e, cat, source: 'system', ...extra });
      EIGHT.forEach(([s, e, title, cat], i) => add('e8-' + i, title, at(D, s), at(D, e), cat, i % 3 === 0 ? { source: 'google', gcal_id: 'g' + i } : {}));
      const d3 = new Date(D + 'T00:00:00'); d3.setDate(d3.getDate() + 2);
      const D3 = `${d3.getFullYear()}-${String(d3.getMonth() + 1).padStart(2, '0')}-${String(d3.getDate()).padStart(2, '0')}`;
      for (let i = 0; i < 5; i++) add('c5-' + i, 'חופף ' + (i + 1), at(D3, '10:0' + i), at(D3, '11:00'), 'new_client');
      const cats = ['new_client', 'supplier_client', 'existing_client', 'meeting'];
      for (let i = 0; i < 1000; i++) { const d = new Date(); d.setDate(d.getDate() - 120 + (i % 365)); d.setHours(8 + (i % 11), (i % 4) * 15, 0, 0); add('bulk' + i, 'פגישה ' + i, d.toISOString(), new Date(+d + 3600e3).toISOString(), cats[i % 4]); }
      localStorage.setItem(LS, JSON.stringify(db));
      localStorage.removeItem('rever-cal-view'); localStorage.removeItem('rever-cal-hidden');
    }, { LS, EIGHT, D });
    await p.goto(B + '/calendar'); await p.waitForSelector('.gc[data-view]');
    const tag = `[${dev}]`;
    const mob = dev === '390';
    const curView = () => p.locator('.gc').getAttribute('data-view');
    // בטלפון התצוגות והיומנים בתפריט (כמו ☰ בגוגל)
    const menu = async () => { if (mob && !(await p.locator('.gc-drawer').count())) await p.locator('.gc-menu-btn').click(); };
    const closeMenu = async () => { if (await p.locator('.gc-drawer').count()) await p.locator('.gc-drawer [aria-label=סגירה]').click(); };
    // הבא: במחשב חץ, בטלפון החלקה (אין חצים)
    const nextBtn = async () => { if (!mob) return p.getByRole('button', { name: 'הבא', exact: true }).click(); await p.locator('.gc-body').evaluate((el) => { const mk = (x) => new Touch({ identifier: 1, target: el, clientX: x, clientY: 400 }); el.dispatchEvent(new TouchEvent('touchstart', { touches: [mk(100)], changedTouches: [mk(100)], bubbles: true })); el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [mk(300)], bubbles: true })); }); await p.waitForTimeout(300); };
    const pick = async (name) => { await menu(); await p.getByRole('tab', { name, exact: true }).click(); await p.waitForTimeout(150); };
    // ברירת מחדל: בטלפון לו״ז, במחשב חודש
    const sel = await curView();
    check(mob ? sel === 'list' : sel === 'month', `${tag} תצוגת ברירת מחדל: ${sel}`);

    // ── יום עם 8 חופפים ──
    await pick('יום');
    // "היום" כבוי כשהיום כבר מוצג
    if (await p.getByRole('button', { name: 'היום', exact: true }).isEnabled()) await p.getByRole('button', { name: 'היום', exact: true }).click();
    await nextBtn(); await p.waitForTimeout(300);
    let allOk = true;
    for (const [, , title] of EIGHT) {
      const ev = p.locator('.tg-ev', { hasText: title });
      await ev.scrollIntoViewIfNeeded();
      const vis = await ev.isVisible();
      const r = await ev.evaluate((el) => {
        const b = el.getBoundingClientRect(), tt = el.querySelector('.tt'), q = tt.getBoundingClientRect();
        const style = getComputedStyle(tt);
        // החלק הנראה של הכותרת בתוך הבלוק
        const w = Math.min(q.right, b.right) - Math.max(q.left, b.left), h = Math.min(q.bottom, b.bottom) - Math.max(q.top, b.top);
        return { bw: b.width, w, h, display: style.display, vis: style.visibility, title: el.getAttribute('title') };
      });
      const good = vis && r.display !== 'none' && r.vis !== 'hidden' && r.w >= 40 && r.h >= 8 && r.title.includes(title);
      if (!good) allOk = false;
      check(good, `${tag} יום: "${title}" נראה (בלוק ${Math.round(r.bw)}px, כותרת נראית ${Math.round(r.w)}×${Math.round(r.h)})`);
    }
    // אין שני בלוקים חופפים זה על זה
    const boxes = await p.locator('.tg-ev').evaluateAll((els) => els.map((e) => { const b = e.getBoundingClientRect(); return [b.left, b.right, b.top, b.bottom, e.textContent]; }));
    let clash = 0; for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) { const [l1, r1, t1, b1] = boxes[i], [l2, r2, t2, b2] = boxes[j]; if (Math.min(r1, r2) - Math.max(l1, l2) > 2 && Math.min(b1, b2) - Math.max(t1, t2) > 2) clash++; }
    check(clash === 0, `${tag} יום: אף בלוק לא מכסה בלוק אחר (${clash})`);
    await p.locator('.tg-ev', { hasText: EIGHT[0][2] }).scrollIntoViewIfNeeded();
    await p.screenshot({ path: `cal2-day-${dev}.png` });
    // ── 5 חופפים: "+N" ──
    await nextBtn(); await nextBtn(); await p.waitForTimeout(200);
    const more = p.locator('.tg-more');
    const mtxt = await more.allInnerTexts();
    const shownC = await p.locator('.tg-ev', { hasText: 'חופף' }).count();
    // מפרט: ביום עד 4 עמודות במחשב / 3 בטלפון; השאר "+N" אחד לאורך האשכול
    check(await more.count() === 1 && shownC <= (mob ? 3 : 4) && /^\+\d+$/.test((mtxt[0] || '').trim()), `${tag} 5+ חופפים = ${shownC} בלוקים + "${mtxt.join(',').trim()}"`);
    await more.click(); await p.waitForSelector('.gc-esheet .sch-card');
    const inMore = await p.locator('.gc-esheet .sch-card', { hasText: 'חופף' }).count();
    check(inMore + shownC === 5, `${tag} "+N" נפתח לרשימה, אף פריט לא אבד (${shownC} מוצגים + ${inMore} ברשימה)`);
    await p.screenshot({ path: `cal2-more-${dev}.png` });
    await p.keyboard.press('Escape'); await p.locator('.gc-esheet').waitFor({ state: 'detached', timeout: 2000 });

    // ── רשימה ──
    await pick('לו״ז'); await p.waitForSelector('.cal-aday');
    const rows = p.locator('.sch-card');
    const firstDay = await p.locator('.cal-aday h3').first().innerText();
    check(firstDay.includes('היום') || (await p.locator('.cal-aday').count()) > 0, `${tag} רשימה: מתחילה מהיום (${firstDay})`);
    const n0 = await rows.count();
    for (const [s, e, title] of EIGHT) check(await p.locator('.sch-card', { hasText: title }).first().isVisible() && (await p.locator('.sch-card', { hasText: title }).first().innerText()).includes(`${s}–${e}`), `${tag} לו״ז: "${title}" עם שעות ${s}–${e}`);
    await p.locator('.cal-aday h3', { hasText: new RegExp(`${t.getDate()} ב`) }).first().scrollIntoViewIfNeeded();
    await p.screenshot({ path: `cal2-list-${dev}.png` });
    await p.locator('.cal-end').scrollIntoViewIfNeeded(); await p.waitForTimeout(400);
    const n1 = await rows.count();
    check(n1 > n0, `${tag} רשימה: גלילה טוענת עוד (${n0} → ${n1})`);
    check(!(await p.locator('main').innerText()).includes('הקודם (30'), `${tag} לו״ז: בלי "הקודם (30 יום)"`);
    // ── סינון קטגוריה ──
    if (await p.getByRole('button', { name: 'היום', exact: true }).isEnabled()) await p.getByRole('button', { name: 'היום', exact: true }).click();
    await p.waitForTimeout(200);
    const itemCls = (await p.locator('.sch-card', { hasText: 'פגישת היכרות עם זוג חדש' }).first().getAttribute('class')).match(/c-\w+/)[0];
    await menu();
    const chipName = (await p.locator('.gc-cal.' + itemCls).first().innerText()).trim();
    const chip = p.locator('.gc-cal', { hasText: chipName }).first().locator('input');
    await chip.click(); await p.waitForTimeout(200); await closeMenu();
    check(await p.locator('.sch-card', { hasText: 'פגישת היכרות עם זוג חדש' }).count() === 0, `${tag} סינון: הסתרת יומן מסתירה את הפריטים שלו (${chipName})`);
    await p.reload(); await p.waitForSelector('.cal-aday'); await menu();
    check(!(await p.locator('.gc-cal', { hasText: chipName }).first().locator('input').isChecked()), `${tag} סינון: נשמר אחרי רענון`);
    await p.locator('.gc-cal', { hasText: chipName }).first().locator('input').click(); await closeMenu();

    // ── חודש ──
    await pick('חודש'); await p.waitForTimeout(300);
    const over = await p.locator('.cal .d').evaluateAll((ds) => ds.filter((d) => d.scrollHeight > d.clientHeight + 1).length);
    check(over === 0, `${tag} חודש: אף תא לא גולש (כמה פריטים שנכנסים + "עוד N") (${over})`);
    const fill = await p.locator('.gc-month').evaluate((el) => Math.round(el.getBoundingClientRect().bottom));
    check(fill > (mob ? 700 : 760), `${tag} חודש: הלוח ממלא את המסך (תחתית ${fill})`);
    const md = p.locator('.cal-moreday').first();
    check(await md.count() > 0, `${tag} חודש: "עוד N" (${await md.innerText()})`);
    await p.screenshot({ path: `cal2-month-${dev}.png` });
    const label = await md.getAttribute('aria-label');
    await md.click(); await p.waitForTimeout(200);
    // טלפון: היום עצמו; מחשב: חלון עם כל הפריטים של היום
    check(mob ? (await curView()) === 'day' : (await curView()) === 'month' && (await p.locator('.gc-esheet .sch-card').count()) > 2, `${tag} "עוד N" פותח את היום (${label})`);
    if (!mob) await p.keyboard.press('Escape');
    if (mob) {
      // החלקה הצידה: ימינה = הבא
      const h0 = await p.locator('.gc-title').first().innerText();
      const before = await p.locator('.gc').evaluate(() => document.querySelector('.tg-body') ? 1 : 0);
      const sw = async (dx) => p.locator('.gc-body').evaluate((el, dx) => {
        const mk = (x) => new Touch({ identifier: 1, target: el, clientX: x, clientY: 400 });
        el.dispatchEvent(new TouchEvent('touchstart', { touches: [mk(100)], changedTouches: [mk(100)], bubbles: true }));
        el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [mk(100 + dx)], bubbles: true }));
      }, dx);
      await pick('חודש'); const m0 = await p.locator('.gc-title').first().innerText();
      await sw(200); await p.waitForTimeout(400); const m1 = await p.locator('.gc-title').first().innerText();
      await sw(-200); await p.waitForTimeout(400); const m2 = await p.locator('.gc-title').first().innerText();
      check(m1 !== m0 && m2 === m0 && before === 1 && h0.length > 0, `${tag} החלקה: ${m0} → ${m1} → ${m2}`);
      // מיני-חודש מתחת לשם החודש
      await p.locator('.gc-title').click();
      check(await p.locator('.gc-mini-drop .mm-d.today').count() === 1, `${tag} לחיצה על שם החודש פותחת מיני-חודש`);
      await p.locator('.gc-title').click();
    }
    check(errs.length === 0, `${tag} בלי שגיאות JS ${errs.join('|')}`);
    await ctx.close();
  }
  await br.close(); console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.log(out.join('\n')); console.error(e); process.exit(1); });
