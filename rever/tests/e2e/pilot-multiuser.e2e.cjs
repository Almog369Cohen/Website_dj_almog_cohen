// פיילוט רב-משתמשים: 4 עובדים בדפדפנים נפרדים מול שרת אמיתי (rever-api + Postgres, tests/pilot-server.ts), 10 אירועים סינתטיים.
// בודק: הפצה בין עובדים, התנגשויות, הרשאות, דף הזוג (4 מצבי מתגים, קישור קבוע), ניסיונות פריצה, מסכים 1366/1093.
// הרצה: node --import tsx tests/pilot-server.ts 4600 &   ·   build עם SHEETS_URL=http://localhost:4600/functions/v1/rever-api (BASE="")
//        והגשה על :4555   ·   node tests/e2e/pilot-multiuser.e2e.cjs [outdir]
process.env.TZ = 'Asia/Jerusalem';
const { chromium } = require('playwright');
const SITE = process.env.SITE || 'http://localhost:4555';
const API = 'http://localhost:4600';
const FN = API + '/functions/v1/rever-api';
const OUT = process.argv[2] || '/tmp';
const bad = [];
let n = 0;
const check = (c, m) => (console.log((c ? '✓ ' : '✗ ') + ++n + '. ' + m), c || bad.push(m));
const sql = async (q, params) => (await fetch(API + '/__pilot/sql', { method: 'POST', body: JSON.stringify({ sql: q, params }) })).json();
const api = async (body, ip = '10.9.9.' + (1 + Math.floor(Math.random() * 200))) => {
  const r = await fetch(FN, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify(body) });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 25000, step = 500) {
  const t0 = Date.now();
  for (;;) {
    if (await fn().catch(() => false)) return Date.now() - t0;
    if (Date.now() - t0 > ms) return -1;
    await sleep(step);
  }
}

