// UX בסיסי (אחרי "Enter = אישור"): Enter עובר לשדה הבא, "היום / מחר / בעוד שבוע" ליד תאריכים, חיפוש מהיר (⌘K / 🔍),
// ניקוי טלפון בהדבקה / ביציאה (בלי לשבור כפילויות), 📋 העתקה + "הועתק", "יש שינויים שלא נשמרו" (חלון / קישור / אחורה /
// סגירת לשונית, לא על שדות שנשמרים לבד), ופוקוס אוטומטי רק במחשב (במגע: הכותרת). 390 / 820 (אייפד, מגע) / 1440. נתוני הדמו.
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo on :4555 under /demo/rever> && node tests/e2e/ux-basics.e2e.cjs
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
const db = (p) => p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)), LS);
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
const login = async (p) => {
  await p.goto(B + '/');
  await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} });
  await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);
};
const active = (p) => p.evaluate(() => { const a = document.activeElement; return a ? a.tagName + '|' + (a.getAttribute('placeholder') || a.getAttribute('aria-label') || a.getAttribute('autocomplete') || '') : ''; });
const paste = (loc, text) => loc.evaluate((el, text) => { el.focus(); const dt = new DataTransfer(); dt.setData('text/plain', text); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, text);
/** קישור "היום" בתפריט (בטלפון המקלדת מסתירה את הסרגל: קודם יוצאים מהשדה) */
const todayLink = async (p, touch, w) => {
  await p.evaluate(() => document.activeElement?.blur()); await p.waitForTimeout(400);
  await p.locator(touch && w < 900 ? '.tabbar a[href*="/today"]' : 'aside.side a[href*="/today"], .tabbar a[href*="/today"]').filter({ visible: true }).first().click();
};
const openNewLead = async (p, touch, w) => {
  await p.goto(B + '/leads'); await p.waitForSelector('.lg-wrap, .lg-cards');
  if (w < 900 && await p.locator('.fab').isVisible().catch(() => false)) (await p.locator('.fab').click(), await p.locator('.fab-item', { hasText: 'ליד' }).click());
  else await p.locator('.dup-fab').first().click();
  await p.locator('form.nlf').waitFor();
  return p.locator('form.nlf');
};

(async () => {
  const br = await chromium.launch();
  process.on('unhandledRejection', (e) => { console.log(out.join('\n')); console.log(e); process.exit(1); });
  for (const [w, h, touch] of [[390, 844, true], [820, 1180, true], [1440, 900, false]]) {
    const tag = `[${w}]`;
    const ctx = await br.newContext({ viewport: { width: w, height: h }, locale: 'he-IL', isMobile: touch, hasTouch: touch, permissions: ['clipboard-read', 'clipboard-write'] });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await login(p);

    // ───── 7. פוקוס אוטומטי: במחשב לשדה הראשון, במגע לכותרת (בלי מקלדת שקופצת) ─────
    let form = await openNewLead(p, touch, w);
    const focusNow = await active(p);
    if (touch) check(/^H[23]\|/.test(focusNow), `${tag} מגע: טופס נפתח בלי פוקוס לשדה (${focusNow})`);
    else check(/^INPUT\|.*דנה/.test(focusNow), `${tag} מחשב: פוקוס אוטומטי לשדה הראשון (${focusNow})`);

    // ───── 4. טלפון: הדבקה ‎+972… → 05x-xxxxxxx; יציאה מהשדה מנקה; כפילות לפי טלפון עדיין מזוהה ─────
    const tel = form.locator('input[type=tel]');
    await paste(tel, '+972 50-123-45' + String(w).slice(-2));
    check((await tel.inputValue()) === '050-12345' + String(w).slice(-2), `${tag} טלפון: הדבקה של "+972 50-123-45…" → "${await tel.inputValue()}"`);
    await tel.fill('(052) 765 43' + String(w).slice(-2)); await form.locator('input[autocomplete=name]').click();
    check((await tel.inputValue()) === '052-76543' + String(w).slice(-2), `${tag} טלפון: יציאה מהשדה מנקה רווחים וסוגריים → "${await tel.inputValue()}"`);
    // ───── 1. Enter עובר לשדה הבא ─────
    await form.locator('input[autocomplete=name]').fill('זוג UX ' + w);
    await form.locator('input[autocomplete=name]').press('Enter');
    check(await tel.evaluate((el) => el === document.activeElement), `${tag} Enter בשם = מעבר לטלפון`);
    await form.locator('.chip', { hasText: 'המלצה' }).click();
    await form.locator('textarea').click(); await p.keyboard.press('Enter');
    await p.waitForURL(/leads\/view/, { timeout: 5000 }).catch(() => {});
    const lead = (await db(p)).leads.find((l) => l.name === 'זוג UX ' + w);
    check(!!lead && lead.phone === '052-76543' + String(w).slice(-2), `${tag} ליד נשמר עם הטלפון הנקי (${lead?.phone})`);

    // כפילות: אותו מספר בכתיב אחר עדיין מזוהה
    form = await openNewLead(p, touch, w);
    await paste(form.locator('input[type=tel]'), '+972-52-765-43' + String(w).slice(-2));
    check(await form.locator('[data-testid=new-lead-dup]').isVisible().catch(() => false), `${tag} טלפון: אותו מספר ‎+972 מזוהה ככפילות`);
    await form.locator('.mfoot .btn', { hasText: 'ביטול' }).click();
    check(!(await p.locator('.confirm-dlg').count()) && !(await p.locator('form.nlf').count()), `${tag} "ביטול" מפורש: יוצא בלי לשאול`);

    // ───── 5. העתקה: טלפון בכרטיס הליד → "הועתק" ─────
    await p.goto(B + '/leads/view?id=' + lead.id); await p.waitForSelector('details[data-fold=details]');
    if (!(await p.locator('details[data-fold=details]').evaluate((d) => d.open))) await p.locator('details[data-fold=details] > summary').click();
    const copyPhone = p.locator('.sheetfields [data-field=phone] [data-testid=copy-btn]');
    await copyPhone.click(); await p.waitForTimeout(200);
    check(/הועתק/.test(await p.locator('.toast').innerText().catch(() => '')), `${tag} 📋 טלפון: הודעה "הועתק"`);
    check((await p.evaluate(() => navigator.clipboard.readText()).catch(() => '')) === lead.phone, `${tag} 📋 טלפון: בלוח = ${lead.phone}`);
    // שדה טלפון בכרטיס (נשמר ביציאה): ‎+972 → 05x
    const ph = p.locator('.sheetfields [data-field=phone] input');
    await ph.fill('+972 54 000 00' + String(w).slice(-2)); await ph.press('Enter'); await p.waitForTimeout(300);
    check((await db(p)).leads.find((l) => l.id === lead.id).phone === '054-00000' + String(w).slice(-2), `${tag} טלפון בכרטיס: נשמר נקי (${(await db(p)).leads.find((l) => l.id === lead.id).phone})`);

    // ───── 6. שינויים שלא נשמרו: קישור באמצע הקלדה שואל; שדה שנשמר לבד לא שואל ─────
    const venue = p.locator('.sheetfields [data-field=venue] input');
    await venue.fill('אולם UX'); await venue.press('Enter'); await p.waitForTimeout(200);
    const navLink = p.locator(touch && w < 900 ? '.tabbar a[href*="/today"]' : 'aside.side a[href*="/today"], .tabbar a[href*="/today"]').first();
    await navLink.click(); await p.waitForTimeout(600);
    check(/\/today/.test(p.url()) && !(await p.locator('.confirm-dlg').count()), `${tag} שדה שנשמר לבד: מעבר מסך בלי שאלה`);
    // טופס עם כפתור "שמירה" (פרטי העסק בהגדרות): הקלדה בלי לשמור
    await p.goto(B + '/settings'); await p.waitForSelector('details[data-fold=business]');
    if (!(await p.locator('details[data-fold=business]').evaluate((d) => d.open))) await p.locator('details[data-fold=business] > summary').click();
    const biz = p.locator('details[data-fold=business] form input').first();
    await biz.click(); await p.keyboard.type(' טיוטה');
    check(await p.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; }), `${tag} סגירת לשונית / רענון: הדפדפן מזהיר`);
    await todayLink(p, touch, w); await p.waitForTimeout(300);
    check(await p.locator('.confirm-dlg').isVisible().catch(() => false) && /settings/.test(p.url()), `${tag} קישור באמצע הקלדה: "יש שינויים שלא נשמרו" (נשארים)`);
    await p.locator('[data-testid=confirm-no]').click(); await p.waitForTimeout(200);
    check(/settings/.test(p.url()) && (await biz.inputValue()).endsWith(' טיוטה'), `${tag} "ביטול": נשארים, הטקסט במקום`);
    await todayLink(p, touch, w); await p.waitForTimeout(300);
    await p.locator('[data-testid=confirm-yes]').click(); await p.waitForURL(/\/today/, { timeout: 5000 }).catch(() => {});
    check(/\/today/.test(p.url()), `${tag} "יציאה בלי שמירה": עוברים מסך`);

    // ───── 2. "היום / מחר / בעוד שבוע" בחלון משימה + 6. "אחורה" באמצע עריכה ─────
    await p.evaluate(([LS, w]) => { const d = JSON.parse(localStorage.getItem(LS)); d.tasks.push({ id: 'ux-' + w, title: 'משימת UX ' + w, status: 'open', assignee: 'm-gal', created_by: 'm-gal', created_at: new Date().toISOString() }); localStorage.setItem(LS, JSON.stringify(d)); }, [LS, w]);
    await p.goto(B + '/tasks'); await p.waitForSelector('.tb-views');
    await p.locator('.tb-title', { hasText: 'משימת UX ' + w }).first().click();
    const sheet = p.locator('.modal form.tsheet'); await sheet.waitFor();
    const chips = sheet.locator('[data-testid=date-chips] .chip');
    check((await chips.allInnerTexts()).join('|') === 'היום|מחר|בעוד שבוע', `${tag} תאריך: "היום / מחר / בעוד שבוע" ליד "עד מתי"`);
    if (touch) check((await chips.evaluateAll((els) => els.every((e) => e.getBoundingClientRect().height >= 44))), `${tag} תאריך: צ'יפים 44px במגע`);
    await chips.nth(1).click();
    check((await sheet.locator('input[type=date]').inputValue()) === inDays(1) && (await chips.nth(1).getAttribute('aria-pressed')) === 'true', `${tag} תאריך: "מחר" = ${inDays(1)}`);
    await chips.nth(2).click();
    check((await sheet.locator('input[type=date]').inputValue()) === inDays(7), `${tag} תאריך: "בעוד שבוע" = ${inDays(7)}`);
    await sheet.locator('input').first().click(); await p.keyboard.type(' ערוך');
    await p.goBack(); await p.waitForTimeout(400);
    check(await p.locator('.confirm-dlg').isVisible().catch(() => false) && await sheet.isVisible(), `${tag} "אחורה" באמצע עריכה: שואל, החלון נשאר`);
    await p.locator('[data-testid=confirm-no]').click(); await p.waitForTimeout(200);
    check(await sheet.isVisible() && (await sheet.locator('input').first().inputValue()).endsWith('ערוך'), `${tag} "ביטול": ממשיכים לערוך`);
    await sheet.locator('.btn', { hasText: 'שמירה' }).click(); await p.waitForTimeout(400);
    const t = (await db(p)).tasks.find((x) => x.id === 'ux-' + w);
    check(t && t.due?.slice(0, 10) === inDays(7) && t.title.endsWith('ערוך') && !(await p.locator('.confirm-dlg').count()), `${tag} שמירה אחרי העריכה: בלי שאלה, תאריך + כותרת נשמרו`);

    // ───── 3. חיפוש מהיר: ⌘K / 🔍, חצים, Enter = התוצאה הראשונה ─────
    await p.goto(B + '/today'); await p.waitForTimeout(400);
    if (await p.locator('.mb-search').isVisible().catch(() => false)) await p.locator('.mb-search').click();
    else await p.keyboard.press('Control+k');
    const sp = p.locator('.sp-in input'); await sp.waitFor();
    await sp.fill('זוג UX ' + w);
    check(await p.locator('.sp-hit').count() >= 1, `${tag} חיפוש: מוצא את הליד החדש`);
    await sp.fill('שירן');
    const n = await p.locator('.sp-hit').count();
    if (n > 1) {
      await sp.press('ArrowDown');
      check((await sp.getAttribute('aria-activedescendant')) === 'sp-1', `${tag} חיפוש: חץ למטה עובר לתוצאה הבאה`);
      await sp.press('ArrowUp');
    }
    await sp.press('Enter'); await p.waitForTimeout(600);
    check(/(leads|events|suppliers)\/view/.test(p.url()), `${tag} חיפוש: Enter פותח את התוצאה הראשונה (${p.url().replace(B, '')})`);

    // ───── 5. העתקת הקישור לזוג (כרטיס אירוע) ─────
    const ev = (await db(p)).leads.find((l) => l.status === 'won');
    if (ev) {
      await p.goto(B + '/events/view?id=' + ev.id + '#portal'); await p.waitForTimeout(800);
      const on = p.getByRole('button', { name: /הפעלת הדף/ });
      if (await on.count() && await on.first().isVisible()) (await on.first().click(), await p.waitForTimeout(600));
      const cb = p.locator('.codebox [data-testid=copy-btn]');
      if (await cb.count()) {
        await cb.first().click(); await p.waitForTimeout(200);
        const clip = await p.evaluate(() => navigator.clipboard.readText()).catch(() => '');
        check(/הועתק/.test(await p.locator('.toast').innerText().catch(() => '')) && /\/e/.test(clip), `${tag} 📋 קישור לזוג: "הועתק" (${clip.replace(/^https?:\/\/[^/]+/, '')})`);
      } else check(false, `${tag} 📋 קישור לזוג: לא נמצא כפתור`);
    }

    check(!errs.length, `${tag} בלי שגיאות JS ${errs.join(' | ')}`);
    await ctx.close();
  }
  await br.close();
  console.log(out.join('\n'));
  const bad = out.filter((x) => x.startsWith('✗')).length;
  console.log(bad ? `\n${bad} נכשלו` : `\nהכל עבר (${out.length})`);
  process.exit(bad ? 1 : 0);
})();
