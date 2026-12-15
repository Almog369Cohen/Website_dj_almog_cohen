// אייפד ("תבדוק כפתור כפתור גם באייפד, רספנסיביות מלאה"): בכל גודל אייפד (לאורך / לרוחב / Pro / mini / Split View) עם מגע —
// הפקדים המרכזיים של כל מסך צוות קיימים ונראים (ישר או מאחורי "⋯" / ☰ שבאותו מסך), בגובה מגע של 44px לפחות,
// בלי גלילה הצידה של הדף, בלי פקד שיוצא מהמסך ובלי שני פקדים שעולים זה על זה. נתוני הדמו.
// 744–900 = פריסת טלפון (סרגל תחתון), 1024–1366 = פריסת מחשב (תפריט צד) עם גדלי מגע (pointer:coarse).
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo under /demo/rever> && E2E_BASE=http://localhost:4555/demo/rever node tests/e2e/ipad-parity.e2e.cjs
//   VP=mini,land: רק חלק מהגדלים
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const ALL = {
  mini: [744, 1133, 'iPad mini לאורך'],
  port: [820, 1180, 'iPad לאורך'],
  land: [1180, 820, 'iPad לרוחב'],
  prop: [1024, 1366, 'iPad Pro לאורך'],
  prol: [1366, 1024, 'iPad Pro לרוחב'],
  s507: [507, 1024, 'Split View 507'],
  s678: [678, 1024, 'Split View 678'],
};
const ONLY = process.env.VP ? process.env.VP.split(',') : Object.keys(ALL);
const out = [];
const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);

// פריסה: ה-DOM נבדק בדפדפן. פקד "קטן" = מתחת ל-44 (מטרה מורחבת ב-::after / ::before נחשבת, תיבת סימון בתוך label = ה-label).
// חריגים מכוונים (כמו בטלפון): תאי לוח השנה הצפופים (מספר יום / פריט בתא חודש / יום בלוח הקטן), קישור בתוך טקסט,
// ושם הליד בטבלת הלידים (כל השורה, 48px, היא המטרה ופותחת את אותו ליד)
const LAYOUT = ({ W, H }) => {
  const CTL = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab]';
  const DENSE = '.num, .ev, .tg-ev, .tg-slot, .tg-more, .cal-moreday, .gc-dense, .mm-d, .lg-name, .cal .d';
  const vis = (e) => { const b = e.getBoundingClientRect(); return e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && b.width > 0 && b.height > 0 && !e.closest('[inert],[aria-hidden=true]'); };
  // החלק הנראה אחרי כל הורה שחותך (גלילה פנימית): פקד שגלל מחוץ לרצועה לא "עולה" על אחר
  const clip = (e) => { const b = e.getBoundingClientRect(); let l = b.left, r = b.right, t = b.top, bt = b.bottom; for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) { const s = getComputedStyle(a); const c = a.getBoundingClientRect(); if (s.overflowX !== 'visible') { l = Math.max(l, c.left); r = Math.min(r, c.right); } if (s.overflowY !== 'visible') { t = Math.max(t, c.top); bt = Math.min(bt, c.bottom); } } return { left: l, right: r, top: t, bottom: bt, w: r - l, h: bt - t }; };
  const floating = (e) => { for (let a = e; a && a !== document.body; a = a.parentElement) { const p = getComputedStyle(a).position; if (p === 'fixed' || p === 'sticky') return a; } return null; };
  const name = (e) => e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : '') + ' "' + (e.getAttribute('aria-label') || (e.innerText || '').split('\n')[0] || e.value || '').trim().slice(0, 26) + '"';
  const els = [...document.querySelectorAll(CTL)].filter((e) => vis(e) && !e.closest('.skip-link')).map((e) => [e, clip(e)]).filter(([, c]) => c.w > 2 && c.h > 2);
  const small = [], over = [], overlap = [];
  for (const [e, c] of els) {
    if (e.closest('.side, .tabbar, .more-sheet')) continue;
    if ((c.right > W + 1 || c.left < -1)) over.push(name(e));
    if (e.matches(DENSE) || e.closest('.cal .d, .mm-g')) continue;
    if (e.matches('a[href]:not(.btn):not(.gl-btn):not(.ib)') && e.closest('p, li, small, .muted, td, .sub') && !e.matches('[class]')) continue;
    const t = e.matches('input[type=checkbox], input[type=radio]') && e.closest('label') ? e.closest('label') : e.matches('.switch input') ? e.closest('.switch') : e;
    const b = t.getBoundingClientRect();
    const ext = ['::before', '::after'].map((ps) => getComputedStyle(t, ps)).find((s) => s.content !== 'none' && s.position === 'absolute' && parseFloat(s.top) < 0);
    const h = ext ? b.height - 2 * parseFloat(ext.top) : b.height;
    if (h + 0.5 < 44) small.push(`${name(e)} ${Math.round(b.width)}×${Math.round(h)}`);
  }
  const inView = els.filter(([, c]) => c.bottom > 0 && c.top < H);
  for (let i = 0; i < inView.length; i++) for (let j = i + 1; j < inView.length; j++) {
    const [a, ra] = inView[i], [c, rc] = inView[j];
    if (a.contains(c) || c.contains(a) || (a.closest('label') && a.closest('label') === c.closest('label'))) continue;
    if (floating(a) !== floating(c)) continue; // סרגל דביק / צף מעל תוכן שגולל (או מעל סרגל דביק אחר): נבדק בנפרד, בסוף הדף
    if (a.matches(DENSE) || c.matches(DENSE)) continue; // פריט ביומן יושב על המשבצת שלו
    const x = Math.min(ra.right, rc.right) - Math.max(ra.left, rc.left), y = Math.min(ra.bottom, rc.bottom) - Math.max(ra.top, rc.top);
    if (x > 3 && y > 3) overlap.push(`${name(a)} ⨯ ${name(c)}`);
  }
  return { sw: document.documentElement.scrollWidth, small, over, overlap };
};

