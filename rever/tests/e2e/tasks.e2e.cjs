// הרצה: scripts/build-demo.sh /demo/rever && node <serve out-demo on :4555 under /demo/rever> && node tests/e2e/tasks.e2e.cjs [תיקיית צילומים]
// "✅ משימות שוטפות": הוספת משימה כללית, סימון, גרירה בקנבן ובין אנשים, משימות הזוג מוסתרות, החלפת תצוגה + רענון שומר אותה,
// וצילום של חמש התצוגות. 1280 ו-390. נתונים סינתטיים.
process.env.TZ = 'Asia/Jerusalem'; // תאריכים כמו בדף (timezoneId), גם סביב חצות
const { chromium } = require('playwright');
const path = require('path');
const B = process.env.E2E_BASE || process.env.BASE || 'http://localhost:4555/demo/rever';
const LS = 'rever-crm-demo-v13';
const SHOTS = process.argv[2] || '.';
const out = []; const check = (c, m) => out.push((c ? '✓ ' : '✗ ') + m);
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const day = (k) => { const d = new Date(); d.setDate(d.getDate() + k); return ymd(d); };
const VIEWS = { list: 'לפי זמן', kanban: 'לפי שלב', event: 'לפי אירוע', person: 'לפי אדם', day: 'היום שלי' };

// אירועים ומשימות סינתטיים: גאנט (זוג / הפקה) לשני אירועים + משימות כלליות, באיחור / היום / השבוע / בהמשך
function seed({ LS, D }) {
  const db = JSON.parse(localStorage.getItem(LS));
  const lead = (id, name, date) => ({ id, name, phone: '0500000000', email: '', event_type: 'חתונה', event_date: date, guests: 250, venue: 'אולם בדיקה', source: 'אתר', status: 'won', created_at: new Date().toISOString(), last_contact: new Date().toISOString() });
  db.leads = db.leads.filter((l) => !l.id.startsWith('tb-'));
  db.leads.push(lead('tb-ev1', 'נועה ואיתי', D[20]), lead('tb-ev2', 'שירה ועומר', D[75]));
  const T = (id, title, p) => ({ id, title, status: 'open', created_at: '2026-01-01T00:00:00Z', ...p });
  db.tasks = [
    T('tb-1', 'ליין אפ ספקים', { lead_id: 'tb-ev1', who: 'production', template_id: 'g26', assignee: 'm-gal', due: D[-2] }),
    T('tb-2', 'פגישת ליין אפ לאירוע', { lead_id: 'tb-ev1', who: 'production', template_id: 'g24', assignee: 'm-arad', due: D[0], stage: 'doing' }),
    T('tb-3', 'ליין אפ הקמה ופירוק', { lead_id: 'tb-ev1', who: 'production', template_id: 'g27', assignee: 'm-sapir', due: D[3] }),
    T('tb-4', 'שליחת הזמנות לאורחים', { lead_id: 'tb-ev1', who: 'couple', template_id: 'g13', due: D[1] }),
    T('tb-5', 'פגישת תכנון ובניית אירוע', { lead_id: 'tb-ev1', who: 'production', template_id: 'g06', assignee: 'm-gal', status: 'done', done_at: new Date().toISOString(), due: D[-10] }),
    T('tb-6', 'פגישת תכנון - שירה ועומר', { lead_id: 'tb-ev2', who: 'production', template_id: 'g06', assignee: 'm-liel', due: D[5], stage: 'waiting' }),
    T('tb-7', 'בחירת ספקים מרכזיים', { lead_id: 'tb-ev2', who: 'couple', template_id: 'g07', due: D[12] }),
    T('tb-8', 'להזמין דפי מיתוג למשרד', { assignee: 'm-gal', due: D[0] }),
    T('tb-9', 'לחדש ביטוח ציוד', { assignee: 'm-liel', due: D[-1] }),
    T('tb-10', 'לעדכן מחירון הסעות', { due: D[9] }),
    T('tb-11', 'לסדר את המחסן', { assignee: 'm-arad', due: D[2] }),
    T('tb-12', 'לשלוח סיכום פגישת צוות', { assignee: 'm-gal', status: 'done', done_at: new Date().toISOString(), due: D[-1] }),
  ];
  for (const m of db.members) delete m.task_view;
  db.settings[0].task_view = undefined;
  localStorage.setItem(LS, JSON.stringify(db));
}
const D = Object.fromEntries([-10, -2, -1, 0, 1, 2, 3, 5, 9, 12, 20, 75].map((k) => [k, day(k)]));
const lsDb = (p) => p.evaluate((LS) => JSON.parse(localStorage.getItem(LS)), LS);
const taskIn = async (p, id) => (await lsDb(p)).tasks.find((t) => t.id === id);

