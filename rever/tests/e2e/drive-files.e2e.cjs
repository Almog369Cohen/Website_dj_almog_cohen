// "📁 קבצים מהדרייב" (14.12) + גאנט בפורמט הישן (בלי סטטוס, מועד כטקסט), בכרטיס האירוע ובדף הזוג.
// 1366×768, 1366×657, 1093×560, 820 (טאבלט, מגע) ו-390 (טלפון, מגע). בלי גלילה לרוחב, 44px במגע, בלי grid של שתי עמודות fr.
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo under /demo/rever> && E2E_BASE=http://localhost:<port>/demo/rever node tests/e2e/drive-files.e2e.cjs
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const bad = [];
const check = (c, m, extra) => (console.log((c ? '✓ ' : '✗ ') + m + (c || extra === undefined ? '' : ' ' + JSON.stringify(extra))), c || bad.push(m));

const OLD = [
  { title: 'סגירת אולם', status: 'none', dueText: 'עד 3 חודשים לפני', note: 'ע"י חברת ההפקה' },
  { title: 'פגישת טעימות', status: 'none', due: '2026-04-12', note: 'ע"י הזוג', couple: true },
  { title: 'אישורי הגעה', status: 'none', dueText: 'שבוע לפני' },
  { title: 'תיק אישי לזוג', status: 'none', dueText: 'יום האירוע', note: 'ע"י הזוג', couple: true },
];

