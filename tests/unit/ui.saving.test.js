import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHighlightSaver } from '../../src/ui/components/document/renderers/highlightSaver.js';
import { saveText, draftOf } from '../../src/ui/components/document/renderers/textSave.js';
import { settleDraft } from '../../src/ui/components/document/tabsState.js';
import { initClient } from '../../src/ui/api/client.js';
import { mergeMetadata, readMetadata } from '../../src/ui/api/documents.js';

const hl = (id, extra = {}) => ({ id, color: 'amber', ...extra });
const ids = (list) => list.map((h) => h.id);

function server(metadata) {
  const state = { metadata, fail: null, writes: 0 };
  state.write = async (transform) => {
    if (state.fail) throw state.fail;
    state.writes += 1;
    state.metadata = transform(state.metadata);
    return state.metadata;
  };
  return state;
}

describe('highlight saver', () => {
  test('a highlight that someone else added since the load survives a save', async () => {
    const s = server({ highlights: [hl('a')] });
    const saver = createHighlightSaver();
    saver.load(s.metadata.highlights);
    s.metadata = { highlights: [hl('a'), hl('theirs')] };
    saver.record([hl('a'), hl('mine')]);
    await saver.flush(s.write);
    assert.deepEqual(ids(s.metadata.highlights), ['a', 'theirs', 'mine']);
    assert.deepEqual(ids(saver.current()), ['a', 'theirs', 'mine']);
  });

  test('a removal removes only that highlight', async () => {
    const s = server({ highlights: [hl('a'), hl('b')] });
    const saver = createHighlightSaver();
    saver.load(s.metadata.highlights);
    s.metadata = { highlights: [hl('a'), hl('b'), hl('theirs')] };
    saver.record([hl('b')]);
    await saver.flush(s.write);
    assert.deepEqual(ids(s.metadata.highlights), ['b', 'theirs']);
  });

  test('a recolor keeps a note that someone else wrote on the same highlight', async () => {
    const s = server({ highlights: [hl('a', { note: '' })] });
    const saver = createHighlightSaver();
    saver.load(s.metadata.highlights);
    s.metadata = { highlights: [hl('a', { note: 'theirs' })] };
    saver.record([hl('a', { note: '', color: 'green' })]);
    await saver.flush(s.write);
    assert.deepEqual(s.metadata.highlights, [hl('a', { note: 'theirs', color: 'green' })]);
  });

  test('an edit to a highlight that someone else removed brings it back', async () => {
    const s = server({ highlights: [hl('a')] });
    const saver = createHighlightSaver();
    saver.load(s.metadata.highlights);
    s.metadata = { highlights: [] };
    saver.record([hl('a', { text: 'note' })]);
    await saver.flush(s.write);
    assert.deepEqual(s.metadata.highlights, [hl('a', { text: 'note' })]);
  });

  test('a failed save keeps its changes, and the next save sends them', async () => {
    const s = server({ highlights: [hl('a')] });
    const saver = createHighlightSaver();
    saver.load(s.metadata.highlights);
    s.fail = new Error('offline');
    saver.record([hl('a'), hl('mine')]);
    await assert.rejects(saver.flush(s.write), /offline/);
    s.fail = null;
    await saver.flush(s.write);
    assert.deepEqual(ids(s.metadata.highlights), ['a', 'mine']);
  });

  test('a reload after a failed save shows the unsaved change and can still save it', async () => {
    const s = server({ highlights: [hl('a')] });
    const saver = createHighlightSaver();
    saver.load(s.metadata.highlights);
    s.fail = new Error('offline');
    saver.record([hl('a'), hl('mine')]);
    await assert.rejects(saver.flush(s.write));
    s.fail = null;
    assert.deepEqual(ids(saver.load([hl('a'), hl('theirs')])), ['a', 'theirs', 'mine']);
    s.metadata = { highlights: [hl('a'), hl('theirs')] };
    await saver.flush(s.write);
    assert.deepEqual(ids(s.metadata.highlights), ['a', 'theirs', 'mine']);
  });

  test('a highlight added and removed while the first save is in flight stays removed', async () => {
    const s = server({ highlights: [] });
    const saver = createHighlightSaver();
    saver.load([]);
    saver.record([hl('mine')]);
    const first = saver.flush(s.write);
    saver.record([]);
    const second = saver.flush(s.write);
    await Promise.all([first, second]);
    assert.deepEqual(s.metadata.highlights, []);
    assert.deepEqual(saver.current(), []);
  });

  test('a change to other sidecar fields goes with the save and survives a failure', async () => {
    const s = server({ highlights: [hl('a')], flashcards: [1, 2] });
    const saver = createHighlightSaver();
    saver.load(s.metadata.highlights);
    s.fail = new Error('offline');
    saver.record([], (meta) => ({ ...meta, flashcards: [2] }));
    await assert.rejects(saver.flush(s.write));
    s.fail = null;
    await saver.flush(s.write);
    assert.deepEqual(s.metadata, { highlights: [], flashcards: [2] });
  });

  test('nothing pending writes nothing', async () => {
    const s = server({ highlights: [hl('a')] });
    const saver = createHighlightSaver();
    saver.load(s.metadata.highlights);
    saver.record([hl('a')]);
    assert.equal(await saver.flush(s.write), null);
    assert.equal(s.writes, 0);
  });
});

