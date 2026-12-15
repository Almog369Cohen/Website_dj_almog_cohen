// הרצה: scripts/build-demo.sh /demo/rever, מגישים את out-demo ב-:4555 תחת /demo/rever, ואז node tests/e2e/client-task-template.e2e.cjs
// הגדרות → "משימות הזוג": עריכה (שינוי שם, מחיקה, סדר, הוספה, הצעה), שמירה (מנהל בלבד), אירוע חדש נטען מהתבנית,
// והזוג לא רואה את התבנית / ההצעות: בדף הזוג רק משימות הגאנט "ע"י הזוג" (ב23, 14.12). 1366×768 ו-1093×560 (מחשב נייד במשרד). נתונים סינתטיים.
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const SHOTS = process.env.SHOTS || '.';
const out = []; const check = (c, m, extra) => out.push((c ? '✓ ' : '✗ ') + m + (c || !extra ? '' : '\n    ' + JSON.stringify(extra)));
const login = async (p, name, pin) => {
  await p.goto(B + '/'); await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: name }).first().click();
  for (const d of pin) await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700); await p.waitForLoadState('networkidle');
};
// העורך לא תלוי במיקום: לשונית "📋 תבניות לכל אירוע" (dev3), ואם אין, הקיפול "🎛 התאמות"
const openEditor = async (p) => {
  const ed = p.getByTestId('client-task-template');
  await p.goto(B + '/settings'); await p.waitForTimeout(600);
  if (await ed.isVisible().catch(() => false)) return ed;
  const tab = p.locator('[role=tab], button, summary, a').filter({ hasText: /תבניות לכל אירוע/ }).first();
  if (await tab.count()) { await tab.scrollIntoViewIfNeeded(); await tab.click(); await p.waitForTimeout(500); }
  if (await ed.isVisible().catch(() => false)) return ed;
  const twin = p.locator('[role=tab], button').filter({ hasText: /משימות הזוג/ }).first(); // תת-לשונית, אם יש
  if (await twin.count()) { await twin.click(); await p.waitForTimeout(400); }
  if (await ed.isVisible().catch(() => false)) return ed;
  await p.goto(B + '/settings#custom'); await p.waitForTimeout(600);
  return ed;
};
const dbOf = (p) => p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)), LS);

