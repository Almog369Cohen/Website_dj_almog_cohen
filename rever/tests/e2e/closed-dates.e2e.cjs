// הרצה: scripts/build-demo.sh /demo/rever, מגישים את out-demo ב-:4555 תחת /demo/rever, ואז node tests/e2e/closed-dates.e2e.cjs
// סעיף 24, "📅 תאריכים מאירועים סגורים" בדמו, 1366×768: קישור ממולא מראש, בדיקה (עמודות שזוהו + טבלה),
// מסומן כברירת מחדל רק מה שבלי תאריך, עדכון רק של המסומנים (עם אישור), ביטול העדכון האחרון, בלי גלילה הצידה
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
(async () => {
  const br = await chromium.launch();
  const ctx = await br.newContext({ viewport: { width: 1366, height: 768 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(B + '/'); await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);
  // שלושה זוגות סגורים: בלי תאריך (יוצע ומסומן), עם תאריך (יוצע שונה, לא מסומן), ואחד שבגיליון זהה
  const ids = await p.evaluate((LS) => {
    const db = JSON.parse(localStorage.getItem(LS));
    db.leads.forEach((l) => { if (l.status === 'won') l.archived_at = '2026-01-01'; });
    const mk = (id, name, phone, event_date) => db.leads.push({ id, name, phone, status: 'won', handling_status: 'אירוע נסגר', event_type: 'חתונה', source: 'אתר', created_at: '2026-01-01T00:00:00Z', ...(event_date ? { event_date } : {}) });
    mk('cd0', 'זוג ראשון לדוגמה', '050-1110000', '2027-03-01'); // i=0: זהה
    mk('cd1', 'זוג שני לדוגמה', '050-1110001', '2027-03-05'); // i=1: מוזז בשבוע → הצעה עם תאריך קיים
    mk('cd2', 'זוג שלישי לדוגמה', '050-1110002', ''); // i=2: בלי תאריך → הצעה מסומנת
    localStorage.setItem(LS, JSON.stringify(db));
    localStorage.removeItem('rever-demo-closed-dates-undo');
    return true;
  }, LS);
  void ids;
  const ev = (id) => p.evaluate(({ LS, id }) => JSON.parse(localStorage.getItem(LS)).leads.find((l) => l.id === id).event_date || null, { LS, id });
  await p.goto(B + '/settings#connections'); await p.waitForTimeout(800);
  await p.locator('details[data-fold="connections"]').evaluate((d) => (d.open = true)).catch(() => {});
  await p.waitForTimeout(300);
  // עכשיו בתוך "📥 ייבוא אירועים סגורים": "רק לעדכן תאריכים"
  await p.getByTestId('ce-dates-only').click(); await p.waitForTimeout(200);
  const card = p.getByTestId('closed-dates');
  await card.scrollIntoViewIfNeeded();
  check(await card.isVisible() && (await card.locator('h2').innerText()).includes('📅 תאריכים מאירועים סגורים'), 'הכרטיס מוצג למנהל');
  const link = await card.getByLabel('קישור לגיליון האירועים הסגורים').inputValue();
  check(link.includes('1xScDJ2lD5Ae2J50YbVX0nWNhMo-T4PVXDpRN1HMN6hM') && link.includes('gid=1949784332'), 'הקישור ממולא מראש');
  await card.getByRole('button', { name: 'בדיקה' }).click(); await p.waitForTimeout(500);
  const cols = await p.getByTestId('cd-columns').innerText();
  check(/שם הזוג/.test(cols) && /טלפון/.test(cols) && /תאריך האירוע/.test(cols), `עמודות שזוהו: ${cols}`);
  const sum = await p.getByTestId('cd-summary').innerText();
  check(/^2 הצעות · 1 כבר עם אותו תאריך/.test(sum) && /1 בלי התאמה/.test(sum), `סיכום: ${sum}`);
  const rows = p.getByTestId('cd-table').locator('tbody tr');
  check(await rows.count() === 2, `שתי הצעות בטבלה (${await rows.count()})`);
  const box = (name) => p.getByLabel(`לעדכן: ${name}`);
  check(await box('זוג שלישי לדוגמה').isChecked() && !(await box('זוג שני לדוגמה').isChecked()), 'מסומן כברירת מחדל רק מה שבלי תאריך');
  check(await ev('cd2') === null && await ev('cd1') === '2027-03-05', 'בדיקה לא כותבת');
  const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(over <= 1, `בלי גלילה הצידה (${over}px)`);
  // עדכון המסומנים (עם אישור)
  await p.getByRole('button', { name: /לעדכן את המסומנים \(1\)/ }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'עדכון' }).click(); await p.waitForTimeout(700);
  check(await ev('cd2') === '2027-05-12' && await ev('cd1') === '2027-03-05', `עודכן רק המסומן (cd2 = ${await ev('cd2')}, cd1 = ${await ev('cd1')})`);
  check(await p.locator('.toast', { hasText: 'עודכנו 1 תאריכים' }).isVisible(), 'הודעה: עודכנו 1 תאריכים');
  check(await rows.count() === 1, 'אחרי העדכון: נשארה הצעה אחת (התאריך הקיים)');
  // סימון ידני של תאריך קיים
  await box('זוג שני לדוגמה').check();
  await p.getByRole('button', { name: /לעדכן את המסומנים \(1\)/ }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'עדכון' }).click(); await p.waitForTimeout(700);
  check(await ev('cd1') === '2027-03-12', `תאריך קיים עודכן רק אחרי סימון ידני (${await ev('cd1')})`);
  // ביטול העדכון האחרון
  await card.getByRole('button', { name: 'ביטול העדכון האחרון' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'ביטול העדכון' }).click(); await p.waitForTimeout(700);
  check(await ev('cd1') === '2027-03-05' && await ev('cd2') === '2027-05-12', `ביטול: חזר רק העדכון האחרון (cd1 = ${await ev('cd1')})`);
  check(await card.getByRole('button', { name: 'ביטול העדכון האחרון' }).count() === 0, 'אחרי הביטול: אין מה לבטל');
  check(errs.length === 0, `בלי שגיאות JS ${errs.join('|')}`);
  await br.close(); console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.log(out.join('\n')); console.error(e); process.exit(1); });
