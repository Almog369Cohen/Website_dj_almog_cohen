// הרצה: scripts/build-demo.sh /demo/rever && node <serve out-demo on :4555 under /demo/rever> && node tests/e2e/calendar-spec.e2e.cjs
// מפרט היומן (כמו Google Calendar באייפון), בדיקות קבלה: 390×844, שעון 08.12.2026 11:20 (ירושלים), נתונים צפופים:
// חד״כ יומי 09:30 (מגוגל, חוזר), 5–13 משימות חופפות של 15–30 דק׳ ביום (חלקן בוצעו), יומנים אישיים p_*, פגישות.
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const out = []; const check = (c, m, extra) => out.push((c ? '✓ ' : '✗ ') + m + (c || extra === undefined ? '' : '\n    ' + JSON.stringify(extra)));
const NOW = new Date('2026-12-08T11:20:00+02:00');

const seed = ({ LS }) => {
  const db = JSON.parse(localStorage.getItem(LS));
  const at = (d, hm) => new Date(`${d}T${hm}:00+02:00`).toISOString();
  const day = (n) => { const x = new Date('2026-12-08T12:00:00+02:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
  for (const m of db.members) if (m.name === 'ליאל') m.google_email = 'liel@rever.example';
  db.settings[0].calendar_cats = JSON.stringify([
    { id: 'tour', label: 'סיור באולם', color: 'blue' },
    { id: 'team', label: 'צוות', color: 'gray' },
    { id: 'p_liel', label: 'liel@rever.example', color: 'pink', gcal_calendar_id: 'liel@rever.example', gcal_calendar_name: 'liel@rever.example' },
    { id: 'p_gal', label: 'gal@rever.example', color: 'gold', gcal_calendar_id: 'gal@rever.example', gcal_calendar_name: 'gal@rever.example' },
    { id: 'p_arad', label: 'arad@rever.example', color: 'red', gcal_calendar_id: 'arad@rever.example', gcal_calendar_name: 'arad@rever.example' },
  ]);
  db.calendar_items = db.calendar_items.filter((c) => c.source !== 'google');
  for (let n = -10; n <= 20; n++) {
    const d = day(n);
    db.calendar_items.push({ id: 'hd' + n, kind: 'meeting', title: 'חד״כ', start: at(d, '09:30'), ends_at: at(d, '10:00'), cat: 'p_liel', source: 'google', gcal_id: 'g-hd' + n, recurring_event_id: 'r-hd', creator_email: 'liel@rever.example', html_link: 'https://calendar.google.com/event?eid=x' + n });
    const k = 5 + ((n + 20) % 9); // 5–13 משימות ביום
    for (let i = 0; i < k; i++) {
      const h = 10 + Math.floor(i / 3), m = (i % 3) * 15;
      const s = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      const e = `${String(h).padStart(2, '0')}:${String(m + 15 + (i % 2) * 15).padStart(2, '0').replace('60', '59')}`;
      db.calendar_items.push({ id: `tk${n}_${i}`, kind: 'followup', title: `משימה ${['לשלוח', 'להתקשר', 'לאשר', 'לבדוק'][i % 4]} ${i + 1}`, start: at(d, s), ends_at: at(d, e), cat: 'tasks', source: i % 4 === 0 ? 'google' : 'system', ...(i % 5 === 0 ? { done_at: at(d, '08:00') } : {}) });
    }
    if (n % 2 === 0) db.calendar_items.push({ id: 'mt' + n, kind: 'meeting', title: 'פגישת היכרות עם זוג', start: at(d, '10:00'), ends_at: at(d, '11:00'), cat: 'meeting', source: 'system' });
  }
  localStorage.setItem(LS, JSON.stringify(db));
  localStorage.removeItem('rever-cal-hidden');
  for (const v of ['list', 'day', '3day', 'week', 'month']) localStorage.removeItem('rever-cal-tasks:' + v);
};

(async () => {
  const br = await chromium.launch();
  const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: true, hasTouch: true });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.clock.install({ time: NOW });
  await p.goto(B + '/'); await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);
  await p.evaluate(seed, { LS });
  const view = async (v) => { await p.evaluate((v) => localStorage.setItem('rever-cal-view', v), v); await p.goto(B + '/calendar'); await p.waitForSelector('.gc[data-view="' + v + '"]'); await p.waitForTimeout(300); };

  // ── 1, 2, 9: לו״ז ──
  await view('list');
  const text = await p.locator('main').innerText();
  check(!/ⓖ|להציג מה שהושלם|הקודם \(30/.test(text), '1. אין ⓖ / "להציג מה שהושלם" / "הקודם (30" מחוץ למגירה');
  const heads = await p.evaluate(() => [...document.querySelectorAll('.mobilebar, .gc-bar, .gc-top')].filter((e) => getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0).map((e) => [e.className, Math.round(e.getBoundingClientRect().height)]));
  const firstTop = await p.evaluate(() => Math.round(document.querySelector('.gc-body').getBoundingClientRect().top));
  check(heads.length === 1 && heads[0][1] <= 56 && firstTop <= 60, `2. כותרת אחת מעל התוכן (${JSON.stringify(heads)}), התוכן מתחיל ב-${firstTop}`);
  const cards = await p.locator('.sch-card').evaluateAll((els) => els.map((e) => e.textContent));
  check(cards.length > 10 && cards.every((t) => /\d\d:\d\d|כל היום/.test(t)), `4. כל כרטיס בלו״ז עם שעה (${cards.length})`);
  check(await p.locator('.sch-day.today .sch-now').count() === 1, '3. לו״ז: קו "עכשיו" ביום של היום');
  const boxes = async () => p.evaluate(() => [...document.querySelectorAll('.gc input[type=checkbox], .gc [role=checkbox]')].filter((e) => e.getBoundingClientRect().width > 0 && !e.closest('.gc-drawer')).length);
  check((await boxes()) === 0, '9. לו״ז: אין תיבות סימון');

  // ── 5, 6, 7, 8, 13: יום ──
  await view('day');
  const hourLbl = await p.locator('.tg-hours div').first().innerText();
  const st = await p.locator('.tg-body').evaluate((e) => e.scrollTop);
  check(hourLbl.trim() === '00:00' && Math.abs(st - 10 * 48 - 16) <= 24, `6. השעה הראשונה ${hourLbl}, נפתח ב-scrollTop ${st} (≈ 10:20)`);
  const now = await p.locator('.tg-now').evaluate((e) => {
    const r = e.getBoundingClientRect(), col = e.parentElement.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { vis: r.width > 0, top: r.top - col.top, hits: hit === e, hit: hit && hit.className, y: r.top, x: r.left + r.width / 2 };
  });
  check(now.vis && now.hits && Math.abs(now.top - (11 + 20 / 60) * 48) <= 2, `5. קו "עכשיו" נראה, מעל האירועים, ב-11:20 (${Math.round(now.top)} מול ${Math.round((11 + 1 / 3) * 48)})`, now);
  const evs = await p.locator('.tg-ev').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); const heb = (e.textContent.match(/[\u05d0-\u05ea]/g) || []).length; return { h: Math.round(r.height), heb, l: r.left, r: r.right, t: r.top, b: r.bottom, txt: e.textContent.slice(0, 20) }; }));
  check(evs.length > 3 && evs.every((e) => e.h >= 18 && e.heb >= 3), `7. כל בלוק ≥18px ועם ≥3 אותיות של הכותרת (${evs.length})`, evs.filter((e) => e.h < 18 || e.heb < 3));
  // הכי הרבה בלוקים זה לצד זה (בכל שעה)
  const side = Math.max(...evs.map((a) => evs.filter((b) => b.t < a.b - 1 && a.t < b.b - 1).length));
  check(side <= 3 && await p.locator('.tg-more').count() > 0, `8. יום: עד 3 בלוקים זה לצד זה (${side}), השאר "+N" (${await p.locator('.tg-more').count()})`);
  const cover = await p.evaluate(() => {
    const ev = [...document.querySelectorAll('.tg-ev')].map((e) => e.getBoundingClientRect());
    const others = [...document.querySelectorAll('.tg-ev, .tg-more')].map((e) => [e, e.getBoundingClientRect()]);
    let worst = 0;
    [...document.querySelectorAll('.tg-ev')].forEach((el, i) => {
      const a = ev[i]; const area = a.width * a.height;
      for (const [o, b] of others) {
        if (o === el) continue;
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (w > 0 && h > 0) worst = Math.max(worst, (w * h) / area);
      }
    });
    return Math.round(worst * 100);
  });
  check(cover <= 30, `13. שום דבר לא מכסה יותר מ-30% מבלוק (${cover}%)`);
  check((await boxes()) === 0, '9. יום: אין תיבות סימון');

  // ── 11: חלון אירוע ──
  await p.locator('.tg-ev', { hasText: 'חד״כ' }).first().click();
  await p.waitForSelector('.gc-esheet');
  const sh = await p.locator('.gc-esheet').evaluate((e) => ({ h: Math.round(e.getBoundingClientRect().height), t: e.innerText }));
  check(sh.h <= 844 * 0.6 && sh.h >= 200 && sh.t.includes('יום שלישי, 8 בדצמבר') && sh.t.includes('09:30–10:00') && sh.t.includes('נוצר ע״י ליאל') && sh.t.includes('פתח בגוגל') && !/@|מופעים|משימה ביומן/.test(sh.t), `11. גיליון מלמטה בגובה חלקי (${sh.h}px): תאריך, שעות, "נוצר ע״י ליאל", "פתח בגוגל", בלי @ / מופעים`, sh.t.slice(0, 200));
  check(sh.t.includes('🔁 כל יום'), '11. חזרה: "🔁 כל יום"');
  await p.locator('.gc-esheet [aria-label=סגירה]').click();

  // ── 12: החלקה ביום: 8 → 9 ──
  const dayNum = () => p.locator('.gc').evaluate(() => document.querySelector('.tg-col') && document.querySelector('.tg-head .tg-day b')?.textContent);
  const swipe = (x0, x1) => p.locator('.gc-body').evaluate((el, [x0, x1]) => {
    const mk = (x) => new Touch({ identifier: 1, target: el, clientX: x, clientY: 400 });
    el.dispatchEvent(new TouchEvent('touchstart', { touches: [mk(x0)], changedTouches: [mk(x0)], bubbles: true }));
    el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [mk(x1)], bubbles: true }));
  }, [x0, x1]);
  const d0 = await dayNum();
  await swipe(100, 300); await p.waitForTimeout(400);
  check(d0 === '8' && (await dayNum()) === '9', `12. החלקה מ-100 ל-300: ${d0} → ${await dayNum()}`);

  // ── 8: שבוע בטלפון = עמודה אחת ──
  await view('week');
  const weekSide = await p.evaluate(() => Math.max(0, ...[...document.querySelectorAll('.tg-col')].map((col) => {
    const ev = [...col.querySelectorAll('.tg-ev')].map((e) => e.getBoundingClientRect());
    return Math.max(0, ...ev.map((a) => ev.filter((b) => b.top < a.bottom - 1 && a.top < b.bottom - 1).length));
  })));
  check(weekSide <= 1, `8. שבוע בטלפון: עמודה אחת (${weekSide})`);
  check((await boxes()) === 0, '9. שבוע: אין תיבות סימון');
  await view('month');
  check((await boxes()) === 0, '9. חודש: אין תיבות סימון');

  // ── 10: מגירה ──
  await view('day');
  await p.locator('.gc-menu-btn').click(); await p.waitForSelector('.gc-drawer');
  const dr = await p.locator('.gc-drawer').evaluate((e) => { const r = e.getBoundingClientRect(); return { right: Math.round(r.right), w: Math.round(r.width), views: e.querySelectorAll('.gc-dviews button').length, cals: e.querySelectorAll('.gc-cal').length, text: e.innerText }; });
  check(dr.right === 390 && dr.w <= 320 && dr.views === 5 && dr.cals >= 8, `10. מגירה מימין (${dr.right}), רוחב ${dr.w}, ${dr.views} תצוגות, ${dr.cals} יומנים`);
  check(/ליאל/.test(dr.text) && /גל/.test(dr.text) && /ארד/.test(dr.text) && !/@/.test(dr.text), '10. יומנים אישיים בשמות (ליאל / גל / ארד), בלי מיילים');
  const teal = () => p.locator('.tg-ev.c-teal').count();
  const t0 = await teal();
  await p.locator('.gc-cal', { hasText: 'משימות' }).locator('input').click(); await p.waitForTimeout(200);
  await p.locator('.gc-drawer-bg').click({ position: { x: 20, y: 400 } });
  check(t0 > 0 && (await teal()) === 0, `10. כיבוי "משימות" מוריד את כל הבלוקים הירוקים (${t0} → ${await teal()})`);

  // ── P1 ──
  await view('list');
  const hd = p.locator('.sch-card', { hasText: 'חד״כ' }).first();
  check((await hd.locator('.gc-ini').innerText()).trim() === 'ל', 'P1. ראשי תיבות של היוצר על הכרטיס ("ל" = ליאל)');
  const doneBtn = p.locator('.sch-done-btn').first();
  const dn0 = await p.locator('.sch-card.st-done').count();
  check(await doneBtn.count() === 1 || (await p.locator('.sch-done-btn').count()) > 0, `P1. לו״ז: "${(await doneBtn.innerText()).trim()}" מקפל את מה שבוצע`);
  await doneBtn.click(); await p.waitForTimeout(100);
  check((await p.locator('.sch-card.st-done').count()) > dn0, 'P1. לחיצה פותחת את מה שבוצע');
  const fab = await p.locator('.gc-fab').evaluate((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), getComputedStyle(e).borderRadius]; });
  check(fab[0] === 56 && fab[1] === 56 && fab[2] === '16px' && (await p.locator('.fab').count()) === 0, `P1. ＋ של היומן: ${fab.join(' / ')}, בלי הכפתור הכללי`);
  await p.locator('.gc-fab').click();
  const items = await p.locator('.gc-fab-menu [role=menuitem]').allInnerTexts();
  check(items.length === 2 && items[0].includes('פגישה') && items[1].includes('משימה'), `P1. תפריט ＋: ${items.map((x) => x.trim()).join(' · ')}`);
  await p.locator('.gc-fab').click();
  await view('day');
  // גרירה איטית של 60px (פחות מ-30%): התוכן זז עם האצבע, ובשחרור חוזר
  const tx = await p.locator('.gc-body').evaluate((el) => {
    const mk = (x) => new Touch({ identifier: 1, target: el, clientX: x, clientY: 400 });
    el.dispatchEvent(new TouchEvent('touchstart', { touches: [mk(100)], changedTouches: [mk(100)], bubbles: true }));
    el.dispatchEvent(new TouchEvent('touchmove', { touches: [mk(160)], changedTouches: [mk(160)], bubbles: true }));
    return document.querySelector('.gc-swipe').style.transform;
  });
  await p.waitForTimeout(500);
  await p.locator('.gc-body').evaluate((el) => {
    const mk = (x) => new Touch({ identifier: 1, target: el, clientX: x, clientY: 400 });
    el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [mk(160)], bubbles: true }));
  });
  await p.waitForTimeout(300);
  check(tx === 'translateX(60px)' && (await p.locator('.gc-swipe').evaluate((e) => e.style.transform)) === '' && (await dayNum()) === '8', `P1. ההחלקה זזה עם האצבע (${tx}) וחוזרת כשלא עברה 30%`);
  check(errs.length === 0, `בלי שגיאות JS ${errs.join('|')}`);
  await br.close(); console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.log(out.join('\n')); console.error(e); process.exit(1); });
