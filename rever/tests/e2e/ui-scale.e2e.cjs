// מערכת גדלים (כפתורים / שדות): על כל מסכי הצוות ב-390 וב-1440 —
//   ≤3 גבהים של כפתורים, שדות באותה שורה באותו גובה, בטלפון כל שדה ≥16px (גם בחלונות), ואין פקד קטן מ-24px (מחשב) / 44px מגע (טלפון).
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo on :4555 under /demo/rever> && node tests/e2e/ui-scale.e2e.cjs [--report] [--shots=<dir>]
//   --report: מדפיס את כל החריגות בלי להיכשל. --shots: צילומי מסך של היום / לידים / משימות / כרטיס אירוע / הגדרות / ליד חדש
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const path = require('path');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const REPORT = process.argv.includes('--report');
const SHOTS = (process.argv.find((a) => a.startsWith('--shots=')) || '').slice(8);
const SCREENS = ['/today', '/tasks', '/leads', '/leads/view?id=l3', '/calendar', '/events', '/events/view?id=l3', '/suppliers', '/messages', '/finance', '/balance', '/settings'];
const SHOT = { '/today': 'today', '/leads': 'leads', '/tasks': 'tasks', '/events/view?id=l3': 'event-card', '/settings': 'settings' };

// כפתורים לספירת גבהים: כל מה שנראה ככפתור (לא שורות / כרטיסים לחיצים / תאי יומן / ניווט)
const BTN = '.btn, .gl-btn, .ib, .chip, .fl, .cal-chip, .acc-jump-b, .seg, .switchbtn';
// פקדים לבדיקת גודל: כל מה שאפשר ללחוץ / להקליד, חוץ מקישור בתוך טקסט
const CTL = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [tabindex="0"]';

async function audit(p, dev) {
  return p.evaluate(({ BTN, CTL, phone }) => {
    const vis = (e) => { const b = e.getBoundingClientRect(); const s = getComputedStyle(e); return b.width > 0 && b.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !e.closest('[inert],[aria-hidden=true]'); };
    const name = (e) => (e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 3).join('.') : '') + ' "' + (e.getAttribute('aria-label') || e.textContent || e.value || '').trim().slice(0, 24) + '"');
    const out = { heights: {}, small: [], font: [], rows: [] };
    const nav = (e) => e.closest('.side, .tabbar, .more-sheet, .mobilebar, .skip-link');
    for (const e of document.querySelectorAll(BTN)) {
      if (!vis(e) || nav(e)) continue;
      const h = Math.round(e.getBoundingClientRect().height);
      (out.heights[h] ||= []).push(name(e));
    }
    for (const e of document.querySelectorAll(CTL)) {
      if (!vis(e) || nav(e)) continue;
      if (e.matches('a[href]:not(.btn):not(.gl-btn):not(.ib)') && e.closest('p, li, small, .muted, td, .sub') && !e.matches('[class]')) continue; // קישור בתוך טקסט (חריג ב-WCAG 2.5.8)
      if (e.matches('input[type=checkbox], input[type=radio]') && e.closest('label')) { /* המטרה היא ה-label */ }
      const tgt = e.matches('input[type=checkbox], input[type=radio]') && e.closest('label') ? e.closest('label') : e.matches('.switch input') ? e.closest('.switch') : e;
      const b = tgt.getBoundingClientRect();
      const min = phone ? 44 : 24;
      // מטרה מורחבת (::before / ::after עם inset שלילי) נחשבת
      const ext = ['::before', '::after'].map((ps) => getComputedStyle(tgt, ps)).find((s) => s.content !== 'none' && s.position === 'absolute' && parseFloat(s.top) < 0);
      const eh = ext ? b.height - 2 * parseFloat(ext.top) : b.height;
      const ew = ext ? b.width - 2 * parseFloat(ext.left || ext.top) : b.width;
      if (Math.min(eh, ew) + 0.5 < min) out.small.push(`${name(e)} ${Math.round(b.width)}×${Math.round(b.height)}`);
    }
    if (phone) for (const e of document.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=hidden]), select, textarea')) {
      if (!vis(e)) continue;
      const fs = parseFloat(getComputedStyle(e).fontSize);
      if (fs < 16) out.font.push(`${name(e)} ${fs}px`);
    }
    // שורה אחת: שדות + כפתורים שיושבים זה לצד זה (אותו הורה, אותו מרכז אנכי) באותו גובה
    const seen = new Set();
    for (const e of document.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=hidden]):not([type=file]), select')) {
      if (!vis(e) || nav(e) || e.closest('table')) continue;
      const par = e.parentElement; if (seen.has(par)) continue; seen.add(par);
      const b0 = e.getBoundingClientRect(), mid = b0.top + b0.height / 2;
      const sib = [...par.querySelectorAll(':scope > input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=file]), :scope > select, :scope > .btn, :scope > button.btn, :scope > .gl-btn, :scope > .seg, :scope > .chip, :scope > .fl')].filter((x) => vis(x) && Math.abs(x.getBoundingClientRect().top + x.getBoundingClientRect().height / 2 - mid) < 6);
      const hs = [...new Set(sib.map((x) => Math.round(x.getBoundingClientRect().height)))];
      if (sib.length > 1 && hs.length > 1) out.rows.push(`${name(par)}: ${sib.map((x) => name(x).split(' ')[0] + ' ' + Math.round(x.getBoundingClientRect().height)).join(' | ')}`);
    }
    return out;
  }, { BTN, CTL, phone: dev === '390' });
}

