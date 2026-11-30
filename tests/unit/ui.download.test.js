import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { initClient, downloadInRanges } from '../../src/ui/api/client.js';

const noWait = { sleep: async () => {}, rangeSize: 8 };

/** A file server in memory. It can ignore ranges, hide Content-Range, drop answers, or change the file midway. */
function server(content, { ranges = true, exposeRange = true } = {}) {
  const s = { content: Buffer.from(content), etag: '"v1"', calls: [], drop: new Map(), changeAfter: null };
  globalThis.fetch = async (url, opts = {}) => {
    const range = opts.headers?.Range;
    s.calls.push(range ?? 'all');
    if (s.changeAfter !== null && s.calls.length > s.changeAfter) { s.content = Buffer.from('a new file entirely'); s.etag = '"v2"'; s.changeAfter = null; }
    if (s.drop.get(range) > 0) { s.drop.set(range, s.drop.get(range) - 1); throw new TypeError('fetch failed'); }
    if (url.includes('missing')) return new Response(JSON.stringify({ error: 'not found' }), { status: 404 });
    const headers = { ETag: s.etag };
    if (!range || !ranges) return new Response(s.content, { status: 200, headers });
    const [, from, to] = range.match(/bytes=(\d+)-(\d+)/).map(Number);
    if (from >= s.content.length) return new Response('', { status: 416 });
    const end = Math.min(to, s.content.length - 1);
    if (exposeRange) headers['Content-Range'] = `bytes ${from}-${end}/${s.content.length}`;
    return new Response(s.content.subarray(from, end + 1), { status: 206, headers });
  };
  return s;
}

describe('downloading a file in ranges', () => {
  const realFetch = globalThis.fetch;
  const text = (buf) => Buffer.from(buf).toString();
  beforeEach(() => initClient('http://api.test', 'token'));
  afterEach(() => { globalThis.fetch = realFetch; });

  test('joins the ranges into the exact file', async () => {
    const s = server('abcdefghijklmnopqrstuvwxyz');
    assert.equal(text(await downloadInRanges('/api/documents/raw?path=a.epub', noWait)), 'abcdefghijklmnopqrstuvwxyz');
    assert.deepEqual(s.calls, ['bytes=0-7', 'bytes=8-15', 'bytes=16-23', 'bytes=24-25']);
  });

  test('sends a lost range again', async () => {
    const s = server('abcdefghijklmnopqrstuvwxyz');
    s.drop.set('bytes=8-15', 2);
    assert.equal(text(await downloadInRanges('/api/documents/raw?path=a.epub', noWait)), 'abcdefghijklmnopqrstuvwxyz');
  });

  test('starts over when the file changes midway, and never mixes two versions', async () => {
    const s = server('abcdefghijklmnopqrstuvwxyz');
    s.changeAfter = 2;
    assert.equal(text(await downloadInRanges('/api/documents/raw?path=a.epub', noWait)), 'a new file entirely');
  });

  test('takes the whole file from a server that ignores ranges', async () => {
    const s = server('abcdefghijklmnopqrstuvwxyz', { ranges: false });
    assert.equal(text(await downloadInRanges('/api/documents/raw?path=a.epub', noWait)), 'abcdefghijklmnopqrstuvwxyz');
    assert.equal(s.calls.length, 1);
  });

  test('takes the whole file when the size of the file cannot be read', async () => {
    const s = server('abcdefghijklmnopqrstuvwxyz', { exposeRange: false });
    assert.equal(text(await downloadInRanges('/api/documents/raw?path=a.epub', noWait)), 'abcdefghijklmnopqrstuvwxyz');
    assert.deepEqual(s.calls, ['bytes=0-7', 'all']);
  });

  test('downloads an empty file', async () => {
    server('');
    assert.equal((await downloadInRanges('/api/documents/raw?path=a.epub', noWait)).byteLength, 0);
  });

  test('reuses a copy that it already has when the version matches, after one small range', async () => {
    const s = server('abcdefghijklmnopqrstuvwxyz');
    const known = { etag: '"v1"', buffer: new TextEncoder().encode('the kept copy').buffer };
    assert.equal(text(await downloadInRanges('/api/documents/raw?path=a.epub', { ...noWait, known })), 'the kept copy');
    assert.deepEqual(s.calls, ['bytes=0-3']);
  });

  test('downloads the file again when the kept copy is of another version', async () => {
    const s = server('abcdefghijklmnopqrstuvwxyz');
    const known = { etag: '"v0"', buffer: new TextEncoder().encode('an old copy').buffer };
    assert.equal(text(await downloadInRanges('/api/documents/raw?path=a.epub', { ...noWait, known })), 'abcdefghijklmnopqrstuvwxyz');
    assert.equal(s.calls[0], 'bytes=0-3');
  });

  test('stops at once on a missing file', async () => {
    const s = server('x');
    await assert.rejects(downloadInRanges('/api/documents/raw?path=missing', noWait), (err) => err.status === 404);
    assert.equal(s.calls.length, 1);
  });
});
