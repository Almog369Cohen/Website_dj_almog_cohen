// 🤖 חוקים אוטומטיים (הגדרות → התאמות): תבנית → בונה במשפט → תצוגה מקדימה חיה (כמה + 10 שמות) → שמירה בתצוגה מקדימה (לא נוגע) →
// הפעלה עם אישור (ריצה ראשונה מיד, "🤖 חוק") → ביטול ריצה מחזיר בדיוק. ליד שנסגר לא נוגעים. 1440, 390. סינתטי, דמו
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const bad = [];
const check = (c, m) => (console.log((c ? '✓ ' : '✗ ') + m), c || bad.push(m));
const login = async (p) => {
  await p.goto(B + '/'); await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);
};
const seed = (LS) => {
  const db = JSON.parse(localStorage.getItem(LS));
  const D = 864e5, now = Date.now();
  const base = { phone: '0500000000', event_type: 'חתונה', source: 'פייסבוק', status: 'talk', created_at: new Date(now - 40 * D).toISOString(), inquiry_at: new Date(now - 40 * D).toISOString().slice(0, 10) };
  for (let i = 0; i < 25; i++) db.leads.push({ ...base, id: 'rl' + i, name: 'זוג חוק ' + i, handling_status: 'פולו אפ', last_contact: new Date(now - 20 * D).toISOString() });
  db.leads.push({ ...base, id: 'rlwon', name: 'זוג חוק סגור', status: 'won', handling_status: 'אירוע נסגר', last_contact: new Date(now - 60 * D).toISOString() });
  localStorage.setItem(LS, JSON.stringify(db));
  localStorage.removeItem('rever-rules-demo-v1');
};
const state = (p) => p.evaluate((LS) => {
  const db = JSON.parse(localStorage.getItem(LS));
  const mine = db.leads.filter((l) => /^rl\d+$/.test(l.id));
  return { lost: mine.filter((l) => l.handling_status === 'לא רלוונטי' && l.lost_reason === 'לא חזרו' && l.status === 'lost').length, back: mine.filter((l) => l.handling_status === 'פולו אפ' && l.status === 'talk').length, won: db.leads.find((l) => l.id === 'rlwon').handling_status, log: db.activities.filter((a) => /^rl\d+$/.test(a.lead_id) && a.text.startsWith('🤖 חוק:')).length };
}, LS);

(async () => {
  const br = await chromium.launch();
  for (const [dev, vp] of [['1440', { width: 1440, height: 900 }], ['390', { width: 390, height: 844 }]]) {
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', ...(dev === '390' ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await login(p); await p.evaluate(seed, LS);
    await p.goto(B + '/settings#custom'); await p.waitForSelector('[data-testid=rules-card]');
    const card = p.locator('[data-testid=rules-card]');
    check((await card.innerText()).includes('עוד אין חוקים'), `[${dev}] "🤖 חוקים אוטומטיים" בהתאמות, ריק`);
    // תבנית (b) → בונה
    await card.locator('.rl-tpls').getByRole('button', { name: /^פולואפ \/ לא זמין/ }).click();
    const b = p.locator('[data-testid=rule-builder]');
    await b.waitFor();
    const sentence = await b.locator('[data-testid=rule-sentence]').innerText();
    check(sentence.startsWith('כשמצב הטיפול פולו אפ או לא זמין ועברו 14 ימים מהקשר האחרון') && sentence.includes('→ סמן לא רלוונטי · סיבה: לא חזרו'), `[${dev}] משפט: "${sentence}"`);
    const num = (t) => +(t.match(/יחול על ([\d,]+)/)?.[1] ?? '0').replace(/,/g, '');
    const n14 = num(await b.locator('[data-testid=rule-preview]').innerText());
    const sample = await b.locator('.rl-sample li').count();
    check(n14 >= 25 && sample >= 10 && sample <= 11, `[${dev}] תצוגה מקדימה: יחול על ${n14} לידים כרגע, ${sample} שורות בדוגמה`);
    // שינוי ימים → הספירה משתנה מיד
    await b.locator('[data-cond=quiet_days] input').fill('30'); await p.waitForTimeout(200);
    const n30 = num(await b.locator('[data-testid=rule-preview]').innerText());
    check(n30 <= n14 - 25 && (await b.locator('[data-testid=rule-sentence]').innerText()).includes('30 ימים'), `[${dev}] 30 ימים → ${n30} (בלי 25 הלידים של 20 יום)`);
    await b.locator('[data-cond=quiet_days] input').fill('14'); await p.waitForTimeout(200);
    await b.getByRole('button', { name: 'שמירה (תצוגה מקדימה)' }).click(); await p.waitForTimeout(400);
    const rc = card.locator('.rl-card').first();
    check((await rc.innerText()).includes('תצוגה מקדימה') && (await state(p)).lost === 0, `[${dev}] נשמר בתצוגה מקדימה: שום ליד לא השתנה`);
    // הפעלה: אישור עם הספירה → ריצה ראשונה מיד
    await rc.locator('[data-testid=rule-enable]').click();
    const dlg = p.locator('.confirm-dlg');
    await dlg.waitFor();
    const body = await dlg.innerText();
    check(new RegExp(`${n14.toLocaleString('he-IL')} לידים יעודכנו`).test(body) && (await p.evaluate(() => document.activeElement?.dataset?.testid)) === 'confirm-no', `[${dev}] אישור הפעלה עם הספירה, הפוקוס על ביטול`);
    await p.locator('[data-testid=confirm-yes]').click(); await p.waitForTimeout(1200);
    const s1 = await state(p);
    check(s1.lost === 25 && s1.log === 25 && s1.won === 'אירוע נסגר', `[${dev}] פעיל: 25 → לא רלוונטי · לא חזרו, "🤖 חוק" לכל ליד, ליד שנסגר לא נגע`);
    check((await card.locator('.rl-card').first().innerText()).includes('פעיל'), `[${dev}] החוק מסומן "פעיל"`);
    // היסטוריה → ביטול ריצה
    const row = card.locator('.rl-hist li').first();
    check((await row.innerText()).includes(`${n14.toLocaleString('he-IL')} לידים`), `[${dev}] היסטוריה: "${(await row.innerText()).replace(/\s+/g, ' ').slice(0, 70)}"`);
    await row.getByRole('button', { name: '↺ ביטול ריצה' }).click();
    await p.locator('[data-testid=confirm-yes]').click(); await p.waitForTimeout(1200);
    const s2 = await state(p);
    check(s2.back === 25 && s2.lost === 0 && (await card.locator('.rl-hist li').first().innerText()).includes('בוטל'), `[${dev}] ביטול ריצה: 25 חזרו בדיוק לפולו אפ, "בוטל" בהיסטוריה`);
    if (process.env.OUT) await card.screenshot({ path: `${process.env.OUT}/rules-${dev}.png` });
    const ov = await p.evaluate(() => Math.max(window.innerWidth, document.documentElement.scrollWidth) - document.documentElement.clientWidth);
    check(ov <= 0, `[${dev}] בלי גלילה לרוחב (${ov})`);
    check(!errs.length, `[${dev}] בלי שגיאות JS ${errs.join(' | ')}`);
    await ctx.close();
  }
  await br.close();
  if (bad.length) { console.log(`✗ ${bad.length} נכשלו`); process.exit(1); }
  console.log('כל הבדיקות עברו');
})();
