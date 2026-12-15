// הרצה: scripts/build-demo.sh /demo/rever, מגישים את out-demo ב-:4555 תחת /demo/rever, ואז node tests/e2e/closed-events.e2e.cjs
// "📥 ייבוא אירועים סגורים" בדמו (גיליון לדוגמה), 1366×768 ו-1093×560:
// בדיקה (לא כותבת) → מיפוי (רשימה לכל עמודה, נשמר) → טבלה לפי שורה עם סטטוס וסימון → אישור → ביטול.
// קיים = רק שדות ריקים; תאריך שונה = הצעה בלבד; חדש = אירוע סגור; ליד פתוח רק בסימון; ⚠️ לא מיובא; כסף רק במצב מנהל; בלי גלילה הצידה
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const SHOTS = process.env.SHOTS || '/tmp/claude-0/s/444286869476/scratchpad';
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);

async function runAt(br, w, h) {
  const tag = `${w}×${h}`;
  const ctx = await br.newContext({ viewport: { width: w, height: h }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(B + '/'); await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
  for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
  await p.waitForTimeout(700);
  // הנתונים: 3 אירועים סגורים (אחד עם מקום ומייל, אחד שהתאריך שלו בגיליון זז בשבוע), ליד פתוח אחד. כל השאר בארכיון
  await p.evaluate((LS) => {
    const db = JSON.parse(localStorage.getItem(LS));
    db.leads.forEach((l) => { l.archived_at = '2026-01-01'; });
    const mk = (id, name, phone, status, extra) => db.leads.push({ id, name, phone, status, handling_status: status === 'won' ? 'אירוע נסגר' : 'חדש', event_type: 'חתונה', source: 'אתר', created_at: '2026-01-01T00:00:00Z', ...extra });
    mk('ce0', 'זוג ראשון לייבוא', '050-2220000', 'won', { event_date: '2027-03-01', venue: 'אולם קיים', email: 'old@example.com' });
    mk('ce1', 'זוג שני לייבוא', '050-2220001', 'won', { event_date: '2027-03-05' });
    mk('ce2', 'זוג שלישי לייבוא', '050-2220002', 'won', { event_date: '2027-03-09' });
    mk('ceo', 'ליד פתוח לייבוא', '050-2229999', 'new', { next_followup: '2027-01-20', followup_note: 'להתקשר', assigned_to: 'm-gal' });
    localStorage.setItem(LS, JSON.stringify(db));
    ['rever-demo-closed-events-undo', 'rever-demo-closed-events-map', 'rever-demo-closed-events-sheet', 'rever-demo-closed-dates-undo'].forEach((k) => localStorage.removeItem(k));
  }, LS);
  const L = () => p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)).leads, LS);
  const tasksOf = (id) => p.evaluate(({ LS, id }) => (JSON.parse(localStorage.getItem(LS)).tasks || []).filter((t) => t.lead_id === id && t.template_id).length, { LS, id });
  const lead = async (id) => (await L()).find((l) => l.id === id);
  const imported = async () => (await L()).filter((l) => l.source === 'גיליון אירועים סגורים' && !l.deleted_at);
  await p.goto(B + '/settings#connections'); await p.waitForTimeout(800);
  await p.locator('details[data-fold="connections"]').evaluate((d) => (d.open = true)).catch(() => {});
  await p.waitForTimeout(300);
  const card = p.getByTestId('closed-events');
  await card.scrollIntoViewIfNeeded();
  check(await card.isVisible() && (await card.locator('h2').first().innerText()).includes('📥 ייבוא אירועים סגורים'), `${tag}: הכרטיס מוצג למנהל`);
  check(await p.getByTestId('closed-dates').count() === 0, `${tag}: "רק תאריכים" סגור כברירת מחדל`);
  const link = await card.getByLabel('קישור לגיליון האירועים הסגורים').first().inputValue();
  check(link.includes('1xScDJ2lD5Ae2J50YbVX0nWNhMo-T4PVXDpRN1HMN6hM') && link.includes('gid=1949784332'), `${tag}: הקישור ממולא מראש`);
  const before = JSON.stringify(await L());
  await p.getByTestId('ce-check').click(); await p.waitForTimeout(600);
  const cnt = async (k) => Number((await p.getByTestId(`ce-count-${k}`).innerText()).match(/\d+/)[0]);
  check(await cnt('link') === 3 && await cnt('new') === 2 && await cnt('convert') === 1 && await cnt('review') === 3, `${tag}: סיכום 🔗3 ➕2 ↪1 ⚠️3 (${await p.getByTestId('ce-summary').innerText()})`);
  check(JSON.stringify(await L()) === before, `${tag}: בדיקה לא כותבת`);
  // מיפוי
  const map = p.getByTestId('ce-mapping');
  await map.locator('summary').click(); await p.waitForTimeout(150);
  const sel = (h) => map.getByLabel(`העמודה "${h}" נכנסת אל`);
  check(await map.getByTestId('ce-map-row').count() === 14, `${tag}: 14 עמודות במיפוי`);
  const got = { 'נייד': await sel('נייד').inputValue(), 'מפיקה': await sel('מפיקה').inputValue(), 'שכר הפקה': await sel('שכר הפקה').inputValue(), 'צבע': await sel('צבע').inputValue(), 'כמות מוזמנים': await sel('כמות מוזמנים').inputValue(), 'תיק אירוע': await sel('תיק אירוע').inputValue() };
  check(got['נייד'] === 'phone' && got['מפיקה'] === 'assigned_to' && got['שכר הפקה'] === 'fee' && got['צבע'] === 'sheet_notes' && got['כמות מוזמנים'] === 'guests' && got['תיק אירוע'] === 'event_file_url', `${tag}: זיהוי אוטומטי ${JSON.stringify(got)}`);
  await sel('צבע').selectOption('ignore'); await p.waitForTimeout(600);
  check(await sel('צבע').inputValue() === 'ignore' && /"צבע":"ignore"/.test(await p.evaluate(() => localStorage.getItem('rever-demo-closed-events-map') || '')), `${tag}: שינוי במיפוי נשמר`);
  check(await map.locator('.tag', { hasText: 'נבחר ידנית' }).count() === 1, `${tag}: מסומן "נבחר ידנית"`);
  // כסף: מצב מנהל סגור
  check(await p.getByTestId('ce-money-skipped').isVisible(), `${tag}: הודעה שמחיר ושכר הפקה לא ייובאו`);
  check(/דולגו עמודות כסף: מקדמה/.test(await p.getByTestId('ce-money-columns').innerText()), `${tag}: עמודת "מקדמה" לא נכנסת להערות בלי מצב מנהל`);
  // טבלה וסימון ברירת מחדל
  const row = (status) => p.locator(`[data-testid="ce-row"][data-status="${status}"]`);
  const box = (name) => p.getByLabel(`לייבא: ${name}`);
  check(await box('תמר ויונתן').isChecked() && await box('זוג ראשון לייבוא').isChecked() && !(await box('ליד פתוח לייבוא').isChecked()), `${tag}: מסומנים קיים + חדש; ליד פתוח לא`);
  check(await row('review').count() === 3 && await row('review').first().locator('input[type=checkbox]').isDisabled(), `${tag}: ⚠️ לבדיקה לא ניתן לסמן`);
  check(/מופיע פעמיים בגיליון/.test(await row('review').first().innerText()), `${tag}: סיבה לשורה לבדיקה`);
  const shifted = row('link').filter({ hasText: 'זוג שני לייבוא' });
  check(/להחליף תאריך/.test(await shifted.innerText()) && !(await shifted.getByRole('checkbox', { name: /להחליף תאריך/ }).isChecked()), `${tag}: תאריך שונה = הצעה לא מסומנת`);
  const vals0 = await row('link').filter({ hasText: 'זוג ראשון לייבוא' }).locator('.ce-vals').innerText();
  check(!/אולם|old@|גן האירועים/.test(vals0) && /מוזמנים: 250/.test(vals0) && /מטפל: גל/.test(vals0), `${tag}: קיים = רק ריקים (${vals0.slice(0, 90)})`);
  const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(over <= 1, `${tag}: בלי גלילה הצידה (${over}px)`);
  await p.getByTestId('ce-result').screenshot({ path: `${SHOTS}/ce-check-${w}.png` });
  // אישור
  await p.getByTestId('ce-confirm').click();
  await p.getByRole('dialog').getByRole('button', { name: 'ייבוא' }).click(); await p.waitForTimeout(900);
  const news = await imported();
  check(news.length === 2 && news.every((l) => l.status === 'won' && l.event_date && !l.price && !l.fee_value), `${tag}: 2 אירועים חדשים, סגורים, בלי כסף (${news.map((l) => l.name).join(', ')})`);
  const tamar = news.find((l) => l.name === 'תמר ויונתן');
  check(tamar && tamar.venue === 'חוות רונית' && tamar.guests === 320 && tamar.sheet_notes === 'הערות: שתי חופות' && tamar.email === 'tamar@example.com', `${tag}: הפרטים נכנסו (מקום, מוזמנים, הערות פנימיות, מייל)`);
  const nTasks = await Promise.all(news.map((l) => tasksOf(l.id)));
  check(nTasks.every((n) => n > 0), `${tag}: אירוע מיובא מקבל משימות מהתבנית (${nTasks.join(', ')})`);
  const c0 = await lead('ce0'), c1 = await lead('ce1');
  check(c0.venue === 'אולם קיים' && c0.email === 'old@example.com' && c0.guests === 250 && /^https:\/\/drive\.example\/file0$/.test(c0.event_file_url || ''), `${tag}: קיים: לא נדרס, ריקים התמלאו`);
  check(c1.event_date.slice(0, 10) === '2027-03-05', `${tag}: תאריך לא הוחלף בלי סימון`);
  check((await lead('ceo')).status === 'new', `${tag}: ליד פתוח לא הפך לאירוע בלי סימון`);
  check(await p.locator('.toast', { hasText: 'יובאו: 2 חדשים · 3 הושלמו · 0 הפכו לאירוע' }).isVisible(), `${tag}: הודעה על מה שיובא`);
  check(await p.getByTestId('ce-undo').isVisible(), `${tag}: אפשר לבטל`);
  // ביטול
  await p.getByTestId('ce-undo').getByRole('button', { name: 'ביטול הייבוא האחרון' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'ביטול הייבוא' }).click(); await p.waitForTimeout(900);
  const c0b = await lead('ce0');
  check((await imported()).length === 0 && !c0b.guests && !c0b.event_file_url && c0b.venue === 'אולם קיים', `${tag}: ביטול: החדשים יצאו, מה שמולא חזר לריק`);
  // מצב מנהל → כסף נכנס; ליד פתוח + תאריך = רק בסימון
  await p.getByTestId('ce-money-skipped').getByRole('button', { name: /מצב מנהל/ }).click();
  await p.locator('#am-pin').fill('1111'); await p.locator('#am-pin').press('Enter'); await p.waitForTimeout(900);
  check(await p.getByTestId('ce-money-skipped').count() === 0 && /שכר הפקה: ₪8,000/.test(await row('new').filter({ hasText: 'תמר ויונתן' }).innerText()), `${tag}: מצב מנהל: שדות הכסף נכנסים לתוכנית`);
  await box('ליד פתוח לייבוא').check();
  await shifted.getByRole('checkbox', { name: /להחליף תאריך/ }).check();
  await p.getByTestId('ce-confirm').click();
  await p.getByRole('dialog').getByRole('button', { name: 'ייבוא' }).click(); await p.waitForTimeout(900);
  const t2 = (await imported()).find((l) => l.name === 'תמר ויונתן');
  check(t2 && /מקדמה: ₪25,000/.test(t2.sheet_notes || ''), `${tag}: במצב מנהל: עמודת הכסף נכנסת להערות הפנימיות`);
  check(t2 && t2.fee_value === 8000 && t2.price === 92000, `${tag}: במצב מנהל: מחיר ושכר הפקה נכנסו (${t2 && t2.price}/${t2 && t2.fee_value})`);
  const ceo = await lead('ceo');
  check(await tasksOf('ceo') > 0, `${tag}: ליד שהפך לאירוע מקבל משימות מהתבנית (${await tasksOf('ceo')})`);
  check(ceo.status === 'won' && !ceo.next_followup && !ceo.followup_note && ceo.assigned_to === 'm-gal' && (await lead('ce1')).event_date.slice(0, 10) === '2027-03-12', `${tag}: סומן ידנית: ליד פתוח הפך לאירוע (בלי פולואפ, המטפל נשאר), תאריך הוחלף`);
  // אחרי הייבוא: הגיליון לא השתנה; מה שיובא = קיים ומעודכן (לא מסומן), שום שורה לא הפכה לכפולה
  check(await cnt('new') === 0 && await cnt('review') === 3 && await cnt('link') === 6, `${tag}: בדיקה חוזרת: הכל קיים, ⚠️ רק 3 המקוריות (${await p.getByTestId('ce-summary').innerText()})`);
  check(/כבר מעודכן/.test(await row('link').filter({ hasText: 'תמר ויונתן' }).innerText()) && !(await box('תמר ויונתן').isChecked()), `${tag}: מעודכן = לא מסומן`);
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.getByTestId('closed-events').screenshot({ path: `${SHOTS}/ce-card-${w}.png` });
  const over2 = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(over2 <= 1, `${tag}: בלי גלילה הצידה אחרי הייבוא (${over2}px)`);
  check(errs.length === 0, `${tag}: בלי שגיאות JS ${errs.join('|')}`);
  await ctx.close();
}

(async () => {
  const br = await chromium.launch();
  await runAt(br, 1366, 768);
  await runAt(br, 1093, 560);
  await br.close(); console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('✗'))) process.exit(1);
})().catch((e) => { console.log(out.join('\n')); console.error(e); process.exit(1); });
