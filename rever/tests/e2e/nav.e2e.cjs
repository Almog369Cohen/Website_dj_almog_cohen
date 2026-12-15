// שלב 1 של האפיון: מסגרת הניווט. טלפון: סרגל תחתון (היום · לידים · יומן · משימות · עוד) שמתחבא כשהמקלדת פתוחה,
// כפתור ＋ צף עם 4 טפסים קצרים (פוקוס על השדה הראשון), "היום" עם 4 מדדים ו"הבא בתור". מחשב: תפריט צד, שתי עמודות,
// וחיפוש בכל המערכת (Ctrl+K) עם תוצאות לפי סוג וניווט במקלדת. נתוני הדמו.
// הרצה: scripts/build-demo.sh /demo/rever && node <serve out-demo on :4555 under /demo/rever> && node tests/e2e/nav.e2e.cjs
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const OUT = process.env.OUT;
const LS = 'rever-crm-demo-v13';
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
const login = async (p) => {
  await p.goto(B + '/');
  await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);
};
const focused = (p) => p.evaluate(() => { const a = document.activeElement; return a ? (a.getAttribute('placeholder') || a.getAttribute('aria-label') || a.tagName) : ''; });

(async () => {
  const br = await chromium.launch();
  // ───── טלפון ─────
  const m = await br.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'he-IL', isMobile: true, hasTouch: true });
  const p = await m.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await login(p);
  await p.goto(B + '/today'); await p.waitForSelector('.tabbar');
  const tabs = await p.locator('.tabbar .tab-i').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { t: e.innerText.replace(/\s+/g, ' ').trim(), l: r.left, r: r.right, h: r.height, w: r.width }; }));
  check(tabs.length === 6 && tabs.every((t) => t.l >= 0 && t.r <= 390 && t.h >= 44 && t.w >= 44), `סרגל תחתון: ${tabs.map((t) => t.t).join(' | ')}`);
  check(/היום/.test(tabs[0].t) && /לידים/.test(tabs[1].t) && /אירועים/.test(tabs[2].t) && /יומן/.test(tabs[3].t) && /משימות/.test(tabs[4].t) && /עוד/.test(tabs[5].t), 'הסדר: היום · לידים · אירועים · יומן · משימות · עוד (אותם שמות כמו בתפריט הצד)');
  check(!(await p.locator('aside.side').isVisible()), 'בטלפון אין תפריט צד');
  // "היום": 4 מדדים + "הבא בתור" (ולא שתי העמודות)
  check(await p.locator('.today-kpis .tk').count() === 4, '"היום": 4 מדדים');
  check(await p.locator('.next-up').isVisible() && !(await p.locator('.today-cols').isVisible()), 'טלפון: "הבא בתור" ברשימה אחת');
  if (OUT) await p.screenshot({ path: `${OUT}/today-390.png` });
  // עוד
  await p.locator('.tabbar .tab-i', { hasText: 'עוד' }).click();
  const more = await p.locator('.more-sheet').innerText();
  check(['ספקים', 'תבניות הודעה', 'כספת', 'הגדרות', 'החלפת עובד'].every((x) => more.includes(x)) && !more.includes('אירועים'), '"עוד": ספקים, הודעות, כספת, הגדרות, החלפת עובד');
  if (OUT) await p.screenshot({ path: `${OUT}/more-390.png` });
  await p.locator('.more-sheet a', { hasText: 'ספקים' }).click(); await p.waitForURL(/suppliers/);
  check((await p.locator('.tabbar .tab-i', { hasText: 'עוד' }).getAttribute('class')).includes('on'), 'במסך מ"עוד": "עוד" מסומן');
  // מקלדת: הסרגל מתחבא
  await p.goto(B + '/leads'); await p.waitForSelector('.tabbar');
  await p.locator('input.search').focus(); await p.waitForTimeout(350);
  const bar = await p.locator('.tabbar').boundingBox();
  check(bar.y >= 844 - 2 && await p.locator('.fab').count() === 0, 'מקלדת פתוחה: הסרגל והכפתור הצף מתחבאים');
  await p.locator('input.search').blur(); await p.waitForTimeout(350);
  check((await p.locator('.tabbar').boundingBox()).y < 844 - 50, 'מקלדת נסגרה: הסרגל חוזר');
  // כפתור ＋
  const fab = await p.locator('.fab').boundingBox();
  check(fab.x < 100 && fab.y > 844 * 0.66 && fab.y + fab.height < (await p.locator('.tabbar').boundingBox()).y && fab.width >= 44, 'כפתור ＋ משמאל, מעל הסרגל');
  await p.locator('.fab').click();
  const items = await p.locator('.fab-item').allInnerTexts();
  check(['ליד', 'אירוע', 'משימה', 'פגישה', 'הערה'].every((x, i) => items[i]?.includes(x)), `תפריט ＋: ${items.map((x) => x.replace(/\s+/g, ' ').trim()).join(' · ')}`);
  if (OUT) await p.screenshot({ path: `${OUT}/fab-390.png` });
  // ליד חדש
  await p.locator('.fab-item', { hasText: 'ליד' }).click();
  // מסך מגע: החלון מתמקד בכותרת ולא בשדה (Layer ב-ui.tsx: המקלדת לא קופצת ומסתירה את הבחירות). נוגעים בשם ומקלידים
  check(['H3', 'H2'].includes(await focused(p)) || (await focused(p)).includes('דנה'), 'ליד: נפתח, בלי מקלדת שקופצת לבד (פוקוס על הכותרת)');
  check((await p.locator('.nlf input[type=tel]').getAttribute('inputmode')) === 'tel', 'ליד: טלפון עם מקלדת מספרים');
  await p.locator('.nlf input[autocomplete=name]').click(); await p.keyboard.type('זוג בדיקה מהירה'); await p.locator('.nlf input[type=tel]').fill('050-7778888');
  await p.locator('.nlf .chip', { hasText: 'אינסטגרם' }).click(); // מקור: חובה, בלי ברירת מחדל
  await p.locator('.nlf .btn.pri').click();
  await p.waitForURL(/leads\/view/);
  check((await p.locator('h1').first().innerText()).includes('זוג בדיקה מהירה'), 'ליד נשמר ונפתח הכרטיס');
  // משימה (בכרטיס הליד אין ＋ צף: חוזרים ל"היום")
  check(!(await p.locator('.fab').count()), 'בכרטיס ליד אין ＋ צף');
  await p.goto(B + '/today'); await p.waitForSelector('.fab');
  await p.locator('.fab').click(); await p.locator('.fab-item', { hasText: 'משימה' }).click();
  // מסך מגע: בלי פוקוס אוטומטי לשדה (המקלדת לא קופצת לבד): הפוקוס על כותרת הגיליון. נוגעים בשדה ומקלידים
  check((await focused(p)) === 'H3', 'משימה: נפתח בלי מקלדת שקופצת לבד (פוקוס על הכותרת)');
  await p.locator('.qa input').first().click(); await p.keyboard.type('משימה מהכפתור הצף'); await p.locator('.qa .btn.pri').click(); await p.waitForTimeout(400);
  const toast = await p.locator('.toast').innerText().catch(() => '');
  check(/נשמר/.test(toast), `הודעה קצרה: "${toast}"`);
  if (toast) {
    const tb = await p.locator('.toast').boundingBox(), fb = await p.locator('.fab').boundingBox();
    check(tb.y + tb.height <= fb.y || tb.x > fb.x + fb.width, 'ההודעה לא מסתירה את הכפתור הצף ואת הסרגל');
  }
  check(await p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).tasks.some((t) => t.title === 'משימה מהכפתור הצף'), LS), 'משימה נשמרה');
  // הערה
  await p.locator('.fab').click(); await p.locator('.fab-item', { hasText: 'הערה' }).click();
  check((await focused(p)) === 'H3', 'הערה: נפתח בלי מקלדת שקופצת לבד (פוקוס על הכותרת)');
  await p.locator('.qa input').first().click(); await p.keyboard.type('שירן'); await p.locator('.qa-opt').first().click();
  await p.locator('.qa textarea').fill('הערה מהכפתור הצף'); await p.locator('.qa .btn.pri').click(); await p.waitForTimeout(400);
  check(await p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).activities.some((a) => a.text === 'הערה מהכפתור הצף'), LS), 'הערה נשמרה בהיסטוריה של הליד');
  // פגישה = חלון היומן
  await p.locator('.fab').click(); await p.locator('.fab-item', { hasText: 'פגישה' }).click();
  check(await p.locator('.modal').count() === 1, 'פגישה: נפתח חלון היומן');
  await p.keyboard.press('Escape'); await p.locator('.modal .btn', { hasText: /ביטול|סגירה/ }).first().click().catch(() => {});
  // חיפוש מהטלפון
  await p.goto(B + '/today'); await p.locator('.mb-search').click();
  await p.locator('.sp-in input').fill('שירן');
  check(await p.locator('.sp-hit').count() > 0, 'טלפון: 🔍 פותח חיפוש עם תוצאות');
  if (OUT) await p.screenshot({ path: `${OUT}/search-390.png` });
  const hs = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(hs <= 0, 'בלי גלילה לרוחב');
  check(errs.length === 0, 'טלפון: בלי שגיאות JS ' + errs.join(' | '));
  await m.close();

  // ───── מחשב ─────
  const d = await br.newContext({ viewport: { width: 1280, height: 900 }, locale: 'he-IL' });
  const q = await d.newPage(); const e2 = []; q.on('pageerror', (e) => e2.push(e.message));
  await login(q);
  await q.goto(B + '/today'); await q.waitForSelector('.today-kpis');
  check(await q.locator('aside.side').isVisible() && !(await q.locator('.tabbar').isVisible()) && !(await q.locator('.fab').isVisible()), 'מחשב: תפריט צד, בלי סרגל תחתון ובלי כפתור צף');
  await q.waitForSelector('.today-grid');
  check(await q.locator('.today-grid .today-side').isVisible() && !(await q.locator('.next-up').isVisible()), 'מחשב: שתי עמודות (פעולות / יומן)');
  const heads = await q.locator('.today-grid').innerText();
  check(heads.includes('לחזור היום') && heads.includes('ביומן'), 'כרטיסי "לחזור היום" ו"ביומן"');
  if (OUT) await q.screenshot({ path: `${OUT}/today-1280.png` });
  // Ctrl+K
  await q.keyboard.press('Control+k');
  await q.locator('.sp-in input').waitFor();
  check(await q.evaluate(() => document.activeElement?.closest('.sp-in') !== null), 'Ctrl+K פותח חיפוש עם פוקוס');
  await q.keyboard.type('0000003');
  await q.waitForTimeout(150);
  const groups = await q.locator('.sp-gh').allInnerTexts();
  check(groups.length >= 1, `תוצאות לפי סוג: ${groups.map((g) => g.split('\n')[0]).join(' · ')}`);
  await q.locator('.sp-in input').fill('');
  await q.keyboard.type('פרחים');
  await q.waitForTimeout(150);
  const g2 = await q.locator('.sp-gh').allInnerTexts();
  check(g2.some((g) => g.includes('ספקים')), 'חיפוש מוצא ספקים');
  if (OUT) await q.screenshot({ path: `${OUT}/search-1280.png` });
  await q.locator('.sp-in input').fill('שירן ועומר');
  await q.keyboard.press('ArrowDown'); await q.keyboard.press('ArrowUp');
  const sel = await q.locator('.sp-hit.on').innerText();
  await q.keyboard.press('Enter');
  await q.waitForURL(/(leads|events)\/view/);
  check(sel.includes('שירן'), `חצים + Enter פותחים את התוצאה (${sel.replace(/\s+/g, ' ').trim()})`);
  await q.keyboard.press('Control+k'); await q.locator('.sp-in input').waitFor(); await q.keyboard.press('Escape');
  check(await q.locator('.sp').count() === 0, 'Esc סוגר');
  check(e2.length === 0, 'מחשב: בלי שגיאות JS ' + e2.join(' | '));
  await d.close();
  await br.close();
  console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
