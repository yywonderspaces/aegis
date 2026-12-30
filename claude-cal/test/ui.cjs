// Drives the real page with made-up clients: node test/ui.cjs [screenshot folder]
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
(async () => {
  const shots = process.argv[2], b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1120, height: 900 }, deviceScaleFactor: 2 });
  const errors = []; p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && errors.push(m.text())); p.on('dialog', d => { errors.push('dialog'); d.dismiss(); });
  const shot = (n) => shots && p.screenshot({ path: `${shots}/${n}.png` });
  const db = (f, a) => p.evaluate(f, a), idle = () => p.waitForFunction(() => !document.querySelector('.status') || !/Syncing/.test(document.querySelector('.status').textContent));
  const sync = async () => { await p.click('text=Sync now'); await idle(); await p.waitForTimeout(60); };
  await p.goto('file://' + require('node:path').resolve(__dirname, '../dist/demo.html'));
  await p.click('text=Allow calendar access');
  await p.locator('.calendars input').first().check(); await p.click('text=Continue');
  await p.waitForSelector('.row');
  assert.equal(await db(() => demo.calls.filter(c => /write|saveOwn|delete/.test(c)).length), 0, 'nothing is written before the user asks');

  await p.click('.row:has-text("Review with Tan")');
  await p.locator('.gap input[type=text]').last().waitFor();
  await p.locator('.gap:has-text("Critical Illness coverage") input[type=checkbox]').check();
  await p.fill('[aria-label="Solution for No active Critical Illness coverage"]', 'AIA Beyond Critical Care');
  await shot('appointment');
  await p.click('text=Add to calendar'); await idle();
  const n1 = await db(() => demo.events[0].notes);
  assert.ok(n1.startsWith('Parking at B2') && n1.includes('Critical Illness coverage: AIA Beyond Critical Care') && n1.includes('Type: Annual review'), n1);

  await db(() => { demo.clients[0].todos.push({ id: 'z', text: 'Check school fees', done: false }); }); await sync();
  assert.ok((await db(() => demo.events[0].notes)).includes('Check school fees'), 'Aegis change reaches the calendar');
  await db(() => { demo.events[0].notes = demo.events[0].notes.replace('Check school fees', 'MINE'); demo.clients[0].todos.pop(); }); await sync();
  assert.ok((await db(() => demo.events[0].notes)).includes('MINE'), 'hand edits are kept');

  await p.click('.row:has-text("Siti Aminah proposal")'); await p.click('text=Add to calendar'); await idle();
  assert.equal(await db(() => demo.events[2].notes), '', 'invitees never see notes');
  assert.ok(await db(() => demo.own.some(o => o.tag === 'prep/e3' && o.notes.includes('AIA Example Plan'))));
  await db(() => { demo.events[2].start += 7200000; demo.events[2].end += 7200000; }); await sync();
  assert.ok(await db(() => demo.own.find(o => o.tag === 'prep/e3').start === demo.events[2].start), 'prep entry moves with the appointment');
  await db(() => { demo.events.splice(2, 1); }); await sync();
  assert.ok(!(await db(() => demo.own.some(o => o.tag.startsWith('prep/')))), 'cancelled appointment removes its prep entry');

  // scheduled in Aegis: created, given new details, moved by hand, then cancelled
  const appt = () => db(() => demo.own.find(o => o.tag === 'appt/a1'));
  await db(() => { const d = new Date(Date.now() + 9 * 86400000).toLocaleDateString('en-CA'); demo.clients[2].appointments = [{ id: 'a1', date: d, time: '10:00', minutes: 60, type: 'Estate planning', location: 'Bishan' }]; }); await sync();
  const a1 = await appt();
  assert.ok(a1 && a1.title === 'Estate planning: Lim Hui Fen' && a1.notes.includes('Type: Estate planning') && a1.location === 'Bishan', JSON.stringify(a1));
  await p.click('.row:has-text("Estate planning: Lim")'); await shot('from-aegis');
  await db(() => { demo.own.find(o => o.tag === 'appt/a1').notes += '\n\nMy own line'; demo.clients[2].appointments[0].time = '14:00'; }); await sync();
  assert.ok((await appt()).start === a1.start + 4 * 3600000 && (await appt()).notes.includes('My own line'), 'rescheduling keeps own notes');
  await db(() => { demo.own.find(o => o.tag === 'appt/a1').start += 1800000; }); const moved = (await appt()).start; await sync();
  assert.equal((await appt()).start, moved, 'a move made in Apple Calendar is kept');
  await db(() => { demo.clients[2].appointments = []; }); await sync();
  assert.equal(await appt(), undefined, 'cancelling in Aegis removes it');

  await p.click('.tab:has-text("Follow-ups")'); await shot('followups'); await p.click('text=Add to my calendar'); await idle();
  assert.equal(await db(() => demo.own.length), 3);
  await sync(); assert.equal(await db(() => demo.own.length), 3, 'no duplicates');
  await db(() => { demo.clients[0].referralsGiven[1].status = 'Client'; }); await sync();
  assert.equal(await db(() => demo.own.length), 2, 'finished follow-up is removed');
  await db(() => { demo.offline = true; }); await sync();
  assert.equal(await db(() => demo.own.length), 2, 'nothing changes when Aegis is offline');
  assert.ok(await p.locator('.error').count());
  await db(() => { demo.offline = false; demo.events[0].hasInvitees = true; }); await sync();
  await p.click('.tab:has-text("Appointments")'); await p.click('.row:has-text("Review with Tan")'); await p.click('text=Remove notes from the invitation'); await idle();
  assert.equal(await db(() => demo.events[0].notes), 'Parking at B2');
  await p.click('.tab:has-text("Suggestions")'); await shot('suggestions');
  await p.emulateMedia({ colorScheme: 'dark' }); await p.click('.tab:has-text("Appointments")'); await p.click('.row:has-text("Coffee")'); await shot('dark');
  assert.deepEqual(errors, []);
  await b.close(); console.log('ui passed');
})().catch(e => { console.error(e); process.exit(1); });
