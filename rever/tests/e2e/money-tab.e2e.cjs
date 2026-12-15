// טאב כספים בכרטיס אירוע (חוק הפריסה): טבלה ברוחב מלא בלי גלילה הצידה ב-1366 / 1440 / 1920, ההערה נשברת,
// עמודות מנהל בשורת "פרטי מנהל" מקופלת, פאנל הצד יורד כשהכספים פתוחים (ובשאר: לא גבוה מהמסך),
// והמתג "להראות ללקוח": הזוג רואה שולם, נותר, מועד ושיטה.
// אפיון ב19: עמודות שירות · שם ספק · פירוט · מחיר · מחיר לראש · שולם · נותר לתשלום · שיטת תשלום · מועד תשלום, מתג לכל שורה (כבוי), שורת סיכום.
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo on :4555 under /demo/rever> && node tests/e2e/money-tab.e2e.cjs
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const K = 'demo-shiran-omer-xxxxxxxxxxxxxxx';
const NOTE = 'הערה ארוכה במיוחד כדי לבדוק שהיא נשברת לשורות ולא נחתכת או דוחפת את הטבלה הצידה בשום רוחב מסך';

(async () => {
  const br = await chromium.launch();
  const bad = [];
  const check = (c, m) => (console.log((c ? '✓ ' : '✗ ') + m), c || bad.push(m));
  for (const [dev, vp] of [['1366', { width: 1366, height: 768 }], ['1093', { width: 1093, height: 560 }], ['1440', { width: 1440, height: 900 }], ['1920', { width: 1920, height: 1080 }], ['390', { width: 390, height: 844 }]]) {
    const phone = dev === '390';
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: phone, hasTouch: phone });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('dialog', (d) => d.accept());
    await p.goto(B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    // נתונים סינתטיים: הערה ארוכה בשורה הראשונה, חלק התשלומים פתוח בדף הלקוח
    const svc = await p.evaluate(([LS, NOTE]) => {
      const db = JSON.parse(localStorage.getItem(LS));
      const l = db.leads.find((x) => x.id === 'l3');
      const items = JSON.parse(l.money_items || '[]');
      items[0].note = NOTE;
      items[0].show_pay = false;
      l.money_items = JSON.stringify(items);
      const pl = db.event_plans.find((x) => x.id === 'l3');
      pl.portal_sections = JSON.stringify({ ...JSON.parse(pl.portal_sections || '{}'), payments: true });
      localStorage.setItem(LS, JSON.stringify(db));
      return items[0].service;
    }, [LS, NOTE]);
    const openOnly = async (id) => {
      await p.goto(B + '/events/view?id=l3#' + id);
      // Esc בכרטיס חוזר אחורה (גל UX 1): אם דף קודם החזיר אותנו, טוענים שוב את הכרטיס
      await p.waitForTimeout(300);
      if (!p.url().includes('/events/view')) await p.goto(B + '/events/view?id=l3#' + id);
      // אותה כתובת (רק hash): הדפדפן לא טוען מחדש, אז פותחים את החלק בעצמנו אם נסגר
      await p.waitForSelector(`details.fold[data-fold="${id}"]`);
      if (!(await p.locator(`details.fold[data-fold="${id}"]`).evaluate((d) => d.open))) await p.locator(`details.fold[data-fold="${id}"] > summary`).click();
      await p.waitForSelector(`details.fold[data-fold="${id}"][open]`);
      // רק החלק הזה פתוח
      const others = await p.locator('.ev-main > details.fold[open]').evaluateAll((els, id) => els.map((e) => e.dataset.fold).filter((f) => f !== id), id);
      for (const f of others) await p.locator(`.ev-main > details.fold[data-fold="${f}"] > summary`).click();
      await p.waitForTimeout(400);
    };

    // ── 1. כספים פתוחים ──
    await openOnly('payments');
    if (!phone) {
      check((await p.locator('aside.ev-side').count()) === 0, `[${dev}] כספים פתוחים: בלי פאנל צד`);
      check(await p.locator('[data-testid=ev-readiness]').first().isVisible(), `[${dev}] כספים פתוחים: המוכנות עולה לראש הכרטיס`);
    }
    const tbl = await p.locator('.money-tbl').evaluate((t) => {
      const w = t.closest('.tablewrap');
      const body = t.closest('.fold-body');
      return { sw: w.scrollWidth, cw: w.clientWidth, tw: t.getBoundingClientRect().width, bw: body.getBoundingClientRect().width, doc: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth };
    });
    check(tbl.sw <= tbl.cw + 1 && tbl.doc <= 1, `[${dev}] טבלת הכספים בלי גלילה הצידה (${tbl.sw}/${tbl.cw})`);
    if (!phone) check(tbl.tw >= tbl.bw * 0.97, `[${dev}] הטבלה ברוחב מלא (${Math.round(tbl.tw)}/${Math.round(tbl.bw)})`);
    // בלי סתירה: "שולם" (תוכנית התשלומים) מול המקדמות בשורות; אין נתון = "—", לא ₪0; מחירים ב-₪ עם פסיקים
    if (!phone) {
      const paidCard = await p.locator('[data-testid=money-paid]').innerText();
      const depTot = (await p.locator('[data-testid=money-dep-total]').innerText()).trim();
      const rowsLeft = await p.locator('.money-tbl tr.mrow').evaluateAll((rs) => rs.map((r) => r.querySelector('td.m-left')?.innerText.trim()));
      check(/₪15,000/.test(paidCard) && /תוכנית התשלומים/.test(paidCard), `[${dev}] "שולם" למעלה: לפי תוכנית התשלומים (${paidCard.replace(/\s+/g, ' ')})`);
      check(/^—/.test(depTot) && rowsLeft.every((x) => x === '—'), `[${dev}] בלי מקדמות בשורות: סיכום ונותר "—" ולא ₪0 / המחיר המלא (${depTot} · ${rowsLeft.join(',')})`);
      const footer = await p.locator('.money-tbl tfoot').innerText();
      check(!/₪0(?![\d,])/.test(footer), `[${dev}] אין "₪0" בשורת הסיכום`);
      const price = await p.locator('.money-tbl tr.mrow').first().getByLabel(`מחיר ${svc}`).inputValue();
      check(/^₪\d{1,3}(,\d{3})+$/.test(price), `[${dev}] מחיר מוצג כ-₪ עם פסיקים (${price})`);
    }
    if (!phone) {
      const note = await p.locator('.money-tbl .m-note').first().evaluate((e) => ({ h: e.getBoundingClientRect().height, sw: e.scrollWidth, cw: e.clientWidth, lh: parseFloat(getComputedStyle(e).lineHeight) || 16 }));
      check(note.h > note.lh * 1.5 && note.sw <= note.cw + 1, `[${dev}] ההערה נשברת לשורות (${Math.round(note.h)}px)`);
      const heads = await p.locator('.money-tbl thead th').allInnerTexts();
      check(!heads.some((h) => /עלות|שולם לספק|רווח/.test(h)), `[${dev}] בלי עמודות מנהל בכותרת`);
      check(heads.some((h) => /להראות ללקוח/.test(h)), `[${dev}] המתג נקרא "להראות ללקוח"`);
      const want = ['שירות', 'שם ספק', 'פירוט', 'מחיר', 'מחיר לראש', 'שולם', 'נותר לתשלום', 'שיטת תשלום', 'מועד תשלום', 'להראות ללקוח'];
      const hs = heads.map((h) => h.trim()).filter((h) => h && h !== 'פעולות');
      check(JSON.stringify(hs) === JSON.stringify(want), `[${dev}] ב19: העמודות לפי הסדר (${hs.join(' | ')})`);
      // מחיר לראש = מחיר ÷ מוזמנים (400 בדמו)
      const priceV = await p.locator('.money-tbl tr.mrow').first().getByLabel(`מחיר ${svc}`).inputValue();
      const perHead = (await p.locator('.money-tbl tr.mrow').first().getByTestId('m-head').innerText()).trim();
      const exp = '₪' + Math.round(Number(priceV.replace(/\D/g, '')) / 400).toLocaleString('en-US');
      check(perHead === exp, `[${dev}] מחיר לראש ${perHead} (צפוי ${exp})`);
      // שורת סיכום: סה"כ הוצאות, סה"כ שולם, סה"כ נותר
      const foot = await p.locator('.money-tbl tfoot tr.m-total').innerText();
      check(/סה״כ הוצאות/.test(foot) && /סה״כ שולם/.test(foot) && /סה״כ נותר/.test(foot), `[${dev}] שורת סיכום: ${foot.replace(/\s+/g, ' ')}`);
      // שורה חדשה: המתג כבוי כברירת מחדל
      const before = await p.locator('.money-tbl tr.mrow').count();
      await p.getByRole('button', { name: '+ שורה' }).click();
      await p.waitForTimeout(300);
      const nr = p.locator('.money-tbl tr.mrow').nth(before);
      check(!(await nr.locator('input[aria-label^="להציג ללקוח"]').isChecked()) && !(await nr.locator('input[aria-label^="להראות ללקוח את פרטי התשלום"]').isChecked()), `[${dev}] שורה חדשה: "להראות ללקוח" כבוי`);
      await nr.getByRole('button', { name: /^הסרת/ }).click();
      await p.waitForTimeout(300);
    }

    // ── 1ב. כל רוחב תוכן מ-680px ומעלה: בלי גלילה הצידה (רק פעם אחת, ב-1093) ──
    if (dev === '1093') {
      const bad2 = [];
      for (const w of [901, 948, 1000, 1093, 1180, 1279, 1280, 1366, 1600]) {
        await p.setViewportSize({ width: w, height: 700 });
        await p.waitForTimeout(250);
        const r = await p.locator('.money-tbl').evaluate((t) => { const wr = t.closest('.tablewrap'); return { sw: wr.scrollWidth, cw: wr.clientWidth, body: Math.round(t.closest('.fold-body').getBoundingClientRect().width) }; });
        if (r.sw > r.cw + 1) bad2.push(`${w}: ${r.sw}/${r.cw} (חלק ${r.body}px)`);
      }
      await p.setViewportSize(vp);
      await p.waitForTimeout(250);
      check(bad2.length === 0, `[${dev}] רוחבי מסך 901–1600: טבלת הכספים בלי גלילה הצידה${bad2.length ? ' · ' + bad2.join(' | ') : ''}`);
      const two = await p.locator('.money-tbl tr.mrow').first().evaluate((r) => getComputedStyle(r).display);
      const lbl = await p.locator('.money-tbl tr.mrow').first().locator('td').nth(5).evaluate((td) => getComputedStyle(td, '::before').content);
      check(two === 'grid' && /מחיר לראש/.test(lbl), `[${dev}] חלק צר: שורה בשתי שורות עם שם העמודה מעל הערך (${two}, ${lbl})`);
    }

    // ── 2. מצב מנהל: עלות / שולם לספק / רווח בשורה מקופלת ──
    if (!phone) {
      await p.locator('.ev-top .more-btn, .ev-top button[aria-label*="עוד"]').first().click().catch(() => {});
      const amBtn = p.getByRole('button', { name: /🔒 מצב מנהל/ }).first();
      await amBtn.click();
      await p.locator('.modal input[type=password], .modal input[inputmode=numeric], .modal input').first().fill('1111');
      await p.locator('.modal button[type=submit], .modal .btn.pri').first().click();
      await p.waitForTimeout(500);
      const heads2 = await p.locator('.money-tbl thead th').allInnerTexts();
      check(!heads2.some((h) => /עלות|שולם לספק|רווח/.test(h)), `[${dev}] מצב מנהל: עדיין בלי עמודות נוספות`);
      check((await p.locator('.money-tbl tr.m-admin:not(.m-admin-total)').count()) === 0, `[${dev}] מצב מנהל: "פרטי מנהל" מקופל`);
      await p.getByRole('button', { name: `פרטי מנהל: ${svc}` }).click();
      check(await p.locator('.money-tbl tr.m-admin').first().getByLabel(`עלות ${svc}`).isVisible(), `[${dev}] "פרטי מנהל" נפתח: עלות, שולם לספק, רווח`);
      check(/רווח/.test(await p.locator('.money-tbl tr.m-admin-total').innerText()), `[${dev}] סיכום מנהל בתחתית`);
      const tbl2 = await p.locator('.money-tbl').evaluate((t) => { const w = t.closest('.tablewrap'); return [w.scrollWidth, w.clientWidth]; });
      check(tbl2[0] <= tbl2[1] + 1, `[${dev}] מצב מנהל: בלי גלילה הצידה (${tbl2[0]}/${tbl2[1]})`);
    }

    // ── 3. שאר החלקים: פאנל הצד חוזר, לא גבוה מהמסך (פאנל צד רק מ-1280) ──
    if (!phone && vp.width >= 1600) { // פאנל צד רק במסך רחב (אפיון ב14: במחשב נייד החלקים ברוחב מלא)
      await openOnly('timeline');
      const side = p.locator('aside.ev-side');
      check((await side.count()) === 1, `[${dev}] חלק אחר: פאנל הצד חוזר`);
      const cs = await side.evaluate((e) => ({ mh: getComputedStyle(e).maxHeight, ov: getComputedStyle(e).overflowY, h: e.getBoundingClientRect().height }));
      check(cs.ov === 'auto' && cs.h <= vp.height - 31, `[${dev}] פאנל הצד: max-height ${cs.mh}, overflow ${cs.ov}`);
    }

    // ── 4. "להראות ללקוח": הזוג רואה מקדמה, נותר, מועד ושיטה ──
    if (dev === '1366' || phone) {
      await openOnly('payments');
      if (phone) await p.locator('.money-tbl tr.mrow').first().locator('.m-sum-b').click();
      const row = p.locator('.money-tbl tr.mrow').first();
      await row.getByLabel(`שולם ${svc}`).fill('2500');
      await row.getByLabel(`שולם ${svc}`).press('Tab');
      await row.getByLabel(`מועד תשלום ${svc}`).fill('2030-02-03');
      await row.getByLabel(`שיטת תשלום ${svc}`).selectOption('bit');
      await row.locator(`.switch:has(input[aria-label="להראות ללקוח את פרטי התשלום: ${svc}"])`).click();
      await p.waitForTimeout(500);
      const it = await p.evaluate((LS) => JSON.parse(JSON.parse(localStorage.getItem(LS)).leads.find((x) => x.id === 'l3').money_items)[0], LS);
      if (!phone) {
        check(/₪2,500/.test(await p.locator('[data-testid=money-dep-total]').innerText()) && /סה״כ שולם/.test(await p.locator('[data-testid=money-dep-total]').innerText()), `[${dev}] יש "שולם" בשורה: "סה״כ שולם" ₪2,500`);
        check(/שונות ממה שנרשם כשולם/.test(await p.locator('[data-testid=money-dep-note]').innerText()), `[${dev}] הסבר כשהמקדמות בשורות שונות מ"שולם"`);
      }
      check(it.show_pay === true && it.deposit === 2500 && it.method === 'bit' && it.due === '2030-02-03', `[${dev}] נשמר: show_pay, מקדמה, מועד, שיטה`);
      const c = await ctx.newPage();
      await c.goto(`${B}/e?k=${K}`);
      await c.locator('input[autocomplete=one-time-code]').fill('482913');
      await c.locator('.p-btn').click();
      await c.waitForSelector('.exp');
      const pay = await c.locator('.exp tr', { hasText: svc }).first().locator('[data-testid=client-pay]').innerText().catch(() => '');
      const remaining = (Number(it.price) || 0) - 2500;
      check(/מקדמה ₪2,500/.test(pay) && new RegExp('נותר ₪' + remaining.toLocaleString('en-US')).test(pay) && /עד 3\.2/.test(pay) && /ביט/.test(pay), `[${dev}] דף הלקוח: "${pay}"`);
      // כבוי: הזוג לא רואה
      await row.locator(`.switch:has(input[aria-label="להראות ללקוח את פרטי התשלום: ${svc}"])`).click();
      await p.waitForTimeout(400);
      await c.reload();
      await c.waitForSelector('.exp');
      check((await c.locator('.exp tr', { hasText: svc }).first().locator('[data-testid=client-pay]').count()) === 0, `[${dev}] כבוי: בלי פרטי תשלום בדף הלקוח`);
      await c.close();
    }

    check(errs.length === 0, `[${dev}] בלי שגיאות בדף${errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''}`);
    await ctx.close();
  }
  await br.close();
  console.log(bad.length ? `\n✗ ${bad.length} נכשלו` : '\n✓ הכל עבר');
  process.exit(bad.length ? 1 : 0);
})();
