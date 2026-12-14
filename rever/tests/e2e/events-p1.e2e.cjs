// אירועים (P1): ראש הכרטיס בטלפון, "עוד אין משימות", חלקים פתוחים לפי שלב (נזכר לכל אירוע), מצב יום האירוע, דף הפקה להדפסה, פאנל צד במחשב רחב.
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo on :4555 under /demo/rever> && node tests/e2e/events-p1.e2e.cjs
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const lsDb = (p) => p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)), LS);
const ymd = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(d);
const day = (n) => ymd(new Date(Date.now() + n * 864e5));
// היום הקרוב בשבוע (5 שישי, 6 שבת) אחרי 7–13 ימים, כדי שלא ייפול על אירועים אחרים בבדיקה
const nextWd = (wd) => { for (let n = 7; n < 14; n++) if (new Date(day(n) + 'T12:00:00Z').getUTCDay() === wd) return day(n); };
// שבת = היום שאחרי השישי שנבחר (אותו סוף שבוע גם כשהבדיקה רצה בשבת)
const satAfter = (fri) => ymd(new Date(new Date(fri + 'T12:00:00Z').getTime() + 864e5));

(async () => {
  const br = await chromium.launch();
  const bad = [];
  const check = (c, m) => (console.log((c ? '✓ ' : '✗ ') + m), c || bad.push(m));
  for (const [dev, vp] of [['390', { width: 390, height: 844 }], ['1366', { width: 1366, height: 657 }], ['1920', { width: 1920, height: 1080 }]]) {
    const phone = dev === '390';
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: phone, hasTouch: phone });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('dialog', (d) => d.accept());
    await p.goto(B + '/');
    await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    // נתונים סינתטיים: אירוע היום עם לו"ז וספקים, אירוע בעוד 10 / 100 ימים, אירוע שעבר, אירוע בלי משימות בכלל
    await p.evaluate(([LS, d]) => {
      const db = JSON.parse(localStorage.getItem(LS));
      const L = (o) => ({ phone: '050-0000099', event_type: 'חתונה', source: 'אינסטגרם', status: 'won', created_at: new Date().toISOString(), ...o });
      db.leads.push(L({ id: 'e-today', name: 'נועה ודן', event_date: d.today, venue: 'גן האירועים' }));
      db.leads.push(L({ id: 'e-near', name: 'שירה ותום', event_date: d.in10, money_items: JSON.stringify([{ id: 'x1', service: 'צילום', price: 10000, show_client: true }]) }));
      db.leads.push(L({ id: 'e-fri', name: 'אירוע שישי', event_date: d.fri }));
      db.leads.push(L({ id: 'e-sat', name: 'אירוע שבת', event_date: d.sat }));
      db.leads.push(L({ id: 'e-far', name: 'ליה ועידו', event_date: d.in100 }));
      db.leads.push(L({ id: 'e-past2', name: 'הדר ורון', event_date: d.past5 }));
      db.leads.push(L({ id: 'e-notasks', name: 'אור ויעל', event_date: d.in40 }));
      db.event_plans.push({
        id: 'e-today',
        contact_name: 'אחות הכלה',
        contact_phone: '050-1234567',
        internal_notes: 'הערה פנימית לצוות',
        timeline: JSON.stringify([
          // 06:00 תמיד כבר התחיל (היום מתחיל ב-06:00), 05:59 תמיד אחרון
          { id: 'b', time: '05:59', title: 'סיום', who: 'די ג׳יי' },
          { id: 'a', time: '06:00', title: 'פתיחת דלתות', who: 'צלם' },
        ]),
        suppliers: JSON.stringify([
          { id: 's1', role: 'צלם', name: 'יוסי כהן', phone: '050-1111111', arrival_time: '17:30', confirmed: true },
          { id: 's2', role: 'די ג׳יי', name: 'רבר', phone: '050-2222222', arrival_time: '16:00' },
        ]),
      });
      db.tasks.push({ id: 'tk-today', title: 'לוודא הגעת צלם', status: 'open', lead_id: 'e-today', due: d.today, assignee: 'm-gal' });
      db.tasks = db.tasks.filter((t) => t.lead_id !== 'e-notasks');
      localStorage.setItem(LS, JSON.stringify(db));
    }, [LS, { today: day(0), in10: day(10), in40: day(40), in100: day(100), past5: day(-5), fri: nextWd(5), sat: satAfter(nextWd(5)) }]);
    const openFolds = () => p.evaluate(() => [...document.querySelectorAll('.ev-main>details.fold[open]')].map((e) => e.dataset.fold).sort().join(','));

    // ── 1. חלקים פתוחים לפי שלב ──
    for (const [id, want, label] of [
      ['e-far', 'prep', 'מעל 60 יום: הכנה'],
      ['e-notasks', 'prep,suppliers', '15–60: הכנה + ספקים'],
      ['e-near', 'prep,suppliers,timeline', '2–14: לו״ז + ספקים + הכנה'],
      ['e-past2', 'payments,prep', 'עבר: הכנה + כסף'],
      ['e-today', '', 'יום האירוע: הכל סגור, כרטיס יום האירוע מעל'],
    ]) {
      await p.goto(B + '/events/view?id=' + id);
      await p.waitForSelector('details.fold[data-fold=prep]');
      await p.waitForTimeout(150);
      const got = await openFolds();
      check(got === want, `[${dev}] ${label} (${got || '—'})`);
    }
    // נזכר לכל אירוע בנפרד
    await p.goto(B + '/events/view?id=e-far');
    await p.waitForSelector('details.fold[data-fold=docs]');
    await p.locator('details.fold[data-fold=docs]>summary').click();
    await p.waitForTimeout(150);
    await p.goto(B + '/events/view?id=e-far');
    await p.waitForSelector('details.fold[data-fold=docs]');
    await p.waitForTimeout(150);
    check((await openFolds()).includes('docs'), `[${dev}] מה שפתחתי נזכר באותו אירוע`);
    await p.goto(B + '/events/view?id=e-near');
    await p.waitForSelector('details.fold[data-fold=docs]');
    await p.waitForTimeout(150);
    check(!(await openFolds()).includes('docs'), `[${dev}] ולא באירוע אחר`);

    // ── 2. מצב יום האירוע ──
    await p.goto(B + '/events/view?id=e-today');
    const dayCard = p.locator('[data-testid=ev-day]');
    await dayCard.waitFor();
    check((await dayCard.locator('h2').innerText()).includes('היום האירוע'), `[${dev}] יום האירוע: כרטיס "היום האירוע"`);
    const rows = dayCard.locator('.evd-rows>li');
    check((await rows.count()) === 2, `[${dev}] יום האירוע: שורות הלו״ז`);
    check((await dayCard.locator('.evd-row.now').count()) === 1 && (await dayCard.locator('.evd-now').innerText()) === 'עכשיו', `[${dev}] יום האירוע: קו "עכשיו"`);
    check((await rows.first().locator('a[href^="tel:"]').getAttribute('href')) === 'tel:050-1111111', `[${dev}] "מי" = צלם → 📞 של הספק`);
    check((await rows.first().locator('a[href*="wa.me"]').count()) === 1, `[${dev}] ו-💬 וואטסאפ`);
    const rh = await rows.first().evaluate((e) => e.getBoundingClientRect().height);
    check(rh >= 44, `[${dev}] שורה בגובה ≥44 (${Math.round(rh)})`);
    check((await dayCard.locator('.evd-contact').innerText()).includes('אחות הכלה') && (await dayCard.locator('.evd-contact a[href^="tel:"]').count()) === 1, `[${dev}] איש קשר + חיוג`);
    await dayCard.locator('.evd-arr>summary').click();
    const arr = await dayCard.locator('.evd-arr li .evd-time').allInnerTexts();
    check(arr.join(',') === '16:00,17:30', `[${dev}] הגעת ספקים לפי שעה (${arr})`);
    await dayCard.getByRole('button', { name: 'עריכה' }).click();
    await p.waitForTimeout(300);
    check(await p.locator('details.fold[data-fold=timeline]').evaluate((e) => e.open), `[${dev}] "עריכה" פותח את הלו״ז המלא`);

    // ── 3. "עוד אין משימות" ──
    await p.goto(B + '/events/view?id=e-notasks');
    const none = p.locator('[data-testid=nx-none]');
    await none.waitFor();
    check((await none.innerText()).includes('עוד אין משימות לאירוע') && !(await p.locator('.nextup', { hasText: 'הושלמו' }).count()), `[${dev}] אירוע בלי משימות: "עוד אין משימות לאירוע" (לא 🎉)`);
    await none.getByRole('button', { name: '+ מתבנית' }).click();
    await p.waitForTimeout(800);
    const made = (await lsDb(p)).tasks.filter((t) => t.lead_id === 'e-notasks');
    check(made.length > 0 && made.every((t) => t.id.startsWith('tpl:e-notasks:')), `[${dev}] "+ מתבנית" יצר ${made.length} משימות`);
    check(!(await p.locator('[data-testid=nx-none]').count()), `[${dev}] ואז השורה מראה את המשימה הבאה`);

    // ── 4. ראש הכרטיס בטלפון / פאנל צד במחשב רחב ──
    await p.goto(B + '/events/view?id=l3');
    await p.waitForSelector('details.fold');
    await p.waitForTimeout(200);
    if (phone) {
      const fy = await p.locator('details.fold').first().evaluate((e) => Math.round(e.getBoundingClientRect().top + scrollY));
      check(fy <= 300, `[${dev}] טלפון: החלק הראשון ב-y=${fy} (≤300)`);
      const nh = await p.locator('.nextup').evaluate((e) => e.offsetHeight);
      check(nh <= 66, `[${dev}] טלפון: שורת "הבא" ${nh}px`);
      check(!(await p.locator('.ev-top .mact-m').getByRole('button', { name: /קישור ללקוח/ }).isVisible()), `[${dev}] טלפון: "קישור ללקוח" לא בחוץ`);
      await p.locator('.mact-t').click();
      check(await p.locator('.mact-m').getByRole('button', { name: /קישור ללקוח/ }).isVisible(), `[${dev}] טלפון: "קישור ללקוח" בתוך ⋯`);
      check(await p.locator('.mact-m a', { hasText: 'דף הפקה להדפסה' }).isVisible(), `[${dev}] טלפון: "דף הפקה להדפסה" בתוך ⋯`);
      await p.keyboard.press('Escape');
      check(!(await p.locator('.ev-side').count()), `[${dev}] טלפון: אין פאנל צד`);
    } else if (vp.width < 1600) {
      // מחשב נייד (אפיון ב14): בלי פאנל צד, החלקים ברוחב מלא
      check(!(await p.locator('.ev-side').count()), `[${dev}] מחשב נייד: אין פאנל צד`);
      const mw = await p.locator('details.fold[data-fold=prep]').evaluate((e) => e.getBoundingClientRect().width);
      check(mw >= vp.width - 340, `[${dev}] "הכנה" ברוחב מלא (${Math.round(mw)}px)`);
    } else {
      const side = p.locator('.ev-side');
      await side.waitFor();
      const sb = await side.boundingBox(), mb = await p.locator('.ev-main').boundingBox();
      check(sb.x < mb.x && sb.width >= 300 && sb.width <= 362 && mb.width > sb.width, `[${dev}] פאנל צד ברוחב קבוע, החלקים בשאר (${Math.round(sb.width)} מול ${Math.round(mb.width)})`);
      const txt = await side.innerText();
      check(/מוכנות/.test(txt) && /הבא:/.test(txt) && /ספקים/.test(txt) && /כסף/.test(txt) && /קישור ללקוח/.test(txt), `[${dev}] בפאנל: מוכנות, הבא, ספקים, כסף, קישור ללקוח`);
      check(/\d+\/\d+ סגורים/.test(txt), `[${dev}] ספקים x/y`);
      await p.mouse.wheel(0, 1500);
      await p.waitForTimeout(300);
      const sb2 = await side.boundingBox();
      check(sb2.y >= 0 && sb2.y < 40, `[${dev}] הפאנל דביק בגלילה (y=${Math.round(sb2.y)})`);
      const closed = p.locator('.ev-main>details.fold:not([open])').first();
      const ch = await closed.evaluate((e) => e.offsetHeight);
      check(ch <= 58, `[${dev}] חלק סגור ${ch}px`);
      const t = await closed.locator('.fold-t').boundingBox(), c = await closed.locator('.fold-chev').boundingBox();
      check(Math.abs(t.x - (c.x + c.width)) < 30, `[${dev}] החץ ליד הכותרת`);
      const tw = await p.locator('details.fold[data-fold=timeline]>summary').click().then(() => p.waitForTimeout(300)).then(() => p.locator('.tl-row5 .tl-title').first().evaluate((e) => e.getBoundingClientRect().width));
      check(tw <= 521, `[${dev}] לו״ז: עמודת "מה קורה" עד 520px (${Math.round(tw)})`);
    }
    check((await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 1, `[${dev}] בלי גלילה הצידה`);

    // ── 5. דף הפקה להדפסה ──
    await p.goto(B + '/events/print?id=e-today&mode=staff');
    const sp = p.locator('[data-testid=staff-print]');
    await sp.waitFor();
    const st = await sp.innerText();
    check(/פתיחת דלתות/.test(st) && /050-1111111/.test(st) && /16:00/.test(st) && /אחות הכלה/.test(st) && /הערה פנימית לצוות/.test(st), `[${dev}] דף הפקה: לו״ז + טלפונים + הגעה + איש קשר + הערות פנימיות`);
    await p.emulateMedia({ media: 'print' });
    const h = await p.evaluate(() => document.querySelector('[data-testid=staff-print]').getBoundingClientRect().height);
    check(h < 1050, `[${dev}] דף הפקה: עמוד A4 אחד (${Math.round(h)}px)`);
    await p.emulateMedia({ media: 'screen' });


    // ── 6. רשימת אירועים: חודשים, התנגשות סוף שבוע, טבלה במחשב רחב, חיפוש בעבר ──
    await p.goto(B + '/events');
    await p.waitForSelector(phone ? '.evcard' : '[data-testid=ev-table]');
    if (phone) {
      check((await p.locator('.ev-month').count()) >= 1, `[${dev}] רשימה: כותרות חודש`);
      check(!(await p.locator('[data-testid=ev-table]').count()), `[${dev}] טלפון: כרטיסים, לא טבלה`);
    } else {
      const heads = await p.locator('[data-testid=ev-table] thead th').allInnerTexts();
      check(heads.join('|') === 'תאריך|זוג|מקום|בעוד|מוכנות|ספקים|הפעולה הבאה|אחראי', `[${dev}] טבלה: ${heads.join(' · ')}`);
      check((await p.locator('.ev-month-r').count()) >= 1, `[${dev}] טבלה: שורות חודש`);
      const row = p.locator('.ev-tr', { hasText: 'שירן ועומר' });
      check((await row.innerText()).includes('גל'), `[${dev}] טבלה: אחראי`);
      check((await p.locator('[data-testid=ev-table]').evaluate((e) => e.scrollWidth - e.clientWidth)) <= 1, `[${dev}] טבלה בלי גלילה הצידה`);
    }
    const clashRows = p.locator(phone ? '.evcard' : '.ev-tr', { has: p.locator('[data-testid=ev-clash]') });
    const clashNames = await clashRows.allInnerTexts();
    check(clashNames.length >= 2 && clashNames.some((t) => t.includes('אירוע שישי')) && clashNames.some((t) => t.includes('אירוע שבת')), `[${dev}] שני אירועים באותו סוף שבוע: תג התנגשות (${clashNames.length})`);
    await p.getByRole('button', { name: /עברו/ }).click();
    const search = p.getByLabel('חיפוש באירועים שעברו');
    await search.fill('הדר');
    await p.waitForTimeout(200);
    const pastRows = await p.locator(phone ? '.evcard' : '.ev-tr').allInnerTexts();
    check(pastRows.length === 1 && pastRows[0].includes('הדר ורון'), `[${dev}] חיפוש בעבר: "הדר" → ${pastRows.length}`);

    // ── 7. הצעת תוכנית תשלומים (30/40/30), רק בלחיצה ──
    await p.goto(B + '/events/view?id=e-near#payments');
    await p.waitForSelector('details[data-fold=money-plan]');
    if (!(await p.locator('details[data-fold=money-plan]').evaluate((e) => e.open))) await p.locator('details[data-fold=money-plan]>summary').click();
    const sugg = p.locator('[data-testid=pay-sugg]');
    await sugg.waitFor();
    check(/מקדמה ₪3,000.*ביניים ₪4,000.*סופי ₪3,000/.test(await sugg.innerText()), `[${dev}] הצעה: 30/40/30 (${(await sugg.innerText()).slice(0, 60)})`);
    check(!JSON.parse((await lsDb(p)).leads.find((l) => l.id === 'e-near').money_plan || '[]').length, `[${dev}] לא הוחל לבד`);
    await sugg.getByRole('button', { name: 'להחיל' }).click();
    await p.waitForTimeout(500);
    const plan = JSON.parse((await lsDb(p)).leads.find((l) => l.id === 'e-near').money_plan || '[]');
    check(plan.map((x) => x.amount).join(',') === '3000,4000,3000', `[${dev}] "להחיל": התוכנית נשמרה`);
    if (phone) {
      // טבלת הכספים בטלפון: שורת סיכום, נגיעה פותחת
      const row = p.locator('.money-tbl tr.mrow').first();
      check(!(await row.locator('input.cell').first().isVisible()), `[${dev}] כספים בטלפון: שורה סגורה = סיכום בלבד`);
      const sumTxt = await row.locator('.m-sum-b').innerText();
    check(/צילום/.test(sumTxt) && /10,000/.test(sumTxt), `[${dev}] סיכום: שירות + מחיר (${sumTxt.replace(/\s+/g, ' ')})`);
      await row.locator('.m-sum-b').click();
      check(await row.locator('input.cell').first().isVisible(), `[${dev}] נגיעה פותחת את השדות`);
    }

    // ── 8. צ'קליסט: ידיות רק ב"סידור", בטלפון התאריך בשורה שנייה ──
    await p.goto(B + '/events/view?id=l3#prep');
    await p.waitForSelector('.ck-row');
    check(!(await p.locator('.ck-grip').count()), `[${dev}] צ'קליסט: בלי ידיות גרירה`);
    await p.getByRole('button', { name: '↕ סידור' }).click();
    check((await p.locator('.ck-grip').count()) > 0, `[${dev}] "סידור": הידיות מופיעות`);
    await p.getByRole('button', { name: '✓ סיום סידור' }).click();
    if (phone) {
      await p.evaluate(([LS]) => {
        const db = JSON.parse(localStorage.getItem(LS));
        const pl = db.event_plans.find((x) => x.id === 'l3');
        const meta = JSON.parse(pl.check_meta || '{}');
        meta.items = { ...(meta.items || {}), venue: { ...(meta.items?.venue || {}), due: '2027-01-05' } };
        pl.check_meta = JSON.stringify(meta);
        localStorage.setItem(LS, JSON.stringify(db));
      }, [LS]);
      await p.reload();
      await p.waitForSelector('.ck-row');
      const r = p.locator('.ck-row', { has: p.locator('.ck-due') }).first();
      if (await r.count()) {
        const lb = await r.locator('.ck-label').boundingBox(), db2 = await r.locator('.ck-due').boundingBox();
        check(db2.y >= lb.y + lb.height - 4, `[${dev}] טלפון: התאריך בשורה שנייה`);
      } else check(false, `[${dev}] טלפון: אין שורה עם תאריך לבדיקה`);
    }

    // ── 9. דף הלקוח: תצוגה מקדימה מהכרטיס (בלי טוקן), מפיק + "עודכן לאחרונה" ──
    await p.goto(B + '/events/view?id=l3#portal');
    await p.waitForSelector('iframe[title="תצוגה מקדימה"]');
    const src = await p.locator('iframe[title="תצוגה מקדימה"]').first().getAttribute('src');
    check(/\/e\?preview=1$/.test(src), `[${dev}] התצוגה המקדימה בלי טוקן (${src.replace(B, '')})`);
    const fr = p.frameLocator('iframe[title="תצוגה מקדימה"]').first();
    // פרטיות קודם (11.12): המפיק כבוי עד שמדליקים במתג, ואז מוצג בלי הטלפון האישי
    const prodSw = p.getByLabel('הלקוח רואה: 👤 המפיק/ה שלכם').first();
    if (!(await prodSw.isChecked())) {
      await p.waitForTimeout(400);
      check((await fr.locator('[data-testid=client-trust]').count()) === 0, `[${dev}] דף הלקוח: המפיק מוסתר כברירת מחדל`);
      await prodSw.evaluate((el) => el.click());
      await p.waitForTimeout(600);
    }
    const trust = fr.locator('[data-testid=client-trust]');
    await trust.waitFor({ timeout: 5000 }).catch(() => {});
    check((await trust.count()) === 1 && (await trust.innerText()).includes('גל'), `[${dev}] דף הלקוח: המפיק שלכם (גל)`);
    const linkTxt = await p.locator('.card', { hasText: 'קוד כניסה' }).first().innerText().catch(() => '');
    check(!/\/e\?t=/.test(linkTxt), `[${dev}] בכרטיס אין קישור ?t=`);
    check(!errs.length, `[${dev}] בלי שגיאות JS ${errs.join(' | ')}`);
    await ctx.close();
  }
  await br.close();
  console.log(bad.length ? `\n✗ ${bad.length} נכשלו` : '\n✓ כל הבדיקות עברו');
  process.exit(bad.length ? 1 : 0);
})();
