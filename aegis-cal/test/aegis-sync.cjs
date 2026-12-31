// Two devices sharing one made-up online copy, driven through the real Aegis page:
//   node test/aegis-sync.cjs [screenshot folder]     (needs Playwright, and react, react-dom, papaparse in AEGIS_LIBS)
const { chromium, devices } = require('playwright');
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const libs = process.env.AEGIS_LIBS, html = fs.readFileSync(path.resolve(__dirname, '../../index.html'), 'utf8');
const LIB = { 'react.production.min.js': 'react/umd/', 'react-dom.production.min.js': 'react-dom/umd/', 'papaparse.min.js': 'papaparse/' };
const day = (n) => new Date(Date.now() + 8 * 3600000 + n * 86400000).toISOString().slice(0, 10);
const person = (id, name, x = {}) => ({ id, name, dob: '1985-06-01', gender: 'Male', policies: [], investments: [], lifeEvents: [], notes: [], todos: [], relationships: [], estate: {}, cpf: {}, ...x });
let row, online = true, tick = 0;
const reset = () => { online = true; row = { updated_at: '2026-01-01T00:00:00.1+00:00', data: { settings: {}, clients: [
  person('a', 'Test Tan', { phone: '+65 8000 0000', dob: `1986${day(0).slice(4)}`, priorityNote: 'Children first', todos: [{ id: 't1', text: 'Send form', done: false }], appointments: [{ id: 'p1', date: day(0), time: '23:30', minutes: 60, type: 'Annual review', location: 'Tampines Mall' }, { id: 'p2', date: day(1), time: '10:00', minutes: 60, type: 'Catch-up', location: 'Zoom' }] }),
  person('b', 'Test Lim', { referralsGiven: [{ id: 'r', name: 'Test Ong', status: 'New', followUpDate: day(-1), phone: '8000 0001', createdAt: day(-9) }] })] } }; };
