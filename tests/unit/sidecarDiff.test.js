import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { diffSidecar, applyOps, checkOps, mergeSet } from '../../src/shared/sidecarDiff.js';
import { makeSplice, applySplice } from '../../src/shared/splice.js';

const hl = (id, extra = {}) => ({ id, color: 'amber', note: '', ...extra });
const wire = (value) => JSON.parse(JSON.stringify(value));
const merge = (base, theirs, mine) => applyOps(theirs, wire(diffSidecar(base, mine)));

describe('a sidecar diff round trips', () => {
  const base = { globalHash: 'g', tags: ['a', 'b'], excludedTags: [], highlights: [hl('a'), hl('b')], flashcards: [{ globalHash: 'c', level: 1 }], swatchColor: 'red' };
  const cases = {
    'an added highlight': { ...base, highlights: [...base.highlights, hl('n')] },
    'an edited highlight': { ...base, highlights: [hl('a', { color: 'green' }), hl('b')] },
    'a field that a highlight loses': { ...base, highlights: [{ id: 'a', color: 'amber' }, hl('b')] },
    'a field that a highlight gains': { ...base, highlights: [hl('a', { page: 2 }), hl('b')] },
    'a removed highlight': { ...base, highlights: [hl('b')] },
    'a removed card': { ...base, flashcards: [] },
    'changed tags': { ...base, tags: ['b', 'c'] },
    'a changed plain field': { ...base, swatchColor: 'blue' },
    'a new plain field': { ...base, cover: { kind: 'pattern' } },
    'a removed plain field': Object.fromEntries(Object.entries(base).filter(([k]) => k !== 'swatchColor')),
    'a removed list': Object.fromEntries(Object.entries(base).filter(([k]) => k !== 'highlights')),
    'a list that becomes null': { ...base, highlights: null },
    'a list with an item without a key': { ...base, highlights: [hl('a'), { color: 'x' }] },
    'a list with a repeated key': { ...base, highlights: [hl('a'), hl('a', { color: 'x' })] },
    'a tag list with a repeated tag': { ...base, tags: ['a', 'a'] },
    'no change': base,
  };
  for (const [name, next] of Object.entries(cases)) {
    test(name, () => {
      const before = wire(base);
      const { next: got, conflicts } = applyOps(base, wire(diffSidecar(base, next)));
      assert.deepEqual(got, next);
      assert.deepEqual(conflicts, []);
      assert.deepEqual(base, before, 'the input stays as it was');
    });
  }

  test('a list that did not exist', () => {
    assert.deepEqual(applyOps({}, wire(diffSidecar({}, { highlights: [hl('a')], tags: ['x'] }))).next, { highlights: [hl('a')], tags: ['x'] });
  });

  test('an empty list is the same as no list', () => {
    assert.deepEqual(diffSidecar({}, { highlights: [], tags: [] }), []);
    assert.deepEqual(applyOps({}, [{ op: 'remove', list: 'highlights', key: 'a' }, { op: 'exclude', set: 'tags', values: ['a'] }]).next, {});
  });

  test('key order and undefined are not changes', () => {
    assert.deepEqual(diffSidecar({ highlights: [{ id: 'a', color: 'x', box: { x: 1, y: 2 } }] }, { highlights: [{ box: { y: 2, x: 1 }, color: 'x', id: 'a', note: undefined }] }), []);
  });

  test('the same ops twice give the same result', () => {
    const next = { ...base, tags: ['b', 'c'], swatchColor: 'blue', highlights: [hl('a', { color: 'green' }), hl('n')], flashcards: [] };
    const ops = wire(diffSidecar(base, next));
    const once = applyOps(base, ops).next;
    const twice = applyOps(once, ops);
    assert.deepEqual(twice.next, once);
    assert.deepEqual(twice.conflicts, []);
  });
});

