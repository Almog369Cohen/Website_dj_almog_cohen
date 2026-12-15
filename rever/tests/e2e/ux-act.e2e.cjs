// UX גל 1 (בטיחות ואינטראקציה), מועצת 3 מכשירים (טלפון / אייפד / מחשב):
// מחיקת שורת כסף עם "ביטול" (השורה והסכום חוזרים) · שינוי סטטוס בטבלת הלידים עם טוסט + ביטול · בלי פוקוס לשדה במגע ·
// לוח משימות "לפי שלב" בלי עמודה חתוכה (1180 / 820) · "העבר ל" בלי גרירה · גיליון יומן עם פעולות · שורות לינקים נמוכות ·
// "סידור" בקישור ללקוח · ＋ צף יורד בגלילה. נתונים סינתטיים (דמו בלבד).
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo under /demo/rever> && E2E_BASE=http://localhost:4555/demo/rever node tests/e2e/ux-act.e2e.cjs
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';

const bad = [];
const check = (c, m, extra) => (console.log((c ? '✓ ' : '✗ ') + m + (c || !extra ? '' : ' · ' + extra)), c || bad.push(m));
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

async function open(br, vp, touch) {
  const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: !!touch, hasTouch: !!touch });
  await ctx.addInitScript(() => {
    try { localStorage.setItem('rever-onboarding-off', '1'); } catch {}
  });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('dialog', (d) => d.accept());
  await p.goto(B + '/');
  await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForSelector('.main');
  await p.waitForLoadState('load');
  await p.waitForTimeout(900);
  return { ctx, p, errs };
}
const db = (p) => p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)), LS);
const noHScroll = (p) => p.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth <= 1);

