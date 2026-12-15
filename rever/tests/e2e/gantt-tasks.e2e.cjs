// "📊 גאנט ומשימות" (15.12, אלמוג וארד): גאנט האירוע ומשימות הצוות ברשימה אחת בכרטיס האירוע, הכל ניתן לעריכה ברבר.
// Enter שומר (שם במקום, "+ משימה" שנשאר בשדה, הערות; Shift+Enter = שורה חדשה), Esc מבטל, ✓ על שורה מהשיטס יוצר משימה,
// "לארכיון" עם ביטול ושחזור, היסטוריה עם שם העובד, המוכנות מתעדכנת מיד, 44px ובלי גלילה לרוחב. 390 / 820 / 1440.
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo under /demo/rever> && E2E_BASE=http://localhost:<port>/demo/rever node tests/e2e/gantt-tasks.e2e.cjs [תיקיית צילומים]
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const path = require('path');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const SHOTS = process.argv[2] || '.';

(async () => {
  const br = await chromium.launch();
  const bad = [];
  const check = (c, m, x) => (console.log((c ? '✓ ' : '✗ ') + m + (c || x === undefined ? '' : ' ' + JSON.stringify(x))), c || bad.push(m));
  for (const [dev, vp] of [['390', { width: 390, height: 844 }], ['820', { width: 820, height: 1180 }], ['1440', { width: 1440, height: 900 }]]) {
    const phone = dev !== '1440';
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: phone, hasTouch: phone });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('dialog', (d) => d.accept());
    await p.goto(B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} });
    await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    await p.goto(B + '/events/view?id=l3#prep');
    await p.waitForSelector('[data-sec=gantt] [data-testid=gantt]');
    await p.waitForTimeout(400);
    const tag = `[${dev}]`;
    const db = () => p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)), LS);
    const box = p.locator('[data-sec=gantt]');
    const rows = () => box.locator('[data-testid=gantt-row]');
    const ready = () => p.locator('[data-testid=ev-readiness]').first().innerText();

    // ── 1. חלק אחד: גאנט ומשימות, בלי חלק "משימות צוות" נפרד ──
    check((await p.locator('[data-board=ev-prep] [data-sec=team-tasks]').count()) === 0, `${tag} אין חלק "משימות צוות" נפרד`);
    check(/גאנט ומשימות/.test(await box.locator('.bsec-h').first().innerText()), `${tag} הכותרת "📊 גאנט ומשימות"`);
    const all = await rows().allInnerTexts();
    check(all.some((t) => t.includes('יום טעימות')) && all.some((t) => t.includes('לאשר שעת הגעה עם התאורה')), `${tag} שורות מהגאנט ומשימות הצוות באותה רשימה`, all.length);
    check((await box.locator('.gantt-src').count()) >= 5, `${tag} שורות מהגאנט מסומנות "📊 גאנט"`);
    check((await box.getByText('קריאה בלבד').count()) === 0, `${tag} בלי "קריאה בלבד: עורכים בשיטס"`);

    // ── 2. "+ משימה": Enter מוסיף, השדה מתרוקן והמיקוד נשאר (להקליד את הבאה) ──
    const add = box.getByLabel('משימת צוות חדשה');
    check((await add.getAttribute('enterkeyhint')) === 'send', `${tag} enterKeyHint במקלדת הטלפון`);
    await add.fill('משימת אנטר ' + dev);
    await add.press('Enter');
    await p.waitForTimeout(300);
    check((await add.inputValue()) === '' && (await add.evaluate((e) => e === document.activeElement)), `${tag} Enter: נוסף, השדה ריק והמיקוד בו`);
    await add.fill('משימה שנייה ' + dev);
    await add.press('Enter');
    await p.waitForTimeout(300);
    const t1 = (await db()).tasks.filter((t) => t.lead_id === 'l3' && t.title.endsWith(' ' + dev));
    check(t1.length === 2, `${tag} שתי משימות נשמרו לאירוע ברצף`, t1.map((t) => t.title));
    await add.fill('לא לשמור');
    await add.press('Escape');
    check((await add.inputValue()) === '', `${tag} Esc מנקה את השדה`);

    // ── 3. שם במקום: Enter שומר, Esc מבטל ──
    const byId = async (loc) => box.locator(`[data-row="${await loc.getAttribute('data-row')}"]`);
    const r1 = await byId(rows().filter({ hasText: 'משימת אנטר ' + dev }));
    await r1.locator('.gantt-title').click();
    const tin = r1.locator('.gantt-title-in');
    check((await tin.getAttribute('enterkeyhint')) === 'done', `${tag} עריכה במקום: enterKeyHint=done`);
    await tin.fill('משימת אנטר נערכה ' + dev);
    await tin.press('Enter');
    await p.waitForTimeout(400);
    check((await db()).tasks.some((t) => t.title === 'משימת אנטר נערכה ' + dev), `${tag} Enter שמר את השם`);
    const r1b = r1;
    await r1b.locator('.gantt-title').click();
    await r1b.locator('.gantt-title-in').fill('בוטל');
    await r1b.locator('.gantt-title-in').press('Escape');
    await p.waitForTimeout(300);
    check(!(await db()).tasks.some((t) => t.title === 'בוטל') && (await rows().filter({ hasText: 'משימת אנטר נערכה ' + dev }).count()) === 1, `${tag} Esc ביטל`);

    // ── 4. ✓ על שורה מהשיטס (בלי משימה בהדגמה): נוצרת משימה שהושלמה, המוכנות עולה מיד ──
    const before = await ready();
    const g = rows().filter({ hasText: 'פגישה ראשונית עם מעצבת' });
    await g.locator('input[type=checkbox]').click();
    await p.waitForTimeout(400);
    const made = (await db()).tasks.find((t) => t.lead_id === 'l3' && t.title === 'פגישה ראשונית עם מעצבת');
    check(made && made.status === 'done', `${tag} ✓ על שורה מהשיטס יצר משימה שהושלמה`, made);
    check((await ready()) !== before, `${tag} המוכנות התעדכנה מיד (${before} → ${await ready()})`);
    check((await rows().filter({ hasText: 'פגישה ראשונית עם מעצבת' }).count()) <= 1, `${tag} השורה לא כפולה (שורה + משימה = אחת)`);

    // ── 5. חלון עריכה: הערות, Enter שומר, Shift+Enter שורה חדשה ──
    const r2 = rows().filter({ hasText: 'משימה שנייה ' + dev });
    await r2.locator('.gantt-who').click();
    const ta = p.locator('.modal textarea');
    await ta.waitFor();
    await ta.fill('שורה א');
    await ta.press('Shift+Enter');
    await ta.type('שורה ב');
    check((await p.locator('.modal').count()) === 1, `${tag} Shift+Enter לא סוגר`);
    await p.locator('.modal select').first().selectOption({ label: 'ליאל' });
    await ta.press('Enter');
    await p.waitForTimeout(400);
    const t2 = (await db()).tasks.find((t) => t.title === 'משימה שנייה ' + dev);
    check((await p.locator('.modal').count()) === 0 && t2 && t2.notes === 'שורה א\nשורה ב' && t2.assignee, `${tag} Enter בהערות שמר (הערה בשתי שורות + אחראי)`, t2);

    // ── 6. העבר ל + לארכיון עם ביטול + שחזור ──
    await r2.getByTestId('gantt-more').click();
    await p.locator('.rowm-menu [data-to=waiting]').click();
    await p.waitForTimeout(300);
    check((await db()).tasks.find((t) => t.title === 'משימה שנייה ' + dev).stage === 'waiting', `${tag} "העבר ל: מחכה למישהו"`);
    await rows().filter({ hasText: 'משימה שנייה ' + dev }).getByTestId('gantt-more').click();
    await p.locator('.rowm-menu [data-testid=gantt-archive]').click();
    await p.waitForTimeout(300);
    check((await rows().filter({ hasText: 'משימה שנייה ' + dev }).count()) === 0, `${tag} לארכיון: נעלמה מהרשימה`);
    await p.locator('.toast .toast-undo').first().click();
    await p.waitForTimeout(400);
    check((await rows().filter({ hasText: 'משימה שנייה ' + dev }).count()) === 1, `${tag} "ביטול" החזיר`);
    await rows().filter({ hasText: 'משימה שנייה ' + dev }).getByTestId('gantt-more').click();
    await p.locator('.rowm-menu [data-testid=gantt-archive]').click();
    await p.waitForTimeout(6500); // אחרי שההודעה נעלמה
    await box.getByTestId('gantt-arch-toggle').click();
    const ar = box.getByTestId('gantt-arch-row').filter({ hasText: 'משימה שנייה ' + dev });
    check((await ar.count()) === 1, `${tag} מופיעה ב"🗄️ ארכיון"`);
    await ar.getByRole('button', { name: /שחזור/ }).click();
    await p.waitForTimeout(400);
    check((await rows().filter({ hasText: 'משימה שנייה ' + dev }).count()) === 1 && !(await db()).tasks.find((t) => t.title === 'משימה שנייה ' + dev).archived_at, `${tag} שחזור מהארכיון`);

    // ── 7. היסטוריה עם שם העובד ──
    const acts = (await db()).activities.filter((a) => a.lead_id === 'l3' && a.text.startsWith('📊 גל:'));
    check(acts.length >= 5, `${tag} כל פעולה נרשמה בהיסטוריה עם שם העובד (${acts.length})`);

    // ── 8. מגע 44px, בלי גלילה לרוחב ──
    const sizes = await box.evaluate((el) => [...el.querySelectorAll('.gantt-chk, .rowm-b, .gantt-due, .gantt-who')].filter((e) => e.offsetParent).map((e) => [e.className, Math.round(Math.min(e.getBoundingClientRect().height, e.getBoundingClientRect().width))]));
    check(sizes.length > 10 && sizes.every(([, s]) => s >= 44), `${tag} יעדי מגע לפחות 44px (מינימום ${Math.min(...sizes.map((x) => x[1]))})`, sizes.filter(([, s]) => s < 44));
    check((await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, `${tag} בלי גלילה לרוחב`);
    await box.scrollIntoViewIfNeeded();
    await box.screenshot({ path: path.join(SHOTS, `gantt-tasks-${dev}.png`) });
    check(errs.length === 0, `${tag} בלי שגיאות בדף${errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''}`);
    await ctx.close();
  }
  await br.close();
  console.log(bad.length ? `\n✗ ${bad.length} נכשלו` : '\n✓ הכל עבר');
  process.exit(bad.length ? 1 : 0);
})();
