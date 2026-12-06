import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { runChunkedUpload } from '../../src/shared/chunkedUpload.js';

const CHUNK = 4;
const noSleep = async () => {};

function fakeHttp({ failures = {}, fatalOn = null, result = { ok: true, counts: 1 } } = {}) {
    const puts = [];
    const received = new Set();
    const failed = { ...failures };
    const http = {
        async request(method, path) {
            if (method === 'POST' && path === '/api/uploads') return { id: 's1', chunkSize: CHUNK };
            if (method === 'GET' && path === '/api/uploads/s1') {
                return received.size === 3 && http.completed ? { state: 'done', result } : { state: 'open', received: [...received] };
            }
            if (method === 'POST' && path === '/api/uploads/s1/complete') {
                http.completed = true;
                return { state: 'processing' };
            }
            if (method === 'DELETE') return { ok: true };
            throw Object.assign(new Error(`unexpected ${method} ${path}`), { status: 400 });
        },
        async sendBytes(method, path, bytes, headers) {
            const index = Number(path.split('/').at(-1));
            puts.push({ index, hash: headers['X-Flashback-Chunk-Sha256'] });
            if (fatalOn === index) throw Object.assign(new Error('forbidden'), { status: 403 });
            if (failed[index] > 0) {
                failed[index] -= 1;
                throw Object.assign(new Error('busy'), { status: 503 });
            }
            received.add(index);
            return { ok: true };
        },
    };
    return { http, puts };
}

function source(size) {
    const bytes = new Uint8Array(size).map((_, i) => i % 251);
    return {
        size,
        readChunk: async (start, end) => bytes.slice(start, end),
        sha256: async (b) => `h${b.length}`,
    };
}

describe('runChunkedUpload', () => {
    test('sends every chunk with its hash then completes and polls to done', async () => {
        const { http, puts } = fakeHttp();
        const result = await runChunkedUpload({ ...source(10), name: 'v.zip', target: { kind: 'vault' }, http, sleep: noSleep });
        assert.deepEqual(puts.map((p) => p.index).sort(), [0, 1, 2]);
        assert.deepEqual(puts.find((p) => p.index === 2).hash, 'h2');
        assert.deepEqual(result, { ok: true, counts: 1 });
    });

    test('after errors resends only missing chunks', async () => {
        const { http, puts } = fakeHttp({ failures: { 1: 6 } });
        await runChunkedUpload({ ...source(10), name: 'v.zip', target: { kind: 'vault' }, http, sleep: noSleep });
        assert.equal(puts.filter((p) => p.index === 0).length, 1);
        assert.equal(puts.filter((p) => p.index === 2).length, 1);
        assert.ok(puts.filter((p) => p.index === 1).length > 1);
    });

    test('stops on a non-retryable error', async () => {
        const { http } = fakeHttp({ fatalOn: 1 });
        await assert.rejects(
            () => runChunkedUpload({ ...source(10), name: 'v.zip', target: { kind: 'vault' }, http, sleep: noSleep }),
            (err) => err.status === 403,
        );
    });

    test('keeps waiting while the server swaps the vault, past the retry budget', async () => {
        const { http } = fakeHttp();
        const request = http.request;
        let switchingPolls = 0;
        http.request = async (method, path, body) => {
            if (method === 'GET' && path === '/api/uploads/s1' && http.completed && switchingPolls < 20) {
                switchingPolls += 1;
                throw Object.assign(new Error('Vault switch in progress'), { status: 503, switching: true });
            }
            return request(method, path, body);
        };
        const result = await runChunkedUpload({ ...source(10), name: 'v.zip', target: { kind: 'vault' }, http, sleep: noSleep });
        assert.deepEqual(result, { ok: true, counts: 1 });
        assert.equal(switchingPolls, 20);
    });

    test('reports progress up to 100', async () => {
        const { http } = fakeHttp();
        const seen = [];
        await runChunkedUpload({ ...source(10), name: 'v.zip', target: { kind: 'vault' }, http, sleep: noSleep, onProgress: (p) => seen.push(p) });
        assert.equal(seen.at(-1), 100);
    });
});
