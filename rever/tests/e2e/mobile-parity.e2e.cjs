// שוויון מחשב / טלפון ("כל הכפתורים שיש במחשב שיהיה במובייל"): בכל מסך צוות ב-390x844 (מגע) הפקדים המרכזיים קיימים,
// נראים (ישר או מאחורי "⋯" / ☰ שכבר יש באותו מסך), בגובה מגע של 44px לפחות, ובלי גלילה הצידה של הדף. נתוני הדמו.
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo under /demo/rever> && E2E_BASE=http://localhost:4555/demo/rever node tests/e2e/mobile-parity.e2e.cjs
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const W = 390;
const out = [];
const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);

(async () => {
  const br = await chromium.launch();
  const ctx = await br.newContext({ viewport: { width: W, height: 844 }, deviceScaleFactor: 2, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(B + '/');
  await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);

  const go = async (path) => {
    await p.goto(B + path);
    await p.waitForTimeout(900);
  };
  // פקד נראה ובגובה מגע (ברירת מחדל 44px). min=0: רק נראה (למשל תיבת סימון בתוך תווית של 44px)
  const has = async (loc, name, min = 44) => {
    const l = loc.first();
    const ok = (await l.count()) > 0 && (await l.isVisible());
    if (!ok) return check(false, `${name}: לא נמצא / לא נראה`);
    await l.scrollIntoViewIfNeeded().catch(() => {});
    // גובה המטרה כמו ב-ui-scale.e2e: תיבת סימון בתוך label = ה-label; ::after / ::before עם inset שלילי מרחיב את המטרה
    const b = await l.evaluate((e) => {
      const t = e.matches('input[type=checkbox], input[type=radio]') && e.closest('label') ? e.closest('label') : e;
      const r = t.getBoundingClientRect();
      const ext = ['::before', '::after'].map((ps) => getComputedStyle(t, ps)).find((st) => st.content !== 'none' && st.position === 'absolute' && parseFloat(st.top) < 0);
      return { x: r.x, width: r.width, height: ext ? r.height - 2 * parseFloat(ext.top) : r.height };
    });
    check(b.height >= min - 0.5 && b.x >= -1 && b.x + b.width <= W + 1, `${name} (${Math.round(b.height)}px)`);
  };
  const noHScroll = async (label) => {
    const sw = await p.evaluate(() => document.documentElement.scrollWidth);
    check(sw <= W, `${label}: בלי גלילה הצידה (${sw}px)`);
  };
  const closeMenu = () => p.keyboard.press('Escape');

  // ── היום ──
  await go('/today');
  await noHScroll('היום');
  const row = p.locator('.next-up .nu').filter({ has: p.locator('.lead-acts') }).first();
  await has(row.locator('a[aria-label^="שיחה"]'), 'היום: 📞 שיחה בשורת פולואפ');
  await has(row.locator('a[aria-label^="וואטסאפ"]'), 'היום: 💬 וואטסאפ בשורת פולואפ');
  await row.locator('.mact-t').click();
  for (const t of ['מחר', 'עוד 3 ימים', 'שבוע', '📅 תאריך…', 'לא רלוונטי']) await has(row.locator('.mact.open .mact-m button', { hasText: t }), `היום: "⋯" → ${t}`);
  await has(row.locator('.mact.open select[aria-label^="מטפל"]'), 'היום: "⋯" → בחירת מטפל');
  await closeMenu();
  await has(p.locator('#card-agenda'), 'היום: כרטיס "ביומן"', 0);
  await has(p.locator('.fab'), 'היום: ＋ (ליד חדש)');

  // ── לידים ──
  await go('/leads');
  await noHScroll('לידים');
  await has(p.locator('input.fb-search'), 'לידים: חיפוש');
  await has(p.locator('.fb button', { hasText: 'סינון' }), 'לידים: 🎚 סינון');
  await has(p.getByRole('button', { name: 'תצוגות שמורות' }), 'לידים: תצוגות שמורות');
  await p.getByRole('button', { name: 'עוד פעולות ללידים' }).click();
  await has(p.locator('.mact.open select[aria-label="מיון"]'), 'לידים: "⋯" → מיון');
  await has(p.locator('.mact.open button', { hasText: 'מקורות' }), 'לידים: "⋯" → 📊 מקורות');
  await has(p.locator('.mact.open button', { hasText: 'ארכיון' }), 'לידים: "⋯" → 🗄️ ארכיון');
  await has(p.locator('.mact.open button', { hasText: 'ייבוא' }), 'לידים: "⋯" → ייבוא');
  await closeMenu();
  await has(p.locator('.lead-card button[aria-label^="מטפל"]'), 'לידים: מטפל בכרטיס');

  // ── כרטיס ליד ──
  await go('/leads/view?id=l1');
  await noHScroll('כרטיס ליד');
  await has(p.locator('.lead-bar a[href^="tel:"]'), 'כרטיס ליד: 📞 בסרגל התחתון');
  await has(p.locator('.lead-bar button.wa'), 'כרטיס ליד: 💬 וואטסאפ בסרגל התחתון');

  // ── אירועים ──
  await go('/events');
  await noHScroll('אירועים');
  await has(p.getByRole('button', { name: /אירוע חדש/ }), 'אירועים: ➕ אירוע חדש');
  await has(p.getByRole('button', { name: /עברו/ }), 'אירועים: 📁 עברו');

  // ── כרטיס אירוע (כל החלקים בשורת הקיצורים) ──
  await go('/events/view?id=l3#timeline');
  await noHScroll('כרטיס אירוע');
  const jumps = await p.locator('.acc-jump-b').count();
  check(jumps >= 5, `כרטיס אירוע: שורת קיצורים לכל החלקים (${jumps})`);
  await has(p.getByTestId('tl-print'), 'כרטיס אירוע: 🖨 הדפסת הלו״ז');
  await has(p.locator('.nextup .nx-done'), 'כרטיס אירוע: ✓ הושלם (הבא בתור)');
  if (await p.locator('.nextup .nx-all').count()) await has(p.locator('.nextup .nx-all'), 'כרטיס אירוע: "לכל המשימות"');
  await p.locator('.mact-t').first().click();
  await has(p.locator('.mact.open a', { hasText: 'PDF' }), 'כרטיס אירוע: "⋯" → PDF ללקוח');
  await closeMenu();

  // ── יומן ──
  await go('/calendar');
  await noHScroll('יומן');
  for (const n of ['תפריט: תצוגה ויומנים', 'הקודם', 'הבא', 'חיפוש', 'היום']) await has(p.locator('.gc-bar').getByRole('button', { name: n, exact: true }), `יומן: ${n}`, n === 'תפריט: תצוגה ויומנים' ? 40 : 44);
  const t0 = await p.locator('.gc-bar .gc-title h1').innerText();
  await p.locator('.gc-bar').getByRole('button', { name: 'הבא', exact: true }).click();
  await p.waitForTimeout(250);
  check((await p.locator('.gc-bar .gc-title h1').innerText()) !== t0 || (await p.locator('.gc').getAttribute('data-cursor')) !== null, 'יומן: "הבא" מזיז את התקופה');
  await p.locator('.gc-bar').getByRole('button', { name: 'היום', exact: true }).click();
  await p.locator('.gc-bar .gc-title').click();
  await p.waitForTimeout(300);
  for (const n of ['חודש קודם', 'חודש הבא']) await has(p.locator('.gc-mini-drop').getByRole('button', { name: n }), `יומן: לוח חודש קטן → ${n}`);
  await p.locator('.gc-bar .gc-title').click();
  await p.locator('.gc-bar .gc-menu-btn').click();
  for (const v of ['לו״ז', 'יום', 'שבוע', 'חודש']) await has(p.locator('.gc-drawer [role=tab]', { hasText: new RegExp('^\\S*\\s*' + v + '$') }), `יומן ☰: תצוגת ${v}`, 0);
  await has(p.locator('.gc-drawer .gc-cals input[type=checkbox]'), 'יומן ☰: היומנים שלי (סימון)', 0);
  await has(p.locator('.gc-drawer').getByText('הצג משימות שבוצעו'), 'יומן ☰: הצג משימות שבוצעו', 0);
  await has(p.locator('.gc-drawer button', { hasText: 'עריכת קטגוריות' }), 'יומן ☰: 🎨 עריכת קטגוריות', 0);
  await p.locator('.gc-drawer-h button').click();
  await has(p.locator('.gc-fab'), 'יומן: ＋ יצירה (כפתור צף "הוספה ליומן")');

  // ── משימות ──
  await go('/tasks');
  await noHScroll('משימות');
  for (const v of ['לפי זמן', 'לפי שלב', 'לפי אירוע', 'לפי אדם', 'היום שלי']) {
    const b = p.locator('.tb-views button', { hasText: v });
    check((await b.count()) > 0, `משימות: תצוגת ${v}`);
  }
  await has(p.locator('input[aria-label="משימה חדשה"], input[placeholder*="משימה חדשה"]'), 'משימות: הוספת משימה');
  await has(p.getByRole('button', { name: /ארכיון/ }), 'משימות: 🗄️ ארכיון');

  // ── ספקים ("לפי סוג" + "כרטיסים / טבלה", בקשת הבעלים) ──
  await go('/suppliers');
  await noHScroll('ספקים');
  await has(p.locator('.sp-bar .sp-group'), 'ספקים: "לפי סוג"');
  await has(p.locator('.sp-view button', { hasText: 'כרטיסים' }), 'ספקים: ▦ כרטיסים');
  await has(p.locator('.sp-view button', { hasText: 'טבלה' }), 'ספקים: ☰ טבלה');
  await has(p.locator('.sp-sort'), 'ספקים: מיון');
  await p.locator('.sp-view button', { hasText: 'טבלה' }).click();
  await p.waitForTimeout(300);
  check((await p.locator('.sp-table .lg-tr').count()) > 0, 'ספקים: "טבלה" מציג טבלה בטלפון');
  await noHScroll('ספקים (טבלה)');
  await p.locator('.sp-bar .sp-group input').uncheck();
  check((await p.locator('.sp-table').count()) === 1, 'ספקים: בלי "לפי סוג" = טבלה אחת');
  await p.locator('.sp-bar .sp-group input').check();
  await p.locator('.sp-view button', { hasText: 'כרטיסים' }).click();
  await p.waitForTimeout(300);
  check((await p.locator('.sc').count()) > 0 && (await p.locator('.sp-table').count()) === 0, 'ספקים: חזרה לכרטיסים');
  await p.locator('.sp-page .mact-t').first().click();
  await has(p.locator('.mact.open button', { hasText: 'ייבוא' }), 'ספקים: "⋯" → ייבוא');
  await closeMenu();
  await has(p.locator('.sp-new'), 'ספקים: ＋ ספק');

  // ── יתרה (כספת) ──
  await go('/balance');
  await noHScroll('יתרה');
  await has(p.getByRole('button', { name: /פתיחת הכספת|נעילה/ }), 'יתרה: פתיחת הכספת');

  // ── הגדרות ──
  await go('/settings');
  await noHScroll('הגדרות');
  for (const s of ['מצב המערכת', 'צוות והרשאות', 'חיבורים', 'תבניות', 'פרטי העסק']) await has(p.locator('.acc-jump-b', { hasText: s }), `הגדרות: ${s}`, 0);
  await p.locator('.acc-jump-b', { hasText: 'צוות והרשאות' }).click();
  await p.waitForTimeout(400);
  await has(p.getByRole('button', { name: /הוספת עובד/ }), 'הגדרות: + הוספת עובד');

  // ── חיפוש (מכל מסך) ──
  await go('/today');
  await p.locator('.mb-search').first().click();
  await has(p.locator('.sp-input, input[type=search]').last(), 'חיפוש: שדה החיפוש נפתח', 0);
  await closeMenu();

  check(!errs.length, `אין שגיאות בדף${errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''}`);
  await br.close();
  console.log(out.join('\n'));
  const bad = out.filter((l) => l.startsWith('✗')).length;
  console.log(`\n${out.length - bad}/${out.length} עברו`);
  process.exit(bad ? 1 : 0);
})().catch((e) => {
  console.log(out.join('\n'));
  console.error(e);
  process.exit(1);
});