describe('two people change one sidecar', () => {
  const base = { tags: ['a'], highlights: [hl('a'), hl('b')] };

  test('different fields of one highlight both stay', () => {
    const { next, conflicts } = merge(base, { ...base, highlights: [hl('a', { note: 'x' }), hl('b')] }, { ...base, highlights: [hl('a', { color: 'green' }), hl('b')] });
    assert.deepEqual(next.highlights[0], hl('a', { note: 'x', color: 'green' }));
    assert.deepEqual(conflicts, []);
  });

  test('the same field of one highlight is the only conflict', () => {
    const { conflicts } = merge(base, { ...base, highlights: [hl('a', { color: 'blue' }), hl('b')] }, { tags: ['a', 'm'], highlights: [hl('a', { color: 'green' }), hl('b', { color: 'green' })] });
    assert.deepEqual(conflicts, [{ list: 'highlights', key: 'a', field: 'color' }]);
  });

  test('the same change to one field is no conflict', () => {
    const changed = { ...base, highlights: [hl('a', { color: 'green' }), hl('b')] };
    assert.deepEqual(merge(base, changed, changed).conflicts, []);
  });

  test('updatedAt never conflicts', () => {
    const { next, conflicts } = merge(base, { highlights: [hl('a', { updatedAt: '1' }), hl('b')] }, { ...base, highlights: [hl('a', { updatedAt: '2' }), hl('b')] });
    assert.deepEqual(conflicts, []);
    assert.equal(next.highlights[0].updatedAt, '2');
  });

  test('an edit of a removed highlight is a conflict, and a removal of one is not', () => {
    const theirs = { ...base, highlights: [hl('b')] };
    assert.deepEqual(merge(base, theirs, { ...base, highlights: [hl('a', { color: 'x' }), hl('b')] }).conflicts, [{ list: 'highlights', key: 'a' }]);
    assert.deepEqual(merge(base, theirs, theirs).conflicts, []);
  });

  test('an insert over a different item with the same key is a conflict', () => {
    const { conflicts } = merge(base, { ...base, highlights: [...base.highlights, hl('n', { color: 'x' })] }, { ...base, highlights: [...base.highlights, hl('n')] });
    assert.deepEqual(conflicts, [{ list: 'highlights', key: 'n' }]);
  });

  test('my own insert again, with other dates, is no conflict', () => {
    const theirs = { ...base, highlights: [...base.highlights, hl('n', { createdAt: '1', updatedAt: '1' })] };
    const { next, conflicts } = merge(base, theirs, { ...base, highlights: [...base.highlights, hl('n', { createdAt: '2', updatedAt: '2' })] });
    assert.deepEqual(conflicts, []);
    assert.deepEqual(next, theirs);
  });

  test('tags of both stay', () => {
    assert.deepEqual(merge(base, { ...base, tags: ['a', 't'] }, { ...base, tags: ['a', 'm'] }).next.tags, ['a', 't', 'm']);
  });

  test('a plain field that both change is a conflict', () => {
    assert.deepEqual(merge({ color: 'r' }, { color: 'g' }, { color: 'b' }).conflicts, [{ field: 'color' }]);
  });

  test('a list edit on a server list without keys is a conflict, not a crash', () => {
    const mine = { highlights: [hl('a', { color: 'x' }), hl('b')] };
    assert.deepEqual(merge(base, { highlights: 'broken' }, mine).conflicts, [{ list: 'highlights' }]);
    assert.deepEqual(merge(base, { highlights: [null, hl('a'), hl('a')] }, mine).conflicts, [{ list: 'highlights' }]);
  });

  test('mergeSet applies only what the user changed', () => {
    assert.deepEqual(mergeSet(['a'], ['b'], ['a', 't']), ['t', 'b']);
    assert.deepEqual(mergeSet(['a'], ['a', 't'], ['a', 't']), ['a', 't']);
  });
});

