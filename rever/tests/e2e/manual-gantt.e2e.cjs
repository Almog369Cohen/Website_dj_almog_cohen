// "📊 גאנט האירוע" נערך ברבר (אלמוג, 15.12) + "📊 יצירת גאנט ידני" + קישור שבור. 390 / 820 / 1440.
// - קישור לתיק שנמחק: הודעה ברורה, "הדבקת קישור לתיק האירוע הנכון" (נשמר + היסטוריה), "יצירת גאנט ידני", בלי "פתח בשיטס" ראשי.
// - אין לשונית "גאנט": הודעה + גאנט ידני.
// - גאנט ידני מהגאנט הקבוע של רבר: שורות עם תאריך יחסי לאירוע (זז כשתאריך האירוע זז), בלי משימות צוות.
// - עריכה כמו בשיטס: סטטוס בצבע (4 ערכים, תפריט במקלדת), שם במקום (Enter / Esc), חצים בין התאים, הוספה ב-Enter, מחיקה עם ביטול.
// - "מי רואה" ("👥 הזוג רואה" / "🔒 רק צוות"): השורה מופיעה מיד בדף הזוג עם הסטטוס הצבעוני; שורות הצוות לא. העתקה מאירוע אחר. 44px, בלי גלילה לרוחב.
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo under /demo/rever> && E2E_BASE=http://localhost:<port>/demo/rever node tests/e2e/manual-gantt.e2e.cjs [תיקיית צילומים]
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const path = require('path');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const SHOTS = process.argv[2] || process.env.SHOTS || '.';
const OLD = 'https://docs.google.com/spreadsheets/d/1DeletedEventFileDeletedEventFile00001/edit';
const NEW = 'https://docs.google.com/spreadsheets/d/1CorrectEventFileCorrectEventFile0001/edit';
const NOT_FOUND = 'תיק האירוע לא נמצא (הקישור שגוי או שהקובץ נמחק)';
const NO_TAB = 'בתיק האירוע אין לשונית "גאנט"';

