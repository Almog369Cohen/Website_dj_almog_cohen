// חוק הפריסה (docs/LAYOUT-LAW.md): המסכים העיקריים ב-1366×768 (ליאל, Windows), 1093×560 (נייד קטן במשרד), 390, 1440, 1920.
// נכשל על: גלילה הצידה, בלוק טקסט צר מ-240px במסך ≥1280, טקסט אנכי, חפיפה בין כרטיסים, פריט אחרון בתפריט הצד מחוץ למסך.
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo on :4555 under /demo/rever> && node tests/e2e/layout-law.e2e.cjs
// ONLY=1366 / PAGES=events-view מצמצמים. SHOT=<תיקייה> שומר צילום של כל מסך ב-1366×768 (מחוץ לריפו).
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';

const VPS = [
  ['1366', { width: 1366, height: 768 }],
  ['1093', { width: 1093, height: 560 }], // מחשב נייד קטן במשרד
  ['390', { width: 390, height: 844 }],
  ['1440', { width: 1440, height: 900 }],
  ['1920', { width: 1920, height: 1080 }],
].filter(([n]) => !process.env.ONLY || process.env.ONLY.split(',').includes(n));
const EV_TABS = ['timeline', 'suppliers', 'prep', 'tasks', 'guests', 'docs', 'payments', 'portal'];

/** הבדיקה עצמה, בתוך הדף */
function audit(wide) {
  const out = [];
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return null;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return null;
    if (el.closest('[hidden],details:not([open])>:not(summary),[aria-hidden=true],.sr-only,.skip-link,[role=dialog],.toast,.modal')) return null;
    return r;
  };
  const name = (el) => {
    const t = (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    return `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''} «${t}»`;
  };
  // 1. גלילה הצידה: הדף כולו, ואזור התוכן
  const se = document.scrollingElement;
  if (se.scrollWidth > se.clientWidth + 1) out.push(`גלילה הצידה בדף: ${se.scrollWidth} > ${se.clientWidth}`);
  const main = document.querySelector('.main');
  if (main && getComputedStyle(main).overflowX !== 'visible' && main.scrollWidth > main.clientWidth + 1) out.push(`גלילה הצידה באזור התוכן: ${main.scrollWidth} > ${main.clientWidth}`);
  const ownText = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
  for (const el of document.querySelectorAll('.main *')) {
    if (el.closest('svg,.tablewrap,.leads-grid,.lg-wrap,table,.gc-week,.gc-month,.cal-grid,.mini-cal')) continue;
    const txt = ownText(el);
    if (txt.length <= 3) continue;
    const r = vis(el);
    if (!r) continue;
    // 3. טקסט אנכי: גבוה פי 4 מהרוחב (מילה שנשברה לאות בכל שורה)
    if (r.height > 4 * r.width && r.height > 40) out.push(`טקסט אנכי ${Math.round(r.width)}×${Math.round(r.height)}: ${name(el)}`);
    // 2. בלוק טקסט צר במסך רחב
    if (wide && txt.length >= 40 && r.width < 240) {
      const d = getComputedStyle(el).display;
      if (/^(block|flex|grid|list-item)$/.test(d)) out.push(`בלוק טקסט צר (${Math.round(r.width)}px): ${name(el)}`);
    }
  }
  // 4. חפיפה: כרטיסים / חלקים שלא מקוננים זה בזה
  const cards = [...document.querySelectorAll('.main .card, .main .bsec, .main .ev-side, .main .kpi')].map((el) => [el, vis(el)]).filter(([el, r]) => r && getComputedStyle(el).position !== 'fixed');
  for (let i = 0; i < cards.length; i++)
    for (let j = i + 1; j < cards.length; j++) {
      const [a, ra] = cards[i];
      const [b, rb] = cards[j];
      if (a.contains(b) || b.contains(a)) continue;
      const x = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const y = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (x > 4 && y > 4) out.push(`חפיפה ${Math.round(x)}×${Math.round(y)}: ${name(a)} ⟷ ${name(b)}`);
    }
  // 5. תפריט הצד: הפריט האחרון בתוך המסך (במחשב)
  const side = document.querySelector('.side');
  if (side && getComputedStyle(side).display !== 'none') {
    const items = [...side.querySelectorAll('a.nav, button.nav, .foot .switchbtn')];
    const last = items[items.length - 1];
    if (last) {
      const r = last.getBoundingClientRect();
      if (r.bottom > innerHeight + 1 || r.top < 0) out.push(`פריט אחרון בתפריט הצד מחוץ למסך: ${name(last)} (${Math.round(r.bottom)} > ${innerHeight})`);
    }
  }
  return [...new Set(out)].slice(0, 12);
}

(async () => {
  const br = await chromium.launch();
  const bad = [];
  const check = (c, m) => (console.log((c ? '✓ ' : '✗ ') + m), c || bad.push(m));
  const only = process.env.PAGES ? process.env.PAGES.split(',') : null;
  for (const [dev, vp] of VPS) {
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
    const { lead, ev } = await p.evaluate((LS) => {
      const db = JSON.parse(localStorage.getItem(LS));
      const won = db.leads.filter((l) => l.status === 'won' && l.event_date).sort((a, b) => a.event_date.localeCompare(b.event_date));
      const open = db.leads.find((l) => l.status !== 'won');
      return { lead: open?.id, ev: (won.find((l) => l.event_date >= new Date().toISOString().slice(0, 10)) ?? won[0])?.id };
    }, LS);
    const pages = [
      ['today', '/today'],
      ['leads', '/leads'],
      ['lead-view', `/leads/view?id=${lead}`],
      ['calendar', '/calendar'],
      ['settings', '/settings'],
      ['suppliers', '/suppliers'],
      ['finance', '/finance'],
      ['events-links', '/events/links'],
      ...EV_TABS.map((t) => [`events-view#${t}`, `/events/view?id=${ev}#${t}`]),
    ].filter(([n]) => !only || only.some((o) => n.startsWith(o)));
    for (const [n, url] of pages) {
      await p.goto(B + url);
      await p.waitForTimeout(900);
      if (n.startsWith('events-view#')) {
        // החלק המבוקש פתוח ועל המסך
        const t = n.split('#')[1];
        const f = p.locator(`details.fold[data-fold="${t}"]`);
        if (await f.count()) {
          if (!(await f.evaluate((e) => e.open))) await f.locator('> summary').click();
          await f.scrollIntoViewIfNeeded();
          await p.waitForTimeout(400);
        }
      }
      const found = await p.evaluate(audit, vp.width >= 1280);
      check(found.length === 0, `${dev} ${n}${found.length ? '\n    ' + found.join('\n    ') : ''}`);
      if (process.env.SHOT && dev === '1366') {
        const dir = path.resolve(process.env.SHOT);
        fs.mkdirSync(dir, { recursive: true });
        await p.screenshot({ path: path.join(dir, `law-1366-${n.replace(/[^a-z0-9-]/gi, '_')}.png`) });
      }
    }
    check(errs.length === 0, `${dev}: בלי שגיאות בדף${errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''}`);
    await ctx.close();
  }
  await br.close();
  console.log(bad.length ? `\n✗ ${bad.length} נכשלו` : '\n✓ הכל עבר');
  process.exit(bad.length ? 1 : 0);
})();