(async () => {
  const br = await chromium.launch();

  // ── 1. כסף: 🗑 = "נמחקה שורה · ביטול", הביטול מחזיר את השורה בדיוק ואת הסכום ──
  {
    const { ctx, p, errs } = await open(br, { width: 1366, height: 768 });
    await p.goto(B + '/events/view?id=l3#payments');
    await p.waitForSelector('details.fold[data-fold="payments"][open] .money-tbl tr.mrow');
    const total = () => p.locator('.money3 > div').first().locator('b').innerText();
    const rows = () => p.locator('.money-tbl tr.mrow').count();
    const items0 = JSON.parse((await db(p)).leads.find((l) => l.id === 'l3').money_items);
    const t0 = await total(), n0 = await rows();
    const victim = items0[1] || items0[0];
    await p.getByRole('button', { name: `הסרת ${victim.service}` }).first().click();
    await p.waitForTimeout(300);
    const toast = await p.locator('.toast').innerText().catch(() => '');
    check(/נמחקה שורה/.test(toast) && /ביטול/.test(toast), `כסף: טוסט "נמחקה שורה · ביטול" (${toast.replace(/\s+/g, ' ')})`);
    check((await rows()) === n0 - 1 && (await total()) !== t0, `כסף: השורה ירדה (${n0}→${await rows()}) והסכום השתנה (${t0}→${await total()})`);
    await p.locator('.toast-undo').click();
    await p.waitForTimeout(400);
    const items1 = JSON.parse((await db(p)).leads.find((l) => l.id === 'l3').money_items);
    check((await rows()) === n0 && (await total()) === t0, `כסף: "ביטול" מחזיר שורה וסכום (${await total()})`);
    check(JSON.stringify(items1) === JSON.stringify(items0), 'כסף: השורה חזרה בדיוק (אותו מקום, אותם שדות)');
    // הטוסט נשאר ~8 שניות
    await p.getByRole('button', { name: `הסרת ${victim.service}` }).first().click();
    await p.waitForTimeout(6000);
    check(await p.locator('.toast-undo').isVisible(), 'כסף: "ביטול" עדיין זמין אחרי 6 שניות');
    await p.locator('.toast-undo').click();
    await p.waitForTimeout(300);
    // לו"ז: גם מחיקת שורה עם ביטול
    await p.goto(B + '/events/view?id=l3#timeline');
    await p.waitForSelector('details.fold[data-fold="timeline"][open] .tl-row');
    const tl0 = (await db(p)).event_plans.find((x) => x.id === 'l3').timeline;
    await p.locator('.tl-row').first().getByRole('button', { name: /^הסרת השורה/ }).click();
    await p.waitForTimeout(300);
    check(/נמחקה שורה/.test(await p.locator('.toast').innerText()), 'לו״ז: מחיקה עם טוסט ביטול');
    await p.locator('.toast-undo').click();
    await p.waitForTimeout(400);
    check((await db(p)).event_plans.find((x) => x.id === 'l3').timeline === tl0, 'לו״ז: "ביטול" מחזיר את השורה בדיוק');
    check(!errs.length, 'כסף/לו״ז: בלי שגיאות', errs.join(' | '));
    await ctx.close();
  }

  // ── 2. לידים: שינוי סטטוס בטבלה = טוסט "הסטטוס עודכן ל-X · ביטול"; ⭐ אוטומטי מוסבר ──
  {
    const { ctx, p, errs } = await open(br, { width: 1366, height: 768 });
    await p.goto(B + '/leads');
    await p.waitForSelector('select[aria-label="מצב טיפול"]');
    const sel = p.locator('select[aria-label="מצב טיפול"]').first();
    const opts = await sel.locator('option').evaluateAll((os) => os.map((o) => o.value));
    const before = Object.fromEntries((await db(p)).leads.map((l) => [l.id, l.handling_status ?? '']));
    const cur = await sel.inputValue();
    const plain = opts.find((v) => v && v !== cur && !/פולו|זמין|נסגר|רלוונטי/.test(v));
    await sel.selectOption(plain);
    await p.waitForTimeout(400);
    const t1 = await p.locator('.toast').innerText().catch(() => '');
    check(t1.includes(`הסטטוס עודכן ל-${plain}`) && /ביטול/.test(t1), `לידים: טוסט "${t1.replace(/\s+/g, ' ')}"`);
    const changed = (await db(p)).leads.find((l) => (l.handling_status ?? '') !== before[l.id]);
    await p.locator('.toast-undo').click();
    await p.waitForTimeout(400);
    const back = (await db(p)).leads.find((l) => l.id === changed?.id);
    check(!!changed && (back.handling_status ?? '') === before[changed.id], `לידים: "ביטול" מחזיר את הסטטוס (${before[changed?.id] || 'ריק'})`);
    const fu = opts.find((v) => /פולו ?אפ/.test(v));
    if (fu && cur !== fu) {
      await sel.selectOption(fu);
      await p.waitForTimeout(400);
      const t2 = await p.locator('.toast').innerText();
      check(/⭐/.test(t2) && /חשוב/.test(t2), `לידים: פולואפ = הטוסט מסביר את ה-⭐ (${t2.replace(/\s+/g, ' ')})`);
      await p.locator('.toast-undo').click();
    }
    check(!errs.length, 'לידים: בלי שגיאות', errs.join(' | '));
    await ctx.close();
  }

  // ── 3. מגע: חלון נפתח בלי פוקוס לשדה (המקלדת לא קופצת) ──
  {
    const { ctx, p, errs } = await open(br, { width: 390, height: 844 }, true);
    check(await p.evaluate(() => matchMedia('(pointer:coarse)').matches), 'מגע: pointer:coarse');
    await p.goto(B + '/today');
    await p.waitForSelector('.fab');
    await p.locator('.fab').click();
    await p.locator('.fab-item', { hasText: 'ליד' }).click();
    await p.waitForSelector('[role=dialog]');
    await p.waitForTimeout(300);
    const a = await p.evaluate(() => ({ tag: document.activeElement?.tagName, text: document.activeElement?.textContent?.slice(0, 30) }));
    check(!['INPUT', 'TEXTAREA', 'SELECT'].includes(a.tag), `מגע: אחרי פתיחת "ליד חדש" הפוקוס על ${a.tag} (${a.text}), לא על שדה`);
    await p.keyboard.press('Escape');
    // ＋ צף: יורד בגלילה למטה, חוזר בגלילה למעלה
    await p.goto(B + '/today');
    await p.waitForSelector('.fab');
    await p.waitForTimeout(800);
    await p.evaluate(() => window.scrollTo(0, 0));
    await p.waitForTimeout(150);
    await p.evaluate(() => window.scrollBy(0, 500));
    await p.waitForTimeout(400);
    const away = await p.locator('.fab').getAttribute('class');
    await p.evaluate(() => window.scrollBy(0, -200));
    await p.waitForTimeout(400);
    const back = await p.locator('.fab').getAttribute('class');
    check(/fab-away/.test(away) && !/fab-away/.test(back), `＋ צף: יורד בגלילה למטה (${away}) וחוזר למעלה (${back})`);
    check(!errs.length, 'מגע: בלי שגיאות', errs.join(' | '));
    await ctx.close();
  }

  // ── 4. לוח משימות "לפי שלב": בלי עמודה חתוכה ב-1180 / 820, ו"העבר ל" בלי גרירה ──
  for (const w of [1180, 820]) {
    const { ctx, p, errs } = await open(br, { width: w, height: 800 }, w === 820);
    await p.evaluate((LS) => {
      const d = JSON.parse(localStorage.getItem(LS));
      d.tasks = d.tasks.filter((t) => !t.id.startsWith('ux-'));
      d.tasks.push({ id: 'ux-1', title: 'משימת בדיקה להעברה', status: 'open', assignee: 'm-gal', created_at: new Date().toISOString() });
      localStorage.setItem(LS, JSON.stringify(d));
    }, LS);
    await p.goto(B + '/tasks');
    await p.waitForSelector('.tb-views');
    await p.locator('.tb-views button', { hasText: 'לפי שלב' }).click();
    await p.waitForSelector('.tb-cols.kanban .tb-col');
    await p.waitForTimeout(300);
    const r = await p.locator('.tb-cols.kanban').evaluate((box) => {
      const b = box.getBoundingClientRect();
      const cols = [...box.querySelectorAll('.tb-col')].map((c) => c.getBoundingClientRect());
      return { sw: box.scrollWidth, cw: box.clientWidth, cut: cols.filter((c) => c.left < b.left - 1 ? c.right > b.left + 1 : c.right > b.right + 1 && c.left < b.right - 1).length, inside: cols.filter((c) => c.left >= b.left - 1 && c.right <= b.right + 1).length, n: cols.length, snap: getComputedStyle(box).scrollSnapType };
    });
    if (w === 1180) check(r.inside === 4 && r.sw <= r.cw + 1, `[${w}] "לפי שלב": 4 עמודות בתוך הרוחב (${r.inside}/4, ${r.sw}/${r.cw})`);
    else check(r.cut === 0 && r.inside >= 2 && /mandatory/.test(r.snap), `[${w}] "לפי שלב": בלי עמודה חתוכה (${r.inside} מלאות, ${r.cut} חתוכות, ${r.snap})`);
    check(await noHScroll(p), `[${w}] בלי גלילה הצידה בדף`);
    const hit = await p.locator('.tb-card .tb-handle').first().evaluate((h) => { const s = getComputedStyle(h, '::after'); return [parseFloat(s.width), parseFloat(s.height)]; });
    check(hit[0] >= 44 && hit[1] >= 44, `[${w}] ידית ⠿: אזור מגע ${hit.join('×')}`);
    // "⋯" → העבר ל: בטיפול (עכבר / מגע)
    const card = p.locator('.tb-card[data-task="ux-1"]');
    await card.scrollIntoViewIfNeeded();
    await card.locator('.tb-mv-b').click();
    await p.locator('.tb-mv-menu [role=menuitem]', { hasText: 'בטיפול' }).click();
    await p.waitForTimeout(400);
    const t = (await db(p)).tasks.find((x) => x.id === 'ux-1');
    check(t.stage === 'doing' && t.status === 'open', `[${w}] "העבר ל: בטיפול" בלי גרירה (stage=${t.stage})`);
    // מקלדת: ⋯ → Enter → חץ למטה → Enter
    await p.locator('.tb-card[data-task="ux-1"] .tb-mv-b').focus();
    await p.keyboard.press('Enter');
    await p.waitForSelector('.tb-mv-menu [role=menuitem]');
    await p.waitForTimeout(100);
    const items = await p.locator('.tb-mv-menu [role=menuitem]').allInnerTexts();
    const target = items.findIndex((x) => x.includes('הושלם'));
    for (let i = 0; i < target; i++) await p.keyboard.press('ArrowDown');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(400);
    check((await db(p)).tasks.find((x) => x.id === 'ux-1').status === 'done', `[${w}] מקלדת: "העבר ל: הושלם" (${items.map((x) => x.trim()).join(' / ')})`);
    check(!errs.length, `[${w}] משימות: בלי שגיאות`, errs.join(' | '));
    await ctx.close();
  }

  // ── 5. יומן: גיליון חלקי בטלפון עם 📞 / 💬 / פתיחת הכרטיס; במחשב חלון ליד הפריט ──
  for (const [dev, vp] of [['390', { width: 390, height: 844 }], ['1366', { width: 1366, height: 768 }]]) {
    const phone = dev === '390';
    const { ctx, p, errs } = await open(br, vp, phone);
    const D = ymd(new Date());
    await p.evaluate(({ LS, D }) => {
      const d = JSON.parse(localStorage.getItem(LS));
      const at = (hm) => new Date(`${D}T${hm}:00`).toISOString();
      d.calendar_items = d.calendar_items.filter((x) => x.id !== 'ux_m');
      d.calendar_items.push({ id: 'ux_m', kind: 'meeting', title: 'פגישת UX עם זוג', start: at('13:00'), ends_at: at('14:00'), cat: 'meeting', location: 'המשרד', lead_id: 'l3' });
      localStorage.setItem(LS, JSON.stringify(d));
      localStorage.setItem('rever-cal-view', 'list');
    }, { LS, D });
    await p.goto(B + '/calendar');
    await p.waitForSelector('.cal-aday');
    const card = p.locator('.sch-card', { hasText: 'פגישת UX עם זוג' }).first();
    await card.scrollIntoViewIfNeeded();
    const cr = await card.boundingBox();
    await card.click();
    await p.waitForSelector('.gc-esheet');
    await p.waitForTimeout(300);
    const sh = await p.locator('.gc-esheet').boundingBox();
    const acts = p.locator('[data-testid=sheet-acts]');
    check((await acts.getByTestId('sheet-call').count()) === 1 && (await acts.getByTestId('sheet-wa').count()) === 1 && (await acts.getByTestId('sheet-card').getAttribute('href'))?.includes('id=l3'), `[${dev}] יומן: שורת פעולות 📞 / 💬 / פתיחת הכרטיס`);
    if (phone) {
      check(sh.height <= vp.height * 0.6 && sh.height >= 200 && Math.abs(sh.y + sh.height - vp.height) <= 2, `[${dev}] יומן: גיליון מלמטה בגובה חלקי (${Math.round(sh.height)}px מתוך ${vp.height})`);
      check(await acts.isVisible() && (await acts.boundingBox()).y + 20 <= vp.height, `[${dev}] יומן: הפעולות גלויות בלי גלילה`);
      await p.locator('.gc-grab').click();
      await p.waitForTimeout(250);
      check((await p.locator('.gc-esheet').boundingBox()).height > vp.height * 0.8, `[${dev}] יומן: הידית מגדילה למסך מלא`);
      const me = await p.locator('.gc-me').evaluate((e) => getComputedStyle(e).backgroundColor).catch(() => '');
      const fab = await p.locator('.gc-fab').evaluate((e) => getComputedStyle(e).backgroundImage).catch(() => '');
      check(!/123, 92, 214/.test(me) && /gradient/.test(fab), `[${dev}] יומן: אווטר ו-＋ בזהב (${me} · ${fab.slice(0, 40)})`);
    } else {
      const near = Math.abs(sh.y - cr.y) < 200 && (sh.x + sh.width <= cr.x + 2 || sh.x >= cr.x + cr.width - 2 || Math.abs(sh.x + sh.width / 2 - (cr.x + cr.width / 2)) < 60);
      check((await p.locator('.gc-esheet.pop').count()) === 1 && near && sh.width <= 420, `[${dev}] יומן: חלון קטן ליד הפריט (${Math.round(sh.x)},${Math.round(sh.y)} מול ${Math.round(cr.x)},${Math.round(cr.y)})`);
    }
    await p.keyboard.press('Escape');
    check(!errs.length, `[${dev}] יומן: בלי שגיאות`, errs.join(' | '));
    await ctx.close();
  }

  // ── 6. לינקים לזוגות: שורה נמוכה, "העתקה" ראשית + "⋯" (וואטסאפ / פתיחת הכרטיס) ──
  for (const [dev, vp] of [['1366', { width: 1366, height: 768 }], ['390', { width: 390, height: 844 }]]) {
    const phone = dev === '390';
    const { ctx, p, errs } = await open(br, vp, phone);
    // l3: דף פעיל עם קישור, קוד וחלק אחד מוצג (כדי ש"העתקה" זמינה)
    await p.evaluate((LS) => {
      const d = JSON.parse(localStorage.getItem(LS));
      const pl = d.event_plans.find((x) => x.id === 'l3');
      pl.portal_enabled = true;
      pl.portal_token = pl.portal_token || 'demo-shiran-omer-xxxxxxxxxxxxxxx';
      pl.portal_code = pl.portal_code || '123456';
      pl.portal_sections = JSON.stringify({ ...JSON.parse(pl.portal_sections || '{}'), timeline: true });
      localStorage.setItem(LS, JSON.stringify(d));
    }, LS);
    await p.goto(B + '/events/links');
    await p.waitForSelector('[data-testid=cl-row]');
    const hs = await p.locator('[data-testid=cl-row]').evaluateAll((rs) => rs.map((r) => Math.round(r.getBoundingClientRect().height)));
    check(Math.max(...hs) <= (phone ? 260 : 110), `[${dev}] לינקים: גובה שורה ${hs.join('/')}px`);
    const row = p.locator('[data-testid=cl-row][data-id=l3]');
    const copy = row.getByTestId('cl-copy');
    const st = await copy.evaluate((b) => ({ bg: getComputedStyle(b).backgroundColor, c: getComputedStyle(b).color, op: getComputedStyle(b).opacity, dis: b.disabled }));
    check(!st.dis && st.op === '1' && st.bg !== st.c, `[${dev}] "העתקה" לא נראית מושבתת (${st.bg} / ${st.c})`);
    await row.getByTestId('cl-more').click();
    check((await p.locator('.rowm-menu [data-testid=cl-wa]').getAttribute('href'))?.includes('wa.me') && (await p.locator('.rowm-menu [data-testid=cl-open]').isVisible()), `[${dev}] "⋯": וואטסאפ ופתיחת הכרטיס`);
    await p.keyboard.press('Escape');
    check(await noHScroll(p), `[${dev}] לינקים: בלי גלילה הצידה`);
    check(!errs.length, `[${dev}] לינקים: בלי שגיאות`, errs.join(' | '));
    await ctx.close();
  }

  // ── 7. קישור ללקוח בטלפון: "סידור" נפרד, כותרת מלאה, תצוגה מקדימה מקופלת ──
  {
    const { ctx, p, errs } = await open(br, { width: 390, height: 844 }, true);
    await p.goto(B + '/events/view?id=l3#portal');
    await p.waitForSelector('[data-board=client-control] [data-sec]');
    await p.waitForTimeout(400);
    check((await p.locator('.phone-wrap iframe').count()) === 0 && (await p.getByTestId('pv-toggle').isVisible()), 'קישור ללקוח: התצוגה המקדימה מקופלת ("הצג תצוגה מקדימה")');
    const moveVis = () => p.locator('[data-board=client-control] .bsec-move').first().isVisible();
    const tw = await p.locator('[data-board=client-control] [data-sec=timeline] .bsec-tog').evaluate((b) => Math.round(b.getBoundingClientRect().width));
    const tt = await p.locator('[data-board=client-control] [data-sec=timeline] .fold-t').evaluate((t) => t.scrollWidth <= t.clientWidth + 1);
    check(!(await moveVis()) && tw >= 150 && tt, `קישור ללקוח: בלי ↑↓ בשורה, הכותרת מלאה (${tw}px)`);
    await p.getByTestId('board-arrange').click();
    await p.waitForTimeout(200);
    check(await moveVis(), 'קישור ללקוח: "סידור" מציג את ↑↓ / גרירה');
    await p.getByTestId('board-arrange').click();
    await p.getByTestId('pv-toggle').click();
    await p.waitForTimeout(300);
    check((await p.locator('.phone-wrap .phone').count()) === 1, 'קישור ללקוח: "הצג תצוגה מקדימה" פותח');
    check(await noHScroll(p), 'קישור ללקוח: בלי גלילה הצידה');
    check(!errs.length, 'קישור ללקוח: בלי שגיאות', errs.join(' | '));
    await ctx.close();
  }

  await br.close();
  console.log(bad.length ? `\n✗ ${bad.length} נכשלו` : '\n✓ הכל עבר');
  process.exit(bad.length ? 1 : 0);
})().catch((e) => (console.error(e), process.exit(1)));