async function login(br, name, pin, vp = { width: 1366, height: 768 }) {
  const ctx = await br.newContext({ viewport: vp, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  const p = await ctx.newPage();
  p.errs = [];
  p.on('pageerror', (e) => p.errs.push(String(e)));
  p.on('dialog', (d) => d.accept());
  await p.goto(SITE + '/', { waitUntil: 'networkidle' });
  await p.getByRole('button', { name: new RegExp(name) }).first().click();
  const pin1 = p.locator('input[type=password], input[inputmode=numeric]').first();
  await pin1.fill(pin);
  await pin1.press('Enter');
  await p.waitForURL(/\/today/, { timeout: 15000 });
  p.token = await p.evaluate(() => localStorage.getItem('rever-sheets-token') ?? sessionStorage.getItem('rever-sheets-token'));
  return p;
}
const noHScroll = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

(async () => {
  const seed = await (await fetch(API + '/__pilot/seed')).json();
  const br = await chromium.launch();
  const U = {};
  for (const [k, name] of [['gal', 'גל'], ['liel', 'ליאל'], ['arad', 'ארד'], ['sapir', 'ספיר']]) U[k] = await login(br, name, seed.pins[k]);
  check(Object.values(U).every((p) => p.token), '4 עובדים מחוברים במקביל, כל אחד בדפדפן משלו');
  const ids = { gal: null, liel: null, arad: null, sapir: null };
  for (const m of await sql(`select id, name from members`)) ids[{ 'גל': 'gal', 'ליאל': 'liel', 'ארד': 'arad', 'ספיר': 'sapir' }[m.name]] = m.id;

  // ── א. הפצה: כל עובד מוסיף משימת צוות דרך המסך, השאר רואים ──
  const order = ['gal', 'liel', 'arad', 'sapir'];
  for (let i = 0; i < 10; i++) {
    const who = order[i % 4], to = order[(i + 1) % 4], ev = seed.events[i].id, p = U[who];
    await p.goto(SITE + '/events/view?id=' + ev, { waitUntil: 'networkidle' });
    const form = p.locator('form.tt-add').first();
    await form.locator('input.search').fill(`פיילוט ${who} ${ev}`);
    await form.locator('select').selectOption(ids[to]);
    await form.locator('button.pri').click();
  }
  const saved = await waitFor(async () => (await sql(`select count(*)::int c from tasks where title like 'פיילוט %'`))[0].c === 10, 20000);
  check(saved >= 0, `10 משימות (אחת לכל אירוע, בסבב בין 4 העובדים) נשמרו בשרת`);
  const by = await sql(`select title, created_by, assignee from tasks where title like 'פיילוט %'`);
  check(by.every((t) => t.created_by === ids[t.title.split(' ')[1]]), 'כל משימה רשומה על שם העובד שיצר אותה');

  // כרטיס פתוח אצל ארד, גל מוסיפה משימה: מופיעה אצל ארד בלי רענון (רענון אוטומטי של כרטיס פתוח)
  await U.arad.goto(SITE + '/events/view?id=P01', { waitUntil: 'networkidle' });
  await U.gal.goto(SITE + '/events/view?id=P01', { waitUntil: 'networkidle' });
  const f = U.gal.locator('form.tt-add').first();
  await f.locator('input.search').fill('חי מגל לארד');
  await f.locator('button.pri').click();
  const live = await waitFor(() => U.arad.getByText('חי מגל לארד').first().isVisible(), 25000);
  check(live >= 0, `כרטיס פתוח: משימה של גל הופיעה אצל ארד בלי רענון (${(live / 1000).toFixed(1)} ש׳)`);
  // מסך "היום" של ליאל: חזרה לחלון = רענון מיידי, המשימה שהוקצתה לליאל מופיעה ב"שלי"
  await U.liel.goto(SITE + '/today', { waitUntil: 'networkidle' });
  const t0 = await U.liel.evaluate(() => document.body.innerText.includes('פיילוט gal P01'));
  await U.liel.evaluate(() => window.dispatchEvent(new Event('focus')));
  const foc = await waitFor(() => U.liel.evaluate(() => document.body.innerText.includes('פיילוט gal P01')), 10000);
  check(t0 || foc >= 0, `"היום" של ליאל: משימה שגל הקצתה לו מופיעה ב"שלי"`);

  // ── ב. התנגשויות (דרך השרת, עם האסימונים של הדפדפנים) ──
  const lead = async (id) => (await sql(`select * from leads where id=$1`, [id]))[0];
  const base = await lead('P02');
  const r1 = await api({ action: 'upsert', token: U.liel.token, table: 'leads', row: { ...base, venue: 'אולם ליאל' }, base });
  const r2 = await api({ action: 'upsert', token: U.sapir.token, table: 'leads', row: { ...base, notes: 'הערה של ספיר' }, base });
  const after = await lead('P02');
  check(r1.ok && r2.ok && after.venue === 'אולם ליאל' && after.notes === 'הערה של ספיר', 'שני עובדים, שדות שונים, אותו רגע: שני השינויים נשמרו');
  const b3 = await lead('P03');
  const s1 = await api({ action: 'upsert', token: U.liel.token, table: 'leads', row: { ...b3, venue: 'גרסה של ליאל' }, base: b3 });
  const s2 = await api({ action: 'upsert', token: U.arad.token, table: 'leads', row: { ...b3, venue: 'גרסה של ארד' }, base: b3 });
  check(s1.ok && s2.ok && !!s2.notice, `אותו שדה: השני מקבל הודעה ("${s2.notice ?? '—'}"), לא דריסה שקטה`);

  // ── ג. הרשאות ──
  const pr0 = (await lead('P04')).price;
  const b4 = await lead('P04');
  await api({ action: 'upsert', token: U.arad.token, table: 'leads', row: { ...b4, price: 1 }, base: b4 });
  check(String((await lead('P04')).price) === String(pr0), 'ארד (בלי הרשאת מחירים) לא יכול לשנות מחיר');
  const ld = await api({ action: 'load', token: U.arad.token });
  const p4 = (ld.db?.leads ?? []).find((l) => l.id === 'P04');
  check(!!p4 && !p4.price && !JSON.stringify(ld.db).includes(String(pr0)), 'ארד לא מקבל סכומים מהשרת בכלל (לא רק מוסתר במסך)');
  const esc = await api({ action: 'upsert', token: U.arad.token, table: 'members', row: { id: ids.arad, name: 'ארד', role: 'admin', can_prices: true, active: true } });
  check(!!esc.error && (await sql(`select role from members where id=$1`, [ids.arad]))[0].role === 'team', 'ארד לא יכול להפוך את עצמו למנהל');
  const tamper = await api({ action: 'load', token: U.arad.token.slice(0, -4) + 'AAAA' });
  check(!!tamper.error && !tamper.db, 'אסימון מזויף נדחה');
  const noTok = await api({ action: 'load' });
  check(!!noTok.error && !noTok.db, 'בלי אסימון: אין נתונים');

  // ── ד. דף הזוג: הפעלה מהמסך, 4 מצבי מתגים, דליפות ──
  await U.gal.goto(SITE + '/events/view?id=P05', { waitUntil: 'networkidle' });
  await U.gal.locator('details.fold[data-fold=portal]').first().evaluate((d) => { if (!d.open) d.querySelector(':scope>summary').click(); }); // פותחים, לא מחליפים (המסך זוכר מה היה פתוח)
  await U.gal.getByRole('button', { name: /הפעלת הדף והנפקת קוד/ }).first().click();
  const plan = async (id) => (await sql(`select portal_token, portal_code, portal_enabled, portal_code_ver, portal_sections from event_plans where id=$1`, [id]))[0];
  await waitFor(async () => (await plan('P05'))?.portal_enabled === true, 10000);
  const P5 = await plan('P05');
  check(P5?.portal_enabled && P5.portal_token?.length >= 20 && /^\d{6}$/.test(P5.portal_code), 'גל הפעילה דף זוג מהמסך: קישור + קוד 6 ספרות');
  // נתונים "סודיים" באירוע: הערה פנימית, משימת צוות, ספק עם טלפון ועלות, שורת כסף עם עלות
  const b5 = await lead('P05');
  await api({ action: 'upsert', token: U.gal.token, table: 'leads', row: { ...b5, money_items: JSON.stringify([{ id: 'm1', service: 'די ג׳יי', price: 15000, cost: 7777, show_client: true }]) }, base: b5 });
  await api({ action: 'upsert', token: U.gal.token, table: 'tasks', row: { id: 'tk-secret', title: 'משימת-צוות-סודית', status: 'open', lead_id: 'P05' } });
  const set = async (sections) => {
    const p = (await sql(`select * from event_plans where id='P05'`))[0];
    const r = await api({ action: 'upsert', token: U.gal.token, table: 'event_plans', row: { ...p, suppliers: JSON.stringify([{ id: 's1', role: 'צלם', name: 'צלם בדיוני', phone: '0509999999', cost: 3333, client_visible: true, confirmed: true }]), internal_notes: 'הערה-פנימית-של-האירוע', portal_sections: JSON.stringify(sections) }, base: p });
    return r.ok;
  };
  const sess = (await api({ action: 'portal_login', portal_token: P5.portal_token, code: P5.portal_code })).session;
  check(!!sess, 'הזוג נכנס עם הקישור והקוד');
  const SECRETS = ['הערה-פנימית-של-האירוע', 'משימת-צוות-סודית', 'הערה פנימית סודית 5', '0509999999', '7777', '3333', 'pilot5@example.com'];
  const ALL = { status: true, tasks: true, guests: true, timeline: true, payments: true, suppliers: true, details: true, producer: true, day_contact: true, payment_plan: true };
  for (const [label, sec, expectOn] of [
    ['הכל כבוי', {}, []],
    ['מעורב (סטטוס + ספקים)', { status: true, suppliers: true }, ['status', 'suppliers']],
    ['הכל דלוק', ALL, ['status', 'tasks', 'guests', 'timeline', 'payments', 'suppliers', 'details']],
    ['ערכים לא תקינים ("true" כטקסט, 1)', { status: 'true', payments: 1, details: 'yes' }, []],
  ]) {
    const ok = await set(sec);
    const v = await api({ action: 'portal_view', session: sess });
    const txt = JSON.stringify(v.view ?? {});
    const on = Object.entries(v.view?.sections ?? {}).filter(([, x]) => x === true).map(([k]) => k).sort();
    const leak = SECRETS.filter((s) => txt.includes(s));
    check(ok && JSON.stringify(on) === JSON.stringify([...expectOn].sort()), `דף הזוג, ${label}: פתוח רק [${on.join(', ') || 'כלום'}]`);
    check(leak.length === 0, `דף הזוג, ${label}: אין דליפה של הערות פנימיות / משימות צוות / טלפון ספק / עלויות${leak.length ? ' ← ' + leak.join(',') : ''}`);
  }
  // דף הזוג בדפדפן אמיתי (1366 + טלפון)
  for (const [vp, tag] of [[{ width: 1366, height: 768 }, '1366'], [{ width: 390, height: 844 }, '390']]) {
    const c = await br.newContext({ viewport: vp, locale: 'he-IL' });
    const cp = await c.newPage();
    await cp.goto(SITE + '/e?k=' + encodeURIComponent(P5.portal_token), { waitUntil: 'networkidle' });
    const code = cp.locator('input').first();
    await code.fill(P5.portal_code);
    await code.press('Enter');
    await cp.waitForTimeout(2500);
    const body = await cp.locator('body').innerText();
    await cp.screenshot({ path: `${OUT}/pilot-couple-${tag}.png`, fullPage: true });
    check(body.includes('זוג פיילוט 5') && !SECRETS.some((s) => body.includes(s)), `דף הזוג בדפדפן (${tag}): נפתח, בלי מידע פנימי`);
    await c.close();
  }

  // ── ה. הקישור קבוע: יציאה מ"נסגר" מכבה, חזרה + הדלקה = אותו קישור ואותו קוד ──
  const bb = await lead('P05');
  await api({ action: 'upsert', token: U.gal.token, table: 'leads', row: { ...bb, status: 'lost' }, base: bb });
  const off = await plan('P05');
  check(off.portal_enabled === false && off.portal_token === P5.portal_token && off.portal_code === P5.portal_code, 'אירוע יצא מ"נסגר": הדף נכבה, הקישור והקוד לא השתנו');
  const dead = await api({ action: 'portal_view', session: sess });
  check(!dead.view, 'הכניסה הקיימת של הזוג נותקה');
  const bw = await lead('P05');
  await api({ action: 'upsert', token: U.gal.token, table: 'leads', row: { ...bw, status: 'won' }, base: bw });
  check((await plan('P05')).portal_enabled === false, 'חזר ל"נסגר": הדף נשאר כבוי עד שמדליקים ידנית');
  await U.gal.goto(SITE + '/events/view?id=P05', { waitUntil: 'networkidle' });
  await U.gal.locator('details.fold[data-fold=portal]').first().evaluate((d) => { if (!d.open) d.querySelector(':scope>summary').click(); }); // פותחים, לא מחליפים (המסך זוכר מה היה פתוח)
  const btn = U.gal.getByRole('button', { name: /הפעלת הדף והנפקת קוד/ }).first();
  const tgl = U.gal.getByLabel('הדף פעיל').first();
  await btn.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  if (await btn.isVisible().catch(() => false)) await btn.click();
  else await tgl.evaluate((el) => el.click()); // מתג מעוצב: הקלט עצמו מוסתר ויזואלית
  await waitFor(async () => (await plan('P05')).portal_enabled === true, 10000);
  const on2 = await plan('P05');
  check(on2.portal_enabled && on2.portal_token === P5.portal_token && on2.portal_code === P5.portal_code, 'הדלקה מחדש מהמסך: אותו קישור ואותו קוד');
  const again = await api({ action: 'portal_login', portal_token: P5.portal_token, code: P5.portal_code });
  check(!!again.session, 'הזוג נכנס שוב עם אותו קוד');

  // ── ו. ניסיונות פריצה בדף הזוג ──
  const s6 = again.session;
  const other = await api({ action: 'portal_view', session: s6.slice(0, -3) + 'xyz' });
  check(!other.view, 'סשן זוג מזויף נדחה');
  const asStaff = await api({ action: 'load', token: s6 });
  check(!asStaff.db, 'סשן של זוג לא פותח את נתוני הצוות');
  const tries = [];
  for (let i = 0; i < 6; i++) tries.push(await api({ action: 'portal_login', portal_token: P5.portal_token, code: String(100000 + i) }, '10.1.1.' + (i + 1)));
  const locked = await api({ action: 'portal_login', portal_token: P5.portal_token, code: P5.portal_code }, '10.1.1.77');
  check(!locked.session, 'אחרי 5 קודים שגויים: הקישור ננעל, גם לקוד הנכון (מחשב אחר)');
  const act = await sql(`select count(*)::int c from activities where lead_id='P05' and text like '%ברצף%'`);
  check(act[0].c >= 1, 'הנעילה נרשמה ב"פעילות" שהצוות רואה');
  const guess = await api({ action: 'portal_login', portal_token: 'x'.repeat(40), code: '123456' });
  check(!guess.session, 'קישור מנוחש לא עובד');
  // זוג לא יכול לכתוב משימות צוות
  const w = await api({ action: 'upsert', token: s6, table: 'tasks', row: { id: 'hack', title: 'x', status: 'open', lead_id: 'P05' } });
  check(!!w.error && (await sql(`select count(*)::int c from tasks where id='hack'`))[0].c === 0, 'זוג לא יכול לכתוב לטבלאות הצוות');

  // ── ז. מסכים: 4 עובדים × 1366 / 1093, בלי גלילה הצידה, בלי שגיאות ──
  for (const [k, p] of Object.entries(U)) {
    for (const vp of [{ width: 1366, height: 768 }, { width: 1093, height: 560 }]) {
      await p.setViewportSize(vp);
      for (const path of ['/today', '/leads', '/events/view?id=P01']) {
        await p.goto(SITE + path, { waitUntil: 'networkidle' });
        await p.waitForTimeout(400);
        const okW = await noHScroll(p);
        if (!okW || path === '/events/view?id=P01') await p.screenshot({ path: `${OUT}/pilot-${k}-${vp.width}-${path.replace(/[^a-z0-9]/gi, '_')}.png` });
        if (!okW) check(false, `${k} ${vp.width} ${path}: גלילה הצידה`);
      }
    }
  }
  check(true, 'מסכים: 4 עובדים × 2 גדלים × 3 עמודים נבדקו לגלילה הצידה');
  const errs = Object.entries(U).flatMap(([k, p]) => p.errs.map((e) => k + ': ' + e));
  check(errs.length === 0, `אין שגיאות בדפדפנים${errs.length ? ' ← ' + errs.slice(0, 3).join(' | ') : ''}`);

  await br.close();
  console.log(bad.length ? `\n✗ ${bad.length} נכשלו` : `\n✓ כל ${n} הבדיקות עברו`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
