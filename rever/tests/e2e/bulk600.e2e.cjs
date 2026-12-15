// פעולה על כמה לידים בבת אחת: "לבחור את כל N המסוננים" (עד 1,000), שליחה בקבוצות עם התקדמות, וביטול אחד. 600 לידים סינתטיים, 1440
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const bad = [];
const check = (c, m) => (console.log((c ? '✓ ' : '✗ ') + m), c || bad.push(m));
const seed = (LS) => {
  const db = JSON.parse(localStorage.getItem(LS));
  const now = Date.now();
  for (let i = 0; i < 600; i++) db.leads.push({ id: 'b6' + i, name: 'זוג אצווה ' + i, phone: '05' + String(10000000 + i), event_type: 'חתונה', source: 'פייסבוק', status: 'talk', handling_status: 'פולו אפ', created_at: new Date(now - 20 * 864e5).toISOString(), inquiry_at: new Date(now - 20 * 864e5).toISOString().slice(0, 10) });
  localStorage.setItem(LS, JSON.stringify(db));
};
const st = (p) => p.evaluate((LS) => {
  const db = JSON.parse(localStorage.getItem(LS));
  const mine = db.leads.filter((l) => /^b6\d+$/.test(l.id));
  return { fu: mine.filter((l) => l.next_followup).length, notes: db.activities.filter((a) => /^b6\d+$/.test(a.lead_id) && a.text.startsWith('⏰ פולואפ בעוד 3 ימים')).length };
}, LS);

(async () => {
  const br = await chromium.launch();
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(B + '/'); await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);
  await p.evaluate(seed, LS);
  await p.goto(B + '/leads'); await p.waitForSelector('.lg-tr');
  await p.locator('input.search').fill('זוג אצווה'); await p.waitForTimeout(500);
  const count = +(await p.locator('.lg-count').textContent()).replace(/\D/g, '');
  check(count === 600, `600 מסוננים (${count})`);
  await p.locator('.lg-tr .lg-pick').first().click();
  const all = p.locator('[data-testid=bulk-all]');
  check((await all.innerText()).replace(/\s+/g, ' ') === 'לבחור את כל 600 המסוננים', `"${(await all.innerText()).replace(/\s+/g, ' ')}"`);
  await all.click();
  check((await p.locator('.bulk-bar b').innerText()).includes('600'), '600 נבחרו');
  // ההתקדמות מהירה בדמו: נרשמת דרך MutationObserver
  await p.evaluate(() => { window.__prog = []; new MutationObserver(() => { const el = document.querySelector('[data-testid=bulk-progress]'); if (el) window.__prog.push(el.textContent); }).observe(document.body, { subtree: true, childList: true, characterData: true }); });
  await p.locator('.bulk-bar').getByRole('button', { name: 'פולואפ +3' }).click();
  await p.locator('[data-testid=confirm-yes]').click();
  await p.waitForSelector('.undo-bar', { timeout: 60000 });
  const prog = [...new Set(await p.evaluate(() => window.__prog))];
  const sawProg = prog.some((t) => /מעדכן (200|400)\/600/.test(t));
  console.log('  התקדמות: ' + prog.join(' → '));
  const s1 = await st(p);
  check(sawProg && s1.fu === 600 && s1.notes === 600, `בקבוצות עם התקדמות: 600 קיבלו פולואפ, 600 שורות בהיסטוריה (${s1.fu}/${s1.notes})`);
  check((await p.locator('.undo-bar').innerText()).includes('600 לידים'), `"${(await p.locator('.undo-bar span').first().innerText())}"`);
  await p.locator('.undo-bar').getByRole('button', { name: '↺ ביטול' }).click();
  await p.waitForFunction((LS) => JSON.parse(localStorage.getItem(LS)).leads.filter((l) => /^b6\d+$/.test(l.id) && l.next_followup).length === 0, LS, { timeout: 60000 }).catch(() => {});
  const s2 = await st(p);
  check(s2.fu === 0, `ביטול אחד: כל ה-600 חזרו (נשארו עם פולואפ: ${s2.fu})`);
  check(!errs.length, `בלי שגיאות JS ${errs.join(' | ')}`);
  await br.close();
  if (bad.length) { console.log(`✗ ${bad.length} נכשלו`); process.exit(1); }
  console.log('כל הבדיקות עברו');
})();
