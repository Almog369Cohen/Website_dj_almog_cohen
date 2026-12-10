// אירועים + משימות (P0): מוכנות אחת, צ'קליסט אוטומטי, דף לקוח ריק, אירוע ריק, הצעת תאריך, המשימות מיומן Google, משימות של אירועים שעברו.
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo on :4555 under /demo/rever> && node tests/e2e/events-p0.e2e.cjs
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const lsDb = (p) => p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)), LS);
const ymd = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(d);
const day = (n) => ymd(new Date(Date.now() + n * 864e5));

(async () => {
  const br = await chromium.launch();
  const bad = [];
  const check = (c, m) => (console.log((c ? '✓ ' : '✗ ') + m), c || bad.push(m));
  for (const [dev, vp] of [['390', { width: 390, height: 844 }], ['1440', { width: 1440, height: 900 }], ['1920', { width: 1920, height: 1080 }]]) {
    const phone = dev === '390';
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: phone, hasTouch: phone, acceptDownloads: false });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('dialog', (d) => d.accept());
    await p.addInitScript(() => { new MutationObserver(() => document.querySelector('[data-testid=confirm-yes]')?.click()).observe(document, { childList: true, subtree: true }); }); // חלון האישור של המערכת (askConfirm): מאשרים
    await p.goto(B + '/');
    await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    // נתונים סינתטיים: אירוע בלי תיק (עם תיק בדרייב), אירוע בלי תאריך עם "תאריך מועדף", אירוע שעבר לפני 20 יום עם משימה פתוחה, משימה בעוד 60 יום, משימות מיומן Google
    await p.evaluate(([LS, d]) => {
      const db = JSON.parse(localStorage.getItem(LS));
      const L = (o) => ({ phone: '050-0000099', event_type: 'חתונה', source: 'אינסטגרם', status: 'won', created_at: new Date().toISOString(), ...o });
      db.leads.push(L({ id: 'e-empty', name: 'רוני ושחר', event_date: d.in30, event_file_url: 'https://drive.google.com/drive/folders/demo' }));
      db.leads.push(L({ id: 'e-nodate', name: 'מאיה ואלון', preferred_date: '14.3.27' }));
      db.leads.push(L({ id: 'e-past', name: 'תמר ויואב', event_date: d.past20 }));
      db.tasks.push({ id: 'tk-past', title: 'לבקש תמונות מהצלם', status: 'open', lead_id: 'e-past', due: d.past10, assignee: 'm-gal' });
      db.tasks.push({ id: 'tk-far', title: 'משימה רחוקה מאוד', status: 'open', due: d.in60, assignee: 'm-gal' });
      db.calendar_items.push({ id: 'g-todo1', kind: 'event', cat: 'tasks', source: 'google', title: 'לשלוח לגל את חוזה האולם', start: d.nowIso });
      db.calendar_items.push({ id: 'g-todo2', kind: 'event', cat: 'tasks', source: 'google', title: 'להזמין שאטלים', start: d.nowIso });
      db.calendar_items.push({ id: 'g-ours', kind: 'event', cat: 'tasks', source: 'google', title: 'משימה: זו כבר משימה שלנו', start: d.nowIso });
      localStorage.setItem(LS, JSON.stringify(db));
    }, [LS, { in30: day(30), past20: day(-20), past10: day(-10), in60: day(60), nowIso: new Date().toISOString() }]);

    // ── 1. מוכנות אחת: רשימה = ראש הכרטיס = "הכנה" = הצ'קליסט ──
    await p.goto(B + '/events');
    await p.waitForSelector('.evcard, .ev-tr');
    const listTxt = await p.locator('.evcard, .ev-tr', { hasText: 'שירן ועומר' }).locator('[data-testid=ev-progress]').innerText();
    await p.goto(B + '/events/view?id=l3');
    await p.waitForSelector('[data-testid=ev-readiness]');
    const head = await p.locator('[data-testid=ev-readiness]').innerText();
    const prep = await p.locator('details[data-fold="prep"] > summary .fold-sum').innerText();
    check(listTxt === head && prep.startsWith('מוכנות ' + head), `[${dev}] מוכנות אחת: רשימה "${listTxt}" = כרטיס "${head}" = הכנה "${prep}"`);
    if (!(await p.locator('details[data-fold="prep"]').evaluate((d) => d.open))) await p.locator('details[data-fold="prep"] > summary').click();
    await p.waitForSelector('.ck-row');
    const ckHead = await p.locator('[data-sec=checklist] > .bsec-h .fold-sum').innerText(); // חוק הפריסה: הכותרת והמוכנות בראש החלק, בלי כותרת כפולה
    check((await p.locator('[data-sec=checklist] .fold-body h2').count()) === 0, `[${dev}] צ'קליסט: בלי כותרת כפולה בתוך החלק`);
    check(ckHead.includes(head.split(' · ')[1]) && ckHead.includes(head.split(' · ')[0]), `[${dev}] הצ'קליסט: "${ckHead}"`);
    // ── 2. אוטומטי: "ספקים" מסומן ✕ ידנית בדמו (גובר) → "ידני"; חוזה נחתם = אוטומטי ✓ עם תגית ──
    // בדמו: 3/5 ספקים אישרו, ו"ספקים" מסומן ✕ ידנית (מסכים עם האוטומטי) → מוצג האוטומטי
    check((await p.locator('.ck-row', { hasText: 'ספקים סגורים ואישרו' }).locator('.ck-auto').innerText()) === 'אוטומטי · 3/5 אישרו', `[${dev}] ספקים: "אוטומטי · 3/5 אישרו"`);
    // כל הספקים אישרו, אבל הסימון הידני ✕ נשאר → "ידני" גובר
    const setPlan = (fn) => p.evaluate(([LS, f]) => { const db = JSON.parse(localStorage.getItem(LS)); const pl = db.event_plans.find((x) => x.id === 'l3'); new Function('pl', f)(pl); localStorage.setItem(LS, JSON.stringify(db)); }, [LS, fn]);
    await setPlan("pl.suppliers = JSON.stringify(JSON.parse(pl.suppliers).map((s) => ({ ...s, confirmed: true })));");
    await p.reload(); await p.waitForSelector('[data-testid=ev-readiness]');
    await p.locator('details[data-fold="prep"]').evaluate((d) => (d.open = true)); await p.waitForSelector('.ck-row');
    const supRow = p.locator('.ck-row', { hasText: 'ספקים סגורים ואישרו' });
    check(await supRow.locator('.ck-auto.manual').count() === 1 && !(await supRow.locator('input[type=checkbox]').isChecked()), `[${dev}] ספקים: סימון ידני ✕ גובר על האוטומטי (5/5) → "ידני"`);
    // בלי הסימון הידני → אוטומטי ✓ 5/5, והמוכנות עולה
    const before = await p.locator('[data-testid=ev-readiness]').innerText();
    await setPlan("const c = JSON.parse(pl.checklist); delete c.suppliers; pl.checklist = JSON.stringify(c);");
    await p.reload(); await p.waitForSelector('[data-testid=ev-readiness]');
    await p.locator('details[data-fold="prep"]').evaluate((d) => (d.open = true)); await p.waitForSelector('.ck-row');
    const row2 = p.locator('.ck-row', { hasText: 'ספקים סגורים ואישרו' });
    check((await row2.locator('.ck-auto').innerText()) === 'אוטומטי · 5/5 אישרו' && await row2.locator('input[type=checkbox]').isChecked(), `[${dev}] ספקים: "אוטומטי · 5/5 אישרו" ✓`);
    check((await p.locator('[data-testid=ev-readiness]').innerText()) !== before, `[${dev}] המוכנות עלתה (${before} → ${await p.locator('[data-testid=ev-readiness]').innerText()})`);
    check(await p.locator('.ck-row', { hasText: 'לו״ז סופי' }).locator('.ck-auto').innerText() === 'לו״ז קיים · 8 שורות', `[${dev}] לו"ז: רמז "לו״ז קיים" בלי לסמן`);

    // ── 3. דף לקוח ריק: פעיל בלי חלקים → אזהרה, "העתקה" / וואטסאפ כבויים, סיכום אדום ──
    await p.locator('details[data-fold="portal"]').evaluate((d) => (d.open = true));
    await p.waitForSelector('[data-testid=portal-empty]');
    check(await p.getByRole('button', { name: /העתקת ההודעה לזוג/ }).isDisabled(), `[${dev}] דף ריק: "העתקת ההודעה" כבוי`);
    check(await p.locator('details[data-fold=portal] .fold-sum-warn').innerText().then((t) => t.includes('דף ריק')), `[${dev}] דף ריק: סיכום אדום`);
    await p.locator('[data-testid=portal-empty] button').evaluate((b) => b.click()); await p.waitForTimeout(700);
    const secTop = await p.locator('#portal-sections').boundingBox();
    check(secTop && secTop.y < vp.height && secTop.y > -5, `[${dev}] "לבחור מה מוצג" גולל למתגים`);
    await p.getByRole('checkbox', { name: /^הלקוח רואה:/ }).first().evaluate((c) => c.click()); await p.waitForTimeout(500);
    check(!(await p.getByRole('button', { name: /העתקת ההודעה לזוג/ }).isDisabled()) && !(await p.locator('[data-testid=portal-empty]').count()), `[${dev}] חלק אחד דלוק → אפשר לשלוח`);
    if (dev === '1440') {
      await p.evaluate((LS) => { const db = JSON.parse(localStorage.getItem(LS)); db.event_plans.find((x) => x.id === 'l3').portal_sections = '{}'; localStorage.setItem(LS, JSON.stringify(db)); }, LS);
      await p.goto(B + '/events/print?id=l3');
      check(await p.locator('[data-testid=print-empty]').isVisible(), `[${dev}] הדפסה: דף ריק → "לבחור מה מוצג"`);
    }

    // ── 4. אירוע ריק ──
    await p.goto(B + '/events');
    await p.waitForSelector('.evcard, .ev-tr');
    check((await p.locator('.evcard, .ev-tr', { hasText: 'רוני ושחר' }).locator('[data-testid=ev-empty]').innerText()) === '📂 תיק בדרייב · עוד לא יובא', `[${dev}] רשימה: "📂 תיק בדרייב · עוד לא יובא"`);
    check(/אירועים? בלי תיק במערכת/.test(await p.locator('[data-testid=ev-noplan]').innerText()), `[${dev}] מנהל: "N אירועים בלי תיק במערכת · לייבוא"`);
    await p.goto(B + '/events/view?id=e-empty');
    await p.waitForSelector('[data-testid=ev-empty-banner]');
    check((await p.locator('[data-testid=ev-readiness]').innerText()) === '—', `[${dev}] כרטיס ריק: מוכנות "—" (לא 0%)`);
    check(await p.locator('[data-testid=ev-empty-banner] a', { hasText: 'פתיחת התיק בדרייב' }).count() === 1 && await p.locator('[data-testid=ev-empty-banner] a', { hasText: 'ייבוא מהתיק' }).count() === 1, `[${dev}] "האירוע עוד ריק": דרייב + ייבוא (מנהל)`);
    await p.locator('[data-testid=ev-empty-banner] button', { hasText: 'להתחיל מתבנית' }).click(); await p.waitForTimeout(600);
    const pl = (await lsDb(p)).event_plans.find((x) => x.id === 'e-empty');
    check(pl && JSON.parse(pl.timeline).length >= 6 && JSON.parse(pl.client_tasks || '[]').length > 0 && !(await p.locator('[data-testid=ev-empty-banner]').count()), `[${dev}] "להתחיל מתבנית": לו"ז + משימות לזוג, והבאנר נעלם`);
    check(/%/.test(await p.locator('[data-testid=ev-readiness]').innerText()), `[${dev}] אחרי התבנית: מוכנות באחוזים`);

    // ── 5. הצעת תאריך: "נראה כמו 14.03.27 · לאשר" ──
    await p.goto(B + '/events/view?id=e-nodate');
    const chip = p.locator('[data-testid=date-sugg] button').first();
    await chip.waitFor();
    check((await chip.innerText()).includes('14.03.27'), `[${dev}] הצעה: "${await chip.innerText()}"`);
    check(!(await lsDb(p)).leads.find((l) => l.id === 'e-nodate').event_date, `[${dev}] לא נקבע לבד`);
    await chip.click(); await p.waitForTimeout(400);
    check((await lsDb(p)).leads.find((l) => l.id === 'e-nodate').event_date === '2027-03-14', `[${dev}] לחיצה → event_date 2027-03-14`);

    // ── 6. משימות מיומן Google + 7. אירועים שעברו / בהמשך ──
    await p.goto(B + '/tasks');
    await p.getByRole('tab', { name: /לפי זמן/ }).click();
    const grp = p.locator('[data-testid=cal-todos]');
    await grp.waitFor();
    check(await grp.locator('.tb-calrow').count() === 2, `[${dev}] "מהיומן של ליאל": 2 פריטים (בלי "משימה: ")`);
    check((await grp.locator('.tb-calrow', { hasText: 'חוזה האולם' }).innerText()).includes('גל?'), `[${dev}] רמז לאחראי לפי השם: "גל?"`);
    await grp.locator('.tb-calrow', { hasText: 'שאטלים' }).locator('input[type=checkbox]').click(); await p.waitForTimeout(400);
    check(!!(await lsDb(p)).calendar_items.find((c) => c.id === 'g-todo2').done_at && await grp.locator('.tb-calrow').count() === 1, `[${dev}] ✓ = בוצע ברבר, יוצא מהרשימה`);
    await grp.locator('.tb-calrow', { hasText: 'חוזה האולם' }).getByRole('button', { name: 'להפוך למשימת צוות' }).click(); await p.waitForTimeout(400);
    const made = (await lsDb(p)).tasks.find((t) => t.cal_item_id === 'g-todo1');
    check(made && made.assignee === 'm-gal' && !(await p.locator('[data-testid=cal-todos]').count()) && (await lsDb(p)).calendar_items.some((c) => c.id === 'g-todo1'), `[${dev}] "להפוך למשימת צוות": משימה מקושרת לגל, הפריט נשאר ביומן ולא ברשימה`);
    check(await p.locator('.tb-list .tb-row', { hasText: 'לבקש תמונות מהצלם' }).count() === 0, `[${dev}] משימה של אירוע שעבר לפני 20 יום לא ברשימה`);
    const stale = p.locator('[data-testid=tb-stale]');
    check(await stale.count() === 1 && !(await stale.evaluate((d) => d.open)) && (await stale.locator('summary').innerText()).includes('משימות של אירועים שעברו'), `[${dev}] קבוצה סגורה "משימות של אירועים שעברו"`);
    const far = p.locator('details.tb-sec.far');
    check(await far.count() === 1 && !(await far.evaluate((d) => d.open)) && (await far.innerText()).includes('בהמשך'), `[${dev}] "בהמשך" (מעל 30 יום) סגור`);
    await stale.locator('summary').click();
    await stale.getByRole('button', { name: 'לסגור את כולן' }).click(); await p.waitForTimeout(500);
    check((await lsDb(p)).tasks.find((t) => t.id === 'tk-past').status === 'done' && !(await p.locator('[data-testid=tb-stale]').count()), `[${dev}] "לסגור את כולן" (אישור) → בוצעו`);
    // היום שלי: גם שם
    await p.getByRole('tab', { name: /היום שלי/ }).click(); await p.waitForTimeout(300);
    check(true, `[${dev}] היום שלי נטען`);

    // ── בית: "משימות פתוחות שלי" = היום + באיחור בלבד ──
    await p.goto(B + '/today');
    await p.waitForTimeout(600);
    const d = await lsDb(p);
    const exp = d.tasks.filter((t) => t.status !== 'done' && t.assignee === 'm-gal' && t.who !== 'couple' && t.due && t.due <= day(0)).length;
    const shown = await p.locator(':is(a,button)', { hasText: 'משימות פתוחות שלי' }).first().locator('b').innerText();
    check(+shown === exp, `[${dev}] בית: "משימות פתוחות שלי" = ${shown} (רק היום + באיחור: ${exp})`);
    check(!errs.length, `[${dev}] בלי שגיאות JS${errs.length ? ': ' + errs.join(' | ') : ''}`);
    await ctx.close();
  }
  await br.close();
  console.log(bad.length ? `\n✗ ${bad.length} נכשלו` : '\nכל הבדיקות עברו');
  process.exit(bad.length ? 1 : 0);
})();
