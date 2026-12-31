// The rules Aegis uses to combine changes from two devices, taken from ../../index.html.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const part = src.slice(src.indexOf('const isRecord = '), src.indexOf('/* CPF contribution rates and allocation'));
const { mergeChanges, sameData } = new Function(`${part}; return { mergeChanges, sameData };`)();
const merge = (b, m, t) => { const clashes = []; return { out: mergeChanges(b, m, t, p => clashes.push(p.join('.'))), clashes }; };
const c = (id, x = {}) => ({ id, name: id, phone: '', notes: [], ...x });

test('edits to different clients and different fields are all kept', () => {
  const { out, clashes } = merge([c('a'), c('b')], [c('a', { phone: '1' }), c('b')], [c('a', { name: 'A2' }), c('b', { phone: '2' })]);
  assert.deepEqual(out, [c('a', { phone: '1', name: 'A2' }), c('b', { phone: '2' })]);
  assert.deepEqual(clashes, []);
});
test('notes and clients added on both devices are kept, in order', () => {
  const { out } = merge([c('a', { notes: [{ id: '1' }] })], [c('a', { notes: [{ id: '1' }, { id: 'm' }] }), c('x')], [c('a', { notes: [{ id: '1' }, { id: 't' }] }), c('y')]);
  assert.deepEqual(out[0].notes.map(n => n.id).sort(), ['1', 'm', 't']);
  assert.deepEqual(out.map(o => o.id).sort(), ['a', 'x', 'y']);
});
test('a removal is kept, unless the other device edited the same thing', () => {
  assert.deepEqual(merge([c('a'), c('b')], [c('b')], [c('a'), c('b', { phone: '1' })]).out, [c('b', { phone: '1' })]);
  assert.deepEqual(merge([c('a'), c('b')], [c('b')], [c('a', { phone: '9' }), c('b')]).out.map(x => x.id).sort(), ['a', 'b']);
  assert.deepEqual(merge([c('a')], [c('a', { phone: '9' })], []).out, [c('a', { phone: '9' })]);
});
test('the same field changed twice keeps this device and is reported', () => {
  const { out, clashes } = merge([c('a')], [c('a', { phone: '1', updatedAt: 1 })], [c('a', { phone: '2', updatedAt: 2 })]);
  assert.equal(out[0].phone, '1');
  assert.deepEqual(clashes, ['0.a.phone'].map(() => 'a.phone'));
});
test('lists without ids: words combine, equal-length tables merge row by row', () => {
  assert.deepEqual(merge(['x', 'y'], ['x', 'y', 'm'], ['y', 't']).out.sort(), ['m', 't', 'y']);
  assert.deepEqual(merge([{ r: 1 }, { r: 2 }], [{ r: 5 }, { r: 2 }], [{ r: 1 }, { r: 6 }]).out, [{ r: 5 }, { r: 6 }]);
});
test('reordering on one device survives an addition on the other', () => {
  assert.deepEqual(merge([c('a'), c('b')], [c('b'), c('a')], [c('a'), c('b'), c('z')]).out.map(x => x.id), ['b', 'z', 'a']);
});
test('key order and blanks lost in saving are not changes', () => {
  assert.ok(sameData({ a: 1, b: undefined, n: NaN }, { n: null, a: 1 }));
  assert.ok(!sameData({ a: 1 }, { a: 1, b: 0 }));
});
test('random edits: every one-sided change survives', () => {
  let seed = 7; const rnd = (n) => (seed = (seed * 16807) % 2147483647) % n;
  for (let i = 0; i < 300; i++) {
    const base = Array.from({ length: 6 }, (_, k) => c(`c${k}`, { v: 0, w: 0, notes: [] }));
    const m = structuredClone(base), t = structuredClone(base), k = rnd(6), j = rnd(6);
    m[k].v = i + 1; m[k].notes.push({ id: `m${i}` }); t[j].w = i + 1; t[j].notes.push({ id: `t${i}` });
    const out = merge(base, m, t).out;
    assert.equal(out[k].v, i + 1); assert.equal(out[j].w, i + 1);
    assert.equal(out.flatMap(x => x.notes).length, 2);
  }
});