// סרגל תחתון / כפתור צף לא מסתירים את סוף הדף (גוללים עד הסוף: מה שבחצי התחתון חייב להיות לחיץ)
const COVER = ({ W, H }) => {
  const floating = (e) => { for (let a = e; a && a !== document.body; a = a.parentElement) { const p = getComputedStyle(a).position; if (p === 'fixed' || p === 'sticky') return a; } return null; };
  const r = [];
  for (const e of document.querySelectorAll('.main button, .main a[href], .main input:not([type=hidden]), .main select, .main summary')) {
    const b = e.getBoundingClientRect();
    if (!b.width || !e.checkVisibility() || floating(e) || e.closest('.tg-body, .lg-wrap')) continue;
    const cy = b.top + b.height / 2, cx = Math.min(Math.max(b.left + b.width / 2, 1), W - 1);
    if (cy < H / 2 || cy > H) continue;
    const t = document.elementFromPoint(cx, cy);
    if (!t || e.contains(t) || t.contains(e) || (e.closest('label') && e.closest('label').contains(t))) continue;
    const f = floating(t);
    if (f && !f.contains(e)) r.push(`${e.tagName.toLowerCase()} "${(e.getAttribute('aria-label') || e.innerText || '').trim().slice(0, 24)}" מתחת ל-${f.className.toString().split(' ')[0]}`);
  }
  return r;
};

