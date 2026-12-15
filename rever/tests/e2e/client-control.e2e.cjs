// "מה הלקוח רואה" כמרכז שליטה (src/components/ClientControl.tsx) ב-1366×768 וב-1093×560:
// קליק על כל חלק פותח עריכה במקום; שינוי (שורת לו״ז "ללקוח", שורת כסף, ספק "הזוג רואה") מתעדכן בתצוגה החיה ובדף הזוג /e;
// כיבוי חלק מסתיר אותו. התצוגה החיה לצד ב-1366, מעל ב-1093.
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo on :4555 under /demo/rever> && node tests/e2e/client-control.e2e.cjs
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const K = 'demo-shiran-omer-xxxxxxxxxxxxxxx';

(async () => {
  const br = await chromium.launch();
  const bad = [];
  const check = (c, m) => (console.log((c ? '✓ ' : '✗ ') + m), c || bad.push(m));
  for (const [dev, vp] of [['1366', { width: 1366, height: 768 }], ['1093', { width: 1093, height: 560 }]]) {
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('dialog', (d) => d.accept());
    await p.goto(B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    // נתונים סינתטיים: כל החלקים כבויים (ברירת המחדל), שורת לו"ז / כסף / ספק ראשונים מוצגים ברמת השורה
    const d = await p.evaluate((LS) => {
      const db = JSON.parse(localStorage.getItem(LS));
      const l = db.leads.find((x) => x.id === 'l3');
      const pl = db.event_plans.find((x) => x.id === 'l3');
      pl.portal_sections = '{}';
      const tl = JSON.parse(pl.timeline || '[]');
      tl[0].show_client = true;
      pl.timeline = JSON.stringify(tl);
      const sup = JSON.parse(pl.suppliers || '[]');
      sup[0].show_client = true;
      pl.suppliers = JSON.stringify(sup);
      const items = JSON.parse(l.money_items || '[]');
      items[0].show_client = true;
      l.money_items = JSON.stringify(items);
      // ג3: סטטוס הכנה ירד מדף הזוג. גם אם נשמר "status: true" ונבחרו שלבים, הזוג לא רואה אותם
      pl.client_steps = JSON.stringify(['contract', 'meeting']);
      localStorage.setItem(LS, JSON.stringify(db));
      return { t: tl[0].title, s: sup[0].name, m: items[0].service };
    }, LS);
    await p.goto(B + '/events/view?id=l3#portal');
    await p.waitForSelector('[data-testid=client-control]');
    for (const f of await p.locator('.ev-main > details.fold[open]').evaluateAll((els) => els.map((e) => e.dataset.fold).filter((x) => x !== 'portal')))
      await p.locator(`.ev-main > details.fold[data-fold="${f}"] > summary`).click();
    await p.waitForTimeout(400);
    const fr = p.frameLocator('.phone-wrap iframe[title="תצוגה מקדימה"]');
    const pv = async () => (await fr.locator('body').innerText().catch(() => '')) || '';
    const sec = (id) => p.locator(`[data-board=client-control] [data-sec="${id}"]`);
    const sw = (name) => p.locator(`label.switch:has(input[aria-label="${name}"])`).first();
    const isOn = (name) => p.locator(`input[aria-label="${name}"]`).first().isChecked();

    // ── 0. פריסה: התצוגה החיה לצד (1366) / מעל (1093) ──
    const ph = await p.locator('.portalgrid > .phone-wrap').boundingBox();
    const cc = await p.locator('[data-testid=client-control]').boundingBox();
    if (dev === '1366') check(ph.x + ph.width <= cc.x + 2, `[${dev}] התצוגה החיה לצד (משמאל לחלקים)`);
    else check(ph.y + ph.height <= cc.y, `[${dev}] התצוגה החיה מעל החלקים`);
    check((await p.locator('aside.ev-side').count()) === 0, `[${dev}] בלי פאנל צד כש"קישור ללקוח" פתוח`);
    check(/הזוג רואה עכשיו/.test(await p.locator('[data-testid=portal-shown-summary]').innerText()), `[${dev}] "👁 הזוג רואה עכשיו" בראש`);

    // ── 1. קליק על כל חלק פותח עריכה ──
    const ids = await p.locator('[data-board=client-control] [data-sec]').evaluateAll((els) => els.map((e) => e.dataset.sec));
    check(ids.join(',') === 'tasks,guests,timeline,payments,suppliers,details,producer', `[${dev}] 7 חלקים, בלי סטטוס הכנה (ג3) (${ids.join(',')})`);
    const empty = [];
    for (const id of ids) {
      await sec(id).locator('.bsec-tog').click();
      await p.waitForTimeout(250);
      const ok = await sec(id).evaluate((s) => s.hasAttribute('data-open') && s.querySelectorAll('.fold-body input, .fold-body select, .fold-body button, .fold-body textarea').length > 0);
      if (!ok) empty.push(id);
      await sec(id).locator('.bsec-tog').click();
    }
    check(empty.length === 0, `[${dev}] כל חלק נפתח לעריכה במקום${empty.length ? ' · ריקים: ' + empty.join(',') : ''}`);

    // ── 1ב. משימות הזוג (ב23 / ג7): רק שורות הגאנט "ע"י הזוג", לקריאה בלבד; בלי צ'קליסט הכנה (ג3) ──
    const tkSum = await sec('tasks').locator('.fold-sum').innerText();
    check(/^מוסתר · 2 משימות "ע״י הזוג" מהגאנט/.test(tkSum), `[${dev}] סיכום המשימות מהגאנט (${tkSum})`);
    check(!(await pv()).includes('הושבה'), `[${dev}] כבוי: משימות הגאנט לא בתצוגה`);
    await sw('הלקוח רואה: ✅ המשימות שלנו').click();
    await p.waitForTimeout(700);
    const pvt = await pv();
    check(pvt.includes('הושבה') && pvt.includes('תיק אישי') && pvt.includes('אנחנו מעדכנים את הסטטוס'), `[${dev}] דלוק: "הושבה" + "תיק אישי" + "אנחנו מעדכנים את הסטטוס" בתצוגה`);
    check(!pvt.includes('יום טעימות') && !pvt.includes('ע"י הזוג') && !pvt.includes('מיידי'), `[${dev}] שורות צוות והערות הגאנט לא בתצוגה`);
    check(!/איפה אנחנו עומדים/.test(pvt) && (await fr.locator('.ring, ul.steps').count()) === 0, `[${dev}] בלי צ'קליסט / אחוז מוכנות בדף הזוג (ג3)`);
    check((await fr.locator('.tk-chk, .tk-plus').count()) === 0, `[${dev}] לקריאה בלבד: בלי סימון ובלי הצעות`);
    await sw('הלקוח רואה: ✅ המשימות שלנו').click();
    await p.waitForTimeout(400);

    // ── 2. לו"ז: מתג החלק + "ללקוח" בשורה → תצוגה חיה ──
    check(!(await pv()).includes(d.t), `[${dev}] כבוי: שורת הלו"ז "${d.t}" לא בתצוגה`);
    await sw('הלקוח רואה: 🕒 לו״ז הערב').click();
    await p.waitForTimeout(600);
    check((await pv()).includes(d.t), `[${dev}] הדלקת הלו"ז: "${d.t}" בתצוגה החיה`);
    await sec('timeline').locator('.bsec-tog').click();
    await sec('timeline').locator(`label.switch:has(input[aria-label="להציג ללקוח: ${d.t}"])`).click();
    await p.waitForTimeout(600);
    check(!(await pv()).includes(d.t), `[${dev}] "ללקוח" כבוי בשורה: "${d.t}" נעלם מהתצוגה`);
    check(/מתוך \d+ שורות לו״ז מוצגות/.test(await sec('timeline').locator('.fold-sum').innerText()), `[${dev}] סיכום: "X מתוך Y שורות לו״ז מוצגות"`);
    const before = await sec('timeline').locator('.fold-sum').innerText();
    await sec('timeline').locator('[data-testid=tl-show-all]').click();
    await p.waitForTimeout(600);
    const after = await sec('timeline').locator('.fold-sum').innerText();
    const n = (t) => Number((t.match(/(\d+) מתוך/) || [])[1] || 0);
    check(n(after) > n(before), `[${dev}] "להציג לזוג את כל שורות הערב": הסיכום עלה (${before} → ${after})`);
    await sec('timeline').locator(`label.switch:has(input[aria-label="להציג ללקוח: ${d.t}"])`).click();
    await p.waitForTimeout(600);
    check((await pv()).includes(d.t), `[${dev}] "ללקוח" חזר בשורה: "${d.t}" שוב בתצוגה`);

    // ── 3. כספים: מתג החלק + "להציג ללקוח" בשורה ──
    await sw('הלקוח רואה: 💳 התשלומים').click();
    await p.waitForTimeout(600);
    check((await pv()).includes(d.m), `[${dev}] תשלומים דלוקים: "${d.m}" בתצוגה`);
    await sec('payments').locator('.bsec-tog').click();
    await sec('payments').locator(`input[aria-label="להציג ללקוח: ${d.m}"]`).first().evaluate((c) => c.click());
    await p.waitForTimeout(600);
    check(!(await pv()).includes(d.m), `[${dev}] שורת כסף "ללקוח" כבויה: "${d.m}" נעלמה`);
    check(await p.locator('input[aria-label="הלקוח רואה: 🧾 תוכנית התשלומים"]').isEnabled(), `[${dev}] בתוך התשלומים: מתג "תוכנית התשלומים"`);

    // ── 4. ספקים: מתג החלק + "הזוג רואה" בספק ──
    await sw('הלקוח רואה: 🤝 ספקים').click();
    await p.waitForTimeout(600);
    check((await pv()).includes(d.s), `[${dev}] ספקים דלוקים: "${d.s}" בתצוגה`);
    await sec('suppliers').locator('.bsec-tog').click();
    // ב20: ברירת המחדל טבלה; את "הזוג רואה" בספק עורכים בתצוגת כרטיסים
    await sec('suppliers').locator('.evs-mode button', { hasText: 'כרטיסים' }).first().evaluate((b) => b.click());
    await p.waitForTimeout(300);
    await sec('suppliers').locator('.evs-head', { hasText: d.s }).first().click();
    await sec('suppliers').locator('label.evs-l', { hasText: 'הזוג רואה' }).first().click();
    await p.waitForTimeout(600);
    check(!(await pv()).includes(d.s), `[${dev}] ספק "הזוג רואה" כבוי: "${d.s}" נעלם`);

    // ── 5. דף הזוג /e: אותם נתונים ──
    const c = await ctx.newPage();
    await c.goto(`${B}/e?k=${K}`);
    await c.locator('input[autocomplete=one-time-code]').fill('482913');
    await c.locator('.p-btn').click();
    await c.waitForTimeout(1200);
    const ct = await c.locator('body').innerText();
    check(ct.includes(d.t) && !ct.includes(d.m) && !ct.includes(d.s), `[${dev}] /e: לו"ז "${d.t}" מוצג, שורת הכסף והספק מוסתרים`);
    await c.close();

    // ── 6. כיבוי חלק מסתיר ──
    await sw('הלקוח רואה: 🕒 לו״ז הערב').click();
    await p.waitForTimeout(600);
    check(!(await pv()).includes(d.t) && !(await isOn('הלקוח רואה: 🕒 לו״ז הערב')), `[${dev}] כיבוי הלו"ז: נעלם מהתצוגה`);
    check(/מוסתר/.test(await sec('timeline').locator('.fold-sum').innerText()), `[${dev}] חלק כבוי מסומן "מוסתר" בסיכום`);

    // ── 7. בלי גלילה הצידה ──
    const over = await p.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth);
    check(over <= 1, `[${dev}] בלי גלילה הצידה (${over})`);
    check(errs.length === 0, `[${dev}] בלי שגיאות בדף${errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''}`);
    await ctx.close();
  }
  await br.close();
  console.log(bad.length ? `\n✗ ${bad.length} נכשלו` : '\n✓ הכל עבר');
  process.exit(bad.length ? 1 : 0);
})();