(async () => {
  const br = await chromium.launch();
  const bad = [];
  const check = (c, m, x) => (console.log((c ? '✓ ' : '✗ ') + m + (c || x === undefined ? '' : ' ' + JSON.stringify(x))), c || bad.push(m));
  for (const [dev, vp] of [['390', { width: 390, height: 844 }], ['820', { width: 820, height: 1180 }], ['1440', { width: 1440, height: 900 }]]) {
    const phone = dev !== '1440';
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: phone, hasTouch: phone });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('dialog', (d) => d.accept());
    const tag = `[${dev}]`;
    await p.goto(B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} });
    await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    const db = () => p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)), LS);
    const edit = (fn, arg) => p.evaluate(([LS, src, arg]) => { const d = JSON.parse(localStorage.getItem(LS)); new Function('d', 'arg', src)(d, arg); localStorage.setItem(LS, JSON.stringify(d)); }, [LS, fn, arg]);
    const rowsOf = async (id) => JSON.parse((await db()).event_plans.find((x) => x.id === id)?.gantt_rows || '[]');
    // l5 (מיכל ודניאל): קישור לתיק שנמחק, כמו "אלמוג מלכה עוז פלד" (השגיאה שמורה כטקסט בלבד, כמו במערכת החיה)
    await edit(`const l = d.leads.find((x) => x.id === 'l5'); l.event_file_url = arg.OLD;
      const pl = d.event_plans.find((x) => x.id === 'l5'); pl.gantt = JSON.stringify({ at: new Date().toISOString(), items: [], error: arg.NF });
      const p4 = d.event_plans.find((x) => x.id === 'l4'); p4.portal_sections = JSON.stringify({ tasks: true, timeline: true });`, { OLD, NF: NOT_FOUND });
    const tasks0 = (await db()).tasks.length;
    const go = async (id) => {
      await p.goto(B + `/events/view?id=${id}&t=${Date.now()}#prep`); // כתובת חדשה = טעינה מלאה (קוראת את מה שנשמר)
      await p.waitForSelector('[data-sec=gantt] [data-testid=gantt]');
      await p.waitForTimeout(400);
    };
    const box = p.locator('[data-sec=gantt]');

    // ── 1. קישור לתיק שנמחק ──
    await go('l5');
    const err = box.getByTestId('gantt-error');
    check((await err.getAttribute('data-kind')) === 'not_found' && (await err.innerText()).includes(NOT_FOUND), `${tag} קישור שבור: הודעה ברורה ("${NOT_FOUND}")`);
    check((await box.locator('.gantt-bar a', { hasText: 'פתח בשיטס' }).count()) === 0, `${tag} קישור שבור: בלי "פתח בשיטס" כפעולה ראשית`);
    check(await err.getByTestId('gantt-manual-err').isVisible(), `${tag} קישור שבור: "📊 יצירת גאנט ידני"`);
    const paste = err.getByLabel('הדבקת קישור לתיק האירוע הנכון');
    check(await paste.isVisible(), `${tag} קישור שבור: "הדבקת קישור לתיק האירוע הנכון"`);
    await paste.fill('לא קישור');
    check(await err.locator('.gantt-link .btn.pri').isDisabled(), `${tag} קישור לא תקין: אי אפשר לשמור`);
    await paste.fill(NEW);
    await paste.press('Enter');
    await p.waitForTimeout(600);
    const d1 = await db();
    check(d1.leads.find((x) => x.id === 'l5').event_file_url === NEW, `${tag} הקישור החדש נשמר באירוע`);
    check(d1.activities.some((a) => a.lead_id === 'l5' && /📎 גל: עדכן\/ה את הקישור לתיק האירוע/.test(a.text)), `${tag} הקישור החדש נרשם בהיסטוריה עם שם העובד`);

    // ── 2. אין לשונית "גאנט" ──
    await edit(`d.event_plans.find((x) => x.id === 'l5').gantt = JSON.stringify({ at: new Date().toISOString(), items: [], error: arg });`, NO_TAB);
    await go('l5');
    check((await err.getAttribute('data-kind')) === 'no_tab' && (await err.innerText()).includes(NO_TAB), `${tag} אין לשונית "גאנט": הודעה`);
    check(await err.getByTestId('gantt-manual-err').isVisible() && (await err.getByLabel('הדבקת קישור לתיק האירוע הנכון').count()) === 0, `${tag} אין לשונית "גאנט": "יצירת גאנט ידני" (בלי הדבקה)`);

    // ── 3. גאנט ידני מהגאנט הקבוע של רבר (l4: בלי גאנט בכלל) ──
    await go('l4');
    check(await box.getByTestId('gantt-start').isVisible(), `${tag} בלי גאנט: "עוד אין גאנט" + יצירה`);
    await box.getByTestId('gantt-manual').click();
    const modal = p.locator('.modal');
    await modal.waitFor();
    check(/הגאנט הקבוע של רבר/.test(await modal.innerText()) && /העתקה מאירוע אחר/.test(await modal.innerText()) && /ריק/.test(await modal.innerText()), `${tag} שלוש אפשרויות: תבנית רבר / העתקה / ריק`);
    check(/הזוג רואה" = השורה מופיעה בדף של הזוג/.test(await modal.innerText()) && !(await modal.getByTestId('gantt-manual-couple').isChecked()), `${tag} הסבר במשפט אחד מה זה "הזוג רואה", והתיבה כבויה כברירת מחדל`);
    await modal.getByText('להציג לזוג את השורות של ע״י הזוג').click();
    await modal.getByTestId('gantt-manual-go').click();
    await p.waitForTimeout(700);
    const r4 = await rowsOf('l4');
    const xl = r4.find((r) => r.title === 'הכנת אקסל מוזמנים');
    check(r4.length === 29 && xl && xl.offset === 150 && !xl.due && xl.couple === true, `${tag} 29 שורות מהתבנית, תאריך יחסי (150 יום לפני), שורות הזוג "לזוג"`, xl);
    check((await db()).tasks.length === tasks0, `${tag} הגאנט לא יוצר משימות צוות`);
    check((await box.getByTestId('gantt-row').count()) === 29, `${tag} 29 שורות בטבלה`);
    const xlRow = () => box.getByTestId('gantt-row').filter({ hasText: 'הכנת אקסל מוזמנים' });
    const due0 = await xlRow().locator('.gt-due .gt-cell').innerText();
    await edit(`const l = d.leads.find((x) => x.id === 'l4'); l.event_date = new Date(Date.parse(l.event_date + 'T00:00:00Z') + 7 * 864e5).toISOString().slice(0, 10);`);
    await go('l4');
    const due1 = await xlRow().locator('.gt-due .gt-cell').innerText();
    check(due0 !== due1 && /150 ימים לפני האירוע/.test(due1), `${tag} תאריך האירוע זז = השורה זזה (${due0.split('\n')[0]} → ${due1.split('\n')[0]})`);

    // ── 4. סטטוס בצבע: 4 ערכים, תפריט, מקלדת ──
    const first = box.getByTestId('gantt-row').first();
    const pill = first.getByTestId('gantt-pill');
    check((await pill.getAttribute('class')).includes('gs-todo') && /לא התחילה/.test(await pill.innerText()), `${tag} סטטוס: "לא התחילה" אפור`);
    await pill.click();
    const menu = box.getByTestId('gantt-status-menu');
    const opts = await menu.locator('[role=menuitemradio]').evaluateAll((els) => els.map((e) => [e.textContent.replace('✓ ', ''), e.className.match(/gs-\w+/)[0], Math.round(e.getBoundingClientRect().height)]));
    check(JSON.stringify(opts.map((o) => o[0] + ':' + o[1])) === JSON.stringify(['לא התחילה:gs-todo', 'בעבודה:gs-doing', 'הושלמה:gs-done', 'לא רלוונטי:gs-na']) && opts.every((o) => o[2] >= 44), `${tag} 4 סטטוסים בצבעים, 44px`, opts);
    await menu.locator('[data-st=doing]').click();
    await p.waitForTimeout(400);
    check((await rowsOf('l4'))[0].status === 'doing' && (await first.getByTestId('gantt-pill').getAttribute('class')).includes('gs-doing'), `${tag} "בעבודה" נשמר וצהוב`);
    // מקלדת: Enter פותח, ↓ ↓ = הושלמה, Enter בוחר
    await first.getByTestId('gantt-pill').focus();
    await p.keyboard.press('Enter');
    await p.waitForTimeout(200);
    await p.keyboard.press('ArrowDown');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(400);
    check((await rowsOf('l4'))[0].status === 'done', `${tag} מקלדת: Enter → ↓ → Enter = "הושלמה"`, (await rowsOf('l4'))[0].status);
    const readyTxt = await p.locator('[data-testid=gantt-progress]').innerText();
    check(/1\/29|\(1\//.test(readyTxt), `${tag} המוכנות מהגאנט (${readyTxt})`);
    // "לא רלוונטי" לא נספר
    const second = box.getByTestId('gantt-row').nth(1);
    await second.getByTestId('gantt-pill').click();
    await box.getByTestId('gantt-status-menu').locator('[data-st=na]').click();
    await p.waitForTimeout(400);
    check(/\(1\/28\)/.test(await p.locator('[data-testid=gantt-progress]').innerText()), `${tag} "לא רלוונטי" לא נספר במוכנות (${await p.locator('[data-testid=gantt-progress]').innerText()})`);

    // ── 5. חצים בין התאים, שם במקום (Enter שומר, Esc מבטל) ──
    const titleCell = (i) => box.getByTestId('gantt-row').nth(i).locator('.gt-tt');
    await titleCell(2).focus();
    await p.keyboard.press('ArrowDown');
    const c1 = await p.evaluate(() => document.activeElement.dataset.cell);
    await p.keyboard.press('ArrowLeft');
    const c2 = await p.evaluate(() => document.activeElement.dataset.cell);
    check(/:title$/.test(c1) && /:status$/.test(c2) && c1.split(':')[0] === c2.split(':')[0], `${tag} חצים: ↓ לשורה הבאה, ← לעמודה הבאה (${c1} → ${c2})`);
    await titleCell(3).click();
    const tin = box.locator('.gt-in');
    check((await tin.getAttribute('enterkeyhint')) === 'done', `${tag} עריכה במקום: enterKeyHint=done`);
    const t3 = (await rowsOf('l4'))[3].title;
    await tin.fill('שם שנערך ' + dev);
    await tin.press('Enter');
    await p.waitForTimeout(500);
    check((await rowsOf('l4'))[3].title === 'שם שנערך ' + dev, `${tag} Enter שמר את השם`);
    await titleCell(3).click();
    await box.locator('.gt-in').fill('בוטל');
    await box.locator('.gt-in').press('Escape');
    await p.waitForTimeout(400);
    check((await rowsOf('l4'))[3].title === 'שם שנערך ' + dev, `${tag} Esc ביטל`);
    void t3;

    // ── 6. הוספה ב-Enter (המיקוד נשאר), מחיקה עם ביטול ──
    const add = box.getByLabel('שורה חדשה בגאנט');
    await add.fill('שורה חדשה א ' + dev);
    await add.press('Enter');
    await p.waitForTimeout(300);
    await add.fill('שורה חדשה ב ' + dev);
    await add.press('Enter');
    await p.waitForTimeout(500);
    check((await add.inputValue()) === '' && (await add.evaluate((e) => e === document.activeElement)) && (await rowsOf('l4')).filter((r) => r.title.endsWith(' ' + dev) && r.title.startsWith('שורה חדשה')).length === 2, `${tag} Enter מוסיף שורה אחרי שורה, המיקוד נשאר`);
    const nb = box.getByTestId('gantt-row').filter({ hasText: 'שורה חדשה ב ' + dev });
    await nb.getByTestId('gantt-more').click();
    await p.locator('.rowm-menu [data-testid=gantt-delete]').click();
    await p.waitForTimeout(400);
    check((await box.getByTestId('gantt-row').filter({ hasText: 'שורה חדשה ב ' + dev }).count()) === 0, `${tag} מחיקה: השורה ירדה`);
    await p.locator('.toast .toast-undo').first().click();
    await p.waitForTimeout(500);
    check((await box.getByTestId('gantt-row').filter({ hasText: 'שורה חדשה ב ' + dev }).count()) === 1, `${tag} "ביטול" החזיר את השורה`);
    const acts = (await db()).activities.filter((a) => a.lead_id === 'l4' && a.text.startsWith('📊 גל:'));
    check(acts.length >= 7, `${tag} כל שינוי נרשם בהיסטוריה עם שם העובד (${acts.length})`);

    // ── 7. "לזוג": שורת צוות שסומנה מופיעה מיד בדף הזוג, עם הסטטוס הצבעוני ──
    const prod = box.getByTestId('gantt-row').filter({ hasText: 'פגישת תכנון ובניית אירוע' });
    const tog = prod.getByTestId('gantt-couple-toggle');
    check((await tog.getAttribute('aria-pressed')) === 'false' && (await tog.innerText()).includes('🔒 רק צוות'), `${tag} שורת הפקה: "🔒 רק צוות" כברירת מחדל`);
    check((await box.locator('.gt-head').count()) === 0 || /מי רואה/.test(await box.locator('.gt-head').innerText()), `${tag} כותרת העמודה "מי רואה"`);
    await tog.click();
    await p.waitForTimeout(400);
    check((await tog.getAttribute('aria-pressed')) === 'true' && (await tog.innerText()).includes('👥 הזוג רואה'), `${tag} נגיעה אחת: "👥 הזוג רואה"`);
    check(/הזוג יראה את השורה: שם, סטטוס ותאריך/.test(await p.locator('.toast').last().innerText()), `${tag} הודעה: "הזוג יראה את השורה: שם, סטטוס ותאריך"`);
    // שורת זוג אחת "הושלמה" כדי לראות צבע ירוק בדף הזוג
    const cpl = box.getByTestId('gantt-row').filter({ hasText: 'שליחת SAVE THE DATE' });
    await cpl.getByTestId('gantt-pill').click();
    await box.getByTestId('gantt-status-menu').locator('[data-st=done]').click();
    await p.waitForTimeout(400);
    // 44px ובלי גלילה לרוחב
    const sizes = await box.evaluate((el) => [...el.querySelectorAll('.gt-cell, .rowm-b')].filter((e) => e.offsetParent).map((e) => [e.dataset.cell || e.className, Math.round(Math.min(e.getBoundingClientRect().height, e.getBoundingClientRect().width))]));
    check(sizes.length > 50 && sizes.every(([, s]) => s >= 44), `${tag} יעדי מגע לפחות 44px (מינימום ${Math.min(...sizes.map((x) => x[1]))})`, sizes.filter(([, s]) => s < 44).slice(0, 3));
    check((await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, `${tag} בלי גלילה לרוחב`);
    await box.locator('.gt').first().scrollIntoViewIfNeeded();
    await p.screenshot({ path: path.join(SHOTS, `manual-gantt-${dev}.png`) });

    await p.goto(B + '/e?k=demo-noa-itay-xxxxxxxxxxxxxxxxxx');
    await p.waitForTimeout(500);
    await p.locator('input[autocomplete="one-time-code"]').fill('315720');
    await p.locator('.p-btn').click();
    await p.waitForTimeout(900);
    const sec = p.getByTestId('couple-gantt');
    check(await sec.isVisible(), `${tag} דף הזוג: "המשימות שלנו"`);
    const li = await sec.locator('li').evaluateAll((els) => els.map((e) => ({ t: e.querySelector('b').textContent, c: e.className, s: (e.querySelector('.gs') || {}).textContent || '' })));
    const T = (x) => li.find((r) => r.t === x);
    check(T('פגישת תכנון ובניית אירוע - הצגת הספקים הרלוונטים') && T('הכנת אקסל מוזמנים'), `${tag} דף הזוג: שורה שסומנה "לזוג" מופיעה מיד (וגם שורות הזוג מהתבנית)`, li.length);
    check(T('שליחת SAVE THE DATE') && T('שליחת SAVE THE DATE').c === 'g-done' && T('שליחת SAVE THE DATE').s === 'הושלמה', `${tag} דף הזוג: הסטטוס בצבע (הושלמה = ירוק)`, T('שליחת SAVE THE DATE'));
    const body = await p.locator('body').innerText();
    check(!body.includes('פגישת ליין אפ לאירוע - הפקה') && !body.includes('שורה חדשה א'), `${tag} דף הזוג: שורות הצוות לא מופיעות`);
    await sec.screenshot({ path: path.join(SHOTS, `manual-gantt-couple-${dev}.png`) }).catch(() => {});

    // ── 8. העתקה מאירוע אחר (l5: אין לשונית גאנט) ──
    await go('l5');
    await box.getByTestId('gantt-manual-err').click();
    await p.locator('.modal').getByText('📄 העתקה מאירוע אחר').click();
    await p.locator('.modal select[aria-label="מאיזה אירוע"]').selectOption({ index: 0 });
    await p.locator('.modal').getByTestId('gantt-manual-go').click();
    await p.waitForTimeout(700);
    const r5 = await rowsOf('l5');
    const live4 = (await rowsOf('l4')).filter((r) => !r.deleted_at);
    const sig = (r) => [r.title, r.status, r.kind || '', r.who || '', !!r.couple, r.note || ''].join('|');
    check(r5.length === live4.length && r5.every((r, i) => sig(r) === sig(live4[i]) && !r.key) && r5.find((r) => r.title === 'הכנת אקסל מוזמנים').offset === 150, `${tag} העתקה: כל התוכן (סטטוס, ע״י, הזוג רואה, הערות, מועד יחסי)`, r5.length + '/' + live4.length);
    check(errs.length === 0, `${tag} בלי שגיאות בדף${errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''}`);
    await ctx.close();
  }
  await br.close();
  console.log(bad.length ? `\n✗ ${bad.length} נכשלו` : '\n✓ הכל עבר');
  process.exit(bad.length ? 1 : 0);
})();