/**
 * גרירה מהידית של הכרטיס לעמודה. בטלפון: מגע אמיתי (CDP), ואם העמודה מחוץ למסך מחזיקים בקצה עד שהלוח נגלל אליה
 */
async function drag(p, cardSel, colSel, touch) {
  const card = p.locator(cardSel).first();
  await card.scrollIntoViewIfNeeded();
  const hb = await card.locator('.tb-handle').boundingBox();
  const vw = p.viewportSize().width;
  const cdp = touch ? await p.context().newCDPSession(p) : null;
  const ev = async (type, x, y) => {
    if (touch) return cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    if (type === 'touchStart') { await p.mouse.move(x, y); return p.mouse.down(); }
    if (type === 'touchMove') return p.mouse.move(x, y, { steps: 3 });
    return p.mouse.up();
  };
  let x = hb.x + hb.width / 2, y = hb.y + hb.height / 2;
  await ev('touchStart', x, y);
  await ev('touchMove', x + 4, y + 10);
  for (let i = 0; i < 80; i++) {
    const c = await p.locator(colSel).first().boundingBox();
    const cx = c.x + c.width / 2;
    if (cx > 80 && cx < vw - 80) {
      // אמצע החלק הנראה של העמודה (בטלפון העמודות אחת מתחת לשנייה: לא מתחת לסרגל הדביק למעלה / התחתון)
      const vh = p.viewportSize().height, top = Math.max(c.y, 110), bot = Math.min(c.y + c.height, vh - 90);
      x = cx; y = top < bot ? (top + bot) / 2 : c.y + Math.min(60, c.height / 2);
      await ev('touchMove', x, y);
      break;
    }
    x = cx <= 80 ? 6 : vw - 6; // מחזיקים בקצה: הלוח נגלל לבד
    await ev('touchMove', x, y);
    await p.waitForTimeout(80);
  }
  await ev('touchEnd', x, y);
  if (cdp) await cdp.detach();
  await p.waitForTimeout(300);
}

