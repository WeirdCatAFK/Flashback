import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import http from 'http';
import { testDataDir } from '../support/testData.js';

process.env.USER_DATA_PATH = testDataDir('transfers');
fs.rmSync(process.env.USER_DATA_PATH, { recursive: true, force: true });
process.env.FLASHBACK_PORT = '0';
process.env.FLASHBACK_HOST = '127.0.0.1';
process.env.FLASHBACK_VAULT_NAME = 'transfers';

const { applyServerConfig } = await import('../../src/server/serverConfig.js');
const applied = applyServerConfig();
const { default: validate } = await import('../../src/api/config/validate.js');
if (!await validate()) {
    console.error('Validation failed.');
    process.exit(1);
}

const { default: Api } = await import('../../src/api/api.js');
const { openVault, releaseVault } = await import('../../src/api/vaultSession.js');
const accounts = await import('../../src/api/access/primitives/accounts.js');
const config = await import('../../src/api/access/primitives/config.js');
const { sealEmitter } = await import('../../src/api/seal/seal.js');
const Documents = await import('../../src/api/access/modules/documents.js');
const Decks = await import('../../src/api/access/modules/decks.js');

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8cf00000002010100c2c3a4b30000000049454e44ae426082', 'hex');

describe('opening files over the network', () => {
    let api, base, token, deck;
    const body = crypto.randomBytes(3 * 1024 * 1024);
    const get = (url, headers = {}) => fetch(base + url, { headers: { Authorization: `Bearer ${token}`, ...headers } });
    /** A revalidation as a browser cache sends it. fetch() adds Cache-Control: no-cache to a request with If-None-Match, so it never receives 304. */
    const revalidate = (url, etag) => new Promise((resolve, reject) => {
        http.get(base + url, { headers: { Authorization: `Bearer ${token}`, 'If-None-Match': etag } }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
    });
    const files = () => [
        '/documents/raw?path=big.pdf',
        `/media/file?docPath=${encodeURIComponent('big.pdf')}&name=pic.png`,
        `/decks/${deck}/cover`,
    ];

    before(async () => {
        await openVault({ onFatal: (m) => { throw new Error(m); } });
        await accounts.ensureLocalAuthor(null);
        ({ token } = await accounts.issueToken((await accounts.getAuthorAccount()).id, 'author'));
        api = new Api({ ...applied.config, apiToken: null });
        base = `http://127.0.0.1:${(await api.start()).address().port}/api`;
        await Documents.importFile('big.pdf', '', body, {});
        fs.mkdirSync(path.join(config.getWorkspacePath(), 'media'), { recursive: true });
        fs.writeFileSync(path.join(config.getWorkspacePath(), 'media', 'pic.png'), PNG);
        deck = await Decks.createDeck('Covered', '');
        await Decks.uploadCover(deck, PNG, 'image/png');
    });

    after(async () => {
        await api.stop();
        await sealEmitter.quiesce();
        await releaseVault();
    });

    it('answers a range with exactly those bytes', async () => {
        const res = await get('/documents/raw?path=big.pdf', { Range: 'bytes=1000-1999' });
        assert.equal(res.status, 206);
        assert.equal(res.headers.get('content-range'), `bytes 1000-1999/${body.length}`);
        assert.deepEqual(Buffer.from(await res.arrayBuffer()), body.subarray(1000, 2000));
        const full = await get('/documents/raw?path=big.pdf');
        assert.equal(full.headers.get('accept-ranges'), 'bytes');
        assert.equal(Number(full.headers.get('content-length')), body.length);
        await full.arrayBuffer();
    });

    it('lets a browser client read the range headers, and send a range', async () => {
        const res = await fetch(`${base}/documents/raw?path=big.pdf`, { method: 'OPTIONS', headers: { Origin: 'http://localhost:51234', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'range,if-range' } });
        const allowed = res.headers.get('access-control-allow-headers') ?? '';
        for (const name of ['Range', 'If-Range', 'If-None-Match']) assert.match(allowed, new RegExp(`\\b${name}\\b`), name);
        const exposed = (await get('/documents/raw?path=big.pdf', { Origin: 'http://localhost:51234', Range: 'bytes=0-0' })).headers.get('access-control-expose-headers') ?? '';
        for (const name of ['Accept-Ranges', 'Content-Range', 'Content-Length']) assert.match(exposed, new RegExp(`\\b${name}\\b`), name);
    });

    it('asks every client to check a file again, and answers 304 when it did not change', async () => {
        for (const url of files()) {
            const first = await get(url);
            assert.equal(first.status, 200, url);
            assert.equal(first.headers.get('cache-control'), 'private, no-cache', url);
            await first.arrayBuffer();
            assert.equal(await revalidate(url, first.headers.get('etag')), 304, url);
        }
    });

    it('compresses a JSON answer, and never a file or a range', async () => {
        for (let i = 0; i < 40; i += 1) await Documents.createFolder(`Folder number ${i} with a long name`);
        const list = await get('/documents/list?path=', { 'Accept-Encoding': 'gzip' });
        assert.equal(list.headers.get('content-encoding'), 'gzip');
        assert.ok((await list.json()).length >= 40);
        for (const [url, headers] of [[files()[0], {}], [files()[0], { Range: 'bytes=0-99' }], [files()[1], {}]]) {
            const res = await get(url, { 'Accept-Encoding': 'gzip', ...headers });
            assert.equal(res.headers.get('content-encoding'), null, `${url} ${JSON.stringify(headers)}`);
            await res.arrayBuffer();
        }
    });
});
