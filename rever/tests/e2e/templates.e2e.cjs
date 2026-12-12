// הרצה: scripts/build-demo.sh /demo/rever, מגישים את out-demo ב-:4555 תחת /demo/rever, ואז node tests/e2e/templates.e2e.cjs
// "📋 תבניות לכל אירוע" ב-1366×768 וב-1093×560: הגדרות (3 לשוניות, צ'קליסט: שם / הסתרה / פריט נוסף, מקבץ ברירת מחדל),
// כרטיס אירוע קיים: לא משתנה לבד, שמות / הסתרה מוצגים, "להחיל את התבנית" (תצוגה מקדימה → רק מה שחסר), "➕ הוספת מקבץ",
// "💾 שמירה כמקבץ"; אירוע חדש: "להתחיל מתבנית" מקבל את הפריטים הנוספים ואת ברירות המחדל
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = 'http://localhost:4555/demo/rever';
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
    await p.goto(B + '/'); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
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
    const sec = p.locator('[data-sec="checklist"]');
    const txt = await sec.innerText();
    check(txt.includes('תיאום מול המקום') && !txt.includes('חשבונית הופקה') && !txt.includes('הזמנת גנרטור'), `${tag} כרטיס: שם מהתבנית, "חשבונית" מוסתרת, הפריט הנוסף לא נוסף לבד`);
    // להחיל את התבנית: תצוגה מקדימה → רק מה שחסר
    await sec.getByTestId('apply-template').click();
    const pv = p.getByTestId('apply-preview');
    const pvt = await pv.innerText();
    check(/הזמנת גנרטור/.test(pvt) && /שירותים ניידים/.test(pvt) && /תאורת חוץ/.test(pvt) && (pvt.match(/הזמנת גנרטור/g) || []).length === 1, `${tag} תצוגה מקדימה: ${pvt.replace(/\s+/g, ' ').slice(0, 90)}`);
    if (SHOT && dev === '1366') await p.locator('.modal').screenshot({ path: SHOT + '/templates-preview.png' });
    await p.getByRole('button', { name: 'להוסיף' }).click(); await p.waitForTimeout(600);
    const pl = await plan('l3');
    const meta = JSON.parse(pl.check_meta || '{}').items || {};
    const labels = JSON.parse(pl.extra_checks || '[]').map((x) => meta['x:' + x]?.label || x);
    check(['הזמנת גנרטור', 'שירותים ניידים', 'תאורת חוץ'].every((x) => labels.includes(x)), `${tag} נוסף: ${labels.join(', ')}`);
    await sec.getByTestId('apply-template').click();
    check((await p.getByTestId('apply-preview').innerText()).includes('הכל כבר קיים'), `${tag} פעם שנייה: "הכל כבר קיים"`);
    await p.getByRole('button', { name: 'ביטול' }).last().click();
    // ➕ הוספת מקבץ: הכל כבר קיים → כלום לא נוסף
    const n0 = JSON.parse((await plan('l3')).extra_checks || '[]').length;
    await sec.getByLabel("מקבץ צ'קליסט").selectOption({ label: 'חתונת חוץ (3)' });
    await sec.getByTestId('bundle-bar-check').getByRole('button', { name: 'הוספה' }).click(); await p.waitForTimeout(400);
    check(JSON.parse((await plan('l3')).extra_checks || '[]').length === n0 && await p.locator('.toast', { hasText: 'הכל כבר קיים' }).isVisible(), `${tag} מקבץ: רק מה שחסר (לא נוסף כלום)`);
    // 💾 שמירה כמקבץ (מנהל)
    await sec.getByTestId('save-bundle-check').click(); await p.waitForTimeout(400);
    const bs2 = JSON.parse((await db()).settings[0].task_bundles || '[]');
    check(bs2.some((b) => b.name === 'מקבץ מהאירוע' && b.kind === 'check' && b.items.includes('תאורת חוץ')), `${tag} "שמירה כמקבץ" מהרשימה של האירוע`);
    check(await over() <= 1, `${tag} כרטיס בלי גלילה הצידה`);
    if (SHOT && dev === '1366') await sec.screenshot({ path: SHOT + '/templates-prep.png' });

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