(async () => {
  const br = await chromium.launch();
  for (const [dev, vp] of [['1280', { width: 1280, height: 900 }], ['390', { width: 390, height: 844 }]]) {
    const ctx = await br.newContext({ viewport: vp, deviceScaleFactor: 2, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', isMobile: dev === '390', hasTouch: dev === '390' });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    p.on('dialog', (d) => d.accept());
    await p.addInitScript(() => { new MutationObserver(() => document.querySelector('[data-testid=confirm-yes]')?.click()).observe(document, { childList: true, subtree: true }); }); // חלון האישור של המערכת (askConfirm): מאשרים
    const tag = `[${dev}]`;
    await p.goto(B + '/');
    await p.evaluate(() => { try { localStorage.setItem('rever-onboarding-off', '1'); } catch {} }); await p.locator('.staffbtn', { hasText: 'גל' }).first().click();
    for (const d of '1111') await p.locator('.pinpad button', { hasText: new RegExp('^' + d + '$') }).first().click();
    await p.waitForTimeout(700);
    await p.evaluate(seed, { LS, D });

    // ── בית: הכרטיס מציג אירועים שצריכים טיפול, ולכן נקרא כך ומוביל לאירועים ──
    await p.goto(B + '/today');
    const homeCard = p.locator('[data-card=todos]');
    await homeCard.waitFor(); // מסך הבית: כרטיס (אקורדיון) עם קישור לאירועים
    check((await homeCard.innerText()).includes('אירועים שצריכים טיפול') && await homeCard.locator('a[href*="/events"]').count() > 0, `${tag} בית: "⚠ אירועים שצריכים טיפול" → אירועים`);
    check(!(await p.locator('main').innerText()).includes('משימות שוטפות'), `${tag} בית: אין כרטיס בשם "משימות שוטפות"`);
    await p.goto(B + '/tasks'); await p.waitForSelector('.tb-views');
    check(/משימות/.test(await p.locator('h1').first().innerText()), `${tag} /tasks: הכותרת "משימות" (כמו בתפריט)`);
    // תפריט
    check(await p.locator('a.nav', { hasText: /^\s*✅\s*משימות\s*$/ }).count() === 1, `${tag} פריט בתפריט: משימות`);

    // ── ברירת מחדל: היום שלי בטלפון, לפי זמן במחשב ──
    const sel = (await p.locator('.tb-views [aria-selected=true]').innerText()).trim();
    check(dev === '390' ? sel.includes('היום שלי') : sel.includes('לפי זמן'), `${tag} תצוגת ברירת מחדל: ${sel}`);

    // ── משימות הזוג: מוסתרות עד "זוג" ──
    await p.getByRole('tab', { name: /לפי זמן/ }).click(); await p.waitForSelector('.tb-list');
    check(await p.locator('.tb-row', { hasText: 'שליחת הזמנות לאורחים' }).count() === 0, `${tag} משימת זוג מוסתרת כברירת מחדל`);
    await p.getByRole('button', { name: /👰 זוג/ }).click();
    check(await p.locator('.tb-row', { hasText: 'שליחת הזמנות לאורחים' }).count() === 1, `${tag} עם "זוג": משימת הזוג מופיעה`);
    await p.getByRole('button', { name: /👰 זוג/ }).click();
    // באיחור באדום
    const lateColor = await p.locator('.tb-sec.overdue .tb-row', { hasText: 'ליין אפ ספקים' }).locator('.tb-title').evaluate((e) => getComputedStyle(e).color);
    check(lateColor === 'rgb(192, 54, 54)' /* --red אחרי תיקון הניגודיות (WCAG AA) */, `${tag} באיחור באדום (${lateColor})`);

    // ── הוספה מהירה: משימה כללית ──
    const title = 'להזמין קפה למשרד ' + dev;
    await p.getByLabel('משימה חדשה').fill(title);
    await p.getByRole('button', { name: 'היום', exact: true }).click();
    await p.getByLabel('משימה חדשה').press('Enter');
    await p.waitForTimeout(300);
    const row = p.locator('.tb-row', { hasText: title });
    check(await row.count() === 1, `${tag} הוספה: המשימה מופיעה ברשימה`);
    check((await row.locator('.tb-ev').innerText()).includes('כללי'), `${tag} הוספה: בלי אירוע = "🗂️ כללי"`);
    const added = (await lsDb(p)).tasks.find((t) => t.title === title);
    check(added && !added.lead_id && added.due === D[0] && added.assignee === 'm-gal', `${tag} הוספה: נשמרה כללית, להיום, אליי`);
    check(await p.getByLabel('משימה חדשה').inputValue() === '', `${tag} הוספה: השדה התרוקן`);

    // ── סימון ──
    await row.locator('input[type=checkbox]').click(); await p.waitForTimeout(250);
    check((await taskIn(p, added.id)).status === 'done', `${tag} סימון: status = done`);
    check(await p.locator('.tb-sec .tb-row', { hasText: title }).count() === 0, `${tag} סימון: יצאה מהרשימה הפתוחה`);
    await p.screenshot({ path: path.join(SHOTS, `tasks-list-${dev}.png`), fullPage: true });

    // ── חלון משימה: לחיצה על השורה פותחת את המשימה במקום (לא ניווט לאירוע), "✓ הושלם", קישור לאירוע משני ──
    const url0 = p.url();
    await p.locator('.tb-row[data-task="tb-3"]').click({ position: { x: 30, y: 10 } });
    const sheet = p.getByRole('dialog');
    await sheet.waitFor();
    check(p.url() === url0 && (await sheet.locator('input').first().inputValue()) === 'ליין אפ הקמה ופירוק', `${tag} חלון: לחיצה על שורה פותחת את המשימה עצמה, בלי ניווט`);
    check(await sheet.getByRole('link', { name: /לכרטיס האירוע/ }).count() === 1, `${tag} חלון: קישור לאירוע (משני)`);
    await sheet.getByRole('button', { name: '✓ הושלם' }).click(); await p.waitForTimeout(250);
    check((await taskIn(p, 'tb-3')).status === 'done' && await p.locator('.modal').count() === 0, `${tag} חלון: "✓ הושלם" מסמן וסוגר`);
    const evHref = await p.locator('.tb-row[data-task="tb-1"] a.tb-ev').getAttribute('href');
    check(/events\/view\?id=tb-ev1/.test(evHref || ''), `${tag} צ'יפ האירוע = קישור משני לכרטיס (${evHref})`);

    // ── קנבן: גרירה לעמודה ──
    await p.getByRole('tab', { name: /לפי שלב/ }).click(); await p.waitForSelector('.tb-col');
    check(await p.locator('.tb-col').count() === 4, `${tag} קנבן: 4 עמודות`);
    if (dev === '390') {
      const sc = await p.locator('.tb-cols').evaluate((e) => [e.scrollWidth, e.clientWidth, document.documentElement.scrollWidth, innerWidth]);
      check(sc[0] > sc[1] && sc[2] <= sc[3] + 1, `${tag} קנבן: גלילה לרוחב בתוך הלוח, לא בדף (${sc})`);
    }
    const touch = dev === '390';
    await drag(p, '.tb-card[data-task="tb-11"]', '.tb-col[data-col="doing"]', touch);
    let t11 = await taskIn(p, 'tb-11');
    check(t11.stage === 'doing' && t11.status === 'open', `${tag} קנבן: גרירה ל"בטיפול" → stage=doing (${t11.stage})`);
    check(await p.locator('.tb-col[data-col="doing"] .tb-card[data-task="tb-11"]').count() === 1, `${tag} קנבן: הכרטיס עבר עמודה`);
    await drag(p, '.tb-card[data-task="tb-11"]', '.tb-col[data-col="done"]', touch);
    t11 = await taskIn(p, 'tb-11');
    check(t11.status === 'done', `${tag} קנבן: גרירה ל"הושלם" → done`);
    await drag(p, '.tb-card[data-task="tb-11"]', '.tb-col[data-col="waiting"]', touch);
    t11 = await taskIn(p, 'tb-11');
    check(t11.status === 'open' && t11.stage === 'waiting', `${tag} קנבן: חזרה מ"הושלם" ל"מחכה" → open + waiting`);
    await p.locator('.tb-cols').evaluate((e) => (e.scrollLeft = 0));
    await p.screenshot({ path: path.join(SHOTS, `tasks-kanban-${dev}.png`), fullPage: true });

    // ── לפי אדם: גרירה משנה אחראי ──
    await p.getByRole('tab', { name: /לפי אדם/ }).click(); await p.waitForSelector('.tb-cols.people');
    await drag(p, '.tb-card[data-task="tb-10"]', '.tb-col[data-col="m-arad"]', dev === '390');
    check((await taskIn(p, 'tb-10')).assignee === 'm-arad', `${tag} לפי אדם: גרירה לארד → assignee=m-arad`);
    await p.locator('.tb-cols').evaluate((e) => (e.scrollLeft = 0));
    await p.screenshot({ path: path.join(SHOTS, `tasks-person-${dev}.png`), fullPage: true });

    // ── לפי אירוע ──
    await p.getByRole('tab', { name: /לפי אירוע/ }).click(); await p.waitForSelector('.tb-acc');
    const heads = await p.locator('.tb-acc .tb-acc-t').allInnerTexts();
    check(heads[0].includes('נועה ואיתי') && heads.some((h) => h.includes('משימות כלליות')), `${tag} לפי אירוע: הקרוב ראשון + כלליות (${heads.map((h) => h.split('·')[0].trim()).join(' | ')})`);
    const pct = await p.locator('.tb-acc').first().locator('.tb-prog b').innerText();
    check(pct === '50%', `${tag} לפי אירוע: אחוז הושלם (2 מ-4 בלי הזוג, אחרי "✓ הושלם" בחלון) = ${pct}`);
    await p.screenshot({ path: path.join(SHOTS, `tasks-event-${dev}.png`), fullPage: true });

    // ── היום שלי ──
    await p.getByRole('tab', { name: /היום שלי/ }).click(); await p.waitForSelector('.tb-kpis');
    const k = await p.locator('.tb-kpi b').allInnerTexts();
    check(k.length === 4 && +k[0] >= 1 && +k[3] >= 1, `${tag} היום שלי: מספרים ${k.join('/')}`);
    check(await p.locator('.tb-strip-d').count() === 7, `${tag} היום שלי: פס 7 ימים`);
    await p.getByRole('button', { name: 'רק באיחור' }).click();
    const lateRows = await p.locator('.tb-day .tb-row').count();
    check(lateRows >= 2, `${tag} היום שלי: "רק באיחור" (${lateRows})`);
    await p.getByRole('button', { name: 'שלי', exact: true }).click();
    await p.screenshot({ path: path.join(SHOTS, `tasks-day-${dev}.png`), fullPage: true });

    // ── החלפת תצוגה + רענון = אותה תצוגה (נשמרה לעובד) ──
    await p.getByRole('tab', { name: /לפי שלב/ }).click(); await p.waitForTimeout(300);
    check((await lsDb(p)).members.find((m) => m.id === 'm-gal').task_view === 'kanban', `${tag} התצוגה נשמרה לעובד (members.task_view)`);
    await p.reload(); await p.waitForSelector('.tb-views');
    const after = (await p.locator('.tb-views [aria-selected=true]').innerText()).trim();
    check(after.includes('לפי שלב'), `${tag} אחרי רענון: ${after}`);
    // אין גלילה לרוחב בדף
    const ow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check(ow <= 1, `${tag} בלי גלילה לרוחב בדף (${ow})`);
    await p.getByRole('button', { name: 'ברירת המחדל' }).click(); await p.waitForTimeout(200);
    check(!(await lsDb(p)).members.find((m) => m.id === 'm-gal').task_view, `${tag} "ברירת המחדל" מנקה את הבחירה`);

    check(errs.length === 0, `${tag} בלי שגיאות JS ${errs.slice(0, 2).join(' | ')}`);
    await ctx.close();
  }
  await br.close();
  console.log(out.join('\n'));
  const bad = out.filter((l) => l.startsWith('✗')).length;
  console.log(bad ? `✗ ${bad} נכשלו` : `✓ כל ${out.length} הבדיקות עברו`);
  process.exit(bad ? 1 : 0);
})();