(async () => {
  const br = await chromium.launch();
  for (const vk of ONLY) {
    const [W, H, label] = ALL[vk];
    const narrow = W <= 900;
    const ctx = await br.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', hasTouch: true });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); // מסך הפתיחה לעובד חדש (Onboarding) נבדק ב-onboarding.e2e
    await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForURL(/\/today/, { timeout: 5000 }).catch(() => {});
    await p.waitForTimeout(700);
    const T = `[${label} ${W}×${H}]`;

    // אחרי הכניסה האפליקציה עצמה עוברת ל-/today; goto שמתנגש בניווט הזה (ERR_ABORTED / timeout) — ניסיון חוזר אחד
    const go = async (path) => {
      try {
        await p.goto(B + path, { timeout: 15000 });
      } catch {
        await p.waitForTimeout(500);
        await p.goto(B + path);
      }
      await p.waitForTimeout(900);
    };
    // פקד נראה, בתוך המסך ובגובה מגע (ברירת מחדל 44). min=0: רק נראה
    const has = async (loc, nm, min = 44) => {
      const l = loc.first();
      const ok = (await l.count()) > 0 && (await l.isVisible());
      if (!ok) return check(false, `${T} ${nm}: לא נמצא / לא נראה`);
      await l.scrollIntoViewIfNeeded().catch(() => {});
      const b = await l.evaluate((e) => {
        const t = e.matches('input[type=checkbox], input[type=radio]') && e.closest('label') ? e.closest('label') : e;
        const r = t.getBoundingClientRect();
        const ext = ['::before', '::after'].map((ps) => getComputedStyle(t, ps)).find((st) => st.content !== 'none' && st.position === 'absolute' && parseFloat(st.top) < 0);
        return { x: r.x, width: r.width, height: ext ? r.height - 2 * parseFloat(ext.top) : r.height };
      });
      check(b.height >= min - 0.5 && b.x >= -1 && b.x + b.width <= W + 1, `${T} ${nm} (${Math.round(b.height)}px)`);
    };
    // פקד שבמחשב בשורה ובטלפון ב"⋯": אם לא נראה, פותחים את ה-"⋯" של אותו אזור
    const reach = async (scope, sel, nm, min = 44) => {
      const l = scope.locator(sel).filter({ visible: true });
      if (!(await l.count())) {
        const t = scope.locator('.mact-t').filter({ visible: true }).first();
        if (await t.count()) await t.click();
        await p.waitForTimeout(150);
        await has(scope.locator('.mact.open').locator(sel), nm + ' (ב-"⋯")', min);
        await p.keyboard.press('Escape');
        return;
      }
      await has(l, nm, min);
    };
    const layout = async (nm) => {
      const r = await p.evaluate(LAYOUT, { W, H });
      check(r.sw <= W, `${T} ${nm}: בלי גלילה הצידה (${r.sw}px)`);
      check(!r.over.length, `${T} ${nm}: אין פקד שיוצא מהמסך${r.over.length ? ': ' + r.over.slice(0, 3).join(' | ') : ''}`);
      check(!r.small.length, `${T} ${nm}: כל הפקדים ≥44px${r.small.length ? ` (${r.small.length}): ` + r.small.slice(0, 4).join(' | ') : ''}`);
      check(!r.overlap.length, `${T} ${nm}: אין פקדים שעולים זה על זה${r.overlap.length ? ': ' + r.overlap.slice(0, 3).join(' | ') : ''}`);
      await p.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      await p.waitForTimeout(150);
      const cov = await p.evaluate(COVER, { W, H });
      check(!cov.length, `${T} ${nm}: הסרגל התחתון / הכפתור הצף לא מסתירים את סוף הדף${cov.length ? ': ' + cov.slice(0, 3).join(' | ') : ''}`);
      await p.evaluate(() => scrollTo(0, 0));
    };

    // ── היום ──
    await go('/today');
    await layout('היום');
    const acts = p.locator('.lead-acts').filter({ visible: true }).first();
    await has(acts.locator('a[aria-label^="שיחה"]'), 'היום: 📞 שיחה בשורת פולואפ');
    await has(acts.locator('a[aria-label^="וואטסאפ"]'), 'היום: 💬 וואטסאפ בשורת פולואפ');
    await reach(acts, 'button:has-text("מחר")', 'היום: פולואפ → מחר');
    await has(narrow ? p.locator('.fab') : p.locator('.top .dup-fab'), 'היום: ＋ ליד חדש');

    // ── לידים ──
    await go('/leads');
    await layout('לידים');
    await has(p.locator('input.fb-search'), 'לידים: חיפוש');
    await has(p.locator('.fb button', { hasText: 'סינון' }), 'לידים: 🎚 סינון');
    await has(p.getByRole('button', { name: 'תצוגות שמורות' }), 'לידים: תצוגות שמורות');
    if (narrow) {
      await p.getByRole('button', { name: 'עוד פעולות ללידים' }).click();
      await has(p.locator('.mact.open select[aria-label="מיון"]'), 'לידים: "⋯" → מיון');
      await has(p.locator('.mact.open button', { hasText: 'ייבוא' }), 'לידים: "⋯" → ייבוא');
      await p.keyboard.press('Escape');
      await has(p.locator('.lead-card button[aria-label^="מטפל"]'), 'לידים: מטפל בכרטיס');
    } else {
      await has(p.locator('.lg-th .lg-sort'), 'לידים: מיון בכותרת עמודה');
      await has(p.locator('.lg-th .lg-filter'), 'לידים: מסנן בכותרת עמודה');
      await has(p.locator('.lg-tr .lg-pick'), 'לידים: בחירת ליד (תיבת סימון)');
      await has(p.locator('.lg-tr a[href^="tel:"]'), 'לידים: 📞 בטבלה');
      await has(p.locator('button', { hasText: 'ייבוא' }), 'לידים: ייבוא');
    }

    // ── כרטיס ליד ──
    await go('/leads/view?id=l1');
    await layout('כרטיס ליד');
    await has(narrow ? p.locator('.lead-bar a[href^="tel:"]') : p.locator('.lead-hero a[href^="tel:"]'), 'כרטיס ליד: 📞 שיחה');
    await has(narrow ? p.locator('.lead-bar button.wa') : p.locator('.lead-hero').getByRole('button', { name: /וואטסאפ/ }), 'כרטיס ליד: 💬 וואטסאפ');

    // ── אירועים ──
    await go('/events');
    await layout('אירועים');
    await has(p.getByRole('button', { name: /אירוע חדש/ }), 'אירועים: ➕ אירוע חדש');
    await has(p.getByRole('button', { name: /עברו/ }), 'אירועים: 📁 עברו');
    // כרטיסים בכמה עמודות: כותרת החודש על כל השורה (לא תא בגריד ליד הכרטיס)
    if (await p.locator('.evlist .ev-month').count()) {
      const [m, c] = await Promise.all([p.locator('.evlist .ev-month').first().boundingBox(), p.locator('.evlist').boundingBox()]);
      check(Math.abs(m.width - c.width) < 8, `${T} אירועים: כותרת החודש ברוחב הרשימה`);
    }

    // ── כרטיס אירוע: כל החלקים ──
    for (const h of ['timeline', 'suppliers', 'prep', 'tasks', 'guests', 'docs', 'payments', 'portal']) {
      await go('/events/view?id=l3#' + h);
      await layout('כרטיס אירוע #' + h);
    }
    await go('/events/view?id=l3#timeline');
    check((await p.locator('.acc-jump-b').count()) >= 5, `${T} כרטיס אירוע: שורת קיצורים לכל החלקים`);
    await has(p.getByTestId('tl-print'), 'כרטיס אירוע: 🖨 הדפסת הלו״ז');
    await has(p.locator('.nextup .nx-done').filter({ visible: true }), 'כרטיס אירוע: ✓ הושלם (הבא בתור)');
    await reach(p.locator('.main'), 'a:has-text("PDF")', 'כרטיס אירוע: PDF ללקוח');
    await go('/events/view?id=l3#payments');
    const due = p.locator('.money-tbl input[type=date]').filter({ visible: true }).first();
    if (await due.count()) {
      const w = await due.evaluate((e) => e.getBoundingClientRect().width);
      check(w >= 130, `${T} כספים: מועד תשלום רחב מספיק לתאריך המלא (${Math.round(w)}px)`);
    }

    // ── יומן: כל התצוגות ──
    for (const v of ['list', 'day', 'week', 'month']) {
      await go('/calendar');
      await p.evaluate((v) => localStorage.setItem('rever-cal-view', v), v);
      await p.reload();
      await p.waitForTimeout(900);
      await layout('יומן ' + v);
    }
    for (const n of ['הקודם', 'הבא', 'היום']) await has(p.getByRole('button', { name: n, exact: true }).filter({ visible: true }), `יומן: ${n}`);
    if (W <= 720) {
      await p.locator('.gc-bar .gc-menu-btn').click();
      for (const v of ['יום', 'שבוע', 'חודש']) await has(p.locator('.gc-drawer [role=tab]', { hasText: new RegExp('^\\S*\\s*' + v + '$') }), `יומן ☰: ${v}`, 0);
      await p.locator('.gc-drawer-h button').click();
      await has(p.locator('.gc-fab'), 'יומן: ＋ יצירה');
    } else {
      for (const v of ['יום', 'שבוע', 'חודש']) await has(p.locator('.cal-views [role=tab]', { hasText: new RegExp('^\\S*\\s*' + v + '$') }).filter({ visible: true }), `יומן: תצוגת ${v}`);
      await has(p.locator('.gc-create, .gc-top .dup-fab, .gc-fab').filter({ visible: true }), 'יומן: ＋ יצירה');
      // הכותרת לא נמחצת מתחת לבורר התצוגות
      const t = await p.locator('.gc-top h1').evaluate((e) => e.scrollWidth - e.clientWidth);
      check(t <= 1, `${T} יומן: הכותרת לא נחתכת`);
    }

    // ── משימות: כל התצוגות ──
    await go('/tasks');
    for (const v of ['לפי זמן', 'לפי שלב', 'לפי אירוע', 'לפי אדם', 'היום שלי']) {
      const b = p.locator('.tb-views button', { hasText: v });
      check((await b.count()) > 0, `${T} משימות: תצוגת ${v}`);
      await b.first().click();
      await p.waitForTimeout(300);
      await layout('משימות ' + v);
    }
    await has(p.locator('input[aria-label="משימה חדשה"], input[placeholder*="משימה חדשה"]'), 'משימות: הוספת משימה');
    await has(p.getByRole('button', { name: /ארכיון/ }), 'משימות: 🗄️ ארכיון');
    // שורת משימה: הכותרת ליד תיבת הסימון (לא בשורה נפרדת)
    const row = p.locator('.tb-row').filter({ visible: true }).first();
    if (await row.count()) {
      const [c, t] = await Promise.all([row.locator('.chk-hit').boundingBox(), row.locator('.tb-title').boundingBox()]);
      check(Math.abs(c.y + c.height / 2 - (t.y + t.height / 2)) < 12, `${T} משימות: הכותרת באותה שורה של ✓`);
    }

    // ── ספקים: כרטיסים / טבלה / לפי סוג ──
    await go('/suppliers');
    await layout('ספקים (כרטיסים)');
    await has(p.locator('.sp-bar .sp-group'), 'ספקים: "לפי סוג"');
    await has(p.locator('.sp-view button', { hasText: 'כרטיסים' }), 'ספקים: ▦ כרטיסים');
    await has(p.locator('.sp-view button', { hasText: 'טבלה' }), 'ספקים: ☰ טבלה');
    await has(p.locator('.sp-sort'), 'ספקים: מיון');
    await has(p.locator('.sp-new'), 'ספקים: ＋ ספק');
    await reach(p.locator('.sp-page'), 'button:has-text("ייבוא")', 'ספקים: ייבוא');
    await p.locator('.sp-view button', { hasText: 'טבלה' }).click();
    await p.waitForTimeout(300);
    check((await p.locator('.sp-table .lg-tr').count()) > 0, `${T} ספקים: "טבלה" מציג טבלה`);
    await layout('ספקים (טבלה)');
    await p.locator('.sp-bar .sp-group input').uncheck();
    await p.waitForTimeout(200);
    await layout('ספקים (טבלה אחת)');
    await p.locator('.sp-bar .sp-group input').check();
    await p.locator('.sp-view button', { hasText: 'כרטיסים' }).click();
    await go('/suppliers/view?id=sp2');
    await layout('כרטיס ספק');

    // ── יתרה / כספים / הודעות ──
    for (const [path, nm] of [['/balance', 'יתרה'], ['/finance', 'כספים'], ['/messages', 'תבניות הודעה']]) {
      await go(path);
      await layout(nm);
    }
    await go('/balance');
    await has(p.getByRole('button', { name: /פתיחת הכספת|נעילה/ }), 'יתרה: פתיחת הכספת');

    // ── הגדרות: כל החלקים ──
    await go('/settings');
    for (const s of ['מצב המערכת', 'צוות והרשאות', 'חיבורים', 'תבניות', 'פרטי העסק']) await has(p.locator('.acc-jump-b', { hasText: s }), `הגדרות: ${s}`, 0);
    for (const b of await p.locator('.acc-jump-b').all()) {
      await b.click().catch(() => {});
      await p.waitForTimeout(120);
    }
    await layout('הגדרות (כל החלקים פתוחים)');
    await p.locator('.acc-jump-b', { hasText: 'צוות והרשאות' }).click();
    await p.waitForTimeout(400);
    await has(p.getByRole('button', { name: /הוספת עובד/ }), 'הגדרות: + הוספת עובד');

    // ── חיפוש (מכל מסך) ──
    await go('/today');
    await p.locator(narrow ? '.mb-search' : '.nav-search').first().click();
    await has(p.locator('.sp-input, .sp-in input, input[type=search]').last(), 'חיפוש: השדה נפתח', 0);
    const box = await p.locator('.sp').boundingBox();
    check(box && box.x >= -1 && box.x + box.width <= W + 1 && box.y + box.height <= H + 1, `${T} חיפוש: החלון בתוך המסך`);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(150);
    await p.keyboard.press('Control+k');
    await p.waitForTimeout(250);
    check(await p.locator('.sp').isVisible(), `${T} חיפוש: ⌘K / Ctrl+K פותח`);
    await p.keyboard.press('Escape');

    // ── חלונות: ליד חדש / אירוע חדש נפתחים, בתוך המסך, וגוללים ──
    for (const [path, open, nm] of [['/today', narrow ? '.fab' : '.top .dup-fab', 'ליד חדש'], ['/events', '.ev-new', 'אירוע חדש']]) {
      await go(path);
      await p.locator(open).first().click();
      await p.waitForTimeout(400);
      if (narrow && path === '/today' && (await p.locator('.fab-menu').isVisible().catch(() => false))) {
        await p.locator('.fab-menu button').first().click();
        await p.waitForTimeout(400);
      }
      const m = p.locator('.modal, [role=dialog]').filter({ visible: true }).last();
      const ok = (await m.count()) > 0;
      check(ok, `${T} ${nm}: החלון נפתח`);
      if (!ok) continue;
      const r = await m.evaluate((e) => { const b = e.getBoundingClientRect(); const sc = [e, ...e.querySelectorAll('*')].some((x) => /(auto|scroll)/.test(getComputedStyle(x).overflowY) && x.scrollHeight > x.clientHeight + 1); return { l: b.left, r: b.right, t: b.top, b: b.bottom, sc }; });
      check(r.l >= -1 && r.r <= W + 1, `${T} ${nm}: החלון ברוחב המסך`);
      check((r.t >= -1 && r.b <= H + 1) || r.sc, `${T} ${nm}: החלון בגובה המסך או גולל`);
      await p.keyboard.press('Escape');
      await p.waitForTimeout(250);
      check(!(await p.locator('.modal').filter({ visible: true }).count()), `${T} ${nm}: Esc סוגר`);
    }

    // ── הדפסה / דף הזוג ──
    for (const [path, nm] of [['/events/print?id=l3', 'דף הדפסה'], ['/events/print?id=l3&mode=staff', 'דף הדפסה (צוות)'], ['/e?k=demo-shiran-omer-xxxxxxxxxxxxxxx', 'דף הזוג']]) {
      await go(path);
      const sw = await p.evaluate(() => document.documentElement.scrollWidth);
      check(sw <= W, `${T} ${nm}: בלי גלילה הצידה (${sw}px)`);
    }
    await go('/events/print?id=l3');
    await has(p.getByRole('button', { name: /הדפס/ }).or(p.locator('a.btn.pri')).filter({ visible: true }), 'דף הדפסה: כפתור הדפסה');

    check(!errs.length, `${T} אין שגיאות בדף${errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''}`);
    await ctx.close();
  }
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
