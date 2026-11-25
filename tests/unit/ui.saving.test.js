import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHighlightSaver } from '../../src/ui/components/document/renderers/highlightSaver.js';
import { saveText, draftOf } from '../../src/ui/components/document/renderers/textSave.js';
import { settleDraft } from '../../src/ui/components/document/tabsState.js';
import { initClient, isItemConflict, isStale } from '../../src/ui/api/client.js';
import { mergeSet } from '../../src/shared/sidecarDiff.js';
import { mergeMetadata, readFile, readMetadata, saveDocument } from '../../src/ui/api/documents.js';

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
    calls = [];
    globalThis.fetch = async (url, opts = {}) => {
      calls.push({ url, method: opts.method ?? 'GET', body: opts.body ? JSON.parse(opts.body) : null, size: opts.body?.length ?? 0 });
      const next = replies.shift();
      if (!next) throw new Error(`no reply for ${opts.method} ${url}`);
      return next;
    };
  };
  const sidecarReply = (metadata, etag = '-.s1') => reply(200, metadata, { 'X-Flashback-ETag': etag });
  const opened = (metadata, { etag = '-.s1', content = null } = {}) => reply(200, { content, metadata, etag });
  const saved = (etag = '-.s2', fix = []) => reply(200, { ok: true, etag, fix });
  const methods = () => calls.map((c) => c.method);
  const add = (id) => (meta) => ({ ...meta, highlights: [...(meta.highlights ?? []), hl(id)] });
  let doc = 0;
  let path;
  beforeEach(() => { calls = []; path = `doc${doc += 1}.pdf`; initClient('http://api.test'); });
  afterEach(() => { globalThis.fetch = realFetch; });

  test('a failed read of the sidecar is an error, never an empty sidecar', async () => {
    answer(reply(502, { error: 'Bad gateway' }));
    await assert.rejects(readMetadata(path), /Bad gateway/);
    answer(reply(502, { error: 'Bad gateway' }));
    await assert.rejects(mergeMetadata(path, add('x')), /Bad gateway/);
    assert.deepEqual(methods(), ['GET']);
  });

  test('the version survives a proxy that weakens or drops the ETag header', async () => {
    for (const headers of [{ 'X-Flashback-ETag': '-.s1' }, { ETag: 'W/"-.s1"' }, { ETag: '-.s1' }]) {
      initClient('http://api.test');
      answer(reply(200, { tags: [] }, headers), saved());
      await mergeMetadata(path, add('x'));
      assert.equal(calls[1].body.base, '-.s1', JSON.stringify(headers));
    }
  });

  test('a sidecar that arrives without a version is not overwritten', async () => {
    answer(reply(200, { tags: [] }));
    await assert.rejects(mergeMetadata(path, add('x')), /version/i);
    assert.equal(calls.length, 1);
  });

  test('a document without a sidecar still gets one', async () => {
    answer(reply(404, { error: 'sidecar not found' }), saved());
    assert.deepEqual(await mergeMetadata(path, () => ({ tags: ['x'] })), { tags: ['x'] });
    assert.deepEqual(calls[1].body.ops, [{ op: 'include', set: 'tags', values: ['x'] }]);
  });

  test('a save after the document opened is one request under 10 KB for a 20 MB sidecar', async () => {
    const big = { highlights: Array.from({ length: 5000 }, (_, i) => hl(`h${i}`, { text: 'x'.repeat(4000) })) };
    answer(opened(big), saved());
    await readFile(path);
    const result = await mergeMetadata(path, add('mine'));
    assert.deepEqual(methods(), ['GET', 'PATCH']);
    assert.ok(calls[1].size < 10_000, `${calls[1].size} bytes`);
    assert.equal(result.highlights.length, 5001);
  });

  test('the next save starts from the fix of the server', async () => {
    answer(opened({ tags: [] }), saved('-.s2', [{ op: 'field', name: 'encoding', now: 'utf-8' }]), saved('-.s3'));
    await readFile(path);
    assert.deepEqual(await mergeMetadata(path, add('a')), { tags: [], highlights: [hl('a')], encoding: 'utf-8' });
    await mergeMetadata(path, add('b'));
    assert.deepEqual(methods(), ['GET', 'PATCH', 'PATCH']);
    assert.equal(calls[2].body.base, '-.s2');
    assert.deepEqual(calls[2].body.ops, [{ op: 'insert', list: 'highlights', item: hl('b') }]);
  });

  test('without a fix the save reads what the server has now', async () => {
    answer(opened({ highlights: [] }), reply(200, { ok: true, etag: '-.s9' }), sidecarReply({ highlights: [hl('theirs'), hl('mine')] }, '-.s9'));
    await readFile(path);
    assert.deepEqual(ids((await mergeMetadata(path, add('mine'))).highlights), ['theirs', 'mine']);
    assert.deepEqual(methods(), ['GET', 'PATCH', 'GET']);
  });

  test('a conflict on one item is an error, and the next try starts from the server', async () => {
    const items = [{ list: 'highlights', key: 'a', field: 'color' }];
    const recolor = (meta) => ({ ...meta, highlights: meta.highlights.map((h) => ({ ...h, color: 'green' })) });
    answer(
      opened({ highlights: [hl('a')] }), reply(409, { error: 'x', code: 'item_conflict', items, etag: '-.s2' }),
      sidecarReply({ highlights: [hl('a', { color: 'blue' })] }, '-.s2'), saved('-.s3'));
    await readFile(path);
    await assert.rejects(mergeMetadata(path, recolor), (err) => {
      assert.ok(isItemConflict(err));
      assert.deepEqual(err.items, items);
      return true;
    });
    await mergeMetadata(path, recolor);
    assert.deepEqual(methods(), ['GET', 'PATCH', 'GET', 'PATCH']);
    assert.deepEqual(calls[3].body.ops[0].fields, [{ name: 'color', was: 'blue', now: 'green' }]);
  });

  test('a lost connection keeps the copy, so the retry sends the same ops', async () => {
    answer(opened({ highlights: [] }));
    await readFile(path);
    await assert.rejects(mergeMetadata(path, add('a')));
    answer(saved());
    await mergeMetadata(path, add('a'));
    assert.deepEqual(methods(), ['PATCH']);
  });

  for (const [who, refusal] of [['an admin', () => reply(404, { code: 404, message: 'Url no encontrada' })], ['a collaborator', () => reply(403, { error: 'Forbidden' })]]) {
    test(`an older server gets the whole sidecar from ${who}, and is remembered`, async () => {
      answer(
        opened({ tags: ['a'] }), refusal(),
        sidecarReply({ tags: ['a', 't'] }, '-.s2'), reply(200, { ok: true, etag: '-.s3' }),
        sidecarReply({ tags: ['a', 't'], highlights: [hl('x')] }, '-.s3'), reply(200, { ok: true, etag: '-.s4' }));
      await readFile(path);
      const result = await mergeMetadata(path, add('x'));
      assert.deepEqual(result, { tags: ['a', 't'], highlights: [hl('x')] });
      await mergeMetadata(path, add('y'));
      assert.deepEqual(methods(), ['GET', 'PATCH', 'GET', 'PUT', 'GET', 'PUT']);
      assert.equal(calls[3].body.ifMatch, '-.s2');
      initClient('http://api.test');
      answer(sidecarReply({ tags: [] }), saved());
      await mergeMetadata(path, add('z'));
      assert.deepEqual(methods(), ['GET', 'PATCH']);
    });
  }

  test('an older server still gets a retry on a stale sidecar', async () => {
    answer(
      sidecarReply({ tags: [] }), reply(404, { code: 404 }),
      sidecarReply({ tags: [] }, '-.s1'), reply(409, { error: 'x', code: 'stale' }),
      sidecarReply({ tags: ['t'] }, '-.s2'), reply(200, { ok: true, etag: '-.s3' }));
    assert.deepEqual((await mergeMetadata(path, add('x'))).tags, ['t']);
  });

  test('a reader on a new server gets the refusal, and the server is not taken for an older one', async () => {
    answer(sidecarReply({}), reply(403, { error: 'Forbidden' }), sidecarReply({}), reply(403, { error: 'Forbidden: needs collaborator' }));
    await assert.rejects(mergeMetadata(path, add('x')), /needs collaborator/);
    answer(sidecarReply({}), saved());
    await mergeMetadata(path, add('x'));
    assert.deepEqual(methods(), ['GET', 'PATCH']);
  });

  test('a missing document on a new server is an error, and no PUT follows', async () => {
    answer(sidecarReply({}), reply(404, { error: 'Document not found' }));
    await assert.rejects(mergeMetadata(path, add('x')), /not found/);
    assert.deepEqual(methods(), ['GET', 'PATCH']);
  });

  test('a transform that mutates its input still sends its change', async () => {
    answer(sidecarReply({ highlights: [] }), saved());
    await mergeMetadata(path, (meta) => { meta.highlights.push(hl('x')); return meta; });
    assert.equal(calls[1].body.ops.length, 1);
  });

  test('an unchanged sidecar sends nothing', async () => {
    answer(sidecarReply({ tags: ['a'] }));
    assert.deepEqual(await mergeMetadata(path, (meta) => ({ ...meta })), { tags: ['a'] });
    assert.deepEqual(methods(), ['GET']);
  });

  test('a folder is read before each save', async () => {
    answer(sidecarReply({ swatchColor: 'red' }), saved(), sidecarReply({ swatchColor: 'blue' }), saved());
    await mergeMetadata(path, (meta) => ({ ...meta, swatchColor: 'green' }), true);
    await mergeMetadata(path, (meta) => ({ ...meta, swatchColor: 'green' }), true);
    assert.deepEqual(methods(), ['GET', 'PATCH', 'GET', 'PATCH']);
    assert.equal(calls[3].body.isFolder, true);
  });

  test('a tag change sends only that tag', async () => {
    answer(sidecarReply({ tags: ['a', 't'] }), saved());
    await mergeMetadata(path, (meta) => ({ ...meta, tags: mergeSet(['a'], ['a', 'm'], meta.tags ?? []) }));
    assert.deepEqual(calls[1].body.ops, [{ op: 'include', set: 'tags', values: ['m'] }]);
  });

  describe('a text', () => {
    const text = Array.from({ length: 100_000 }, (_, i) => `line ${i} ${'x'.repeat(45)}`).join('\n');
    const edited = text.replace('line 50000 ', 'typed ');
    const save = (body, transform = (meta) => meta, base = { body: text, etag: 'b1.s1' }) => saveDocument(path, { base, body }, transform);
    const openText = async (...replies) => {
      answer(opened({ tags: ['a'] }, { etag: 'b1.s1', content: text }), ...replies);
      await readFile(path);
    };

    test('one typed line in a 5 MB text sends under 10 KB', async () => {
      await openText(saved('b2.s2'));
      const result = await save(edited, add('x'));
      assert.deepEqual(methods(), ['GET', 'PATCH']);
      assert.ok(text.length > 5e6 && calls[1].size < 10_000, `${calls[1].size} bytes`);
      assert.equal(result.etag, 'b2.s2');
      assert.deepEqual(result.metadata.highlights, [hl('x')]);
    });

    test('the request names the version of each half', async () => {
      await openText(saved('b1.s5'), saved('b2.s6'));
      await mergeMetadata(path, add('x'));
      await save(edited);
      assert.equal(calls[2].body.base, 'b1.s5');
    });

    test('no change sends nothing', async () => {
      await openText();
      assert.equal((await save(text)).etag, 'b1.s1');
      assert.deepEqual(methods(), ['GET']);
    });

    test('a splice that does not fit becomes the whole text', async () => {
      await openText(reply(409, { error: 'x', code: 'splice_mismatch' }), saved('b2.s2'));
      await save(edited);
      assert.equal(calls[2].body.content, edited);
      assert.equal(calls[2].body.splice, undefined);
      assert.equal(calls[2].body.base, 'b1.s1');
    });

    test('a newer body on the server is a stale error', async () => {
      await openText(reply(409, { error: 'x', code: 'stale', etag: 'b9.s1' }));
      await assert.rejects(save(edited), (err) => isStale(err) && err.etag === 'b9.s1');
    });

    test('an older server gets the whole text and the fresh sidecar', async () => {
      await openText(reply(404, { code: 404 }), opened({ tags: ['a', 't'] }, { etag: 'b1.s7', content: text }), reply(200, { ok: true, etag: 'b2.s8' }));
      const result = await save(edited, add('x'));
      assert.deepEqual(methods(), ['GET', 'PATCH', 'GET', 'PUT']);
      assert.equal(calls[3].body.content, edited);
      assert.equal(calls[3].body.ifMatch, 'b1.s1');
      assert.deepEqual(calls[3].body.metadata, { tags: ['a', 't'], highlights: [hl('x')] });
      assert.equal(result.etag, 'b2.s8');
    });

    test('an older server that cannot be read gets no write', async () => {
      await openText(reply(404, { code: 404 }), reply(502, { error: 'Bad gateway' }));
      await assert.rejects(save(edited), /Bad gateway/);
      assert.deepEqual(methods(), ['GET', 'PATCH', 'GET']);
    });
  });
});