(async () => {
  const br = await chromium.launch();
  const bad = [];
  const check = (c, m, detail) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) { bad.push(m); if (detail?.length) console.log('    ' + detail.slice(0, REPORT ? 200 : 12).join('\n    ')); } };
  for (const [dev, vp] of [['390', { width: 390, height: 844 }], ['1440', { width: 1440, height: 900 }]]) {
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: dev === '390', hasTouch: dev === '390' });
    const p = await ctx.newPage();
    await p.goto(B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    const scan = async (label) => {
      const r = await audit(p, dev);
      const hs = Object.keys(r.heights).map(Number).sort((a, b) => a - b);
      check(hs.length <= 3, `[${dev}] ${label}: גבהי כפתורים ${hs.join('/') || '—'}`, hs.map((h) => `${h}px: ${r.heights[h].slice(0, 4).join(', ')}${r.heights[h].length > 4 ? ` (+${r.heights[h].length - 4})` : ''}`));
      check(!r.rows.length, `[${dev}] ${label}: שדות וכפתורים באותה שורה באותו גובה`, r.rows);
      check(!r.small.length, `[${dev}] ${label}: אין פקד קטן מ-${dev === '390' ? '44' : '24'}px`, r.small);
      if (dev === '390') check(!r.font.length, `[${dev}] ${label}: שדות ≥16px`, r.font);
    };
    for (const s of SCREENS) {
      await p.goto(B + s);
      await p.waitForTimeout(800);
      if (SHOTS && SHOT[s]) await p.screenshot({ path: path.join(SHOTS, `${SHOT[s]}-${dev}.png`) });
      await p.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
      await p.waitForTimeout(250);
      await scan(s);
    }
    // חלונות (portal מחוץ ל-.main): ליד חדש
    await p.goto(B + '/leads');
    await p.waitForTimeout(700);
    const nb = p.locator('button:visible', { hasText: /ליד חדש/ }).first();
    if (await nb.count()) await nb.click();
    else { await p.locator('.fab').click(); await p.waitForTimeout(300); await p.locator('.fab-menu button:visible', { hasText: /ליד/ }).first().click(); }
    await p.waitForTimeout(500);
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `new-lead-${dev}.png`) });
    await scan('חלון ליד חדש');
    if (dev === '1440') {
      const save = await p.locator('.modal .mfoot').first().boundingBox().catch(() => null);
      check(save && save.y + save.height <= 900, '[1440] ליד חדש: כפתור השמירה גלוי בלי לגלול');
    }
    await ctx.close();
  }
  await br.close();
  console.log(bad.length ? `\n✗ ${bad.length} נכשלו` : '\nכל הבדיקות עברו');
  process.exit(bad.length && !REPORT ? 1 : 0);
})();