describe('text save', () => {
  const reconcile = (kept) => (existing) => ({ highlights: existing.filter((h) => kept.includes(h.id)) });
  const args = (over = {}) => ({
    path: 'a.md', body: 'new', etag: 'e1.s1', seen: new Set(['a']), reconcile: reconcile(['a']),
    readFile: async () => ({ metadata: { highlights: [hl('a')], flashcards: [1], tags: ['t'] } }),
    updateFile: async () => ({ etag: 'e2.s2' }),
    ...over,
  });

  test('a failed read of the sidecar stops the save, so the cards and tags stay', async () => {
    let wrote = false;
    await assert.rejects(saveText(args({
      readFile: async () => { throw new Error('offline'); },
      updateFile: async () => { wrote = true; },
    })), /offline/);
    assert.equal(wrote, false);
  });

  test('a save keeps the cards, the tags and a highlight that this editor never saw', async () => {
    let sent = null;
    await saveText(args({
      readFile: async () => ({ metadata: { highlights: [hl('a'), hl('theirs')], flashcards: [1], tags: ['t'] } }),
      updateFile: async (_path, _body, metadata) => { sent = metadata; return { etag: 'e2.s2' }; },
    }));
    assert.deepEqual(sent, { highlights: [hl('a'), hl('theirs')], flashcards: [1], tags: ['t'] });
  });

  test('a save removes a highlight that this editor had and no longer has', async () => {
    let sent = null;
    await saveText(args({
      reconcile: reconcile([]),
      updateFile: async (_path, _body, metadata) => { sent = metadata; return { etag: 'e2.s2' }; },
    }));
    assert.deepEqual(sent.highlights, []);
  });

  test('the save names the version the edit started from, except when the user overwrites', async () => {
    const seen = [];
    const updateFile = async (_p, _b, _m, { ifMatch }) => { seen.push(ifMatch); return { etag: 'x' }; };
    await saveText(args({ updateFile }));
    await saveText(args({ updateFile, force: true }));
    assert.deepEqual(seen, ['e1.s1', undefined]);
  });

  test('a restored draft keeps the version it started from, not the one on the server now', () => {
    const draft = { content: 'mine', etag: 'old.s' };
    assert.deepEqual(draftOf(draft, { content: 'theirs', etag: 'new.s', metadata: { tags: [] } }), {
      body: 'mine', etag: 'old.s', metadata: { tags: [] },
    });
    assert.deepEqual(draftOf(draft, null), { body: 'mine', etag: 'old.s', metadata: {} });
  });
});

describe('settling a draft', () => {
  const drafts = () => new Map([['a.md', { content: 'typed more', etag: 'e1' }]]);

  test('a draft equal to what was saved goes away', () => {
    assert.equal(settleDraft(drafts(), 'a.md', 'typed more', 'e2').has('a.md'), false);
  });

  test('text typed during the save stays, based on the version that the save made', () => {
    assert.deepEqual(settleDraft(drafts(), 'a.md', 'typed', 'e2').get('a.md'), { content: 'typed more', etag: 'e2' });
  });
});

describe('sidecar requests', () => {
  const realFetch = globalThis.fetch;
  let calls;
  const reply = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers });
  const answer = (...replies) => {
    globalThis.fetch = async (url, opts = {}) => {
      calls.push({ url, method: opts.method ?? 'GET', body: opts.body ? JSON.parse(opts.body) : null });
      return replies.shift();
    };
  };
  beforeEach(() => { calls = []; initClient('http://api.test'); });
  afterEach(() => { globalThis.fetch = realFetch; });

  test('a failed read of the sidecar is an error, never an empty sidecar', async () => {
    answer(reply(502, { error: 'Bad gateway' }));
    await assert.rejects(readMetadata('a.pdf'), /Bad gateway/);
  });

  test('the version survives a proxy that weakens or drops the ETag header', async () => {
    for (const headers of [{ 'X-Flashback-ETag': '-.s1' }, { ETag: 'W/"-.s1"' }, { ETag: '-.s1' }]) {
      calls = [];
      answer(reply(200, { tags: [] }, headers), reply(200, { ok: true }));
      await mergeMetadata('a.pdf', (meta) => meta);
      assert.equal(calls[1].body.ifMatch, '-.s1', JSON.stringify(headers));
    }
  });

  test('a sidecar that arrives without a version is not overwritten', async () => {
    answer(reply(200, { tags: [] }), reply(200, { ok: true }));
    await assert.rejects(mergeMetadata('a.pdf', (meta) => meta), /version/i);
    assert.equal(calls.length, 1);
  });

  test('a document without a sidecar still gets one', async () => {
    answer(reply(404, { error: 'sidecar not found' }), reply(200, { ok: true }));
    await mergeMetadata('a.pdf', () => ({ tags: ['x'] }));
    assert.deepEqual(calls[1].body.metadata, { tags: ['x'] });
  });
});
