// UX דף הזוג (15.12): מכשיר משותף, טעינה איטית, "שכחתי קוד", ניגודיות (axe) ו-200% טקסט בלי שבירת מילים.
// הרצה: scripts/build-demo.sh /demo/rever && <serve out-demo under /demo/rever> && E2E_BASE=http://localhost:4555/demo/rever node tests/e2e/couple-portal-ux.e2e.cjs
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const AXE = require.resolve('axe-core/axe.min.js');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const LINK = B + '/e?k=demo-shiran-omer-xxxxxxxxxxxxxxx';
const CODE = '482913';
const out = [];
const check = (c, m, extra) => out.push((c ? '✓ ' : '✗ ') + m + (c || extra === undefined ? '' : ' ' + JSON.stringify(extra).slice(0, 600)));

/** מסמנים את כל החלקים לזוג באירוע l3 (כמו שהצוות מדליק), עם גאנט, תוכנית תשלומים ומפיק בתפקיד פנימי ("בעלים") */
async function staffSetup(p) {
  await p.goto(B + '/');
  await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); // מסך הפתיחה לעובד חדש (Onboarding) נבדק ב-onboarding.e2e
  await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);
  await p.evaluate((LS) => {
    const db = JSON.parse(localStorage.getItem(LS));
    const plan = db.event_plans.find((x) => x.id === 'l3');
    const lead = db.leads.find((x) => x.id === 'l3');
    plan.portal_sections = JSON.stringify({ status: true, tasks: true, guests: true, timeline: true, payments: true, payment_plan: true, suppliers: true, details: true, producer: true, producer_phone: true });
    plan.gantt = JSON.stringify({ items: [
      { title: 'לבחור שיר כניסה לחופה', status: 'todo', due: '2027-01-20', couple: true },
      { title: 'אישורי הגעה', status: 'doing', couple: true, dueText: 'שבוע לפני' },
      { title: 'פגישת היכרות', status: 'done', due: '2026-10-01', couple: true },
      { title: 'פנימי-צוות-בלבד', status: 'todo', due: '2027-01-01' },
    ] });
    plan.portal_fails = 0; plan.portal_locked_until = '';
    lead.assigned_to = 'm-gal';
    localStorage.setItem(LS, JSON.stringify(db));
  }, LS);
}
async function login(p, code, shared) {
  await p.goto(LINK);
  await p.locator('input[autocomplete="one-time-code"]').waitFor();
  if (shared) await p.getByTestId('login-shared').check();
  await p.locator('input[autocomplete="one-time-code"]').fill(code);
  await p.locator('.p-btn').click();
  await p.waitForTimeout(900);
}
async function axe(p, tag) {
  await p.addScriptTag({ path: AXE });
  const r = await p.evaluate(async () => {
    const res = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }, resultTypes: ['violations'] });
    return res.violations.map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, at: v.nodes.slice(0, 3).map((n) => n.target.join(' ')) }));
  });
  const bad = r.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  check(!bad.length, `${tag} axe: אפס הפרות critical/serious`, bad);
  check(!r.some((v) => v.id === 'color-contrast'), `${tag} axe: ניגודיות צבע (color-contrast) עוברת`, r.filter((v) => v.id === 'color-contrast'));
}
/** מילה (3+ תווים) שנשברה בין שורות = "אות-אות". מחזיר את המילים השבורות */
const brokenWords = (p) => p.evaluate(() => {
  const bad = [];
  const root = document.querySelector('.portal') || document.body;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = w.nextNode())) {
    const el = n.parentElement;
    if (!el || el.closest('script,style,input,textarea,[aria-hidden="true"]')) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const re = /[^\s\-–·,.:/]{3,}/g;
    let m;
    while ((m = re.exec(n.data))) {
      const r = document.createRange();
      r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
      const tops = new Set([...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top / 4)));
      if (tops.size > 1) bad.push(m[0]);
    }
  }
  return [...new Set(bad)];
});
const hScroll = (p) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

