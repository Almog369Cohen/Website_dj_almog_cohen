// הרצה: scripts/build-demo.sh /demo/rever && node <serve out-demo on :4555 under /demo/rever> && node tests/e2e/cards.e2e.cjs [תיקיית צילומים]
// כרטיס אירוע + כרטיס ליד (שלב 3 באפיון): "מה הלאה" עם ✓ הושלם, אקורדיון עם שורת סיכום שזוכר מה פתוח אחרי רענון,
// קיצורים דביקים, תצוגה מקדימה שמתעדכנת מיד אחרי מתג (דביקה במחשב, קטנה למעלה בטלפון), פס פעולות בטלפון, בלי גלילה לרוחב. 1280 ו-390.
const { chromium } = require('playwright');
const path = require('path');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const SHOTS = process.argv[2] || '.';
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
const pad = (n) => String(n).padStart(2, '0');
const day = (k) => { const d = new Date(); d.setDate(d.getDate() + k); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const lsDb = (p) => p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)), LS);
const hscroll = (p) => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
// חלק מקופל = Fold (<details data-fold>), רכיב אחד לכל המערכת
const expanded = async (p, id) => String(await p.locator(`details[data-fold="${id}"]`).first().evaluate((d) => d.open));

(async () => {
  const br = await chromium.launch();
  for (const [dev, vp] of [['1280', { width: 1280, height: 900 }], ['390', { width: 390, height: 844 }]]) {
    const ctx = await br.newContext({ viewport: vp, deviceScaleFactor: 2, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: dev === '390', hasTouch: dev === '390' });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    const tag = `[${dev}]`;
    await p.goto(B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    // משימות סינתטיות לאירוע l3: אחת באיחור (הבאה), אחת בהמשך, אחת של הזוג (לא נחשבת), ואחת שהושלמה
    await p.evaluate(({ LS }) => {
      // תאריכים לפי השעון של הדף (Asia/Jerusalem), לא של תהליך הבדיקה: סביב חצות הם שונים
      const pad = (n) => String(n).padStart(2, '0');
      const day = (k) => { const d = new Date(); d.setDate(d.getDate() + k); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
      const D = { m2: day(-2), p3: day(3), m9: day(-9) };
      const db = JSON.parse(localStorage.getItem(LS));
      db.tasks = db.tasks.filter((t) => t.lead_id !== 'l3');
      db.tasks.push(
        { id: 'c-late', title: 'לאשר מול האולם שעת הקמה', status: 'open', lead_id: 'l3', due: D.m2, assignee: 'm-arad' },
        { id: 'c-next', title: 'לשלוח לו"ז סופי לספקים', status: 'open', lead_id: 'l3', due: D.p3, assignee: 'm-liel' },
        { id: 'c-couple', title: 'משימה של הזוג', status: 'open', lead_id: 'l3', due: D.m9, who: 'couple' },
        { id: 'c-done', title: 'הושלמה מזמן', status: 'done', lead_id: 'l3', due: D.m9 },
      );
      const plan = db.event_plans.find((x) => x.id === 'l3');
      plan.portal_sections = JSON.stringify({}); // הכל כבוי כברירת מחדל
      localStorage.setItem(LS, JSON.stringify(db));
      for (const k of Object.keys(localStorage)) if (k.startsWith('rever-acc:')) localStorage.removeItem(k);
    }, { LS });

    // ── כרטיס אירוע: מה הלאה ──
    await p.goto(B + '/events/view?id=l3'); await p.waitForSelector('details[data-fold="prep"]');
    const nx = p.locator('.nextup');
    check((await nx.innerText()).includes('לאשר מול האולם שעת הקמה') && (await nx.innerText()).includes('באיחור יומיים') && (await nx.innerText()).includes('ארד'), `${tag} מה הלאה: המשימה המוקדמת, באיחור יומיים, על ארד`);
    check(await nx.evaluate((e) => e.classList.contains('late')), `${tag} מה הלאה: מסומן באיחור`);
    // מטרת המגע: הכפתור + הרחבה שקופה (::after עם inset שלילי)
    const doneHit = await nx.getByRole('button', { name: '✓ הושלם' }).evaluate((e) => { const b = e.getBoundingClientRect(), a = getComputedStyle(e, '::after'); const x = a.content !== 'none' && a.position === 'absolute' ? Math.max(0, -parseFloat(a.top)) : 0; return b.height + 2 * x; });
    check(doneHit >= 44, `${tag} "✓ הושלם": מטרת מגע לפחות 44px (${Math.round(doneHit)})`);
    await nx.getByRole('button', { name: '✓ הושלם' }).click(); await p.waitForTimeout(300);
    check((await lsDb(p)).tasks.find((t) => t.id === 'c-late').status === 'done', `${tag} "✓ הושלם" במקום: המשימה סומנה`);
    check((await nx.innerText()).includes('לשלוח לו"ז סופי לספקים'), `${tag} מה הלאה עובר למשימה הבאה (לא למשימה של הזוג)`);

    // ── אקורדיון: ברירת מחדל, סיכום, זיכרון אחרי רענון ──
    // l3 בעוד 20 יום: לפי השלב (eventStage) הכנה + ספקים פתוחים, השאר סגורים
    check(await expanded(p, 'prep') === 'true' && await expanded(p, 'suppliers') === 'true' && await expanded(p, 'timeline') === 'false', `${tag} ברירת מחדל לפי שלב: "הכנה" + "ספקים" פתוחים, השאר סגורים`);
    const sum = await p.locator('details[data-fold="suppliers"] > summary .fold-sum').innerText();
    check(/סגורים/.test(sum), `${tag} שורת סיכום לספקים: ${sum}`);
    const gsum = await p.locator('details[data-fold="guests"] > summary .fold-sum').innerText();
    check(/אישרו|אין מוזמנים/.test(gsum), `${tag} שורת סיכום למוזמנים: ${gsum}`);
    const msum = await p.locator('details[data-fold="payments"] > summary .fold-sum').innerText();
    check(/שולם \d+% · נותר ₪/.test(msum), `${tag} שורת סיכום לכספים: ${msum}`);
    check(await p.locator('details[data-fold="guests"] > .fold-body > *').count() === 0, `${tag} חלק סגור לא מרונדר`);
    await p.locator('details[data-fold="prep"] > summary').click();
    await p.locator('details[data-fold="timeline"] > summary').click();
    await p.waitForTimeout(250); // אירוע toggle של <details> מגיע אחרי הלחיצה (משימה נפרדת)
    const hb = await p.locator('details[data-fold="guests"] > summary').boundingBox();
    check(hb.height >= 44, `${tag} כותרת אקורדיון לפחות 44px (${Math.round(hb.height)})`);
    await p.reload(); await p.waitForSelector('details[data-fold="prep"]');
    check(await expanded(p, 'timeline') === 'true' && await expanded(p, 'prep') === 'false', `${tag} אחרי רענון: מה שפתחתי פתוח, מה שסגרתי סגור`);
    check(await hscroll(p) <= 1, `${tag} כרטיס אירוע: בלי גלילה לרוחב (${await hscroll(p)})`);
    // קיצור דביק: נגיעה פותחת וגוללת
    await p.locator('.acc-jump-b', { hasText: 'מוזמנים' }).click(); await p.waitForTimeout(700);
    const gTop = (await p.locator('details[data-fold="guests"]').boundingBox()).y;
    check(await expanded(p, 'guests') === 'true' && gTop >= -5 && gTop < 200, `${tag} קיצור "מוזמנים": נפתח וגלל אליו (${Math.round(gTop)})`);
    // איפה אני: בגלילה, הקיצור של החלק שעל המסך מסומן (cur) ונראה בשורה (בטלפון היא רחבה מהמסך)
    const scrollToSec = (id) => p.evaluate((id) => { const el = document.querySelector(`details[data-fold="${id}"]`); const bar = document.querySelector('.acc-jump')?.getBoundingClientRect().height ?? 60; window.scrollTo(0, el.getBoundingClientRect().top + scrollY - bar - 4); }, id); // מתחת לשורת הקיצורים הדביקה
    const curChip = async () => {
      const c = p.locator('.acc-jump-b.cur');
      if (!(await c.count())) return { id: null };
      const b = await c.boundingBox();
      return { id: await c.getAttribute('data-jump'), inView: b.x >= 0 && b.x + b.width <= vp.width };
    };
    for (const id of ['suppliers', 'guests', 'timeline']) {
      await scrollToSec(id); await p.waitForTimeout(700);
      const c = await curChip();
      check(c.id === id && c.inView, `${tag} בגלילה ל"${id}": הקיצור שלו מסומן ונראה (${c.id}, ${c.inView})`);
    }
    await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await p.waitForTimeout(700);
    const last = await curChip();
    check(last.id === 'portal' && last.inView, `${tag} בסוף הדף: "קישור ללקוח" מסומן ונראה בשורה (${last.id}, ${last.inView})`);
    await scrollToSec('guests'); await p.waitForTimeout(500);
    const jb = await p.locator('.acc-jump').boundingBox();
    // UX wave 1: פס "חזרה" (BackBar) דביק מעל שורת הקיצורים
    const bb = await p.locator('[data-testid=backbar]:visible, .mobilebar:visible').first().boundingBox().catch(() => null);
    const top = bb ? bb.y + bb.height : 0;
    check(jb.y >= top - 2 && jb.y < top + 5, `${tag} שורת הקיצורים דביקה למעלה, מתחת לפס החזרה (${Math.round(jb.y)} / ${Math.round(top)})`);
    await p.screenshot({ path: path.join(SHOTS, `card-event-${dev}.png`) });

    // ── קישור ללקוח: תצוגה מקדימה תמיד גלויה, מתעדכנת מיד ──
    await p.locator('.acc-jump-b', { hasText: 'קישור ללקוח' }).click(); await p.waitForTimeout(800);
    const frameSel = '.phone-wrap .phone iframe'; // תצוגה מקדימה אחת: במחשב ליד ההגדרות, בטלפון מוקטנת למעלה
    // ux-act: התצוגה המקדימה מקופלת כברירת מחדל ("הצג תצוגה מקדימה")
    { const t = p.locator('[data-testid=pv-toggle][aria-expanded=false]'); await p.waitForTimeout(400); if (await t.count()) await t.first().click(); }
    await p.waitForSelector(frameSel);
    const fr = () => p.frameLocator(frameSel);
    await fr().locator('h1').first().waitFor({ timeout: 15000 });
    // "✨ סטטוס הכנה" ירד מדף הזוג (ג3, 14.12): המתג לבדיקה = "✅ המשימות שלנו" (שורות הגאנט "ע"י הזוג")
    const stepsBefore = await fr().locator('[data-testid=couple-gantt]').count();
    await p.locator('details[data-fold="portal"] label.switch:has(input[aria-label="הלקוח רואה: ✅ המשימות שלנו"])').first().click();
    await p.waitForTimeout(400);
    await fr().locator('[data-testid=couple-gantt]').first().waitFor({ timeout: 15000 }).catch(() => {});
    const stepsAfter = await fr().locator('[data-testid=couple-gantt]').count();
    check(stepsBefore === 0 && stepsAfter > 0, `${tag} התצוגה המקדימה התעדכנה אחרי המתג (משימות הזוג: ${stepsBefore} → ${stepsAfter})`);
    // גוללים בהגדרות: התצוגה נשארת על המסך
    await p.locator('details[data-fold="portal"] [data-sec=guests]').scrollIntoViewIfNeeded();
    await p.mouse.wheel(0, 500); await p.waitForTimeout(300);
    const pv = await p.locator('.phone-wrap .phone').boundingBox();
    check(pv.y >= 0 && pv.y < vp.height * 0.3, `${tag} תצוגה מקדימה דביקה בזמן גלילה (top ${Math.round(pv.y)})`);
    if (dev === '390') {
      check(pv.height <= vp.height * 0.42 && pv.height >= vp.height * 0.25, `${tag} טלפון: התצוגה הקטנה כ-25-40% מהגובה (${Math.round((pv.height / vp.height) * 100)}%)`);
      const jumpB = await p.locator('.acc-jump').boundingBox();
      check(pv.y >= jumpB.y + jumpB.height - 2, `${tag} התצוגה הקטנה מתחת לשורת הקיצורים, לא מוסתרת (${Math.round(pv.y)} ≥ ${Math.round(jumpB.y + jumpB.height)})`);
      await p.screenshot({ path: path.join(SHOTS, `card-portal-${dev}.png`) });
      await p.locator('.phone-wrap .phone').click(); await p.waitForTimeout(500);
      check(await p.locator('.pv-sheet iframe').isVisible(), `${tag} נגיעה בתצוגה הקטנה = מסך מלא`);
      await p.screenshot({ path: path.join(SHOTS, `card-portal-full-${dev}.png`) });
      await p.locator('.pv-bar button', { hasText: 'סגירה' }).click();
      check(await p.locator('.pv-sheet').count() === 0, `${tag} סגירת המסך המלא`);
    } else await p.screenshot({ path: path.join(SHOTS, `card-portal-${dev}.png`) });
    check(await hscroll(p) <= 1, `${tag} קישור ללקוח: בלי גלילה לרוחב (${await hscroll(p)})`);

    // ── כרטיס ליד: חלקים מקופלים + פס פעולות בטלפון ──
    await p.goto(B + '/leads/view?id=l3'); await p.waitForSelector('.lead-acc details[data-fold]');
    // מחשב: "פרטי הליד" פתוח. טלפון: מקופל (הפולואפ הבא כבר בראש הכרטיס, סקירת UX)
    const detailsOpen = dev === '390' ? 'false' : 'true';
    check(await expanded(p, 'details') === detailsOpen && await expanded(p, 'history') === 'false', `${tag} כרטיס ליד: "פרטי הליד" ${dev === '390' ? 'מקופל' : 'פתוח'}, השאר סגורים`);
    const hsum = await p.locator('details[data-fold="history"] > summary .fold-sum').innerText();
    check(hsum.length > 0, `${tag} כרטיס ליד: שורת סיכום להיסטוריה: ${hsum}`);
    await p.locator('details[data-fold="contacts"] > summary').click();
    await p.waitForTimeout(250);
    await p.reload(); await p.waitForSelector('.lead-acc details[data-fold]');
    check(await expanded(p, 'contacts') === 'true', `${tag} כרטיס ליד: אחרי רענון "אנשי קשר" עדיין פתוח`);
    check(await hscroll(p) <= 1, `${tag} כרטיס ליד: בלי גלילה לרוחב (${await hscroll(p)})`);
    if (dev === '390') {
      const bar = await p.locator('.lead-bar').boundingBox();
      const nav = (await p.locator('.tabbar').boundingBox()) ?? (await p.locator('.side').boundingBox()); // הסרגל התחתון
      const fab = (await p.locator('.fab').count()) ? await p.locator('.fab').boundingBox() : null; // בכרטיס אין ＋ צף
      check(!fab || fab.y + fab.height <= (await p.locator('.lead-bar').boundingBox()).y + 1, `${tag} הכפתור ＋ הצף מעל הפס, לא מכסה פעולה`);
      check(bar && bar.y + bar.height <= nav.y + 1 && bar.y > vp.height * 0.6, `${tag} פס פעולות בתחתית, מעל התפריט (פס ${Math.round(bar.y)}-${Math.round(bar.y + bar.height)}, תפריט ${Math.round(nav.y)})`);
      const btns = await p.locator('.lead-bar > *').evaluateAll((els) => els.map((e) => [e.getBoundingClientRect().height, parseFloat(getComputedStyle(e).fontSize)]));
      check(btns.length === 4 && btns.every(([h, f]) => h >= 44 && f >= 13), `${tag} 4 פעולות, כל אחת לפחות 44px (${btns.map(([h]) => Math.round(h)).join(',')})`);
      check((await p.locator('.lead-bar a[href^="tel:"]').count()) === 1, `${tag} פס: 📞 שיחה`);
      await p.screenshot({ path: path.join(SHOTS, `card-lead-${dev}.png`) });
      await p.locator('.lead-bar button', { hasText: 'פולואפ' }).click(); await p.waitForTimeout(300);
      check(await p.locator('.modal').isVisible(), `${tag} פס: 📌 פולואפ פותח את החלון`);
    } else {
      check(await p.locator('.lead-bar').count() === 0, `${tag} במחשב אין פס תחתון (הכפתורים למעלה)`);
      await p.screenshot({ path: path.join(SHOTS, `card-lead-${dev}.png`) });
    }
    check(errs.length === 0, `${tag} בלי שגיאות JS ${errs.slice(0, 2).join(' | ')}`);
    await ctx.close();
  }
  await br.close();
  console.log(out.join('\n'));
  const bad = out.filter((l) => l.startsWith('✗')).length;
  console.log(bad ? `✗ ${bad} נכשלו` : `✓ כל ${out.length} הבדיקות עברו`);
  process.exit(bad ? 1 : 0);
})();
