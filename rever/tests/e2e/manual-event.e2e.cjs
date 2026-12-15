// הרצה: scripts/build-demo.sh /demo/rever, מגישים את out-demo ב-:4555 תחת /demo/rever, ואז node tests/e2e/manual-event.e2e.cjs
// "➕ אירוע חדש" ידני: כפתור בעמוד האירועים, טופס (חובה: שם, טלפון, סוג), שמירה → כרטיס האירוע ("להתחיל מתבנית"),
// בלי תאריך → "ממתינים לתאריך", עם תאריך → ברשימה, משימות צוות מהתבנית, דף הזוג כבוי, ו"יש כבר ליד" → "להפוך אותו לאירוע".
// 1366×768 ו-1093×560 (מחשב נייד במשרד) + ＋ בטלפון. נתונים סינתטיים.
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const SHOTS = process.env.SHOTS || '.';
const out = []; const check = (c, m, extra) => out.push((c ? '✓ ' : '✗ ') + m + (c || !extra ? '' : '\n    ' + JSON.stringify(extra)));
const login = async (p, name, pin) => {
  await p.goto(B + '/'); await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: name }).first().click();
  for (const d of pin) await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);
};
const dbOf = (p) => p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)), LS);
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const overflow = (p) => p.evaluate(() => {
  const m = document.querySelector('.modal'); const r = m && m.getBoundingClientRect();
  const kids = m ? [...m.querySelectorAll('input,select,button,textarea')].filter((e) => { const b = e.getBoundingClientRect(); return b.width && (b.left < r.left - 1 || b.right > r.right + 1); }).length : -1;
  return { page: document.documentElement.scrollWidth - document.documentElement.clientWidth, kids, h: Math.round(r ? r.height : 0) };
});

