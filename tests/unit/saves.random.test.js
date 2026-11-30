import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { diffSidecar, applyOps, checkOps } from '../../src/shared/sidecarDiff.js';
import { makeSplice, applySplice } from '../../src/shared/splice.js';
import { mergeText } from '../../src/ui/components/document/renderers/mergeText.js';
import { locateQuote, snapshot } from '../../src/ui/components/document/renderers/highlightAnchors.js';

const RUNS = 400;

/** A fixed seed, so a failure names the run that repeats it. */
function random(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n) => Math.floor(next() * n);
  return { int, pick: (list) => list[int(list.length)], chance: (p) => next() < p, shuffle: (list) => list.map((v) => [next(), v]).sort((a, b) => a[0] - b[0]).map(([, v]) => v) };
}

const wire = (value) => JSON.parse(JSON.stringify(value));
const COLORS = ['amber', 'green', 'blue', 'pink'];
const FIELDS = ['color', 'note', 'start'];
const TAGS = ['a', 'b', 'c', 'd', 'e', 'f'];

function sidecar(r) {
  const meta = {};
  if (r.chance(0.9)) {
    meta.highlights = r.shuffle(['h0', 'h1', 'h2', 'h3', 'h4', 'h5']).slice(0, r.int(7))
      .map((id) => ({ id, color: r.pick(COLORS), note: r.chance(0.5) ? `n${r.int(9)}` : undefined, start: r.int(100), box: { x: r.int(9), y: r.int(9) } }));
  }
  if (r.chance(0.8)) meta.tags = r.shuffle(TAGS).slice(0, r.int(4));
  if (r.chance(0.5)) meta.swatch = r.pick(COLORS);
  if (r.chance(0.3)) meta.flashcards = [{ globalHash: 'c1', level: r.int(5) }];
  return wire(meta);
}

/** Sorted lists and sets, because a merge keeps the order of neither. */
function normal(meta) {
  const out = wire(meta);
  if (out.highlights) out.highlights.sort((x, y) => x.id.localeCompare(y.id));
  if (out.flashcards) out.flashcards.sort((x, y) => x.globalHash.localeCompare(y.globalHash));
  for (const set of ['tags', 'excludedTags']) if (out[set]) out[set].sort();
  for (const name of ['highlights', 'tags', 'flashcards']) if (Array.isArray(out[name]) && !out[name].length) delete out[name];
  return out;
}

/** Edits of a sidecar. Each one names what it touches, so two sides can be kept apart. */
function edits(r, base, side, taken) {
  const list = [];
  const free = (key) => !taken.has(key) && (taken.add(key), true);
  for (let n = r.int(5); n > 0; n -= 1) {
    const kind = r.pick(['field', 'remove', 'insert', 'tag', 'swatch']);
    const h = r.pick(base.highlights ?? []);
    if (kind === 'field' && h) {
      const field = r.pick(FIELDS);
      if (!taken.has(`item:${h.id}`) && free(`${h.id}.${field}`)) {
        taken.add(`touch:${h.id}`);
        const value = `${side}${r.int(99)}`;
        list.push((m) => { m.highlights.find((x) => x.id === h.id)[field] = value; });
      }
    } else if (kind === 'remove' && h) {
      if (!taken.has(`touch:${h.id}`) && free(`item:${h.id}`)) {
        taken.add(`touch:${h.id}`);
        list.push((m) => { m.highlights = m.highlights.filter((x) => x.id !== h.id); });
      }
    } else if (kind === 'insert') {
      const id = `${side}-${list.length}`;
      const color = r.pick(COLORS);
      list.push((m) => { (m.highlights ??= []).push({ id, color }); });
    } else if (kind === 'tag') {
      const tag = r.pick(TAGS);
      if (free(`tag:${tag}`)) {
        list.push((m) => {
          const tags = m.tags ?? [];
          m.tags = tags.includes(tag) ? tags.filter((x) => x !== tag) : [...tags, tag];
        });
      }
    } else if (kind === 'swatch' && free('swatch')) {
      list.push((m) => { m.swatch = `${side}-swatch`; });
    }
  }
  return (meta) => { const m = wire(meta); for (const e of list) e(m); return m; };
}

