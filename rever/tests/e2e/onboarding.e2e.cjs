// היכרות לצוות: מסך פתיחה (פעם אחת לכל עובד), "צעדים ראשונים" בהיום (5 פעולות אמיתיות, ✕ מסתיר, נעלם ב-5/5),
// "?" ליד הכותרת בכל מסך ראשי (Esc סוגר, הפוקוס חוזר), איפוס מההגדרות, ו-rever-onboarding-off מכבה.
// גם: בלי גלילה לרוחב ו-44px למגע ב-390 / 820, ו-axe (critical / serious) על שלושת החלקים.
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo under /demo/rever> && E2E_BASE=http://localhost:<port>/demo/rever node tests/e2e/onboarding.e2e.cjs [outdir]
process.env.TZ = 'Asia/Jerusalem';
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const OUT = process.argv[2] || '';
const AXE = (() => { try { return require.resolve('axe-core/axe.min.js'); } catch { return path.join(__dirname, '../../node_modules/axe-core/axe.min.js'); } })();
if (OUT) fs.mkdirSync(OUT, { recursive: true });

const out = [];
let bad = 0;
const check = (c, m, extra) => { out.push((c ? '✓ ' : '✗ ') + m + (c || extra === undefined ? '' : '\n    ' + JSON.stringify(extra))); if (!c) bad++; };

const newCtx = (br, vp, touch) => br.newContext({ viewport: vp, deviceScaleFactor: 1, serviceWorkers: 'block', // בלי רענון של התקנת עובד הרקע באמצע בדיקה
   locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: !!touch, hasTouch: !!touch });
const login = async (p, who = 'גל', pin = '1111', off = false) => {
  await p.goto(B + '/');
  await p.evaluate((off) => { try { off ? localStorage.setItem('rever-onboarding-off', '1') : localStorage.removeItem('rever-onboarding-off'); } catch {} }, off);
  await p.locator('.staffbtn', { hasText: who }).first().click();
  for (const d of pin) await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForURL(/\/today/, { timeout: 8000 }).catch(() => {}); // "/" עובר ל-"/today"
  await p.waitForLoadState('load'); await p.waitForTimeout(800);
};
// הכספת (כספים / מאזן) נפתחת בקוד אישי שוב
const unlock = async (p, pin = '1111') => {
  const b = p.getByRole('button', { name: 'פתיחת הכספת' });
  if (!(await b.count())) return;
  await b.click(); await p.locator('.modal input').first().fill(pin); await p.keyboard.press('Enter'); await p.waitForTimeout(600);
};
const shot = async (p, name) => { if (OUT) await p.screenshot({ path: path.join(OUT, name) }); };
const welcome = (p) => p.locator('[role=dialog]', { has: p.locator('[data-testid=onb-welcome]') });
const noHScroll = (p) => p.evaluate(() => { const cw = document.documentElement.clientWidth; return document.documentElement.scrollWidth <= cw + 1 && window.innerWidth <= cw + 1 && Math.abs(window.scrollX) < 1; });
const axe = async (p, scope) => {
  await p.addScriptTag({ path: AXE });
  const r = await p.evaluate(async (scope) => {
    const res = await window.axe.run(scope ? document.querySelector(scope) : document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } });
    return res.violations.filter((v) => ['critical', 'serious'].includes(v.impact)).map((v) => v.id + ': ' + v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | '));
  }, scope);
  return r;
};
const MAIN = [
  ['/today', 'היום'], ['/calendar', 'יומן'], ['/tasks', 'משימות'], ['/leads', 'לידים'], ['/events', 'אירועים'],
  ['/suppliers', 'ספקים'], ['/finance', 'כספים'], ['/balance', 'מאזן'], ['/settings', 'הגדרות'],
];

