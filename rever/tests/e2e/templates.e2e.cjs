// הרצה: scripts/build-demo.sh /demo/rever, מגישים את out-demo ב-:4555 תחת /demo/rever, ואז node tests/e2e/templates.e2e.cjs
// "📋 תבניות לכל אירוע" ב-1366×768 וב-1093×560: הגדרות (3 לשוניות, צ'קליסט: שם / הסתרה / פריט נוסף, מקבץ ברירת מחדל),
// כרטיס אירוע קיים: לא משתנה לבד, שמות / הסתרה מוצגים, "להחיל את התבנית" (תצוגה מקדימה → רק מה שחסר), "➕ הוספת מקבץ",
// "💾 שמירה כמקבץ"; אירוע חדש: "להתחיל מתבנית" מקבל את הפריטים הנוספים ואת ברירות המחדל
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const SHOT = process.env.SHOT_DIR;
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
(async () => {
  const br = await chromium.launch();
  for (const [dev, vp] of [['1366', { width: 1366, height: 768 }], ['1093', { width: 1093, height: 560 }]]) {
    const tag = `[${dev}]`;
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    p.on('dialog', (d) => (d.type() === 'prompt' ? d.accept('מקבץ מהאירוע') : d.accept()));
    await p.goto(B + '/'); await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    const db = () => p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)), LS);
    const plan = async (id) => (await db()).event_plans.find((x) => x.id === id) || null;
    const before = await plan('l3');
    const over = () => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

    // ── הגדרות ──
    await p.goto(B + '/settings#templates'); await p.waitForTimeout(900);
    const card = p.getByTestId('event-templates');
    await card.scrollIntoViewIfNeeded();
    check(await card.isVisible(), `${tag} הגדרות: "📋 תבניות לכל אירוע"`);
    const tabs = await card.getByRole('tab').allInnerTexts();
    check(tabs.join('|') === "✅ צ'קליסט|📝 משימות הזוג|📋 משימות צוות", `${tag} שלוש לשוניות: ${tabs.join(' · ')}`);
    await card.getByLabel('שם לפריט: תיאום עם האולם / המקום').fill('תיאום מול המקום');
    await card.getByLabel('מוצג: חשבונית הופקה').evaluate((e) => e.click());
    await card.getByLabel("פריט נוסף לצ'קליסט").fill('הזמנת גנרטור'); await card.getByRole('button', { name: '+ הוספה' }).click();
    await card.getByTestId('tpl-check').getByRole('button', { name: 'שמירה', exact: true }).click(); await p.waitForTimeout(400);
    const tpl = JSON.parse((await db()).settings[0].check_template || '{}');
    check(tpl.items?.some((i) => i.id === 'venue' && i.label === 'תיאום מול המקום') && tpl.items.some((i) => i.id === 'invoice' && i.hidden) && tpl.items.some((i) => /^t_/.test(i.id) && i.label === 'הזמנת גנרטור'), `${tag} תבנית הצ'קליסט נשמרה (${tpl.items?.length} פריטים)`);
    // מקבץ צ'קליסט ברירת מחדל
    await card.getByTestId('bundles-check').getByRole('button', { name: '+ מקבץ חדש' }).click();
    await card.getByLabel('שם המקבץ').fill('חתונת חוץ');
    await card.getByLabel('פריטים במקבץ, אחד בכל שורה').fill('שירותים ניידים\nהזמנת גנרטור\nתאורת חוץ');
    await card.getByTestId('bundle-edit').getByLabel('ברירת מחדל לכל אירוע חדש').check();
    await card.getByRole('button', { name: 'שמירת המקבץ' }).click(); await p.waitForTimeout(400);
    const bs = JSON.parse((await db()).settings[0].task_bundles || '[]');
    check(bs.length === 1 && bs[0].kind === 'check' && bs[0].default === true && bs[0].items.length === 3, `${tag} מקבץ נשמר: ${bs[0]?.name} (${bs[0]?.items.length})`);
    // לשונית משימות צוות: העורך הקיים עבר לכאן
    await card.getByRole('tab', { name: '📋 משימות צוות' }).click();
    check(await card.getByText('🔁 משימות לכל אירוע').isVisible(), `${tag} משימות צוות: עורך התבנית הקיים`);
    await card.getByRole('tab', { name: '📝 משימות הזוג' }).click();
    check(await card.getByTestId('client-task-template').isVisible() && await card.getByTestId('bundles-couple').isVisible(), `${tag} משימות הזוג + מקבצים`);
    check(await over() <= 1, `${tag} הגדרות בלי גלילה הצידה`);
    if (SHOT && dev === '1366') await card.screenshot({ path: SHOT + '/templates-settings.png' });

    // ── אירוע קיים: לא משתנה לבד ──
    const after1 = await plan('l3');
    check(after1.extra_checks === before.extra_checks && after1.check_meta === before.check_meta, `${tag} אירוע קיים לא השתנה מהשמירה`);
    await p.goto(B + '/events/view?id=l3#prep'); await p.waitForSelector('[data-board=ev-prep] [data-sec]'); await p.waitForTimeout(400);
    // אפיון 14.12: בכרטיס האירוע הגאנט מהשיטס מחליף את צ'קליסט ההכנה (התבנית נשארת בהגדרות)
    check((await p.locator('[data-sec="checklist"]').count()) === 0 && (await p.locator('[data-sec="gantt"]').count()) === 1, `${tag} כרטיס: גאנט במקום צ'קליסט`);
    check(await over() <= 1, `${tag} כרטיס בלי גלילה הצידה`);

    // ── אירוע חדש: להתחיל מתבנית ──
    await p.evaluate((LS) => {
      const d = JSON.parse(localStorage.getItem(LS));
      d.leads.push({ id: 'tplnew', name: 'זוג חדש לתבנית', phone: '050-7770000', status: 'won', handling_status: 'אירוע נסגר', event_type: 'חתונה', event_date: '2027-08-01', source: 'אתר', created_at: '2026-12-01T00:00:00Z' });
      d.event_plans = d.event_plans.filter((x) => x.id !== 'tplnew');
      localStorage.setItem(LS, JSON.stringify(d));
    }, LS);
    await p.goto(B + '/events/view?id=tplnew'); await p.waitForTimeout(800);
    await p.getByTestId('ev-empty-banner').getByRole('button', { name: /להתחיל מתבנית/ }).click(); await p.waitForTimeout(800);
    const np = await plan('tplnew');
    const nmeta = JSON.parse(np?.check_meta || '{}').items || {};
    const nl = JSON.parse(np?.extra_checks || '[]').map((x) => nmeta['x:' + x]?.label || x);
    check(nl.includes('הזמנת גנרטור') && nl.includes('שירותים ניידים') && nl.filter((x) => x === 'הזמנת גנרטור').length === 1 && JSON.parse(np.timeline || '[]').length > 0 && JSON.parse(np.client_tasks || '[]').length > 0, `${tag} אירוע חדש: ${nl.join(', ')} + לו״ז + משימות לזוג`);
    check(errs.length === 0, `${tag} בלי שגיאות JS ${errs.join('|')}`);
    await ctx.close();
  }
  await br.close(); console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.log(out.join('\n')); console.error(e); process.exit(1); });
