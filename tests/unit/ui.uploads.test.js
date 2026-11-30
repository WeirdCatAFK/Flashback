import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chunkRanges, pollWait, RETRY_WAITS_MS } from '../../src/ui/api/uploadPlan.js';
import { initClient } from '../../src/ui/api/client.js';
import { uploadFile } from '../../src/ui/api/uploads.js';

const MB = 1024 * 1024;

describe('chunk ranges', () => {
  test('cover every byte once, for any size', () => {
    for (const size of [0, 1, 8 * MB - 1, 8 * MB, 8 * MB + 1, 2 * 1024 * MB]) {
      const ranges = chunkRanges(size, 8 * MB);
      assert.equal(ranges[0].start, 0, String(size));
      assert.equal(ranges.at(-1).end, size, String(size));
      ranges.forEach((r, i) => {
        assert.equal(r.index, i);
        if (i) assert.equal(r.start, ranges[i - 1].end);
        assert.ok(r.end - r.start <= 8 * MB);
      });
    }
    assert.equal(chunkRanges(0, 8 * MB).length, 1, 'an empty file is one empty chunk');
    assert.equal(chunkRanges(8 * MB + 1, 8 * MB).length, 2);
  });

  test('wait longer between polls, up to 5 s', () => {
    assert.deepEqual([0, 1, 4, 20].map(pollWait), [1000, 2000, 5000, 5000]);
    assert.deepEqual(RETRY_WAITS_MS, [1000, 2000, 4000, 8000, 16000]);
  });
});

/** A server in memory that answers the upload routes, with switches to make it fail. */
function fakeServer({ chunkSize = 4, older = false } = {}) {
  const s = { chunks: new Map(), state: 'open', calls: [], failPut: new Map(), polls: 0, jobPolls: 1, chunkSize, deleted: false, legacy: null };
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  globalThis.fetch = async (url, opts = {}) => {
    const { pathname } = new URL(url);
    const method = opts.method ?? 'GET';
    s.calls.push(`${method} ${pathname}`);
    if (older) return json(404, { code: 404, message: 'Url no encontrada' });
    if (method === 'POST' && pathname === '/api/uploads') {
      const body = JSON.parse(opts.body);
      s.size = body.size;
      s.target = body.target;
      s.count = Math.max(1, Math.ceil(body.size / chunkSize));
      return json(201, { id: 'u1', chunkSize, chunks: s.count });
    }
    const put = pathname.match(/^\/api\/uploads\/u1\/(\d+)$/);
    if (put && method === 'PUT') {
      const index = Number(put[1]);
      const fail = s.failPut.get(index);
      if (fail) {
        s.failPut.set(index, fail.times - 1 > 0 ? { ...fail, times: fail.times - 1 } : undefined);
        if (fail.status === 'network') throw new TypeError('fetch failed');
        if (fail.status === 'stored-then-lost') { s.chunks.set(index, Buffer.from(opts.body)); throw new TypeError('fetch failed'); }
        return json(fail.status, { error: 'refused' });
      }
      const bytes = Buffer.from(opts.body);
      const hash = opts.headers['X-Flashback-Chunk-Sha256'];
      if (hash && hash !== createHash('sha256').update(bytes).digest('hex')) return json(400, { error: 'hash' });
      s.chunks.set(index, bytes);
      return json(200, { received: index });
    }
    if (method === 'GET' && pathname === '/api/uploads/u1') {
      s.polls += 1;
      if (s.state === 'processing' && s.polls > s.jobPolls) s.state = s.outcome ?? 'done';
      if (s.state === 'open') return json(200, { state: 'open', received: [...s.chunks.keys()].sort() });
      if (s.state === 'done') return json(200, { state: 'done', result: { ok: true, imported: 1 } });
      if (s.state === 'failed') return json(200, { state: 'failed', error: 'The zip is broken.' });
      return json(200, { state: 'processing' });
    }
    if (method === 'POST' && pathname === '/api/uploads/u1/complete') {
      s.polls = 0;
      s.state = 'processing';
      return json(202, { state: 'processing' });
    }
    if (method === 'DELETE' && pathname === '/api/uploads/u1') {
      s.deleted = true;
      return json(200, { ok: true });
    }
    return json(500, { error: `unexpected ${method} ${pathname}` });
  };
  s.assembled = () => Buffer.concat([...s.chunks.keys()].sort((a, b) => a - b).map((i) => s.chunks.get(i)));
  return s;
}

