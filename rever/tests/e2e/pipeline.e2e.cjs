// כרטיסי הצנרת במסך הבית (חדש · בשיחה · פגישה נקבעה · הצעת מחיר · נסגר · לא רלוונטי): לחיצה = רשימת הלידים מסוננת בדיוק לאותה קבוצה,
// אותו מספר כמו בכרטיס, הסינון מסומן, וכתובת לשיתוף (?pipe=…). 1,200 לידים סינתטיים בכל השלבים (גם ליד שהסטאטוס הפנימי שלו
// לא תואם לסטאטוס הטיפול, כמו בייבוא). 1280 ו-390.
// הרצה: scripts/build-demo.sh /demo/rever && node <serve out-demo on :4555 under /demo/rever> && node tests/e2e/pipeline.e2e.cjs
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const OUT = process.env.OUT;
const LS = 'rever-crm-demo-v13';
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
const login = async (p) => {
  await p.goto(B + '/');
  await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);
};
const seed = (p) => p.evaluate((LS) => {
  const db = JSON.parse(localStorage.getItem(LS));
  const combos = [['new', ''], ['talk', 'פולו אפ'], ['talk', 'לא זמין'], ['meeting', 'נקבעה פגישה'], ['meeting', 'בוצעה פגישה'], ['quote', 'נשלח תיק אירוע ללקוח'], ['won', 'אירוע נסגר'], ['lost', 'לא רלוונטי'], ['new', 'פולו אפ'], ['lost', '']];
  for (let i = 0; i < 1200; i++) {
    const [status, h] = combos[i % combos.length];
    db.leads.push({ id: 'pp' + i, name: 'זוג צנרת ' + i, phone: '052' + String(i).padStart(7, '0'), status, ...(h ? { handling_status: h } : {}), event_type: 'חתונה', source: 'שאלון', created_at: new Date(Date.UTC(2025, 0, 1) + i * 86400e3 / 4).toISOString() });
  }
  localStorage.setItem(LS, JSON.stringify(db));
  for (const k of Object.keys(localStorage)) if (k.startsWith('rever-lead-filters:')) localStorage.removeItem(k);
}, LS);
const num = (s) => Number(String(s).replace(/\D/g, ''));

(async () => {
  const br = await chromium.launch();
  for (const [dev, vp] of [['1280', { width: 1280, height: 900 }], ['390', { width: 390, height: 844 }]]) {
    const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', ...(dev === '390' ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await login(p); await seed(p);
    await p.goto(B + '/today'); await p.waitForSelector('.statuses .st');
    const cards = await p.locator('.statuses .st').evaluateAll((els) => els.map((e) => ({ pipe: e.dataset.pipe, label: e.querySelector('.l').innerText.trim(), n: e.querySelector('.n').innerText })));
    if (OUT && dev === '1280') await p.locator('.statuses').screenshot({ path: `${OUT}/pipeline-cards-1280.png` });
    for (const c of cards) {
      await p.goto(B + '/today'); await p.waitForSelector('.statuses .st');
      await p.locator(`.statuses .st[data-pipe=${c.pipe}]`).click();
      await p.waitForURL(new RegExp(`pipe=${c.pipe}`));
      await p.waitForSelector('.lg-count', { state: 'attached' });
      await p.waitForTimeout(300);
      const listN = num(await p.locator('.lg-count').textContent());
      // סינון שיש לו צ'יפ מהיר (פגישות) מסומן בצ'יפ דלוק במקום תגית
      const tag = [...await p.locator('.fb-tag').allInnerTexts(), ...(await p.locator('.fb-chips .fl[aria-pressed=true]').allInnerTexts()).map((t) => 'שלב: ' + t)];
      const chipOk = c.pipe === 'meeting' && tag.some((t) => t.includes('פגישות'));
      check(listN === num(c.n) && (chipOk || tag.some((t) => t.includes('שלב') && t.includes(c.label))), `[${dev}] "${c.label}": בכרטיס ${num(c.n)}, ברשימה ${listN}, מסומן "${(tag[0] || '').replace(/\s+/g, ' ').replace(' ✕', '')}"`);
    }
    // הכתובת לשיתוף: פתיחה ישירה = אותה רשימה
    const meet = cards.find((c) => c.pipe === 'meeting');
    await p.goto(B + '/leads?pipe=meeting'); await p.waitForSelector('.lg-count', { state: 'attached' }); await p.waitForTimeout(300);
    check(num(await p.locator('.lg-count').textContent()) === num(meet.n), `[${dev}] קישור ישיר ?pipe=meeting = ${num(meet.n)}`);
    // שני שלבים (או) בכתובת
    const both = num(meet.n) + num(cards.find((c) => c.pipe === 'quote').n);
    await p.goto(B + '/leads?pipe=meeting,quote'); await p.waitForSelector('.lg-count', { state: 'attached' }); await p.waitForTimeout(300);
    check(num(await p.locator('.lg-count').textContent()) === both, `[${dev}] ?pipe=meeting,quote = ${both} (או)`);
    if (OUT) await p.screenshot({ path: `${OUT}/pipeline-list-${dev}.png` });
    check(errs.length === 0, `[${dev}] בלי שגיאות JS ` + errs.join(' | '));
    await ctx.close();
  }
  await br.close();
  console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