(async () => {
  const br = await chromium.launch();
  for (const [dev, vp, touch] of [['1366', { width: 1366, height: 768 }], ['1366x657', { width: 1366, height: 657 }], ['1093', { width: 1093, height: 560 }], ['820', { width: 820, height: 1180 }, true], ['390', { width: 390, height: 844 }, true]]) {
    const tag = `[${dev}]`;
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: !!touch, hasTouch: !!touch });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('dialog', (d) => d.accept());
    await p.goto(B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); // בלי חלון ההיכרות
    await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    const go = async () => {
      await p.goto(B + '/events/view?id=l3#prep');
      await p.reload(); // אותה כתובת עם # = ניווט בתוך הדף בלבד: טוענים מחדש כדי לקרוא את הנתונים מהדפדפן
      await p.waitForSelector('[data-board=ev-prep] [data-sec=drive-files]');
      await p.waitForTimeout(300);
    };
    await go();

    // ── 1. החלק: כותרת וסיכום, פתיחה ──
    const sec = p.locator('[data-sec=drive-files]');
    check(/תיק אירוע \+ 3 קבצים/.test(await sec.locator('.bsec-h').innerText()), `${tag} כותרת: "📁 קבצים מהדרייב" עם סיכום "תיק אירוע + 3 קבצים"`);
    if ((await sec.locator('.bsec-tog').getAttribute('aria-expanded')) !== 'true') await sec.locator('.bsec-tog').click();
    await p.waitForTimeout(200);
    const card = p.getByTestId('drive-files');
    check(await card.isVisible(), `${tag} החלק נפתח`);

    // ── 2. רשימה: תיק האירוע + 3 קבצים, סוג + "פתח ↗" לכל אחד ──
    check((await p.getByTestId('drive-file-main').count()) === 1, `${tag} תיק האירוע ברשימה`);
    const rows = await p.getByTestId('drive-file-row').evaluateAll((els) => els.map((e) => ({ k: e.dataset.kind, kind: e.querySelector('.dfiles-kind').textContent, href: e.querySelector('a').getAttribute('href'), tgt: e.querySelector('a').getAttribute('target'), open: e.querySelector('a').textContent.trim() })));
    check(rows.length === 3 && rows.map((r) => r.k).join(',') === 'expenses,guests,venues' && rows.every((r) => /^https:\/\/docs\.google\.com\/spreadsheets\/d\//.test(r.href) && r.tgt === '_blank' && r.open === 'פתח ↗'), `${tag} 3 קבצים: סוג, קישור ו"פתח ↗" (טאב חדש)`, rows);
    check(rows[0].kind === 'הוצאות ותשלומים' && rows[1].kind === 'מוזמנים' && rows[2].kind === 'השוואת אולמות', `${tag} תוויות הסוג בעברית`, rows.map((r) => r.kind));

    // ── 3. הוספה: סוג + קישור ──
    const addBtn = p.getByTestId('drive-file-add');
    check(await addBtn.isDisabled(), `${tag} "הוספה" מושבת בלי קישור`);
    await p.getByTestId('drive-file-kind').selectOption('gantt');
    await p.getByTestId('drive-file-url').fill('https://docs.google.com/spreadsheets/d/1E2EGanttFileE2EGanttFileE2E00001/edit');
    await card.getByLabel('שם הקובץ (לא חובה)').fill('גנט משימות חתונה - בדיקה');
    await addBtn.click();
    await p.waitForTimeout(400);
    check((await p.getByTestId('drive-file-row').count()) === 4, `${tag} נוסף קובץ`);
    const saved = await p.evaluate((LS) => JSON.parse(JSON.parse(localStorage.getItem(LS)).event_plans.find((x) => x.id === 'l3').drive_files || '[]'), LS);
    check(saved.length === 4 && saved[3].kind === 'gantt' && /1E2EGanttFile/.test(saved[3].url) && saved[3].title === 'גנט משימות חתונה - בדיקה', `${tag} נשמר ב-drive_files (JSON)`, saved[3]);
    // קישור לא https: לא נכנס
    await p.getByTestId('drive-file-url').fill('javascript:alert(1)');
    check(await addBtn.isDisabled(), `${tag} קישור לא https: "הוספה" מושבת`);
    await p.getByTestId('drive-file-url').fill('');

    // ── 4. פריסה: בלי גלילה לרוחב, הכל בתוך הכרטיס, 44px במגע, בלי grid ──
    const lay = await card.evaluate((c) => {
      const r = c.getBoundingClientRect();
      const out = [...c.querySelectorAll('*')].filter((e) => { const b = e.getBoundingClientRect(); return b.width && (b.right > r.right + 1 || b.left < r.left - 1); }).map((e) => e.className || e.tagName);
      const grids = [...c.querySelectorAll('*'), c].filter((e) => getComputedStyle(e).display.includes('grid') && !e.classList.contains('ib')).length;
      const ctl = [...c.querySelectorAll('button, a.btn, select, input')].filter((e) => e.getBoundingClientRect().width).map((e) => {
        const b = e.getBoundingClientRect();
        const a = getComputedStyle(e, '::after');
        const ext = a && a.content !== 'none' && a.position === 'absolute' ? 4 : 0; // אזור מגע מורחב (::after)
        return Math.round(b.height + ext);
      });
      return { over: document.documentElement.scrollWidth - document.documentElement.clientWidth, out, grids, minH: Math.min(...ctl) };
    });
    check(lay.over <= 0 && lay.out.length === 0, `${tag} בלי גלילה לרוחב, הכל בתוך הכרטיס`, lay);
    check(lay.grids === 0, `${tag} חוק הפריסה: בלי grid בחלק (flex שנשבר לשורות)`, lay.grids);
    check(!touch || lay.minH >= 44, `${tag} מגע: כל כפתור / שדה לפחות 44px (${lay.minH})`);

    // ── 5. הסרה ──
    const last = p.getByTestId('drive-file-row').last();
    await last.getByRole('button', { name: /הסרת הקישור/ }).click();
    await p.waitForTimeout(400);
    check((await p.getByTestId('drive-file-row').count()) === 3, `${tag} הוסר (נשארו 3)`);
    await go();
    if ((await sec.locator('.bsec-tog').getAttribute('aria-expanded')) !== 'true') await sec.locator('.bsec-tog').click();
    check((await p.getByTestId('drive-file-row').count()) === 3, `${tag} אחרי טעינה: 3 קבצים`);

    // ── 6. גאנט בפורמט הישן: "—" במקום סטטוס, מועד כטקסט, לא "באיחור", מוכנות לא 0% ──
    await p.evaluate(([LS, items]) => {
      const db = JSON.parse(localStorage.getItem(LS));
      const plan = db.event_plans.find((x) => x.id === 'l3');
      plan.gantt = JSON.stringify({ at: new Date().toISOString(), tab: 'גיליון1', src: 'drive', url: 'https://docs.google.com/spreadsheets/d/1E2EGanttFileE2EGanttFileE2E00001/edit', items });
      plan.portal_sections = JSON.stringify({ tasks: true });
      db.tasks = db.tasks.filter((t) => t.lead_id !== 'l3'); // רק הגאנט הישן (בלי משימות צוות ברשימה המאוחדת)
      localStorage.setItem(LS, JSON.stringify(db));
    }, [LS, OLD]);
    await go();
    const g = p.locator('[data-sec=gantt]');
    if ((await g.locator('.bsec-tog').getAttribute('aria-expanded')) !== 'true') await g.locator('.bsec-tog').click();
    const st = await g.locator('[data-testid=gantt-row] [data-testid=gantt-pill]').allInnerTexts();
    check(st.length === 4 && st.every((s) => /^בלי סטטוס/.test(s.trim())), `${tag} גאנט ישן: "בלי סטטוס"`, st);
    const dts = await g.getByTestId('gantt-duetext').allInnerTexts();
    check(dts.join('|') === 'עד 3 חודשים לפני|שבוע לפני|יום האירוע', `${tag} גאנט ישן: המועד כטקסט כמו בשיטס`, dts);
    check((await g.locator('.gt-row.late').count()) === 0, `${tag} גאנט ישן: תאריך שעבר בלי סטטוס לא "באיחור"`);
    const head = await g.locator('.bsec-h').innerText();
    check(/4 משימות \(בלי סטטוס\)/.test(head) && !/0%/.test(head), `${tag} סיכום: "4 משימות (בלי סטטוס)", לא 0%`, head);
    check(/מקובץ הגנט בדרייב/.test(await g.locator('.gantt-bar').innerText()) && /1E2EGanttFile/.test(await g.locator('.gantt-bar a').getAttribute('href')), `${tag} "מקובץ הגנט בדרייב" ו"פתח בשיטס" לקובץ הזה`);
    const gl = await g.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(gl <= 0, `${tag} גאנט: בלי גלילה לרוחב`, gl);

    // ── 7. דף הזוג: משימות "ע"י הזוג" בלי תווית סטטוס, המועד כטקסט; בלי קבצי הדרייב ──
    await p.goto(B + '/e?k=demo-shiran-omer-xxxxxxxxxxxxxxx');
    await p.waitForTimeout(500);
    await p.locator('input[autocomplete="one-time-code"]').fill('482913');
    await p.locator('.p-btn').click();
    await p.waitForTimeout(900);
    const cs = p.getByTestId('couple-gantt');
    const items = await cs.locator('li').evaluateAll((els) => els.map((e) => ({ t: e.querySelector('b').textContent, chip: !!e.querySelector('.gs'), d: (e.querySelector(':scope > div > span') || {}).textContent || '' })));
    check(items.length === 2 && items[0].t === 'פגישת טעימות' && items[1].t === 'תיק אישי לזוג' && items.every((i) => !i.chip) && items[1].d === 'יום האירוע' && !/עבר המועד/.test(items[0].d), `${tag} דף הזוג: בלי תווית סטטוס, מועד כטקסט, בלי "עבר המועד"`, items);
    const body = await p.locator('body').innerText();
    const html = await p.content();
    check(!body.includes('השוואת אולמות') && !html.includes('1DemoExpensesFile') && !html.includes('1E2EGanttFile') && !body.includes('סגירת אולם'), `${tag} דף הזוג: בלי קבצי הדרייב ובלי שורות הצוות`);

    check(errs.length === 0, `${tag} בלי שגיאות בדף${errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''}`);
    await ctx.close();
  }
  await br.close();
  console.log(bad.length ? `\n✗ ${bad.length} נכשלו` : '\n✓ הכל עבר');
  process.exit(bad.length ? 1 : 0);
})();