describe('uploading a file', () => {
  const realFetch = globalThis.fetch;
  const realXhr = globalThis.XMLHttpRequest;
  const noWait = { sleep: async () => {} };
  const file = (text) => new File([text], 'notes.pdf');
  let progress;
  const onProgress = (pct) => progress.push(pct);

  beforeEach(() => { progress = []; initClient('http://api.test', 'token'); });
  afterEach(() => { globalThis.fetch = realFetch; globalThis.XMLHttpRequest = realXhr; });

  test('sends every chunk with its hash, completes, and returns the result', async () => {
    const s = fakeServer();
    const result = await uploadFile(file('abcdefghijklmn'), { kind: 'document', parentPath: '' }, onProgress, noWait);
    assert.deepEqual(result, { ok: true, imported: 1 });
    assert.equal(s.assembled().toString(), 'abcdefghijklmn');
    assert.deepEqual(s.target, { kind: 'document', parentPath: '' });
    assert.equal(s.calls.filter((c) => c.startsWith('PUT')).length, 4);
    assert.ok(s.calls.includes('POST /api/uploads/u1/complete'));
  });

  test('reports progress that only rises, and ends at 100', async () => {
    fakeServer();
    await uploadFile(file('abcdefghijklmn'), { kind: 'document', parentPath: '' }, onProgress, noWait);
    assert.deepEqual([...progress].sort((a, b) => a - b), progress);
    assert.equal(progress.at(-1), 100);
    assert.ok(progress.every((p) => p < 100 || p === progress.at(-1)));
  });

  test('sends an empty file as one empty chunk', async () => {
    const s = fakeServer();
    await uploadFile(file(''), { kind: 'document', parentPath: '' }, onProgress, noWait);
    assert.deepEqual(s.calls.filter((c) => c.startsWith('PUT')), ['PUT /api/uploads/u1/0']);
  });

  test('retries a chunk that the connection lost', async () => {
    const s = fakeServer();
    s.failPut.set(1, { status: 'network', times: 2 });
    s.failPut.set(2, { status: 503, times: 1 });
    await uploadFile(file('abcdefghijklmn'), { kind: 'document', parentPath: '' }, onProgress, noWait);
    assert.equal(s.assembled().toString(), 'abcdefghijklmn');
  });

  test('asks the server what it has after a long outage, and sends only what is missing', async () => {
    const s = fakeServer();
    s.failPut.set(1, { status: 'network', times: RETRY_WAITS_MS.length + 1 });
    s.failPut.set(3, { status: 'stored-then-lost', times: RETRY_WAITS_MS.length + 1 });
    await uploadFile(file('abcdefghijklmn'), { kind: 'document', parentPath: '' }, onProgress, noWait);
    assert.equal(s.assembled().toString(), 'abcdefghijklmn');
    assert.ok(s.calls.includes('GET /api/uploads/u1'));
  });

  test('gives up after five minutes without progress, and drops the session', async () => {
    const s = fakeServer();
    s.failPut.set(0, { status: 'network', times: Infinity });
    let clock = 0;
    const options = { sleep: async (ms) => { clock += ms; }, now: () => clock };
    await assert.rejects(uploadFile(file('abcd'), { kind: 'document', parentPath: '' }, onProgress, options), /fetch failed/);
    assert.ok(clock >= 5 * 60 * 1000 && clock < 7 * 60 * 1000, `gave up after ${clock} ms`);
    assert.equal(s.deleted, true);
  });

  test('stops at once on a refusal that a retry cannot fix', async () => {
    const s = fakeServer();
    s.failPut.set(0, { status: 403, times: 1 });
    await assert.rejects(uploadFile(file('abcd'), { kind: 'document', parentPath: '' }, onProgress, noWait), /refused/);
    assert.equal(s.calls.filter((c) => c === 'PUT /api/uploads/u1/0').length, 1);
    assert.equal(s.deleted, true);
  });

  test('waits for a long import, and keeps polling through a dropped connection', async () => {
    const s = fakeServer();
    s.jobPolls = 6;
    const poll = globalThis.fetch;
    let dropped = 0;
    globalThis.fetch = async (url, opts) => {
      if ((opts?.method ?? 'GET') === 'GET' && s.state === 'processing' && dropped < 2) { dropped += 1; throw new TypeError('fetch failed'); }
      return poll(url, opts);
    };
    const result = await uploadFile(file('abcd'), { kind: 'package', targetPath: '' }, onProgress, noWait);
    assert.deepEqual(result, { ok: true, imported: 1 });
    assert.equal(dropped, 2);
  });

  test('reports an import that failed on the server', async () => {
    const s = fakeServer();
    s.outcome = 'failed';
    await assert.rejects(uploadFile(file('abcd'), { kind: 'package', targetPath: '' }, onProgress, noWait), /The zip is broken/);
  });

  test('sends the whole file the old way to an older server', async () => {
    fakeServer({ older: true });
    const sent = [];
    globalThis.XMLHttpRequest = class {
      open(method, url) { this.url = url; }
      setRequestHeader() {}
      send(form) {
        sent.push({ url: this.url, fields: Object.fromEntries([...form.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : v.name])) });
        this.upload.onprogress?.({ lengthComputable: true, loaded: 4, total: 4 });
        this.status = 201;
        this.responseText = '{"ok":true}';
        this.onload();
      }
      upload = {};
    };
    assert.deepEqual(await uploadFile(file('abcd'), { kind: 'document', parentPath: 'Folder' }, onProgress, noWait), { ok: true });
    assert.deepEqual(sent, [{ url: 'http://api.test/api/documents/import', fields: { file: 'notes.pdf', name: 'notes.pdf', parentPath: 'Folder' } }]);
    await uploadFile(file('abcd'), { kind: 'package', targetPath: 'T' }, onProgress, noWait);
    assert.deepEqual(sent[1], { url: 'http://api.test/api/documents/import/zip', fields: { file: 'notes.pdf', name: 'notes.pdf', targetPath: 'T' } });
  });
});
