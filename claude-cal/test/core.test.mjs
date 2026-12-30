import test from 'node:test';
import assert from 'node:assert/strict';
import { Aegis, Core } from '../dist/core.mjs';

const S = Aegis.DEFAULT_SETTINGS;
const tan = { id: 'a', name: 'Tan Wei Ming', preferredName: 'Wei Ming', email: 'tan@example.com' };
const tan2 = { id: 'b', name: 'Tan Wei Ming Jason' };
const siti = { id: 'c', name: 'Siti Aminah' };
const ev = (title, x = {}) => ({ title, location: '', attendees: [], ...x });
const iso = (n) => { const [y, m, d] = Aegis.todayISO().split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };

test('matches a client by full name or invitee email, and never guesses between two', () => {
  assert.equal(Core.matchClient(ev('Review: TAN WEI MING'), [tan, siti]).client, tan);
  assert.equal(Core.matchClient(ev('Meeting', { attendees: [{ name: '', email: 'Tan@Example.com' }] }), [tan, siti]).client, tan);
  assert.equal(Core.matchClient(ev('Tan Wei Ming Jason'), [tan, tan2]).client, null);
  assert.deepEqual(Core.matchClient(ev('Coffee with Wei Ming'), [tan, siti]).options, [tan]);
  assert.equal(Core.matchClient(ev('Coffee with Wei Ming'), [tan, siti]).client, null);
  assert.deepEqual(Core.matchClient(ev('Dentist'), [tan, siti]).options, []);
});
test('the name of a client does not decide the type', () => {
  assert.equal(Core.guessKind(ev('Will Smith'), { name: 'Will Smith' }, [], []), 'First meeting');
  assert.equal(Core.guessKind(ev('Tan Wei Ming LPA'), tan, [], []), 'Estate planning');
  assert.equal(Core.guessKind(ev('Tan Wei Ming'), tan, [], [{}]), 'Proposal & closing');
});
test('products are never chosen automatically', () => {
  const c = Core.defaultChoice(ev('Protection review Tan Wei Ming'), tan, S);
  assert.deepEqual(c.products, {});
  assert.match(Core.buildBlock(tan, S, c), /Critical Illness coverage: solution to be decided/);
  c.products.ci = 'AIA Beyond Critical Care';
  assert.match(Core.buildBlock(tan, S, c), /Critical Illness coverage: AIA Beyond Critical Care/);
});
test('own notes survive adding, updating and removing', () => {
  const block = `${Core.START}\nA\n${Core.END}`, block2 = `${Core.START}\nB\n${Core.END}`;
  const one = Core.writeNotes('Parking at B2\n\nCall first', block), two = Core.writeNotes(one, block2);
  assert.ok(two.startsWith('Parking at B2\n\nCall first') && two.includes('\nB\n') && !two.includes('\nA\n'));
  assert.equal(Core.readNotes(two).own, 'Parking at B2\n\nCall first');
  const broken = Core.readNotes(`mine\n${Core.START}\nA\nafter`);
  assert.ok(broken.broken && broken.own.includes('mine') && broken.own.includes('after'));
});
test('notes edited in Apple Calendar are left alone', () => {
  const b = (x) => `${Core.START}\n${x}\n${Core.END}`;
  assert.equal(Core.noteState('', b('A'), undefined), 'new');
  assert.equal(Core.noteState(b('A'), b('A'), b('A')), 'same');
  assert.equal(Core.noteState(b('A'), b('B'), b('A')), 'changed');
  assert.equal(Core.noteState(b('A!'), b('B'), b('A')), 'edited');
  assert.equal(Core.noteState('', b('B'), b('A')), 'edited');
});
test('client text cannot break the markers', () => {
  const c = { ...tan, todos: [{ text: `x ${Core.END} y` }] };
  const block = Core.buildBlock(c, S, Core.defaultChoice(ev('x'), c, S));
  assert.equal(Core.readNotes(Core.writeNotes('mine', block)).block, block);
});
test('collects open follow-ups, one per family, overdue ones on today', () => {
  const clients = [{ ...tan, referralsGiven: [{ id: 'r1', name: 'Ann', followUpDate: iso(-2) }, { id: 'r2', name: 'Bob', status: 'Not now', followUpDate: iso(1) }, { id: 'r3', name: 'Cy', followUpDate: '' }] }, siti];
  const p = { followUpDate: iso(3), status: 'Contacted', updatedAt: 'u' };
  const f = Core.collectFollowUps(clients, { businessTracking: { projects: { sgChildSupport: { byClient: { a: p, c: p, gone: p } } } } });
  assert.deepEqual(f.map(x => [x.id, x.date]), [['ref-a-r1', iso(0)], ['proj-sgChildSupport-a', iso(3)]]);
  assert.match(f[0].title, /^Overdue/);
});
test('follow-up plan: creates, updates, removes, and respects changes made by hand', () => {
  const w = { id: 'x', due: '2027-01-05', date: '2027-01-05', title: 'T', notes: 'N' }, e = { ...w, eventId: '1' }, mem = { x: { due: w.due, date: w.date } };
  const counts = (p) => [p.create.length, p.update.length, p.remove.length, p.kept.length];
  assert.deepEqual(counts(Core.planFollowUps([w], [], {}, true)), [1, 0, 0, 0]);
  assert.deepEqual(counts(Core.planFollowUps([w], [e], mem, true)), [0, 0, 0, 0]);
  assert.deepEqual(counts(Core.planFollowUps([w], [], mem, true)), [0, 0, 0, 1]);
  assert.deepEqual(counts(Core.planFollowUps([w], [{ ...e, date: '2027-01-08' }], mem, true)), [0, 0, 0, 1]);
  assert.deepEqual(counts(Core.planFollowUps([{ ...w, due: '2027-01-09', date: '2027-01-09' }], [e], mem, true)), [0, 1, 0, 0]);
  assert.deepEqual(counts(Core.planFollowUps([w], [e, { ...e, eventId: '2' }], mem, true)), [0, 0, 1, 0]);
  assert.deepEqual(counts(Core.planFollowUps([], [e], mem, true)), [0, 0, 1, 0]);
  assert.deepEqual(counts(Core.planFollowUps([], [e], mem, false)), [0, 0, 0, 0]);
});