describe('random sidecars', () => {
  test('a diff applied to its base gives the next sidecar', () => {
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const r = random(seed);
      const [a, b] = [sidecar(r), sidecar(r)];
      const ops = wire(diffSidecar(a, b));
      assert.equal(checkOps(ops), null, `seed ${seed}`);
      const { next, conflicts } = applyOps(a, ops);
      assert.deepEqual(conflicts, [], `seed ${seed}`);
      assert.deepEqual(normal(next), normal(b), `seed ${seed}`);
      assert.deepEqual(normal(applyOps(next, ops).next), normal(b), `seed ${seed}: twice`);
    }
  });

  test('changes of two people to different things all stay', () => {
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const r = random(seed);
      const base = sidecar(r);
      const taken = new Set();
      const theirs = edits(r, base, 'T', taken);
      const mine = edits(r, base, 'M', taken);
      const { next, conflicts } = applyOps(theirs(base), wire(diffSidecar(base, mine(base))));
      assert.deepEqual(conflicts, [], `seed ${seed}`);
      assert.deepEqual(normal(next), normal(mine(theirs(base))), `seed ${seed}`);
    }
  });

  test('the same field changed to two values is a conflict on that field only', () => {
    let checked = 0;
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const r = random(seed);
      const base = sidecar(r);
      const h = r.pick(base.highlights ?? []);
      if (!h) continue;
      const field = r.pick(FIELDS);
      const set = (value) => (m) => ({ ...m, highlights: m.highlights.map((x) => (x.id === h.id ? { ...x, [field]: value } : x)) });
      const { conflicts } = applyOps(set('theirs')(base), wire(diffSidecar(base, set('mine')(base))));
      assert.deepEqual(conflicts, [{ list: 'highlights', key: h.id, field }], `seed ${seed}`);
      checked += 1;
    }
    assert.ok(checked > RUNS / 2);
  });
});

const CHARS = ['a', 'b', ' ', '\n', '\r\n', 'é', '😀', '😁', '́', 'ab'];
const text = (r, n) => Array.from({ length: n }, () => r.pick(CHARS)).join('');

describe('random splices', () => {
  test('a splice turns one text into the other', () => {
    for (let seed = 1; seed <= RUNS * 5; seed += 1) {
      const r = random(seed);
      const before = text(r, r.int(40));
      const at = r.int(before.length + 1);
      const after = before.slice(0, at) + text(r, r.int(6)) + before.slice(at + r.int(5));
      const splice = wire(makeSplice(before, after));
      assert.equal(splice === null ? before : applySplice(before, splice), after, `seed ${seed}`);
    }
  });
});

describe('random text merges', () => {
  const lines = (n) => Array.from({ length: n }, (_, i) => `line ${i}`);

  /** Edits at places three or more lines apart, each given to one side. */
  function plan(r, n) {
    const anchors = [];
    for (let p = r.int(3); p < n; p += 3 + r.int(4)) anchors.push(p);
    return anchors.map((p) => ({ p, side: r.chance(0.5) ? 'mine' : 'theirs', kind: r.pick(['replace', 'delete', 'insert']) }));
  }
  const apply = (base, list) => {
    const out = [];
    base.forEach((line, i) => {
      const e = list.find((x) => x.p === i);
      if (!e) out.push(line);
      else if (e.kind === 'replace') out.push(`${e.side} ${i}`);
      else if (e.kind === 'insert') out.push(`${e.side} new ${i}`, line);
    });
    return out;
  };

  test('edits that are apart all stay, whatever the line ends', () => {
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const r = random(seed);
      const base = lines(5 + r.int(40));
      const edits = plan(r, base.length);
      const eol = r.chance(0.3) ? '\r' : '';
      const join = (list) => list.map((l) => l + eol).join('\n') + (r.chance(0.5) ? '\n' : '');
      const end = join(['']).slice(1);
      const as = (list) => list.map((l) => l + eol).join('\n') + end;
      const got = mergeText(as(base), as(apply(base, edits.filter((e) => e.side === 'mine'))), as(apply(base, edits.filter((e) => e.side === 'theirs'))));
      assert.equal(got, as(apply(base, edits)), `seed ${seed}`);
    }
  });

  test('the same line changed by both never merges silently', () => {
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const r = random(seed);
      const base = lines(3 + r.int(30));
      const i = r.int(base.length);
      const with_ = (word) => base.map((l, j) => (j === i ? word : l)).join('\n');
      assert.equal(mergeText(base.join('\n'), with_('mine'), with_('theirs')), null, `seed ${seed}`);
    }
  });

  test('my own text again is never a conflict', () => {
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const r = random(seed);
      const base = lines(3 + r.int(30));
      const mine = apply(base, plan(r, base.length).map((e) => ({ ...e, side: 'mine' }))).join('\n');
      assert.equal(mergeText(base.join('\n'), mine, mine), mine, `seed ${seed}`);
    }
  });
});

describe('random highlight places', () => {
  const words = (r, n) => Array.from({ length: n }, () => `w${r.int(1e6)}`).join(' ');

  test('a highlight follows its text when other text moves it', () => {
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const r = random(seed);
      const quote = words(r, 1 + r.int(r.chance(0.3) ? 80 : 6));
      const before = words(r, r.int(20));
      const after = words(r, r.int(20));
      const original = `${before} ${quote} ${after}`;
      const start = before.length + 1;
      const h = { start, end: start + quote.length, text: snapshot(quote) };
      const shift = words(r, 1 + r.int(10));
      const moved = r.chance(0.5) ? `${shift} ${original}` : `${original} ${shift}`;
      const at = moved.indexOf(quote);
      assert.deepEqual(locateQuote(moved, h), { start: at, end: at + quote.length }, `seed ${seed}`);
    }
  });
});