describe('op checks', () => {
  const bad = {
    'not an array': {},
    'an op that is null': [null],
    'an unknown op': [{ op: 'drop' }],
    'an unknown list': [{ op: 'remove', list: 'links', key: 'a' }],
    'an inherited list name': [{ op: 'remove', list: 'constructor', key: 'a' }],
    'an edit of the key': [{ op: 'edit', list: 'highlights', key: 'a', fields: [{ name: 'id', now: 'b' }] }],
    'an edit of globalHash': [{ op: 'edit', list: 'flashcards', key: 'a', fields: [{ name: 'globalHash', now: 'b' }] }],
    'a __proto__ field': [{ op: 'field', name: '__proto__', now: {} }],
    'a __proto__ edit': [{ op: 'edit', list: 'highlights', key: 'a', fields: [{ name: '__proto__', now: {} }] }],
    'an insert without its key': [{ op: 'insert', list: 'highlights', item: { color: 'x' } }],
    'an edit without fields': [{ op: 'edit', list: 'highlights', key: 'a' }],
    'a remove without a key': [{ op: 'remove', list: 'highlights' }],
    'a set that is unknown': [{ op: 'include', set: 'links', values: [] }],
    'set values that are not strings': [{ op: 'include', set: 'tags', values: [1] }],
    'a field without a name': [{ op: 'field', now: 1 }],
  };
  for (const [name, ops] of Object.entries(bad)) {
    test(`refuses ${name}`, () => assert.equal(typeof checkOps(ops), 'string'));
  }

  test('accepts every op that a diff makes', () => {
    const base = { tags: ['a'], highlights: [hl('a'), hl('b')], x: 1 };
    const next = { tags: ['b'], highlights: [hl('a', { color: 'x' }), hl('n')], y: 2 };
    assert.equal(checkOps(wire(diffSidecar(base, next))), null);
    assert.equal(checkOps([]), null);
  });
});

describe('a large sidecar', () => {
  const many = (n, extra) => Array.from({ length: n }, (_, i) => hl(`h${i}`, extra));

  test('one new highlight on 20 MB sends under 10 KB', () => {
    const base = { highlights: many(5000, { text: 'x'.repeat(4000) }) };
    assert.ok(JSON.stringify(base).length > 20e6);
    const ops = diffSidecar(base, { highlights: [...base.highlights, hl('mine')] });
    assert.ok(JSON.stringify(ops).length < 10_000);
  });

  test('5000 edits on 5000 items apply in under a second', () => {
    const base = { highlights: many(5000) };
    const ops = diffSidecar(base, { highlights: many(5000, { color: 'green' }) });
    const started = performance.now();
    assert.equal(applyOps(base, ops).next.highlights[4999].color, 'green');
    assert.ok(performance.now() - started < 1000);
  });
});

describe('a splice', () => {
  test('holds only the changed part', () => {
    assert.deepEqual(makeSplice('abc', 'abXc'), { at: 2, remove: 0, insert: 'X', length: 3 });
    assert.equal(makeSplice('abc', 'abc'), null);
  });

  for (const [before, after] of [['a😀b', 'a😁b'], ['a\r\nb\r\n', 'a\r\nc\r\n'], ['aaa', 'aaaa'], ['aaaa', 'aa'], ['', 'x'], ['x', ''], ['abab', 'ab']]) {
    test(`round trips ${JSON.stringify(before)} to ${JSON.stringify(after)}`, () => {
      assert.equal(applySplice(before, wire(makeSplice(before, after))), after);
    });
  }

  test('a long text with one changed line sends under 10 KB', () => {
    const lines = Array.from({ length: 100_000 }, (_, i) => `line ${i} ${'x'.repeat(45)}`);
    const before = lines.join('\n');
    assert.ok(before.length > 5e6);
    lines[50_000] = 'typed';
    const splice = makeSplice(before, lines.join('\n'));
    assert.ok(JSON.stringify(splice).length < 10_000);
    assert.equal(applySplice(before, splice), lines.join('\n'));
  });

  for (const splice of [{ at: 4, remove: 0, insert: '' }, { at: 2, remove: 2, insert: '' }, { at: -1, remove: 0, insert: '' }, { at: 0.5, remove: 0, insert: '' }, { at: 0, remove: -1, insert: '' }, { at: 0, remove: 0 }, { at: '0', remove: 0, insert: '' }, 'x']) {
    test(`refuses ${JSON.stringify(splice)}`, () => assert.throws(() => applySplice('abc', splice), RangeError));
  }
});
