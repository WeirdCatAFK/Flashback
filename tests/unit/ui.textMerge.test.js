import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { snapshot, locateQuote, mergeRegistry } from '../../src/ui/components/document/renderers/highlightAnchors.js';
import { mergeText } from '../../src/ui/components/document/renderers/mergeText.js';

const passage = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
const at = (text, start, quote) => ({ start, end: start + quote.length, text: snapshot(quote) });

describe('where a highlight is in a text', () => {
  test('a highlight longer than its stored quote stays at its own offsets', () => {
    const text = `before ${passage} after`;
    assert.ok(passage.length > 240);
    assert.deepEqual(locateQuote(text, at(text, 7, passage)), { start: 7, end: 7 + passage.length });
  });

  test('it moves with its text', () => {
    const text = `before ${passage} after`;
    assert.deepEqual(locateQuote(`0123456789${text}`, at(text, 7, passage)), { start: 17, end: 17 + passage.length });
  });

  test('a short quote moves with its text', () => {
    assert.deepEqual(locateQuote('xx the cat', { start: 4, end: 7, text: 'cat' }), { start: 7, end: 10 });
  });

  test('a repeated quote goes to the nearest place', () => {
    const text = `${' '.repeat(5)}cat${' '.repeat(92)}cat`;
    assert.deepEqual(locateQuote(text, { start: 98, end: 101, text: 'cat' }), { start: 100, end: 103 });
    assert.deepEqual(locateQuote(text, { start: 7, end: 10, text: 'cat' }), { start: 5, end: 8 });
  });

  test('a selection with spaces around it keeps its own offsets', () => {
    assert.deepEqual(locateQuote('a cat b', { start: 1, end: 6, text: 'cat' }), { start: 1, end: 6 });
  });

  test('a quote that is gone, or a highlight without offsets, is nowhere', () => {
    assert.equal(locateQuote('a dog', { start: 2, end: 5, text: 'cat' }), null);
    assert.equal(locateQuote('a cat', { text: 'cat' }), null);
  });

  test('a clipped quote near the end never passes the end of the text', () => {
    const text = `x${passage}`;
    const found = locateQuote(text.slice(0, 260), { start: 5, end: 5 + passage.length, text: snapshot(passage) });
    assert.deepEqual(found, { start: 1, end: 260 });
  });
});

describe('the highlights that an editor shows', () => {
  const entry = (id, extra = {}) => ({ id, color: 'amber', text: 'cat', start: 0, end: 3, note: 'n', createdAt: '1', updatedAt: '1', ...extra });
  const mark = (extra = {}) => ({ color: 'amber', text: 'cat', start: 0, end: 3, ...extra });

  test('a highlight that did not change stays as it is', () => {
    const existing = [entry('a'), entry('b')];
    assert.deepEqual(mergeRegistry(new Map([['a', mark()], ['b', mark()]]), existing), existing);
  });

  test('a long highlight that did not change stays as it is', () => {
    const existing = [entry('a', { text: snapshot(passage) })];
    assert.deepEqual(mergeRegistry(new Map([['a', mark({ text: passage })]]), existing), existing);
  });

  test('only the changed highlight gets a new date', () => {
    const [a, b] = mergeRegistry(new Map([['a', mark({ color: 'green' })], ['b', mark()]]), [entry('a'), entry('b')]);
    assert.equal(a.color, 'green');
    assert.equal(a.note, 'n');
    assert.notEqual(a.updatedAt, '1');
    assert.equal(b.updatedAt, '1');
  });

  test('a new mark becomes a highlight, and a highlight without a mark goes', () => {
    const list = mergeRegistry(new Map([['n', mark()]]), [entry('a')]);
    assert.deepEqual(list.map((h) => h.id), ['n']);
    assert.ok(list[0].createdAt);
  });
});

describe('a merge of two texts', () => {
  test('edits of different lines both stay', () => {
    assert.equal(mergeText('a\nb\nc', 'A\nb\nc', 'a\nb\nC'), 'A\nb\nC');
  });

  test('the same line changed differently does not merge', () => {
    assert.equal(mergeText('a\nb\nc', 'a\nX\nc', 'a\nY\nc'), null);
  });

  test('the same change on both sides appears once', () => {
    assert.equal(mergeText('a\nb\nc', 'a\nX\nc\nmine', 'a\nX\nc'), 'a\nX\nc\nmine');
  });

  test('my own save that lost its answer is not a conflict', () => {
    assert.equal(mergeText('a\nb', 'a\nmine', 'a\nmine'), 'a\nmine');
    assert.equal(mergeText('a\nb\nc\nd', 'a\nmine\nc\nmore', 'a\nmine\nc\nd'), 'a\nmine\nc\nmore');
  });

  test('a side that did not change gives the other side', () => {
    assert.equal(mergeText('a', 'a', 'b'), 'b');
    assert.equal(mergeText('a', 'b', 'a'), 'b');
  });

  test('line ends stay', () => {
    assert.equal(mergeText('a\r\nb\r\nc\r\n', 'A\r\nb\r\nc\r\n', 'a\r\nb\r\nC\r\n'), 'A\r\nb\r\nC\r\n');
    assert.equal(mergeText('a\nb\nc\n', 'a\nb\nc\nmine\n', 'A\nb\nc\n'), 'A\nb\nc\nmine\n');
  });

  test('lines removed and added far apart both count', () => {
    assert.equal(mergeText('1\n2\n3\n4\n5\n6', '2\n3\n4\n5\n6', '1\n2\n3\n4\n5\nx\n6'), '2\n3\n4\n5\nx\n6');
  });

  test('lines named like object properties are only text', () => {
    assert.equal(mergeText('__proto__\nconstructor\nc', 'A\nconstructor\nc', '__proto__\nconstructor\nC'), 'A\nconstructor\nC');
  });

  test('every pair of edits that are apart merges to both', () => {
    const base = Array.from({ length: 12 }, (_, i) => `line ${i % 3}`);
    const edit = (lines, i, word) => lines.map((line, j) => (j === i ? word : line));
    for (let i = 0; i < 12; i += 1) {
      for (let j = 0; j < 12; j += 1) {
        if (Math.abs(i - j) < 2) continue;
        const got = mergeText(base.join('\n'), edit(base, i, 'mine').join('\n'), edit(base, j, 'theirs').join('\n'));
        assert.equal(got, edit(edit(base, i, 'mine'), j, 'theirs').join('\n'), `${i} ${j}`);
      }
    }
  });

  test('a text above the limit does not merge, unless one side did not change', () => {
    const big = 'x'.repeat(2_000_001);
    assert.equal(mergeText(big, `${big}\nmine`, `theirs\n${big}`), null);
    assert.equal(mergeText(big, big, `theirs\n${big}`), `theirs\n${big}`);
  });

  test('two texts with nothing in common give up in under two seconds', () => {
    const lines = (word) => Array.from({ length: 60_000 }, (_, i) => `${word} ${i}`).join('\n');
    const started = performance.now();
    assert.equal(mergeText(lines('base'), lines('mine'), lines('theirs')), null);
    assert.ok(performance.now() - started < 2000, `${performance.now() - started} ms`);
  });
});