(async () => {
  const br = await chromium.launch();

  // ── 1366×657 ו-1093×560: כל שלושת החלקים ──
  for (const vp of [{ width: 1366, height: 657 }, { width: 1093, height: 560 }]) {
    const tag = `[${vp.width}×${vp.height}]`;
    const ctx = await newCtx(br, vp);
    await ctx.route(/wa\.me|api\.whatsapp\.com|web\.whatsapp\.com/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: 'ok' }));
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await login(p);

    // 1. מסך פתיחה
    const w = welcome(p);
    check(await w.count() === 1, `${tag} מסך פתיחה מופיע בכניסה הראשונה`);
    const wt = (await w.innerText()).replace(/\s+/g, ' ');
    check(/ברוכים הבאים לרבר, גל/.test(wt) && /3 דברים שעושים כאן כל יום:/.test(wt), `${tag} כותרת ניטרלית + "3 דברים"`, wt);
    check(/היום מה יש לך היום/.test(wt) && /יומן פגישות וסיורים/.test(wt) && /משימות מה לסגור/.test(wt), `${tag} שלוש השורות`, wt);
    check(await p.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'onb-go'), `${tag} הפוקוס על "יאללה, מתחילים"`);
    { const b = await p.getByRole('button', { name: 'יאללה, מתחילים' }).boundingBox();
      check(b && b.y >= 0 && b.y + b.height <= vp.height && b.x >= 0 && b.x + b.width <= vp.width, `${tag} הכפתור כולו בתוך המסך`, b); }
    if (vp.width === 1366) { const v = await axe(p, '.layer-host'); check(!v.length, `${tag} axe: מסך הפתיחה נקי`, v); }
    await shot(p, `welcome-${vp.width}.png`);
    await p.getByRole('button', { name: 'יאללה, מתחילים' }).click(); await p.waitForTimeout(250);
    check(await w.count() === 0, `${tag} "יאללה, מתחילים" סוגר`);
    await p.reload(); await p.waitForTimeout(900);
    check(await welcome(p).count() === 0, `${tag} פעם אחת: לא חוזר אחרי רענון`);

    // 2. "צעדים ראשונים"
    await p.goto(B + '/today'); await p.waitForSelector('[data-testid=onb-steps]');
    const card = p.locator('[data-testid=onb-steps]');
    check((await card.locator('[data-testid=onb-count]').innerText()).trim() === '0 מתוך 5', `${tag} מונה "0 מתוך 5"`);
    { const top = await p.evaluate(() => { const c = document.querySelector('[data-testid=onb-steps]'); const h = document.querySelector('.top'); return c.getBoundingClientRect().top >= h.getBoundingClientRect().bottom - 1 && c.getBoundingClientRect().top < 400; });
      check(top, `${tag} הכרטיס בראש "היום" (מתחת לכותרת)`); }
    if (vp.width === 1366) { const v = await axe(p, '[data-testid=onb-steps]'); check(!v.length, `${tag} axe: הכרטיס נקי`, v); }
    await shot(p, `steps-0-${vp.width}.png`);

    // פתיחת ליד + וואטסאפ מליד (💬 → "שלח")
    await p.goto(B + '/leads/view?id=l3'); await p.waitForTimeout(900);
    await p.locator('[data-testid=lead-contact] button.wa').first().click();
    await p.waitForSelector('[data-testid=wa-compose]');
    const [pop] = await Promise.all([p.waitForEvent('popup', { timeout: 4000 }).catch(() => null), p.locator('[data-testid=wa-send]').click()]);
    if (pop) await pop.close();
    // פתיחת דף אירוע
    await p.goto(B + '/events/view?id=l3'); await p.waitForTimeout(900);
    await p.goto(B + '/today'); await p.waitForSelector('[data-testid=onb-steps]');
    check((await card.locator('[data-testid=onb-count]').innerText()).trim() === '3 מתוך 5', `${tag} אחרי ליד + וואטסאפ + אירוע: "3 מתוך 5"`, await card.innerText());
    const struck = await card.locator('li').evaluateAll((els) => els.map((li) => [li.dataset.step, getComputedStyle(li.querySelector('.onb-t')).textDecorationLine]));
    check(struck.filter(([, d]) => d.includes('line-through')).map(([s]) => s).sort().join() === 'event,lead,wa', `${tag} שלבים שבוצעו מחוקים`, struck);
    await shot(p, `steps-3-${vp.width}.png`);

    // משימה "הושלם"
    await p.goto(B + '/tasks'); await p.waitForSelector('.tb-views');
    await p.getByRole('tab', { name: /לפי זמן/ }).click();
    await p.locator('.tb-row .tb-title').first().click(); await p.waitForTimeout(400);
    await p.locator('[role=dialog]').getByRole('button', { name: /✓ הושלם/ }).click(); await p.waitForTimeout(400);
    // פגישה ביומן
    await p.goto(B + '/calendar'); await p.waitForTimeout(1200);
    await p.locator('.gc-create:visible, .dup-fab:visible').first().click(); await p.waitForTimeout(300);
    const dlg = p.locator('[role=dialog]');
    await dlg.locator('select').first().selectOption('meeting');
    await dlg.locator('.f', { hasText: 'כותרת' }).locator('input').fill('פגישת היכרות');
    await dlg.getByRole('button', { name: 'שמירה' }).click(); await p.waitForTimeout(500);
    await p.goto(B + '/today'); await p.waitForTimeout(1000);
    check(await p.locator('[data-testid=onb-steps]').count() === 0, `${tag} 5 מתוך 5: הכרטיס נעלם`);

    // 3. "?" בכל מסך ראשי
    for (const [route, name] of MAIN) {
      await p.goto(B + route); await p.waitForTimeout(900);
      await unlock(p);
      const btn = p.locator('[data-testid=help-btn]:visible').first();
      const has = await btn.count();
      check(has === 1, `${tag} ${name}: יש "?"`);
      if (!has) continue;
      const lbl = await btn.getAttribute('aria-label');
      const nearH1 = await btn.evaluate((b) => { const h = b.closest('.hlp').previousElementSibling; return !!h && (h.tagName === 'H1' || !!h.querySelector('h1')); });
      await btn.focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(150);
      const pop = p.locator('[data-testid=help-pop]');
      const txt = (await pop.count()) ? (await pop.innerText()).trim() : '';
      const box = (await pop.count()) ? await pop.boundingBox() : null;
      check(!!lbl && nearH1 && txt.length > 15 && (await btn.getAttribute('aria-expanded')) === 'true', `${tag} ${name}: "?" ליד הכותרת, נפתח: "${txt}"`);
      check(box && box.x >= 0 && box.x + box.width <= vp.width && box.y + box.height <= vp.height, `${tag} ${name}: ההסבר כולו בתוך המסך`, box);
      if (route === '/leads') {
        check(txt === 'כאן כל מי שפנה אליכם. לוחצים על הוואטסאפ הירוק כדי לענות.', `${tag} לידים: המשפט מהאפיון`);
        if (vp.width === 1366) { const v = await axe(p, '.top'); check(!v.length, `${tag} axe: "?" + ההסבר נקיים`, v); }
        await shot(p, `help-leads-${vp.width}.png`);
      }
      if (route === '/calendar') await shot(p, `help-calendar-${vp.width}.png`);
      await p.keyboard.press('Escape'); await p.waitForTimeout(150);
      check(await pop.count() === 0 && (await p.evaluate(() => document.activeElement?.getAttribute('data-testid'))) === 'help-btn', `${tag} ${name}: Esc סוגר והפוקוס חוזר ל-"?"`);
      check(await noHScroll(p), `${tag} ${name}: בלי גלילה לרוחב`);
    }
    // לחיצה בחוץ סוגרת
    await p.goto(B + '/events'); await p.waitForTimeout(700);
    await p.locator('[data-testid=help-btn]').first().click(); await p.waitForTimeout(100);
    await p.mouse.click(vp.width / 2, vp.height - 40); await p.waitForTimeout(150);
    check(await p.locator('[data-testid=help-pop]').count() === 0, `${tag} לחיצה מחוץ להסבר סוגרת אותו`);

    // איפוס מההגדרות
    await p.goto(B + '/settings'); await p.waitForTimeout(900);
    await p.getByRole('button', { name: 'הצגת ההיכרות מחדש' }).click(); await p.waitForTimeout(300);
    check(await welcome(p).count() === 1, `${tag} "הצגת ההיכרות מחדש": מסך הפתיחה חוזר`);
    await p.keyboard.press('Escape'); await p.waitForTimeout(200);
    check(await welcome(p).count() === 0, `${tag} Esc סוגר את מסך הפתיחה`);
    await p.goto(B + '/today'); await p.waitForSelector('[data-testid=onb-steps]');
    check((await p.locator('[data-testid=onb-count]').innerText()).trim() === '0 מתוך 5', `${tag} אחרי איפוס: הכרטיס חוזר מ-0`);
    // ✕ מסתיר (ונשמר)
    await p.getByRole('button', { name: 'הסתרת הצעדים הראשונים' }).click(); await p.waitForTimeout(200);
    check(await p.locator('[data-testid=onb-steps]').count() === 0, `${tag} ✕ מסתיר את הכרטיס`);
    await p.reload(); await p.waitForTimeout(1000);
    check(await p.locator('[data-testid=onb-steps]').count() === 0, `${tag} ✕: נשאר מוסתר אחרי רענון`);
    check(!errs.length, `${tag} בלי שגיאות JS`, errs);
    await ctx.close();
  }

  // ── לכל עובד בנפרד: מה שגל עשה לא נחשב לליאל ──
  {
    const ctx = await newCtx(br, { width: 1366, height: 657 });
    const p = await ctx.newPage();
    await login(p, 'גל', '1111');
    await p.getByRole('button', { name: 'יאללה, מתחילים' }).click();
    await p.goto(B + '/leads/view?id=l3'); await p.waitForTimeout(700);
    await p.goto(B + '/today'); await p.waitForTimeout(700); // ההחלפה נשארת בכתובת הנוכחית
    const keys = await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('rever-onboarding:')));
    check(keys.length === 1, `ההתקדמות נשמרת לפי מזהה העובד (${keys.join(', ')})`);
    await p.evaluate(() => { try { sessionStorage.clear(); } catch {} });
    await p.locator('.switchbtn').click().catch(() => {}); await p.waitForTimeout(600);
    await p.locator('.staffbtn', { hasText: 'ליאל' }).first().click();
    for (const d of '2222') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(900);
    check(await welcome(p).count() === 1 && /ברוכים הבאים לרבר, ליאל/.test(await welcome(p).innerText()), 'עובד שני (ליאל): מקבל מסך פתיחה משלו');
    await p.getByRole('button', { name: 'יאללה, מתחילים' }).click();
    await p.goto(B + '/today'); await p.waitForSelector('[data-testid=onb-steps]');
    check((await p.locator('[data-testid=onb-count]').innerText()).trim() === '0 מתוך 5', 'ליאל: 0 מתוך 5 (הליד שגל פתח לא נחשב)');
    await ctx.close();
  }

  // ── rever-onboarding-off = "1": בלי מסך פתיחה ובלי כרטיס; "?" נשאר ──
  {
    const ctx = await newCtx(br, { width: 1366, height: 657 });
    const p = await ctx.newPage();
    await login(p, 'גל', '1111', true);
    check(await welcome(p).count() === 0, 'rever-onboarding-off: אין מסך פתיחה');
    await p.goto(B + '/today'); await p.waitForTimeout(1000);
    check(await p.locator('[data-testid=onb-steps]').count() === 0 && await p.locator('[data-testid=help-btn]').count() === 1, 'rever-onboarding-off: אין כרטיס, "?" קיים');
    await ctx.close();
  }

  // ── הדף של הזוג (/e): בלי שום דבר מההיכרות ──
  {
    const ctx = await newCtx(br, { width: 1366, height: 657 });
    const p = await ctx.newPage();
    await p.goto(B + '/e'); await p.waitForTimeout(1200);
    check(await p.locator('[data-testid=onb-welcome], [data-testid=onb-steps], [data-testid=help-btn]').count() === 0, 'דף הזוג (/e): בלי מסך פתיחה, כרטיס או "?"');
    await ctx.close();
  }

  // ── טלפון 390 ואייפד 820 (מגע): הכל נכנס, 44px ──
  for (const vp of [{ width: 390, height: 844 }, { width: 820, height: 1180 }]) {
    const tag = `[${vp.width} מגע]`;
    const ctx = await newCtx(br, vp, true);
    const p = await ctx.newPage();
    await login(p);
    const go = await p.getByRole('button', { name: 'יאללה, מתחילים' }).boundingBox();
    check(go && go.height >= 44 && go.x >= 0 && go.x + go.width <= vp.width, `${tag} "יאללה, מתחילים" ≥44px ובתוך המסך`, go);
    check(await noHScroll(p), `${tag} מסך פתיחה: בלי גלילה לרוחב`);
    await shot(p, `welcome-${vp.width}.png`);
    await p.getByRole('button', { name: 'יאללה, מתחילים' }).tap();
    await p.goto(B + '/today'); await p.waitForSelector('[data-testid=onb-steps]');
    const x = await p.getByRole('button', { name: 'הסתרת הצעדים הראשונים' }).boundingBox();
    check(x && x.width >= 44 && x.height >= 44 && x.x >= 0 && x.x + x.width <= vp.width, `${tag} ✕ ≥44px ובתוך המסך`, x);
    const steps = await p.locator('[data-testid=onb-steps]').boundingBox();
    check(steps && steps.x >= 0 && steps.x + steps.width <= vp.width + 0.5, `${tag} הכרטיס בתוך המסך`, steps);
    await shot(p, `steps-${vp.width}.png`);
    for (const [route, name] of MAIN) {
      await p.goto(B + route); await p.waitForTimeout(900);
      await unlock(p);
      const btn = p.locator('[data-testid=help-btn]:visible').first();
      if (!(await btn.count())) { check(false, `${tag} ${name}: יש "?"`); continue; }
      const b = await btn.boundingBox();
      await btn.tap(); await p.waitForTimeout(150);
      const pop = await p.locator('[data-testid=help-pop]').boundingBox();
      check(b.width >= 44 && b.height >= 44 && b.x >= 0 && b.x + b.width <= vp.width, `${tag} ${name}: "?" ≥44px ובתוך המסך`, b);
      check(pop && pop.x >= 0 && pop.x + pop.width <= vp.width, `${tag} ${name}: ההסבר בתוך המסך`, pop);
      check(await noHScroll(p), `${tag} ${name}: בלי גלילה לרוחב`);
      if (route === '/calendar') check(await p.evaluate(() => [...document.querySelectorAll('.gc-title h1')].filter((h) => h.offsetParent).every((h) => h.scrollWidth <= h.clientWidth)), `${tag} יומן: שם החודש לא נחתך`);
      if (route === '/calendar' || route === '/leads') await shot(p, `help-${route.slice(1)}-${vp.width}.png`);
    }
    await ctx.close();
  }

  await br.close();
  console.log(out.join('\n'));
  console.log(`\n${out.length - bad}/${out.length} עברו`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