(async () => {
  const br = await chromium.launch();
  for (const vp of [{ width: 1366, height: 768 }, { width: 1093, height: 560 }]) {
    const tag = `[${vp.width}×${vp.height}]`;
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await login(p, 'גל', '1111');
    await p.goto(B + '/events'); await p.waitForTimeout(600);
    const btn = p.getByTestId('ev-new');
    const bb = await btn.boundingBox();
    check(await btn.isVisible() && bb && bb.y < 140, `${tag} "➕ אירוע חדש" בראש עמוד האירועים`, bb);
    if (vp.width === 1366) await p.screenshot({ path: `${SHOTS}/manual-event-top-1366.png`, clip: { x: 0, y: 0, width: 1366, height: 160 } });

    // ── אירוע בלי תאריך ──
    await btn.click(); await p.waitForTimeout(300);
    const f = p.getByTestId('new-event-form');
    check(await f.isVisible(), `${tag} הטופס נפתח ("📋 אירוע חדש")`);
    const save = f.getByRole('button', { name: 'יצירת אירוע' });
    check(await save.isDisabled(), `${tag} בלי שם / טלפון / סוג: "יצירת אירוע" חסום`);
    check((await f.locator('.chip.on').innerText()).trim() === 'ידני', `${tag} מקור ברירת מחדל: "ידני"`);
    await f.getByLabel('שם הזוג / הלקוח *').fill('זוג ידני לבדיקה');
    await f.getByLabel('טלפון *').fill('050-7777777');
    check(await save.isDisabled(), `${tag} בלי סוג אירוע: עדיין חסום`);
    await f.getByLabel('סוג אירוע *').selectOption('חתונה');
    await f.getByLabel('מקום').fill('גן בדיקה');
    await f.getByLabel('כמות מוזמנים').fill('180');
    const ov = await overflow(p);
    check(ov.page <= 0 && ov.kids === 0, `${tag} הטופס בלי גלילה לרוחב, הכל בתוך החלון`, ov);
    await p.screenshot({ path: `${SHOTS}/manual-event-form-${vp.width}.png` });
    await save.click(); await p.waitForURL(/events\/view\?id=/, { timeout: 5000 }).catch(() => {});
    await p.waitForTimeout(800);
    const id = new URL(p.url()).searchParams.get('id');
    check(!!id && p.url().includes('/events/view'), `${tag} אחרי שמירה: כרטיס האירוע (${p.url().replace(B, '')})`);
    check(await p.getByRole('button', { name: /להתחיל מתבנית/ }).first().isVisible().catch(() => false), `${tag} בכרטיס: "✨ להתחיל מתבנית"`);
    let db = await dbOf(p);
    const L = db.leads.find((l) => l.id === id) || {};
    check(L.status === 'won' && L.handling_status && L.source === 'ידני' && !L.event_date && L.venue === 'גן בדיקה' && L.guests === 180 && L.assigned_to === 'm-gal' && !L.next_followup,
      `${tag} נשמר: לקוח סגור, מקור "ידני", בלי תאריך, מקום, מוזמנים, מטפל = אני, בלי פולואפ`, L);
    check(db.activities.some((a) => a.lead_id === id && a.text === '📋 נוצר כאירוע ידני'), `${tag} בהיסטוריה: "📋 נוצר כאירוע ידני"`);
    const tasks = db.tasks.filter((t) => t.lead_id === id);
    check(tasks.length >= 20 && tasks.every((t) => t.id.startsWith(`tpl:${id}:`)), `${tag} משימות צוות מהתבנית: ${tasks.length}`);
    const plan = db.event_plans.find((x) => x.id === id);
    check(!plan || (!plan.portal_enabled && !Object.values(JSON.parse(plan.portal_sections || '{}')).some(Boolean)), `${tag} דף הזוג כבוי, כל המתגים כבויים`, plan);
    await p.goto(B + '/events'); await p.waitForTimeout(600);
    check((await p.locator('.nodate').innerText()).includes('זוג ידני לבדיקה'), `${tag} בלי תאריך → "ממתינים לתאריך"`);

    // ── אירוע עם תאריך → ברשימה ──
    const d = new Date(); d.setDate(d.getDate() + 60);
    await p.getByTestId('ev-new').click();
    await f.getByLabel('שם הזוג / הלקוח *').fill('בר מצווה ידני');
    await f.getByLabel('טלפון *').fill('050-7777778');
    await f.getByLabel('סוג אירוע *').selectOption('בר מצווה');
    await f.getByLabel('תאריך האירוע (אפשר לקבוע אחר כך)').fill(ymd(d));
    await save.click(); await p.waitForURL(/events\/view\?id=/, { timeout: 5000 }).catch(() => {});
    await p.goto(B + '/events'); await p.waitForTimeout(600);
    check(await p.getByText('בר מצווה ידני').first().isVisible(), `${tag} עם תאריך → ברשימת האירועים`);

    // ── "יש כבר ליד" → "להפוך אותו לאירוע" ──
    await p.getByTestId('ev-new').click();
    await f.getByLabel('שם הזוג / הלקוח *').fill('לוי');
    await f.getByLabel('טלפון *').fill('0500000002');
    await f.getByLabel('סוג אירוע *').selectOption('בר מצווה');
    const dup = p.getByTestId('new-event-dup');
    check(await dup.isVisible() && (await dup.innerText()).includes('יש כבר ליד: משפחת לוי'), `${tag} כפילות: "יש כבר ליד: משפחת לוי"`);
    check(await save.isDisabled(), `${tag} כפילות: "יצירת אירוע" חסום עד שבוחרים`);
    await dup.getByRole('button', { name: 'ליצור בכל זאת' }).click();
    check(await save.isEnabled(), `${tag} "ליצור בכל זאת" משחרר את השמירה`);
    await dup.getByRole('button', { name: 'להפוך אותו לאירוע' }).click(); await p.waitForTimeout(300);
    const won = p.locator('.modal', { hasText: 'לקוח סגור: משפחת לוי' });
    check(await won.isVisible(), `${tag} "להפוך אותו לאירוע" פותח את חלון הסגירה הקיים על הליד`);
    await won.locator('button.pri').first().click(); await p.waitForTimeout(600);
    check(await p.getByText('נפתח כרטיס אירוע ✓').isVisible(), `${tag} הליד הקיים נהיה אירוע`);
    db = await dbOf(p);
    const l2 = db.leads.find((l) => l.id === 'l2');
    check(l2.status === 'won' && db.leads.filter((l) => String(l.phone).replace(/\D/g, '').endsWith('500000002')).length === 1, `${tag} בלי ליד כפול; משפחת לוי = לקוח סגור`, l2.status);
    check(db.tasks.some((t) => t.lead_id === 'l2' && t.id.startsWith('tpl:l2:')), `${tag} גם בסגירה רגילה: משימות מהתבנית (כמו בשרת)`);
    check(errs.length === 0, `${tag} בלי שגיאות JS ${errs.join('|')}`);
    await ctx.close();
  }

  // ── עובד רגיל + טלפון (＋ צף) ──
  {
    const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
    const p = await ctx.newPage();
    await login(p, 'ארד', '3333');
    await p.goto(B + '/events'); await p.waitForTimeout(600);
    check(await p.getByTestId('ev-new').isVisible(), '[עובד 390] גם עובד רגיל רואה "➕ אירוע חדש"');
    await p.locator('.fab').click();
    await p.getByRole('menuitem', { name: /אירוע/ }).click(); await p.waitForTimeout(300);
    check(await p.getByTestId('new-event-form').isVisible(), '[עובד 390] ＋ הצף → "אירוע" פותח את אותו טופס');
    const ov = await overflow(p);
    check(ov.page <= 0 && ov.kids === 0, '[עובד 390] הטופס בלי גלילה לרוחב', ov);
    await p.screenshot({ path: `${SHOTS}/manual-event-form-390.png` });
    // לארד יש הרשאת "מצב מנהל" בדמו: שכר ההפקה נעול עד שנכנסים למצב מנהל (כמו ב-WonModal)
    check(await p.getByText('🔒 מצב מנהל להזנת שכר ההפקה').count() === 1 && await p.locator('[data-testid=new-event-form] input[inputmode=decimal], [data-testid=new-event-form] .fee').count() === 0, '[עובד 390] שכר הפקה נעול מאחורי מצב מנהל');
    await ctx.close();
  }
  await br.close(); console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.log(out.join('\n')); console.error(e); process.exit(1); });