(async () => {
  const br = await chromium.launch();

  /* ── 1. מכשיר משותף (טאבלט של ההורים) ── */
  {
    const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    await staffSetup(p);
    await login(p, CODE, true);
    check(await p.getByTestId('couple-gantt').isVisible(), '1. מכשיר משותף: נכנסו עם "לא לזכור אותי"');
    const st = await p.evaluate(() => ({ local: Object.keys(localStorage).filter((k) => k.startsWith('rever-client-')), session: Object.keys(sessionStorage).filter((k) => k.startsWith('rever-client-session:')) }));
    check(st.local.length === 0 && st.session.length === 1, '1. מכשיר משותף: הכניסה רק ב-sessionStorage, כלום ב-localStorage', st);
    // הלשונית הבאה (או אחרי סגירת הדפדפן): צריך שוב קוד
    const p2 = await ctx.newPage();
    await p2.goto(LINK); await p2.waitForTimeout(800);
    check(await p2.locator('input[autocomplete="one-time-code"]').isVisible() && !(await p2.getByTestId('couple-gantt').count()), '1. מכשיר משותף: לשונית חדשה = מסך הקוד, בלי נתונים');
    await p2.close();
    // יציאה למעלה, 44px ונראית
    const out1 = p.getByTestId('portal-logout');
    const box = await out1.boundingBox();
    check(!!box && box.height >= 44 && box.width >= 44 && box.y < 200 && (await out1.isVisible()), '1. "יציאה" למעלה (brandline), לפחות 44px ונראית', box);
    check(await p.locator('.brandline [data-testid="portal-logout"]').count() === 1 && !(await p.locator('footer [data-testid="portal-logout"]').count()), '1. "יציאה" בשורת המותג, לא בתחתית');
    // מתגים / שפה: מפיק בכרטיס הכהה, "המשרד" כשורה משנית, בלי "בעלים", בלי "המפיק/ה"
    const body = await p.locator('.portal').innerText();
    check(body.includes('מי שמפיק את האירוע שלכם') && !body.includes('המפיק/ה') && !body.includes('בעלים'), '1. ניסוח: "מי שמפיק את האירוע שלכם", בלי "המפיק/ה" ובלי תפקיד פנימי ("בעלים")');
    const contact = await p.getByTestId('client-contact').innerText();
    check(contact.includes('גל') && (await p.getByTestId('client-office').count()) === 1 && /המשרד:\s*050/.test(contact), '1. כרטיס "מי איתכם": המפיק עם כפתורים, העסק כשורה משנית "המשרד: 050…"', contact);
    check(!body.includes('פנימי-צוות-בלבד'), '1. שורת גאנט של הצוות לא מוצגת');
    const wa = await p.getByTestId('couple-gantt-wa').evaluateAll((a) => a.map((x) => decodeURIComponent(x.getAttribute('href'))));
    check(wa.length === 2 && wa.every((h) => /^https:\/\/wa\.me\/\d+\?text=סיימנו את: /.test(h)) && wa.some((h) => h.includes('לבחור שיר כניסה לחופה')), '1. וואטסאפ קטן לכל משימה פתוחה: "סיימנו את: {כותרת}" (לא למשימה שהושלמה)', wa);
    check((await p.getByTestId('couple-gantt-src').innerText()).includes('סיימתם משימה? כתבו לנו'), '1. משימות: "אנחנו מעדכנים את הסטטוס. סיימתם משימה? כתבו לנו"');
    check(/כולל מע״מ/.test(body), '1. תשלומים: "כולל מע״מ" מתחת לסה"כ');
    check(await p.locator('main').count() === 1 && await p.locator('footer.foot').count() === 1 && await p.locator('.count[role="group"]').count() <= 1, '1. נקודות ציון: <main>, <footer>, ספירה לאחור role=group');
    // סדר בטלפון: המוזמנים אחרי הלו"ז
    const order = await p.evaluate(() => { const g = document.getElementById('guests'), t = document.getElementById('timeline'); return !!g && !!t && !!(t.compareDocumentPosition(g) & Node.DOCUMENT_POSITION_FOLLOWING); });
    check(order, '1. בטלפון: רשימת המוזמנים אחרי הלו"ז');
    const navs = await p.locator('.navbtns a').evaluateAll((a) => a.map((x) => x.getBoundingClientRect().height));
    check(navs.length > 0 && navs.every((h) => h >= 44), '1. Waze / Maps: לפחות 44px', navs);
    await axe(p, '[390 מחובר]');

    // עכשיו הכניסה "זוכרת" (בלי הסימון), ואז /e בלי הקישור: אין שום נתון
    await p.getByTestId('portal-logout').click(); await p.waitForTimeout(800);
    await login(p, CODE, false);
    check(await p.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('rever-client-session:'))), '1. בלי הסימון: נשמר במכשיר (30 יום)');
    await p.evaluate(() => localStorage.setItem('rever-client-last', 'demo-shiran-omer-xxxxxxxxxxxxxxx')); // שארית מהגרסה הישנה
    const p3 = await ctx.newPage();
    await p3.goto(B + '/e'); await p3.waitForTimeout(1000);
    const bare = await p3.locator('.portal').innerText();
    check(await p3.getByTestId('portal-nolink').isVisible() && !/שירן|עומר|05\d-?\d{7}|050-0000|₪/.test(bare) && !(await p3.locator('input').count()), '2. /e בלי ?k= (גם אחרי כניסה במכשיר): מסך "פתחו את הקישור האישי", אפס נתונים, בלי עריכה', bare.slice(0, 200));
    await p3.close();
    await ctx.close();
  }

  /* ── 2. 3G איטי: יש מסך טעינה (גם ב-HTML הסטטי), לא דף לבן ── */
  {
    const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, locale: 'he-IL' });
    const p = await ctx.newPage();
    const cdp = await ctx.newCDPSession(p);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 2000, downloadThroughput: (400 * 1024) / 8, uploadThroughput: (400 * 1024) / 8 });
    const t0 = Date.now();
    await p.goto(LINK, { waitUntil: 'commit', timeout: 120000 });
    await p.getByText('טוענים את האירוע שלכם…').waitFor({ timeout: 15000 }).catch(() => {});
    const seenAt = Date.now() - t0;
    check(await p.getByText('טוענים את האירוע שלכם…').isVisible() && seenAt < 15000, `3. 3G איטי: "טוענים את האירוע שלכם…" על המסך אחרי ${(seenAt / 1000).toFixed(1)} שניות (לא דף לבן)`);
    check(await p.locator('.p-brand', { hasText: 'רבר הפקות' }).isVisible(), '3. מסך הטעינה עם המותג');
    await ctx.close();
    const c2 = await br.newContext({ javaScriptEnabled: false, locale: 'he-IL' });
    const q = await c2.newPage();
    await q.goto(LINK);
    check(await q.getByText('טוענים את האירוע שלכם…').isVisible(), '3. HTML סטטי (בלי JS): מסך טעינה עם טקסט, לא ריק');
    await c2.close();
  }

  /* ── 3. "שכחתי קוד" + הודעת שגיאה + ניגודיות במסך הכניסה ── */
  for (const [dev, vp] of [['390', { width: 390, height: 844 }], ['1440', { width: 1440, height: 900 }]]) {
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', isMobile: dev === '390', hasTouch: dev === '390' });
    const p = await ctx.newPage();
    await staffSetup(p);
    await p.goto(LINK); await p.waitForTimeout(900);
    check((await p.getByTestId('login-business').innerText()).trim() === 'רבר הפקות', `4. [${dev}] מסך הכניסה: "רבר הפקות" (שם העסק), לא רק "ר"`);
    const href = await p.getByTestId('login-forgot').getAttribute('href').catch(() => '');
    check(/^https:\/\/wa\.me\/\d{9,}\?text=/.test(href || '') && /0+$|000/.test((href || '').split('?')[0]), `4. [${dev}] "💬 שלחו לנו וואטסאפ לקבלת קוד" למספר העסק`, href);
    check(await p.getByText('מכשיר משותף? לא לזכור אותי').isVisible(), `4. [${dev}] תיבת "מכשיר משותף? לא לזכור אותי"`);
    await axe(p, `[${dev} כניסה]`);
    if (dev === '390') {
      await p.locator('input[autocomplete="one-time-code"]').fill('000000');
      await p.locator('.p-btn').click(); await p.waitForTimeout(600);
      const e1 = (await p.locator('.p-err').innerText()).trim();
      check(e1 === 'הקוד לא נכון. נשארו 4 ניסיונות', `4. טעות ראשונה: "הקוד לא נכון. נשארו 4 ניסיונות", בלי אזהרת נעילה (${e1})`);
      await p.locator('input[autocomplete="one-time-code"]').fill('000001');
      await p.locator('.p-btn').click(); await p.waitForTimeout(600);
      const e2 = (await p.locator('.p-err').innerText()).trim();
      check(e2 === 'הקוד לא נכון. נשארו 3 ניסיונות', `4. טעות שנייה: "נשארו 3 ניסיונות" (${e2})`);
      await axe(p, '[390 כניסה + שגיאה]');
      await p.locator('input[autocomplete="one-time-code"]').fill(CODE);
      await p.locator('.p-btn').click(); await p.waitForTimeout(900);
      check(await p.getByTestId('couple-gantt').isVisible(), '4. אחרי שגיאות: הקוד הנכון נכנס ומאפס');
    } else {
      await login(p, CODE, false);
      await axe(p, '[1440 מחובר]');
    }
    await ctx.close();
  }

  /* ── 4. 200% טקסט: רוחב 195 (= 390 בזום 200%), בלי גלילה לרוחב ובלי מילים שנשברות אות-אות ── */
  {
    const ctx = await br.newContext({ viewport: { width: 195, height: 422 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
    const p = await ctx.newPage();
    await staffSetup(p);
    await p.goto(LINK); await p.waitForTimeout(900);
    let bw = await brokenWords(p);
    check(!bw.length && (await hScroll(p)) <= 1, '5. [200%] מסך הכניסה: בלי מילים שבורות ובלי גלילה לרוחב', { bw, h: await hScroll(p) });
    await login(p, CODE, false);
    await p.waitForTimeout(600);
    bw = await brokenWords(p);
    check(!bw.length, '5. [200%] הדף המלא: אף מילה לא נשברת אות-אות', bw);
    check((await hScroll(p)) <= 1, '5. [200%] הדף המלא: בלי גלילה לרוחב', await hScroll(p));
    const chip = await p.evaluate(() => [...document.querySelectorAll('.gtasks li')].map((li) => { const d = li.querySelector(':scope>div'), g = li.querySelector('.gs'); return d && g ? g.getBoundingClientRect().top >= d.getBoundingClientRect().bottom - 2 : true; }));
    check(chip.length > 0 && chip.every(Boolean), '5. [200%] תווית הסטטוס של משימה יורדת לשורה משלה', chip);
    await p.goto(B + '/e'); await p.waitForTimeout(600);
    check(!(await brokenWords(p)).length, '5. [200%] מסך "פתחו את הקישור": בלי מילים שבורות');
    await ctx.close();
  }

  await br.close();
  console.log(out.join('\n'));
  const fails = out.filter((l) => l.startsWith('✗')).length;
  console.log(fails ? `\n✗ ${fails} נכשלו מתוך ${out.length}` : `\n✓ כל ${out.length} בדיקות UX של דף הזוג עברו`);
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