(async () => {
  const b = await chromium.launch(), errors = [];
  const open = async (opts) => {
    const x = await b.newContext({ serviceWorkers: 'block', ...opts });
    await x.route('**/*', (r) => {
      const q = r.request(), u = new URL(q.url()), f = u.pathname.split('/').pop();
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
      if (u.host === 'aegis.test') return r.fulfill({ contentType: 'text/html', body: html });
      if (LIB[f]) return r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(libs, LIB[f], f), 'utf8') });
      if (!u.host.endsWith('supabase.co')) return r.abort();
      if (q.method() === 'OPTIONS') return r.fulfill({ status: 200, headers: cors });
      if (!online) return r.abort('internetdisconnected');
      const json = (body, status = 200) => r.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
      if (q.method() === 'GET') return json(row ? [u.searchParams.get('select') === 'updated_at' ? { updated_at: row.updated_at } : row] : []);
      if (q.method() === 'POST') { if (row) return json({}, 409); row = { data: q.postDataJSON()[0].data }; }
      else { if (!row || u.searchParams.get('updated_at') !== `eq.${row.updated_at}`) return json([]); row = { data: q.postDataJSON().data }; }
      row.updated_at = `2026-01-01T00:00:01.${++tick}+00:00`;
      return json([{ updated_at: row.updated_at }]);
    });
    await x.addInitScript(() => { if (location.protocol === 'about:') return; if (!localStorage.aegis_session) localStorage.aegis_session = JSON.stringify({ access_token: 'x', refresh_token: 'x', expires_at: Date.now() + 9e6 }); });
    const p = await x.newPage(); p.setDefaultTimeout(5000); p.on('pageerror', e => errors.push(e.message));
    p.go = async (h) => { await p.goto('about:blank'); await p.goto(`http://aegis.test/${h}`); await p.waitForFunction(() => /Test (Tan|Lim)|Today|Clients/.test(document.body.innerText) && !/Loading your practice/.test(document.body.innerText)); await p.waitForTimeout(300); };
    return p;
  };
  const get = (id) => row.data.clients.find(c => c.id === id);
  const iphone = { ...devices['iPhone 14'] }; delete iphone.defaultBrowserType;

  // both open the same data, then edit different fields of one client
  reset();
  const mac = await open({ viewport: { width: 1440, height: 900 } }), ph = await open(iphone);
  await mac.go('#/client/a/profile'); await ph.go('#/today');
  await ph.getByPlaceholder('Which client?').click(); await ph.locator('[data-client-picker-portal]').getByText('Test Tan').click();
  await ph.getByPlaceholder('What happened').fill('Met at the mall'); await ph.getByRole('button', { name: 'Save note' }).click(); await ph.waitForTimeout(900);
  assert.equal(get('a').notes.length, 1, 'phone note saved');
  await mac.locator('input[value="Test Tan"]').first().fill('Test Tan W'); await mac.waitForTimeout(1200);
  assert.equal(get('a').name, 'Test Tan W'); assert.equal(get('a').notes[0].text, 'Met at the mall', 'an older copy no longer overwrites the note');
  assert.ok(await mac.getByText('Changes from your other device were added.').count());

  // the phone picks the change up by itself on return
  await ph.evaluate(() => document.activeElement.blur()); await ph.waitForTimeout(3100); await ph.evaluate(() => window.dispatchEvent(new Event('focus'))); await ph.waitForTimeout(600);
  assert.ok(await ph.getByText('Test Tan W').count(), 'refreshes on return');

  // offline work survives closing the app, and combines with what changed meanwhile
  online = false;
  await ph.getByLabel('Mark done: Send form').click(); await ph.waitForTimeout(900);
  assert.ok(await ph.getByText("Can't reach the online copy").count());
  await ph.go('#/today'); assert.equal(await ph.getByLabel('Mark done: Send form').count(), 0, 'offline change survives a restart');
  online = true; await mac.locator('input[value="Test Tan W"]').first().fill('Test Tan X'); await mac.waitForTimeout(900);
  await ph.go('#/today'); await ph.waitForTimeout(900);
  assert.equal(get('a').todos[0].done, true); assert.equal(get('a').name, 'Test Tan X'); assert.equal(get('a').notes.length, 1);

  // same field on both: this device wins and says so
  await mac.waitForTimeout(3100); await mac.evaluate(() => { document.activeElement.blur(); window.dispatchEvent(new Event('focus')); }); await mac.waitForTimeout(500);
  row.data = structuredClone(row.data); get('a').name = 'Other name'; row.updated_at = 'elsewhere';
  await mac.locator('input[value="Test Tan X"]').first().fill('My name'); await mac.waitForTimeout(1200);
  assert.equal(get('a').name, 'My name'); assert.ok(await mac.getByText('Changed on two devices: My name').count());

  // started with no connection and no copy: an edit must never replace the online data
  reset(); online = false;
  const fresh = await open({ viewport: { width: 1200, height: 800 } });
  await fresh.goto('http://aegis.test/#/clients'); await fresh.waitForTimeout(900);
  await fresh.getByRole('button', { name: /Add client|New client/ }).first().click(); await fresh.locator('.fixed input').first().fill('Test New');
  await fresh.locator('.fixed button').filter({ hasText: /add|save/i }).last().click(); await fresh.waitForTimeout(900);
  online = true; await fresh.evaluate(() => window.dispatchEvent(new Event('online'))); await fresh.waitForTimeout(1200);
  assert.deepEqual(row.data.clients.map(c => c.name).sort(), ['Test Lim', 'Test New', 'Test Tan']);

  // work an earlier version left behind is offered, not lost
  reset();
  const old = await open({ viewport: { width: 1200, height: 800 } });
  await old.addInitScript((c) => { if (location.protocol === 'about:') return; if (!sessionStorage.seeded) { sessionStorage.seeded = 1; localStorage.aegis_cache_clients = c; localStorage.aegis_cache_settings = '{}'; localStorage.aegis_cache_unsyncedSince = '2026-01-01T00:00:00Z'; } }, JSON.stringify([person('z', 'Test Old')]));
  await old.goto('http://aegis.test/#/clients'); await old.waitForTimeout(1200); await old.getByText("Add this device's data").click(); await old.waitForTimeout(1200);
  assert.equal(row.data.clients.length, 3); assert.equal(await old.evaluate(() => localStorage.aegis_cache_clients), undefined);

  // screens
  const shots = process.argv[2], shot = (p, n) => shots && p.screenshot({ path: `${shots}/${n}.png` });
  reset(); await ph.go('');
  assert.ok(ph.url().endsWith('#/today'), 'phones start on Today'); await ph.getByRole('button', { name: 'Prep' }).first().click(); await shot(ph, 'today');
  const fits = async (n) => assert.ok(await ph.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${n} fits the screen`);
  await fits('today'); await ph.evaluate(() => scrollTo(0, 900)); await shot(ph, 'today-2');
  await ph.locator('.tabbar button', { hasText: 'More' }).click(); await shot(ph, 'more'); await ph.locator('.more-sheet button', { hasText: 'Tracking' }).click(); await ph.waitForTimeout(400); await fits('tracking'); await shot(ph, 'tracking');
  for (const [t, n] of [['Clients', 'clients'], ['Referrals', 'referrals'], ['Dashboard', 'dashboard']]) { await ph.locator('.tabbar button', { hasText: t }).click(); await ph.waitForTimeout(400); await fits(n); await shot(ph, n); }
  await ph.go('#/client/a/profile'); await fits('client'); await shot(ph, 'client'); await ph.getByRole('button', { name: /Schedule/ }).click(); await shot(ph, 'schedule');
  await mac.go('#/today'); await shot(mac, 'mac-today'); await mac.go('#/dashboard'); await shot(mac, 'mac-dashboard');
  const pad = { ...devices['iPad Pro 11'] }; delete pad.defaultBrowserType; const ip = await open(pad); await ip.go('#/today'); await shot(ip, 'ipad-today');
  assert.deepEqual(errors, []);
  await b.close(); console.log('aegis sync passed');
})().catch(e => { console.error(e); process.exit(1); });
