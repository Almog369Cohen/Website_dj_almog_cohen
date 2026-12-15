// ניווט וחזרה (גל UX 1, "צריך חץ אחורה והנגשה למובייל"): BackBar בכל דף פנימי, חלונות בהיסטוריה, מצב רשימה בכתובת.
// בטלפון ובאייפד (מגע): אחרי גלילה של 1500px בכרטיס אירוע / ליד יש "→ חזרה" נראה למעלה, 44px.
// חזרה מכרטיס → הרשימה עם אותו חיפוש ואותה גלילה; קישור ישיר + חזרה → ההורה; "אחורה" של הדפדפן עם גיליון פתוח
// סוגר את הגיליון ונשאר בדף; בלי גלילה הצידה ב-375 בכרטיס ליד; הפוקוס חוזר אחרי סגירת ⌘K. נתוני הדמו.
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo under /demo/rever> && E2E_BASE=http://localhost:4555/demo/rever node tests/e2e/back-nav.e2e.cjs
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const out = [];
const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
const DEV = {
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  ipad: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true },
  small: { viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true },
  desk: { viewport: { width: 1366, height: 768 } },
};

async function open(br, dev) {
  const ctx = await br.newContext({ ...DEV[dev], deviceScaleFactor: 1, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem('rever-onboarding-off', '1');
    } catch {}
  });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => out.push(`✗ [${dev}] שגיאת דף: ${e.message}`));
  await p.goto(B + '/');
  await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForURL(/\/today/); // "/" עובר ל"היום" לבד: מחכים לו, כדי שלא יקטע את המעבר הבא
  await p.waitForTimeout(800);
  return { ctx, p };
}
const go = async (p, path) => (await p.goto(B + path), await p.waitForTimeout(900));
const path = (p) => new URL(p.url()).pathname.replace(/^\/demo\/rever/, '') + new URL(p.url()).search;
/** "→ חזרה": נראה, בראש המסך, 44×44 לפחות */
const backOk = async (p) =>
  p.locator('[data-testid=back]').first().evaluate((e) => {
    const r = e.getBoundingClientRect();
    return { ok: e.checkVisibility() && r.top >= -1 && r.bottom <= 120 && r.width >= 43.5 && r.height >= 43.5, h: Math.round(r.height), top: Math.round(r.top), label: e.getAttribute('aria-label') };
  });