(async () => {
  const br = await chromium.launch();
  for (const vp of [{ width: 1366, height: 768 }, { width: 1093, height: 560 }]) {
    const tag = `[${vp.width}×${vp.height}]`;
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await login(p, 'גל', '1111');
    await p.evaluate((LS) => {
      const db = JSON.parse(localStorage.getItem(LS));
      delete db.settings[0].client_task_template;
      const plan = db.event_plans.find((x) => x.id === 'l3');
      plan.client_tasks = '[]'; plan.dismissed_suggestions = '[]';
      plan.portal_sections = JSON.stringify({ tasks: true });
      localStorage.setItem(LS, JSON.stringify(db));
    }, LS);

    // ── העורך ──
    const ed = await openEditor(p);
    await ed.scrollIntoViewIfNeeded();
    check(await ed.isVisible(), `${tag} עורך "משימות הזוג" בהגדרות`);
    const base = ed.locator('[data-list=base] .ctt-row'), sugg = ed.locator('[data-list=suggest] .ctt-row');
    check((await base.count()) === 11 && (await sugg.count()) === 8, `${tag} חתונה: 11 משימות + 8 הצעות (הרשימה הקבועה)`, [await base.count(), await sugg.count()]);
    // פריסה: בלי גלילה לרוחב, כל שורה בתוך הכרטיס, שם המשימה קריא
    const lay = await p.evaluate(() => {
      const card = document.querySelector('[data-testid=client-task-template]').getBoundingClientRect();
      const rows = [...document.querySelectorAll('[data-testid=client-task-template] .ctt-row')];
      const bad = rows.filter((r) => [...r.children].some((c) => { const b = c.getBoundingClientRect(); return b.left < card.left - 1 || b.right > card.right + 1; })).length;
      const titleW = Math.min(...rows.map((r) => r.querySelector('.ctt-title').getBoundingClientRect().width));
      // שורות = כמה פעמים פריט מתחיל מתחת לתחתית הקודם (פריטים ממורכזים אנכית לא נספרים כשורה)
      const lines = rows.map((r) => { let n = 1, bottom = -1; for (const c of r.children) { const b = c.getBoundingClientRect(); if (bottom >= 0 && b.top >= bottom - 2) n++; bottom = Math.max(bottom, b.bottom); } return n; });
      return { overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, bad, titleW: Math.round(titleW), maxLines: Math.max(...lines) };
    });
    check(lay.overflow <= 0 && lay.bad === 0 && lay.titleW >= 150 && lay.maxLines <= 2, `${tag} פריסה: בלי גלילה לרוחב, הכל בתוך הכרטיס, שם ≥150px, עד 2 שורות לפריט`, lay);

    // עריכה: שם, מחיקה, סדר, הוספה
    const t0 = base.nth(0).locator('.ctt-title');
    await t0.fill('בדיקת תבנית: רשימת מוזמנים');
    const delTitle = await base.nth(1).locator('.ctt-title').inputValue();
    await base.nth(1).getByRole('button', { name: /^מחיקה/ }).click();
    const third = await base.nth(2).locator('.ctt-title').inputValue();
    await base.nth(2).getByRole('button', { name: 'למעלה' }).click();
    await ed.locator('[data-list=base] .ctt-add').click();
    await base.last().locator('.ctt-title').fill('משימת תבנית חדשה');
    await base.last().locator('select[aria-label="לפני או אחרי האירוע"]').selectOption('after');
    await base.last().locator('.ctt-days').fill('-2');
    check((await base.last().locator('.ctt-when').innerText()).trim() === '2 ימים אחרי', `${tag} "2 ימים אחרי" ליד הימים`);
    await ed.locator('[data-list=suggest] .ctt-add').click();
    await sugg.last().locator('.ctt-title').fill('הצעת תבנית לבדיקה');
    const nk = await sugg.last().getAttribute('data-key');
    const mine = ed.locator(`[data-list=suggest] .ctt-row[data-key="${nk}"]`);
    for (let i = 0; i < 8; i++) await mine.getByRole('button', { name: 'למעלה' }).click();
    check(await mine.getByRole('button', { name: 'למעלה' }).isDisabled(), `${tag} ההצעה החדשה עלתה לראש הרשימה (↑ חסום)`);
    // שם ריק חוסם שמירה
    await t0.fill('');
    check(await ed.getByRole('button', { name: 'שמירה' }).isDisabled(), `${tag} שם ריק: "שמירה" חסום`);
    await t0.fill('בדיקת תבנית: רשימת מוזמנים');
    await ed.getByRole('button', { name: 'שמירה' }).click(); await p.waitForTimeout(500);
    const stored = JSON.parse((await dbOf(p)).settings[0].client_task_template || '{}');
    const titles = (stored.wedding?.base || []).map((t) => t.title);
    check(
      Object.keys(stored).join() === 'wedding' && titles[0] === 'בדיקת תבנית: רשימת מוזמנים' && titles[1] === third && !titles.includes(delTitle) && titles.at(-1) === 'משימת תבנית חדשה' && titles.length === 11 && stored.wedding.suggest[0].title === 'הצעת תבנית לבדיקה',
      `${tag} נשמר: רק חתונה (מצווה/אחר נשארו מהקוד), שם, מחיקה, סדר, הוספה, הצעה ראשונה`, { keys: Object.keys(stored), titles: titles.slice(0, 3), last: titles.at(-1) },
    );
    const last = stored.wedding.base.at(-1);
    check(last.section === 'after' && last.days === -2 && last.owner === 'both', `${tag} שדות הפריט החדש נשמרו (אחרי האירוע, -2)`, last);
    check(await ed.getByRole('tab', { name: /חתונה/ }).innerText().then((t) => t.includes('•')) && !(await ed.getByRole('tab', { name: /מצווה/ }).innerText()).includes('•'), `${tag} סימון • רק על סוג ששונה`);
    if (vp.width === 1093) await ed.screenshot({ path: `${SHOTS}/ctt-editor-1093.png` });
    else await ed.screenshot({ path: `${SHOTS}/ctt-editor-1366.png` });

    // ── אירוע חדש: "טעינת רשימה מוכנה" = התבנית ──
    await p.goto(B + '/events/view?id=l3#tasks'); await p.waitForTimeout(900);
    const load = p.getByRole('button', { name: /טעינת רשימה מוכנה/ });
    await load.scrollIntoViewIfNeeded(); await load.click(); await p.waitForTimeout(600);
    const planTitles = JSON.parse((await dbOf(p)).event_plans.find((x) => x.id === 'l3').client_tasks || '[]').map((t) => t.title);
    check(JSON.stringify(planTitles) === JSON.stringify(titles), `${tag} הזוג קיבל את התבנית (${planTitles.length} משימות, ראשונה: ${planTitles[0]})`, planTitles.slice(0, 3));

    // ── ב23 (14.12): הזוג רואה רק את משימות הגאנט "ע"י הזוג", לא את התבנית ולא הצעות שהמערכת המציאה ──
    await p.goto(B + '/e?k=demo-shiran-omer-xxxxxxxxxxxxxxx'); await p.waitForTimeout(500);
    await p.locator('input[autocomplete="one-time-code"]').fill('482913');
    await p.locator('.p-btn').click(); await p.waitForTimeout(900);
    check(await p.locator('.tk-plus').count() === 0 && await p.getByText('הצעת תבנית לבדיקה').count() === 0, `${tag} דף הזוג: בלי הצעות מהתבנית`);
    check(await p.getByText('בדיקת תבנית: רשימת מוזמנים').count() === 0, `${tag} דף הזוג: הרשימה הפנימית (מהתבנית) לא מוצגת`);
    const gl = await p.getByTestId('couple-gantt').locator('li b').allInnerTexts();
    check(JSON.stringify(gl) === JSON.stringify(['הושבה', 'תיק אישי']), `${tag} דף הזוג: משימות הגאנט "ע"י הזוג" בלבד`, gl);
    check(errs.length === 0, `${tag} בלי שגיאות JS ${errs.join('|')}`);
    await ctx.close();
  }

  // ── עובד (לא מנהל): אין עורך ──
  {
    const ctx = await br.newContext({ viewport: { width: 1366, height: 768 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
    const p = await ctx.newPage();
    await login(p, 'ארד', '3333');
    await openEditor(p);
    check(await p.getByTestId('client-task-template').count() === 0, '[עובד] אין עורך "משימות הזוג" (רק מנהלים)');
    await ctx.close();
  }
  await br.close(); console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.log(out.join('\n')); console.error(e); process.exit(1); });
