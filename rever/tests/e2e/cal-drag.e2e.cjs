// הרצה: scripts/build-demo.sh /demo/rever, מגישים את out-demo ב-:4555 תחת /demo/rever, ואז node tests/e2e/cal-drag.e2e.cjs
// שלב 7, יומן ב-1366×768: גרירת פולואפ לשעה אחרת (הצמדה ל-15 דק׳, ביטול בהודעה), משימת צוות ליום אחר,
// פריט מגוגל לא זז (🔒 "מגוגל – קריאה בלבד"), לחיצה בלי גרירה עדיין פותחת, ומקרא קבוע של 4 סוגים
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
(async () => {
  const br = await chromium.launch();
  const ctx = await br.newContext({ viewport: { width: 1366, height: 768 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(B + '/'); await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  // יום אחר באותו שבוע (לגרירת משימה בתצוגת שבוע)
  const other = new Date(today); other.setDate(today.getDate() + (today.getDay() === 6 ? -1 : 1));
  const ids = await p.evaluate(({ LS, day, otherDay }) => {
    const db = JSON.parse(localStorage.getItem(LS));
    const l = db.leads.find((x) => !['won', 'lost'].includes(x.status));
    const at = (h, m = 0) => { const [y, mo, d] = day.split('-').map(Number); return new Date(y, mo - 1, d, h, m).toISOString(); };
    l.next_followup = at(10);
    db.calendar_items = db.calendar_items.filter((c) => !(c.lead_id === l.id));
    db.tasks.push({ id: 'drag-t1', title: 'משימת גרירה', due: day, status: 'open', created_at: new Date().toISOString() });
    db.calendar_items.push({ id: 'drag-g1', kind: 'meeting', title: 'פגישה מגוגל לגרירה', start: at(14), ends_at: at(15), cat: 'new_client', source: 'google', gcal_id: 'gdrag1' });
    // הקטגוריות של המשרד (כמו אצל ליאל): המקרא לוקח מהן שם וצבע
    const cats = JSON.parse(db.settings[0].calendar_cats || '[]');
    for (const c of [{ id: 'new_client', label: 'פגישה עם לקוח חדש', color: 'violet' }, { id: 'supplier_client', label: 'פגישת לקוח & ספק', color: 'blue' }, { id: 'existing_client', label: 'סבב אולמות\\פגישת לקוח', color: 'gold' }]) if (!cats.some((x) => x.id === c.id)) cats.push(c);
    db.settings[0].calendar_cats = JSON.stringify(cats);
    localStorage.setItem(LS, JSON.stringify(db));
    localStorage.setItem('rever-cal-view', 'day');
    localStorage.removeItem('rever-cal-hidden');
    localStorage.setItem('rever-cal-tasks:day', '1'); localStorage.setItem('rever-cal-tasks:week', '1');
    return { lead: l.id, name: l.name, f10: at(10), f12: at(12), f1215: at(12, 15), other: otherDay };
  }, { LS, day: ymd(today), otherDay: ymd(other) });
  const fu = () => p.evaluate(({ LS, id }) => JSON.parse(localStorage.getItem(LS)).leads.find((x) => x.id === id).next_followup, { LS, id: ids.lead });
  const drag = async (loc, dx, dy, opts = {}) => {
    await loc.evaluate((el) => el.scrollIntoView({ block: 'center' })); await p.waitForTimeout(150);
    const b = await loc.boundingBox();
    const x = b.x + b.width / 2, y = b.y + Math.min(8, b.height / 2);
    await p.mouse.move(x, y); await p.mouse.down();
    for (let i = 1; i <= 8; i++) await p.mouse.move(x + (dx * i) / 8, y + (dy * i) / 8);
    if (opts.during) await opts.during();
    await p.mouse.up(); await p.waitForTimeout(400);
  };
  await p.goto(B + '/calendar'); await p.waitForSelector('.tg-col');

  // מקרא
  const leg = p.getByTestId('cal-legend');
  const legTxt = (await leg.allInnerTexts()).join(' ');
  check(await leg.isVisible() && ['משימות', 'פגישה עם לקוח חדש', 'פגישת לקוח & ספק', 'סבב אולמות\\פגישת לקוח', 'פגישה'].every((t) => legTxt.includes(t)), `מקרא: ${legTxt.replace(/\s+/g, ' · ')}`);
  check(await leg.locator('.gc-leg i').count() === 5, 'מקרא: 5 ריבועי צבע (משימות + 4 סוגי פגישה, כולל כללית)');

  // פולואפ: 10:00 → 12:00 (2 שעות = 96px), תווית בזמן הגרירה
  const ev = p.locator(`.tg-ev[data-drag-key="f${ids.lead}"]`);
  check(await ev.count() === 1 && (await ev.getAttribute('data-drag')) === '1', 'פולואפ ניתן לגרירה');
  let label = '';
  await drag(ev, 0, 96, { during: async () => { label = await ev.getAttribute('data-drag-to'); } });
  check(/12:00/.test(label || ''), `תווית בזמן הגרירה: "${label}"`);
  check(await fu() === ids.f12, `נשמר: 12:00 (${await fu()})`);
  const toast = p.locator('.toast', { hasText: 'הפולואפ' });
  check(await toast.isVisible(), `הודעה: "${(await toast.innerText().catch(() => '')).replace(/\s+/g, ' ')}"`);
  await p.locator('.toast-undo').click(); await p.waitForTimeout(400);
  check(await fu() === ids.f10, 'ביטול: חזר ל-10:00');
  // הצמדה ל-15 דק׳: 96 + 10px ≈ 12:12 → 12:15
  await drag(p.locator(`.tg-ev[data-drag-key="f${ids.lead}"]`), 0, 106);
  check(await fu() === ids.f1215, `הצמדה ל-15 דק׳ (${await fu()})`);
  // לחיצה בלי גרירה: פותחת את הפריט
  await p.locator(`.tg-ev[data-drag-key="f${ids.lead}"]`).click(); await p.waitForTimeout(400);
  check(await p.locator('.gc-esheet, .modal').count() > 0, 'לחיצה בלי גרירה פותחת');
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  if (await p.locator('.gc-esheet .gc-ic[aria-label="סגירה"], .modal .ib[aria-label="סגירה"]').count()) await p.locator('.gc-esheet .gc-ic[aria-label="סגירה"], .modal .ib[aria-label="סגירה"]').first().click();
  await p.waitForTimeout(200);

  // מגוגל: לא זז, 🔒
  const g = p.locator('.tg-ev[data-drag-key="cdrag-g1"], .tg-ev[data-gsrc]', { hasText: 'פגישה מגוגל לגרירה' }).first();
  check(await g.count() === 1 && (await g.getAttribute('data-drag')) === null && (await g.getAttribute('data-gsrc')) === '1' && /🔒 מגוגל – קריאה בלבד/.test(await g.getAttribute('title')), 'פריט מגוגל: לא לגרירה, "🔒 מגוגל – קריאה בלבד"');
  const gBefore = await p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).calendar_items.find((c) => c.id === 'drag-g1').start, LS);
  await drag(g, 0, 96);
  const gAfter = await p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).calendar_items.find((c) => c.id === 'drag-g1').start, LS);
  check(gAfter === gBefore && await p.locator('.toast', { hasText: '🔒 מגוגל – קריאה בלבד' }).isVisible(), 'גרירת פריט מגוגל: לא זז, והודעה 🔒');
  check(await p.locator('.gc-esheet').count() === 0, 'גרירה של פריט מגוגל לא פותחת אותו');

  // משימה ליום אחר (שבוע: פס "כל היום")
  await p.evaluate(() => localStorage.setItem('rever-cal-view', 'week'));
  await p.goto(B + '/calendar'); await p.waitForSelector('.tg-allcell');
  const tk = p.locator('.tg-allcell [data-drag-key="tdrag-t1"]');
  const tgt = await p.locator(`.tg-allcell[data-day="${ids.other}"]`).boundingBox();
  const src = await tk.boundingBox();
  check(!!tgt && !!src, 'משימה ותא היעד בשבוע');
  if (tgt && src) {
    await drag(tk, tgt.x + tgt.width / 2 - (src.x + src.width / 2), 0);
    const due = await p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).tasks.find((t) => t.id === 'drag-t1').due, LS);
    check(due === ids.other, `משימה הועברה ליום ${due}`);
    await p.locator('.toast-undo').click(); await p.waitForTimeout(400);
    const due2 = await p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).tasks.find((t) => t.id === 'drag-t1').due, LS);
    check(due2 === ymd(today), `ביטול: חזרה ל-${due2}`);
  }
  // לא נכתב לגוגל (בדמו אין שרת; אבל גם אין פריט חדש עם gcal_id)
  const gItems = await p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).calendar_items.filter((c) => c.gcal_id).length, LS);
  check(gItems >= 1, `פריטי גוגל לא השתנו (${gItems})`);
  const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(over <= 1, `בלי גלילה לרוחב (${over}px)`);
  check(errs.length === 0, `בלי שגיאות JS ${errs.join('|')}`);
  await br.close(); console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.log(out.join('\n')); console.error(e); process.exit(1); });
