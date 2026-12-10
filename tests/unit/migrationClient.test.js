import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createMigrationClient } from '../../src/electron/migration.js';

/** A fetch that never answers, like a server that froze. It settles only when its signal aborts. */
const silentFetch = (url, init = {}) => new Promise((_, reject) => {
    init.signal?.addEventListener('abort', () => reject(init.signal.reason));
});

describe('the migration client against a server that stops answering', () => {
    test('preflight gives up with a timeout error instead of hanging', async () => {
        const client = createMigrationClient({ fetchImpl: silentFetch, timeouts: { request: 30 } });
        await assert.rejects(
            () => client.preflight({ url: 'https://example.invalid', token: 't' }),
            (err) => err.code === 'timeout' && /did not answer/.test(err.message),
        );
    });

    test('packing the local vault gives up when the local app does not answer', async () => {
        const client = createMigrationClient({ fetchImpl: silentFetch, timeouts: { bundle: 30 } });
        await assert.rejects(
            () => client.downloadBundle({ url: 'http://localhost:1', token: 't' }, 'unused.zip'),
            (err) => err.code === 'timeout',
        );
    });

    test('a cancel still wins over the timeout', async () => {
        const controller = new AbortController();
        const fetchImpl = (url, init = {}) => silentFetch(url, { ...init, signal: AbortSignal.any([init.signal, controller.signal].filter(Boolean)) });
        const client = createMigrationClient({ fetchImpl, timeouts: { request: 60_000 } });
        const pending = client.preflight({ url: 'https://example.invalid', token: 't' });
        controller.abort();
        await assert.rejects(pending, (err) => err.name === 'AbortError');
    });
});
