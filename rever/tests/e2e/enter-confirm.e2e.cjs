// Enter = אישור (בקשה של ארד דרך אלמוג): "כשאני כותב ומסיים, Enter צריך לאשר". src/lib/enterSubmit.ts
// שורה אחת: Enter = הכפתור הראשי (אותו disabled ואותה הודעה כשחסר). כמה שורות: Enter = שמירה, Shift+Enter = שורה חדשה.
// חריג: הודעה / תבנית (התוכן רב-שורתי) = Enter שורה חדשה, Ctrl/⌘+Enter = שמירה. הקלדה בהרכבה (IME) לא שולחת,
// אין שליחה כפולה, Esc מבטל עריכה בשדה, enterkeyhint למקלדת בטלפון. 390 ו-1440. נתוני הדמו.
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo on :4555 under /demo/rever> && node tests/e2e/enter-confirm.e2e.cjs
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
const db = (p) => p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)), LS);
const login = async (p) => {
  await p.goto(B + '/');
  await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} });
  await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);
};
/** Enter סינתטי בהרכבה (IME): כמו סיום מילה במקלדת יפנית / סינית */
const imeEnter = (loc) => loc.evaluate((el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 229, isComposing: true, bubbles: true, cancelable: true })));
/** שני Enter באותו רגע (לחיצה כפולה מהירה): נשמר פעם אחת */
const doubleEnter = (loc) => loc.evaluate((el) => { for (let i = 0; i < 2; i++) el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true })); });