(async () => {
  const br = await chromium.launch();
  for (const dev of ['phone', 'ipad']) {
    const { ctx, p } = await open(br, dev);
    // ── כרטיס אירוע: גלילה 1500 → "→ חזרה" עדיין שם ──
    await go(p, '/events');
    await p.locator('[data-row-id]').first().click();
    await p.waitForURL(/events\/view/);
    await p.waitForTimeout(800);
    await p.evaluate(() => window.scrollTo(0, 1500));
    await p.waitForTimeout(400);
    let b = await backOk(p);
    check(b.ok, `[${dev}] כרטיס אירוע אחרי גלילה של 1500: "→ חזרה" נראה למעלה (${b.h}px, top ${b.top})`);
    check(b.label === 'חזרה לאירועים', `[${dev}] שם הכפתור: "${b.label}"`);
    await p.locator('[data-testid=back]').click();
    await p.waitForURL((u) => /\/events$|\/events\?/.test(u.pathname + u.search) || u.pathname.endsWith('/events'));
    check(path(p).startsWith('/events') && !path(p).includes('view'), `[${dev}] חזרה מכרטיס אירוע → רשימת האירועים (${path(p)})`);

    // ── רשימת לידים: חיפוש + גלילה → כרטיס → חזרה = אותו חיפוש ואותה גלילה ──
    await go(p, '/leads');
    const q = 'ה';
    await p.locator('.fb-search').first().fill(q);
    await p.waitForTimeout(700);
    check(decodeURIComponent(path(p)).includes('q=' + q), `[${dev}] החיפוש בכתובת (${decodeURIComponent(path(p))})`);
    await p.evaluate(() => window.scrollTo(0, 700));
    await p.waitForTimeout(400);
    const y0 = await p.evaluate(() => window.scrollY);
    const card = p.locator('[data-row-id]').filter({ visible: true });
    const pick = await card.evaluateAll((els) => {
      const e = els.find((x) => x.getBoundingClientRect().top > 140 && x.getBoundingClientRect().bottom < innerHeight - 200);
      return e ? e.getAttribute('data-row-id') : null;
    });
    await p.locator(`[data-row-id="${pick}"] :is(.lc2-name, .lg-name)`).first().click();
    await p.waitForURL(/leads\/view/);
    await p.waitForTimeout(800);
    await p.evaluate(() => window.scrollTo(0, 1500));
    await p.waitForTimeout(400);
    b = await backOk(p);
    check(b.ok, `[${dev}] כרטיס ליד אחרי גלילה של 1500: "→ חזרה" נראה למעלה (${b.h}px, top ${b.top})`);
    await p.locator('[data-testid=back]').click();
    await p.waitForURL(/\/leads(\?|$)/);
    await p.waitForTimeout(1500);
    const back = await p.evaluate(() => ({ y: window.scrollY, q: document.querySelector('.fb-search')?.value, focus: document.activeElement?.closest('[data-row-id]')?.getAttribute('data-row-id') ?? null }));
    check(back.q === q, `[${dev}] חזרה ללידים: החיפוש נשאר ("${back.q}")`);
    check(Math.abs(back.y - y0) < 40, `[${dev}] חזרה ללידים: הגלילה נשמרה (${back.y} מול ${y0})`);
    check(back.focus === pick, `[${dev}] חזרה ללידים: הפוקוס על הליד שנפתח (${back.focus} / ${pick})`);

    // ── קישור ישיר + חזרה → ההורה ──
    const id = pick;
    const deep = await ctx.newPage();
    await deep.goto(B + `/leads/view?id=${encodeURIComponent(id)}`);
    await deep.waitForTimeout(1200);
    b = await backOk(deep);
    check(b.ok && b.label === 'חזרה ללידים', `[${dev}] קישור ישיר לכרטיס ליד: "→ חזרה ללידים" (${b.label})`);
    await deep.locator('[data-testid=back]').click();
    await deep.waitForURL(/\/leads(\?|$)/);
    check(path(deep).startsWith('/leads') && !path(deep).includes('view'), `[${dev}] קישור ישיר + חזרה → רשימת הלידים (${path(deep)})`);
    await deep.goto(B + `/events/print?id=${encodeURIComponent((await (async () => { await p.goto(B + '/events'); await p.waitForTimeout(700); return p.locator('[data-row-id]').first().getAttribute('data-row-id'); })()))}`);
    await deep.waitForTimeout(1200);
    await deep.locator('[data-testid=back]').click();
    await deep.waitForURL(/events\/view\?id=/);
    check(/events\/view\?id=/.test(path(deep)), `[${dev}] הדפסה בקישור ישיר + חזרה → כרטיס האירוע (${path(deep)})`);
    await deep.close();

    // ── "אחורה" של הדפדפן עם גיליון פתוח: הגיליון נסגר, נשארים בדף ──
    await go(p, `/leads/view?id=${encodeURIComponent(id)}`);
    const here = path(p);
    await p.locator('.lead-bar button', { hasText: 'פולואפ' }).click();
    await p.waitForTimeout(500);
    check((await p.locator('.modal[role=dialog]').count()) === 1, `[${dev}] גיליון פולואפ נפתח`);
    await p.goBack();
    await p.waitForTimeout(700);
    check((await p.locator('.modal[role=dialog]').count()) === 0 && path(p) === here, `[${dev}] "אחורה" סוגר את הגיליון ונשאר בכרטיס (${path(p)})`);
    // סגירה ב-✕: לא נשארת רשומה; "אחורה" הבא יוצא מהכרטיס (לא "כלום לא קרה")
    await p.locator('.lead-bar button', { hasText: 'פולואפ' }).click();
    await p.waitForTimeout(400);
    await p.locator('.modal [aria-label="סגירה"]').first().click();
    await p.waitForTimeout(400);
    check(path(p) === here, `[${dev}] ✕ סוגר ונשאר בכרטיס`);
    // "עוד" בטלפון / אייפד לאורך: ידית, ✕, לינקים לזוגות; "אחורה" סוגר; "עוד" שוב סוגר
    await p.locator('[data-testid=tab-more]').click();
    await p.waitForTimeout(300);
    check(await p.locator('.more-sheet .sheet-handle').count() === 1 && await p.locator('[data-testid=more-close]').isVisible(), `[${dev}] "עוד": ידית + ✕`);
    check(await p.locator('.more-sheet a', { hasText: 'לינקים לזוגות' }).isVisible(), `[${dev}] "עוד": 🔗 לינקים לזוגות`);
    await p.goBack();
    await p.waitForTimeout(600);
    check((await p.locator('.more-sheet').count()) === 0 && path(p) === here, `[${dev}] "אחורה" סוגר את "עוד" ונשאר בדף`);
    await p.locator('[data-testid=tab-more]').click();
    await p.waitForTimeout(300);
    await p.locator('[data-testid=tab-more]').click();
    await p.waitForTimeout(400);
    check((await p.locator('.more-sheet').count()) === 0, `[${dev}] לחיצה שנייה על "עוד" סוגרת`);

    // ── הורה דינמי: מהיום לכרטיס ליד → "חזרה להיום" ──
    await go(p, '/today');
    const lead = await p.evaluate(() => [...document.querySelectorAll('a[href*="/leads/view?id="]')].map((a) => a.getAttribute('href'))[0] || null);
    if (lead) {
      await p.evaluate(() => {
        const a = document.querySelector('a[href*="/leads/view?id="]');
        a && a.click();
      });
      await p.waitForURL(/leads\/view/);
      await p.waitForTimeout(700);
      b = await backOk(p);
      check(b.label === 'חזרה להיום', `[${dev}] מהיום לכרטיס: "${b.label}"`);
    }
    await ctx.close();
  }

  // ── 375×667: כרטיס ליד בלי גלילה הצידה ──
  {
    const { ctx, p } = await open(br, 'small');
    await go(p, '/leads');
    const id = await p.locator('[data-row-id]').first().getAttribute('data-row-id');
    await go(p, `/leads/view?id=${encodeURIComponent(id)}`);
    const sw = await p.evaluate(() => document.documentElement.scrollWidth);
    check(sw <= 375, `[375] כרטיס ליד בלי גלילה הצידה (${sw}px)`);
    const bar = await p.evaluate(() => [...document.querySelectorAll('.lead-bar>*')].map((e) => Math.round(e.getBoundingClientRect().right)));
    check(bar.every((r) => r <= 375), `[375] פס הפעולות בתוך המסך (${bar.join(',')})`);
    check((await p.locator('h1 select').count()) === 0, '[375] אין <select> בתוך ה-h1');
    await ctx.close();
  }

  // ── מחשב: ⌘K ואז Esc → הפוקוס חוזר; aria-current; "?" קיצורים; Esc מכרטיס חוזר ──
  {
    const { ctx, p } = await open(br, 'desk');
    await go(p, '/leads');
    check((await p.locator('.side a.nav[aria-current=page]').count()) === 1, '[מחשב] aria-current="page" בתפריט הצד');
    await p.locator('.side a.nav', { hasText: 'אירועים' }).focus();
    await p.keyboard.press('Control+k');
    await p.waitForTimeout(400);
    check(await p.locator('.sp').isVisible(), '[מחשב] ⌘K פותח חיפוש');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(500);
    const f = await p.evaluate(() => document.activeElement?.textContent?.trim() ?? '');
    check((await p.locator('.sp').count()) === 0 && f.includes('אירועים'), `[מחשב] אחרי Esc הפוקוס חוזר למי שפתח ("${f}")`);
    check(path(p).startsWith('/leads'), `[מחשב] Esc בחיפוש לא יצא מהדף (${path(p)})`);
    await p.locator('body').click({ position: { x: 700, y: 10 } });
    await p.keyboard.press('Shift+?');
    await p.waitForTimeout(400);
    check(await p.locator('.modal', { hasText: 'קיצורי מקלדת' }).isVisible(), '[מחשב] "?" פותח את רשימת הקיצורים');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(400);
    const id = await p.locator('[data-row-id]').first().getAttribute('data-row-id');
    await p.locator('[data-row-id]').first().click({ position: { x: 200, y: 20 } });
    await p.waitForURL(/leads\/view/);
    await p.waitForTimeout(900);
    const t = await p.title();
    check(/· לידים · רבר$/.test(t), `[מחשב] שם הלשונית: "${t}"`);
    check((await p.locator('nav[aria-label="מיקום"] [aria-current=page]').count()) === 1, '[מחשב] פירורי לחם: nav "מיקום" + aria-current');
    await p.locator('body').click({ position: { x: 700, y: 10 } });
    await p.keyboard.press('Escape');
    await p.waitForURL(/\/leads(\?|$)/);
    check(!path(p).includes('view'), `[מחשב] Esc בכרטיס (בלי חלון) חוזר לרשימה (${path(p)})`);
    await p.waitForTimeout(1200);
    const fid = await p.evaluate(() => document.activeElement?.closest('[data-row-id]')?.getAttribute('data-row-id') ?? null);
    check(fid === id, `[מחשב] אחרי חזרה: פוקוס על השורה שנפתחה (${fid} / ${id})`);
    await ctx.close();
  }
  await br.close();
  console.log(out.join('\n'));
  const bad = out.filter((l) => l.startsWith('✗'));
  console.log(`\n${out.length - bad.length}/${out.length} עברו`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => (console.error(out.join('\n')), console.error(e), process.exit(1)));
