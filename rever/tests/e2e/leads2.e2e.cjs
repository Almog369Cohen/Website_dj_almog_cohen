// הרצה: scripts/build-demo.sh /demo/rever, מגישים את out-demo ב-:4555 תחת /demo/rever, ואז node tests/e2e/leads2.e2e.cjs
// לידים סבב 2: חיפוש מוצא לא רלוונטי (+ להחזיר לטיפול), בחירה ופעולה על כמה לידים + ביטול, תקציר בכרטיס, וואטסאפ כגיליון בטלפון,
// "🗓 לתכנן פולואפים" (תצוגה מקדימה). 1,100 לידים סינתטיים בפרופיל של הנתונים האמיתיים (מספרים בלבד)
const { chromium } = require('playwright');
const B = 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
function synth() {
  const R = (i, n) => (i * 2654435761 >>> 0) % n;
  const H = ['פולו אפ', 'לא זמין', 'נקבעה פגישה', 'בוצעה פגישה', 'נשלח תיק אירוע ללקוח'];
  const prefs = ['אוגוסט 27', 'קיץ 2027', '12/9/27', 'ספטמבר-אוקטובר 2027', '2027', 'גמישים', 'מאי 26', ''];
  const leads = [];
  for (let i = 0; i < 1100; i++) {
    const lost = i < 638, won = i >= 638 && i < 663, blank = !lost && !won && i < 663 + 258;
    const h = lost ? 'לא רלוונטי' : won ? 'אירוע נסגר' : blank ? '' : H[R(i, H.length)];
    const status = lost ? 'lost' : won ? 'won' : !h ? 'new' : h.includes('פגישה') ? 'meeting' : h.startsWith('נשלח') ? 'quote' : 'talk';
    const ago = R(i, 400);
    const at = new Date(Date.now() - ago * 864e5);
    leads.push({ id: 'S' + i, name: `זוג סינתטי ${i}`, phone: '05' + String(10000000 + i), status, handling_status: h || undefined, event_type: 'חתונה', source: i % 1100 < 858 ? 'שאלון' : 'פייסבוק',
      created_at: at.toISOString(), inquiry_at: at.toISOString().slice(0, 10), preferred_date: R(i, 10) < 7 ? prefs[R(i, prefs.length)] : undefined,
      guests_text: R(i, 4) ? 'בין 200-300' : undefined, regions: R(i, 4) ? JSON.stringify(['צפון', 'מרכז (רחובות עד הרצליה)']) : undefined,
      call_notes: R(i, 2) ? `שיחה ראשונה ${i}\nביקשו לחזור אחרי החגים\nמחכים לתשובה מהאולם` : undefined, assigned_to: R(i, 9) < 4 ? undefined : undefined,
      event_file_url: R(i, 7) === 0 ? 'https://example.com/file' : undefined, lost_reason: lost ? 'בחרו מפיק אחר' : undefined });
  }
  leads[700].call_notes = 'שיחה ראשונה\nביקשו לחזור אחרי החגים\nמחכים לתשובה מהאולם';
  return leads;
}
(async () => {
  const br = await chromium.launch();
  for (const [dev, vp] of [['1440', { width: 1440, height: 900 }], ['390', { width: 390, height: 844 }], ['1920', { width: 1920, height: 1080 }]]) {
    const ctx = await br.newContext({ viewport: vp, deviceScaleFactor: 1, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: dev === '390', hasTouch: dev === '390' });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    p.on('dialog', (d) => d.type() === 'prompt' ? d.accept('') : d.accept());
    await p.goto(B + '/');
    await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    const leads = synth();
    await p.evaluate(({ LS, leads }) => { const db = JSON.parse(localStorage.getItem(LS)); const me = db.members.find((m) => m.name === 'גל'); leads.forEach((l, i) => { if (i % 3 === 0 && l.status !== 'lost') l.assigned_to = me.id; }); db.leads = leads; db.activities = []; localStorage.setItem(LS, JSON.stringify(db)); }, { LS, leads });
    const tag = `[${dev}]`;
    await p.goto(B + '/leads'); await p.waitForSelector('.lg-wrap, .lg-cards');
    const sub = await p.locator('.top .sub').first().textContent();
    const open = 1100 - 638 - 25;
    check(sub.includes(open.toLocaleString('he-IL') + ' לידים פתוחים') && sub.includes('נסגרו (25)'), `${tag} כותרת: ${open} פתוחים · נסגרו (25) (${sub.trim().slice(0, 60)})`);
    const count = await p.locator('.lg-count').textContent();
    check(count.includes(open.toLocaleString('he-IL')), `${tag} הכותרת והרשימה אותו מספר (${count.trim()})`);
    // חיפוש ליד לא רלוונטי לפי טלפון
    await p.locator('input.search, input[type=search]').first().fill('0510000005');
    await p.waitForTimeout(400);
    const hit = dev === '390' ? p.locator('.lead-card', { hasText: 'זוג סינתטי 5' }) : p.locator('.lg-tr', { hasText: 'זוג סינתטי 5' });
    check(await hit.count() === 1 && await hit.locator('.lg-closed').isVisible(), `${tag} חיפוש מוצא ליד "לא רלוונטי" (מסומן)`);
    await hit.getByRole('button', { name: 'להחזיר לטיפול' }).click();
    await p.waitForTimeout(400);
    const st = await p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).leads.find((l) => l.id === 'S5'), LS);
    check(st.status === 'talk' && st.handling_status === 'פולו אפ', `${tag} "להחזיר לטיפול" → פולו אפ`);
    await p.locator('input.search, input[type=search]').first().fill('');
    await p.waitForTimeout(300);
    await p.screenshot({ path: `l2-list-${dev}.png` });
    // בחירה + פולואפ +3 + ביטול
    if (dev !== '390') {
      const boxes = p.locator('.lg-tr .lg-pick');
      await boxes.nth(0).click(); await boxes.nth(2).click({ modifiers: ['Shift'] });
      check((await p.locator('.bulk-bar b').textContent()).includes('3'), `${tag} shift = טווח (3 נבחרו)`);
    } else {
      const card = p.locator('.lead-card').first();
      const bb = await card.boundingBox();
      await p.mouse.move(bb.x + 40, bb.y + 20); await p.mouse.down(); await p.waitForTimeout(650); await p.mouse.up();
      await p.locator('.lead-card').nth(1).click({ position: { x: 60, y: 14 } }); await p.locator('.lead-card').nth(2).click({ position: { x: 60, y: 14 } });
      check((await p.locator('.bulk-bar b').textContent()).includes('3'), `${tag} לחיצה ארוכה = בחירה, ואז לחיצות מוסיפות (3)`);
    }
    await p.locator('.bulk-bar').getByRole('button', { name: 'פולואפ +3' }).click();
    await p.waitForSelector('.undo-bar');
    let n3 = await p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).leads.filter((l) => l.next_followup).length, LS);
    const acts = await p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).activities.length, LS);
    check(n3 === 3 && acts === 3 + 1, `${tag} פולואפ +3 ל-3 לידים, שורה בהיסטוריה לכל אחד (${n3}, ${acts})`);
    await p.locator('.undo-bar').getByRole('button', { name: '↺ ביטול' }).click();
    await p.waitForTimeout(500);
    n3 = await p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).leads.filter((l) => l.next_followup).length, LS);
    check(n3 === 0, `${tag} ↺ ביטול מחזיר`);
    // המתכנן (מנהל): תצוגה מקדימה, בלי אישור
    await p.getByRole('button', { name: '🗓 תכנון פולואפ' }).click();
    const modal = p.locator('.modal');
    check(await modal.locator('.fp-table').isVisible() && /קביעת פולואפ ל-\d+ לידים/.test(await modal.locator('.mfoot .btn.pri').textContent()), `${tag} מתכנן: טבלת מטפל × יום + כפתור אישור`);
    await p.screenshot({ path: `l2-planner-${dev}.png` });
    await modal.getByRole('button', { name: 'סגירה' }).last().click();
    // כרטיס ליד: תקציר מתחת לשם
    await p.goto(B + '/leads/view?id=S700'); await p.waitForSelector('.lead-hero');
    const hero = await p.locator('.lead-hero').boundingBox();
    check(hero.y < (dev === '390' ? 330 : 260), `${tag} כרטיס: תקציר למעלה (y=${Math.round(hero.y)})`);
    check(await p.locator('.lead-hero .lh-notes').isVisible() && (await p.locator('.lead-hero .lh-notes').textContent()).includes('מחכים לתשובה'), `${tag} כרטיס: 2 השורות האחרונות מהערות השיחה`);
    if (dev === '390') {
      check(!(await p.locator('#wa').isVisible()), `${tag} וואטסאפ לא בראש הכרטיס`);
      await p.locator('.lead-bar .wa').click();
      check(await p.locator('#wa.wa-sheet.open').isVisible(), `${tag} וואטסאפ נפתח כגיליון מלמטה`);
      await p.screenshot({ path: `l2-wa-${dev}.png` });
      await p.locator('.wa-close').click();
    }
    await p.screenshot({ path: `l2-card-${dev}.png` });
    await p.goto(B + '/leads/view?id=S3'); await p.waitForSelector('.lead-hero');
    check(await p.locator('.lost-banner').isVisible() && (await p.locator('textarea.compose').inputValue()) === '', `${tag} לא רלוונטי: באנר + בלי תבנית מכירה`);
    check(!errs.length, `${tag} בלי שגיאות ${errs.join(' | ')}`);
    await ctx.close();
  }
  await br.close();
  console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})();