(async () => {
  const br = await chromium.launch();
  process.on('unhandledRejection', (e) => { console.log(out.join('\n')); console.log(e); process.exit(1); });
  for (const w of [390, 1440]) {
    const tag = `[${w}]`;
    const mobile = w === 390;
    const ctx = await br.newContext({ viewport: { width: w, height: mobile ? 844 : 900 }, locale: 'he-IL', isMobile: mobile, hasTouch: mobile });
    await ctx.route(/wa\.me|api\.whatsapp\.com/, (r) => r.abort()); // "שלח" פותח את וואטסאפ בלשונית חדשה: לא יוצאים לרשת
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await login(p);

    // ───── ליד חדש: Enter כשחסר = אותה הודעה, לא נשמר; Shift+Enter בהערות = שורה חדשה; Enter = שמירה ─────
    await p.goto(B + '/leads'); await p.waitForSelector('.lg-wrap, .lg-cards');
    if (mobile) (await p.locator('.fab').click(), await p.locator('.fab-item', { hasText: 'ליד' }).click());
    else await p.locator('.dup-fab').first().click();
    const form = p.locator('form.nlf');
    await form.waitFor();
    const before = (await db(p)).leads.length;
    const name = form.locator('input[autocomplete=name]');
    await name.click(); await p.keyboard.type('זוג אנטר ' + w);
    check((await name.getAttribute('enterkeyhint')) === 'next', `${tag} ליד: מקלדת הטלפון מראה "הבא" בשם (enterkeyhint=next)`);
    await p.keyboard.press('Enter'); await p.waitForTimeout(150);
    const tel = form.locator('input[type=tel]');
    check(await tel.evaluate((el) => el === document.activeElement) && await form.isVisible(), `${tag} ליד: Enter בשם = מעבר לטלפון (לא שולח)`);
    const notes = form.locator('textarea');
    await notes.click(); await p.keyboard.press('Enter'); await p.waitForTimeout(150);
    check(await form.isVisible() && (await db(p)).leads.length === before, `${tag} ליד: Enter בלי טלפון לא שומר`);
    check(/טלפון/.test(await form.locator('[data-testid=nlf-why]').innerText().catch(() => '')), `${tag} ליד: Enter כשחסר: "${await form.locator('[data-testid=nlf-why]').innerText().catch(() => '')}"`);
    await tel.fill('050-71' + String(w).padStart(5, '0'));
    await tel.press('Enter');
    const pref = form.locator('input[placeholder*="אוגוסט"]');
    check(await pref.evaluate((el) => el === document.activeElement), `${tag} ליד: Enter בטלפון = מעבר לתאריך המועדף`);
    await pref.press('Enter');
    check(await notes.evaluate((el) => el === document.activeElement), `${tag} ליד: Enter בשדה האחרון בשורה אחת = מעבר להערות (לוח השנה מדולג)`);
    await notes.press('Enter');
    check(/(enter-nudge)/.test(await form.locator('.btn.pri').getAttribute('class')), `${tag} ליד: הכפתור "מנודנד" כש-Enter נחסם`);
    check(/מקור/.test(await form.locator('[data-testid=nlf-why]').innerText()) && (await db(p)).leads.length === before, `${tag} ליד: Enter בלי מקור: "צריך לבחור מקור", לא נשמר`);
    await form.locator('.chip', { hasText: 'אינסטגרם' }).click();
    await notes.click(); await p.keyboard.type('שורה 1'); await p.keyboard.press('Shift+Enter'); await p.keyboard.type('שורה 2');
    check((await notes.inputValue()) === 'שורה 1\nשורה 2' && await form.isVisible(), `${tag} ליד: Shift+Enter בהערות = שורה חדשה (לא שומר)`);
    await imeEnter(notes); await p.waitForTimeout(150);
    check(await form.isVisible() && (await db(p)).leads.length === before, `${tag} ליד: Enter בזמן הרכבה (IME) לא שולח`);
    await notes.press('Enter');
    await p.waitForURL(/leads\/view/, { timeout: 5000 }).catch(() => {});
    const lead = (await db(p)).leads.find((l) => l.name === 'זוג אנטר ' + w);
    check(!!lead && lead.call_notes === 'שורה 1\nשורה 2' && /leads\/view/.test(p.url()), `${tag} ליד: Enter בהערות = "שמירה ופתיחה" (נשמר עם שתי השורות, נפתח הכרטיס)`);
    check((await db(p)).leads.filter((l) => l.name === 'זוג אנטר ' + w).length === 1, `${tag} ליד: נשמר פעם אחת`);

    // ───── כרטיס הליד: שדה שנשמר ביציאה. Enter = שמירה, Esc = ביטול, Shift+Enter בהערות = שורה חדשה ─────
    if (lead) {
      await p.waitForSelector('details[data-fold=details]');
      if (!(await p.locator('details[data-fold=details]').evaluate((d) => d.open))) await p.locator('details[data-fold=details] > summary').click();
      await p.waitForSelector('.sheetfields');
      const venue = p.locator('.sheetfields [data-field=venue] input');
      await venue.scrollIntoViewIfNeeded(); await venue.click(); await p.keyboard.type('אולם אנטר');
      await p.keyboard.press('Enter'); await p.waitForTimeout(300);
      const focusedVenue = await venue.evaluate((el) => el === document.activeElement);
      check(!focusedVenue && (await db(p)).leads.find((l) => l.id === lead.id).venue === 'אולם אנטר', `${tag} כרטיס: Enter בשדה = נשמר (ויוצא מהשדה)`);
      await venue.click(); await p.keyboard.press('End'); await p.keyboard.type(' XYZ'); await p.keyboard.press('Escape'); await p.waitForTimeout(300);
      check((await venue.inputValue()) === 'אולם אנטר' && (await db(p)).leads.find((l) => l.id === lead.id).venue === 'אולם אנטר' && !(await p.locator('.modal').count()), `${tag} כרטיס: Esc = ביטול מה שהוקלד (לא נשמר)`);
      const cn = p.locator('.sheetfields [data-field=call_notes] textarea');
      await cn.scrollIntoViewIfNeeded(); await cn.click(); await p.keyboard.press('Control+End'); await p.keyboard.press('Shift+Enter'); await p.keyboard.type('שורה 3'); await p.keyboard.press('Enter'); await p.waitForTimeout(300);
      check((await db(p)).leads.find((l) => l.id === lead.id).call_notes === 'שורה 1\nשורה 2\nשורה 3', `${tag} כרטיס: הערות שיחה: Shift+Enter = שורה, Enter = נשמר`);

      // וואטסאפ (חריג): Enter = שורה חדשה, Ctrl+Enter = שלח
      const waBtn = p.locator('button.wa[aria-label^="וואטסאפ"]').first();
      if (await waBtn.count()) {
        await waBtn.click();
        const box = p.locator('[data-testid=wa-compose] textarea');
        await box.waitFor();
        await box.press('End'); await p.keyboard.type('שלום'); await p.keyboard.press('Enter'); await p.keyboard.type('שורה שנייה');
        check((await box.inputValue()).includes('שלום\nשורה שנייה') && await box.isVisible(), `${tag} וואטסאפ: Enter = שורה חדשה (ההודעה היא התוכן)`);
        check((await box.getAttribute('enterkeyhint')) === 'enter', `${tag} וואטסאפ: מקלדת הטלפון מראה "שורה חדשה"`);
        const popup = ctx.waitForEvent('page', { timeout: 3000 }).catch(() => null);
        await p.keyboard.press('Control+Enter');
        const pop = await popup; if (pop) await pop.close().catch(() => {});
        await p.waitForTimeout(300);
        check(!(await box.count()) && (await db(p)).activities.some((a) => a.lead_id === lead.id && a.kind === 'message' && a.text.includes('שורה שנייה')), `${tag} וואטסאפ: Ctrl+Enter = שלח`);
      } else check(false, `${tag} וואטסאפ: לא נמצא כפתור`);
    }

    // ───── משימה ─────
    if (mobile) {
      // ＋ → משימה: Enter ריק = "מה חסר"; שני Enter מהירים = משימה אחת
      await p.goto(B + '/today'); await p.waitForSelector('.fab');
      await p.locator('.fab').click(); await p.locator('.fab-item', { hasText: 'משימה' }).click();
      const qa = p.locator('form.qa'); const title = qa.locator('input').first();
      await title.press('Enter');
      check(/מה לעשות/.test(await qa.locator('[data-testid=qa-why]').innerText().catch(() => '')) && await qa.isVisible(), `${tag} משימה מהירה: Enter ריק = "צריך לכתוב מה לעשות"`);
      await title.fill('משימת אנטר ' + w);
      await doubleEnter(title); await p.waitForTimeout(500);
      check((await db(p)).tasks.filter((t) => t.title === 'משימת אנטר ' + w).length === 1 && !(await qa.count()), `${tag} משימה מהירה: Enter = הוספה, פעם אחת (בלי כפילות)`);
      // ＋ → הערה: Enter בחיפוש = בוחר את הליד, Enter בהערה = שמירה
      await p.locator('.fab').click(); await p.locator('.fab-item', { hasText: 'הערה' }).click();
      const q = p.locator('form.qa input').first();
      await q.fill('שירן');
      check((await q.getAttribute('enterkeyhint')) === 'search', `${tag} הערה: חיפוש הליד עם "חיפוש" במקלדת`);
      await q.press('Enter');
      check(await p.locator('.qa-picked').isVisible(), `${tag} הערה: Enter בחיפוש = בוחר את הליד הראשון`);
      const ta = p.locator('form.qa textarea');
      await ta.fill('הערת אנטר ' + w); await ta.press('Enter'); await p.waitForTimeout(400);
      check((await db(p)).activities.some((a) => a.text === 'הערת אנטר ' + w) && !(await p.locator('form.qa').count()), `${tag} הערה: Enter = שמירה`);
    } else {
      // לוח המשימות: שורת "+ משימה חדשה" (טופס)
      await p.goto(B + '/tasks'); await p.waitForSelector('.tb-views');
      const add = p.locator('.tb-add-title').first();
      if (await add.count()) {
        await add.fill('משימת אנטר ' + w); await add.press('Enter'); await p.waitForTimeout(400);
        check((await db(p)).tasks.filter((t) => t.title === 'משימת אנטר ' + w).length === 1, `${tag} לוח משימות: Enter = הוספה`);
      } else check(false, `${tag} לוח משימות: אין שורת הוספה`);
    }
    // חלון משימה: שינוי כותרת + Enter = שמירה וסגירה; Enter בהערות = שמירה
    await p.goto(B + '/tasks'); await p.waitForSelector('.tb-views');
    const row = p.locator('.tb-title', { hasText: 'משימת אנטר ' + w }).first();
    if (await row.count()) {
      await row.click();
      const sheet = p.locator('.modal form.tsheet'); await sheet.waitFor();
      const ti = sheet.locator('input').first();
      await ti.fill('משימת אנטר ערוכה ' + w); await ti.press('Enter');
      check(await sheet.locator('textarea').evaluate((el) => el === document.activeElement), `${tag} חלון משימה: Enter בכותרת = מעבר להערות (התאריך מדולג)`);
      await p.keyboard.press('Enter'); await p.waitForTimeout(400);
      check((await db(p)).tasks.some((t) => t.title === 'משימת אנטר ערוכה ' + w) && !(await sheet.count()), `${tag} חלון משימה: Enter = שמירה וסגירה`);
      await p.locator('.tb-title', { hasText: 'משימת אנטר ערוכה ' + w }).first().click();
      const s2 = p.locator('.modal form.tsheet'); await s2.waitFor();
      await s2.locator('textarea').fill('פרט ' + w); await s2.locator('textarea').press('Enter'); await p.waitForTimeout(400);
      check((await db(p)).tasks.some((t) => t.title === 'משימת אנטר ערוכה ' + w && t.notes === 'פרט ' + w) && !(await s2.count()), `${tag} חלון משימה: Enter בהערות = שמירה`);
    } else check(false, `${tag} חלון משימה: המשימה לא ברשימה`);

    // ───── תבנית הודעה (חריג): Enter = שורה חדשה, Ctrl+Enter = שמירה. Esc סוגר ─────
    await p.goto(B + '/messages');
    await p.getByRole('button', { name: /תבנית חדשה/ }).click();
    const tf = p.locator('.modal form'); await tf.waitFor();
    await tf.locator('input').first().fill('תבנית אנטר ' + w);
    const body = tf.locator('textarea');
    await body.click(); await p.keyboard.type('היי'); await p.keyboard.press('Enter'); await p.keyboard.type('מה נשמע');
    check((await body.inputValue()) === 'היי\nמה נשמע' && await tf.isVisible() && !(await db(p)).templates.some((t) => t.name === 'תבנית אנטר ' + w), `${tag} תבנית: Enter = שורה חדשה (לא שומר)`);
    await p.keyboard.press('Control+Enter'); await p.waitForTimeout(400);
    check((await db(p)).templates.some((t) => t.name === 'תבנית אנטר ' + w && t.body === 'היי\nמה נשמע') && !(await tf.count()), `${tag} תבנית: Ctrl+Enter = שמירה`);
    await p.getByRole('button', { name: /תבנית חדשה/ }).click(); await p.locator('.modal form').waitFor();
    await p.locator('.modal form input').first().click(); await p.keyboard.type('לא לשמור'); await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    check(/שינויים שלא נשמרו/.test(await p.locator('.confirm-dlg').locator('xpath=ancestor::div[contains(@class,"modal")]').innerText().catch(() => '')), `${tag} חלון: Esc באמצע הקלדה = "יש שינויים שלא נשמרו"`);
    await p.locator('[data-testid=confirm-yes]').click(); await p.waitForTimeout(300);
    check(!(await p.locator('.modal').count()) && !(await db(p)).templates.some((t) => t.name === 'לא לשמור'), `${tag} חלון: "יציאה בלי שמירה" סוגר בלי לשמור`);

    // ───── אירוע חדש: Enter בלי סוג אירוע = אותה הודעה ─────
    await p.goto(B + '/events'); await p.waitForTimeout(400);
    const evBtn = p.getByRole('button', { name: /אירוע חדש/ }).first();
    if (await evBtn.count() && (await evBtn.isVisible())) {
      await evBtn.click();
      const ef = p.locator('[data-testid=new-event-form]'); await ef.waitFor();
      const en = ef.locator('input[autocomplete=name]');
      await en.click(); await p.keyboard.type('אירוע אנטר ' + w);
      await ef.locator('input[type=tel]').fill('050-72' + String(w).padStart(5, '0')); await ef.locator('textarea').click(); await p.keyboard.press('Enter'); await p.waitForTimeout(150);
      check(/סוג אירוע/.test(await ef.locator('[data-testid=nlf-why]').innerText().catch(() => '')) && await ef.isVisible(), `${tag} אירוע חדש: Enter בלי סוג = "צריך לבחור סוג אירוע"`);
      await ef.locator('select').first().selectOption({ index: 1 });
      await ef.locator('textarea').press('Enter'); await p.waitForTimeout(500);
      check((await db(p)).leads.some((l) => l.name === 'אירוע אנטר ' + w && l.status === 'won'), `${tag} אירוע חדש: Enter = "יצירת אירוע"`);
      await p.keyboard.press('Escape').catch(() => {});
    } else check(true, `${tag} אירוע חדש: אין כפתור במסך הזה (דילוג)`);

    check(!errs.length, `${tag} בלי שגיאות JS ${errs.join(' | ')}`);
    await ctx.close();
  }
  await br.close();
  console.log(out.join('\n'));
  const bad = out.filter((x) => x.startsWith('✗')).length;
  console.log(bad ? `\n${bad} נכשלו` : `\nהכל עבר (${out.length})`);
  process.exit(bad ? 1 : 0);
})();
