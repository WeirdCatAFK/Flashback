import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import AdmZip from 'adm-zip';
import BetterSQLite from 'better-sqlite3';
import { testDataDir } from '../support/testData.js';

process.env.USER_DATA_PATH = testDataDir('uploads');
fs.rmSync(process.env.USER_DATA_PATH, { recursive: true, force: true });
process.env.FLASHBACK_PORT = '0';
process.env.FLASHBACK_HOST = '127.0.0.1';
process.env.FLASHBACK_VAULT_NAME = 'uploading';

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
const Uploads = await import('../../src/api/access/modules/uploads.js');

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const bytes = (n, seed = 1) => {
    const out = Buffer.alloc(n);
    let s = seed;
    for (let i = 0; i < n; i += 4) { s = (s * 1103515245 + 12345) >>> 0; out.writeUInt32LE(s, Math.min(i, n - 4)); }
    return out;
};
const staging = () => path.join(config.getVaultPath(), 'uploads');

function ankiPackage() {
    const dir = fs.mkdtempSync(path.join(process.env.USER_DATA_PATH, 'anki-'));
    const file = path.join(dir, 'collection.anki2');
    const ankiDb = new BetterSQLite(file);
    ankiDb.exec(`
        CREATE TABLE col (id INTEGER PRIMARY KEY, decks TEXT, models TEXT);
        CREATE TABLE notes (id INTEGER PRIMARY KEY, guid TEXT, mid INTEGER, mod INTEGER, usn INTEGER, tags TEXT, flds TEXT, sfld TEXT, csum INTEGER, flags INTEGER, data TEXT);
        CREATE TABLE cards (id INTEGER PRIMARY KEY, nid INTEGER, did INTEGER, ord INTEGER, mod INTEGER, usn INTEGER, type INTEGER, queue INTEGER, due INTEGER, ivl INTEGER, factor INTEGER, reps INTEGER, lapses INTEGER, left INTEGER, odue INTEGER, odid INTEGER, flags INTEGER, data TEXT);
    `);
    ankiDb.prepare('INSERT INTO col (id, decks, models) VALUES (1, ?, ?)').run(
        JSON.stringify({ 1: { id: 1, name: 'Default' } }),
        JSON.stringify({ 10: { id: 10, name: 'Basic', flds: [{ name: 'Front', ord: 0 }, { name: 'Back', ord: 1 }], tmpls: [{ name: 'Card 1', ord: 0, qfmt: '{{Front}}', afmt: '{{Back}}' }] } }),
    );
    ankiDb.prepare('INSERT INTO notes (id, guid, mid, tags, flds) VALUES (1, ?, 10, ?, ?)').run('g1', '', 'Q\x1fA');
    ankiDb.prepare('INSERT INTO cards (id, nid, did, ord) VALUES (1, 1, 1, 0)').run();
    ankiDb.close();
    const zip = new AdmZip();
    zip.addLocalFile(file, '', 'collection.anki2');
    zip.addFile('media', Buffer.from('{}'));
    return zip.toBuffer();
}

describe('chunked uploads', () => {
    const tokens = {};
    const ids = {};
    let api, base;

    const call = (role, method, url, body, headers = {}) => fetch(base + url, {
        method,
        headers: {
            Authorization: `Bearer ${tokens[role]}`,
            ...(body && !Buffer.isBuffer(body) && { 'Content-Type': 'application/json' }),
            ...(Buffer.isBuffer(body) && { 'Content-Type': 'application/octet-stream' }),
            ...headers,
        },
        body: body && (Buffer.isBuffer(body) ? body : JSON.stringify(body)),
    });
    const open = async (role, name, size, target) => {
        const res = await call(role, 'POST', '/uploads', { name, size, target });
        return { status: res.status, body: await res.json() };
    };
    const putChunk = (role, id, index, data, hash = sha(data)) =>
        call(role, 'PUT', `/uploads/${id}/${index}`, data, hash ? { 'X-Flashback-Chunk-Sha256': hash } : {});
    const sendAll = async (role, id, data, chunkSize, order) => {
        const count = Math.max(1, Math.ceil(data.length / chunkSize));
        for (const i of order ?? [...Array(count).keys()]) {
            const res = await putChunk(role, id, i, data.subarray(i * chunkSize, (i + 1) * chunkSize));
            assert.equal(res.status, 200, `chunk ${i}: ${await res.text()}`);
        }
    };
    const finish = async (role, id) => {
        const res = await call(role, 'POST', `/uploads/${id}/complete`);
        assert.equal(res.status, 202, await res.text());
        for (let i = 0; i < 200; i += 1) {
            const state = await (await call(role, 'GET', `/uploads/${id}`)).json();
            if (state.state === 'done' || state.state === 'failed') return state;
            await new Promise((r) => setTimeout(r, 50));
        }
        throw new Error('the job never finished');
    };
    const upload = async (role, name, data, target, order) => {
        const opened = await open(role, name, data.length, target);
        assert.equal(opened.status, 201, JSON.stringify(opened.body));
        await sendAll(role, opened.body.id, data, opened.body.chunkSize, order);
        return finish(role, opened.body.id);
    };
    const workspaceFile = (rel) => path.join(config.getWorkspacePath(), rel);

    before(async () => {
        await openVault({ onFatal: (m) => { throw new Error(m); } });
        await accounts.ensureLocalAuthor(null);
        const author = await accounts.getAuthorAccount();
        ({ token: tokens.author } = await accounts.issueToken(author.id, 'author'));
        for (const role of ['reader', 'collaborator', 'admin', 'other']) {
            const { id } = await accounts.createAccount({ name: role, email: `${role}@example.invalid`, role: role === 'other' ? 'admin' : role });
            ids[role] = id;
            ({ token: tokens[role] } = await accounts.issueToken(id, role));
        }
        api = new Api({ ...applied.config, apiToken: null });
        base = `http://127.0.0.1:${(await api.start()).address().port}/api`;
    });

    after(async () => {
        await api.stop();
        await Uploads.whenIdle();
        await sealEmitter.quiesce();
        await releaseVault();
    });

    describe('a whole import', () => {
        it('imports a document of three chunks sent out of order, byte for byte', async () => {
            const data = bytes(17 * 1024 * 1024 + 5);
            const state = await upload('author', 'big.pdf', data, { kind: 'document', parentPath: '' }, [2, 0, 1]);
            assert.equal(state.state, 'done', JSON.stringify(state));
            assert.equal(sha(fs.readFileSync(workspaceFile('big.pdf'))), sha(data));
            for (const id of fs.readdirSync(staging())) {
                assert.deepEqual(fs.readdirSync(path.join(staging(), id)).filter((n) => !['session.json', 'job.json'].includes(n)), [], 'no chunk and no assembled file is left');
            }
        });

        it('imports an empty document', async () => {
            const state = await upload('author', 'empty.md', Buffer.alloc(0), { kind: 'document', parentPath: '' });
            assert.equal(state.state, 'done', JSON.stringify(state));
            assert.equal(fs.readFileSync(workspaceFile('empty.md'), 'utf-8'), '');
        });

        it('imports an Obsidian zip as a package, like the direct route', async () => {
            const zip = new AdmZip();
            zip.addFile('Note.md', Buffer.from('# Note\n\nQuestion :: Answer\n'));
            const state = await upload('author', 'vault.zip', zip.toBuffer(), { kind: 'package', targetPath: '' });
            assert.equal(state.state, 'done', JSON.stringify(state));
            assert.ok(fs.existsSync(workspaceFile(path.join(state.result.path, 'Note.md'))), JSON.stringify(state.result));
        });

        it('analyzes an Anki package, and the mapping step can follow', async () => {
            const state = await upload('author', 'deck.apkg', ankiPackage(), { kind: 'package', targetPath: '' });
            assert.equal(state.state, 'done', JSON.stringify(state));
            assert.equal(state.result.needsMapping, true);
            assert.ok(state.result.sessionId);
            const form = new FormData();
            form.append('sessionId', state.result.sessionId);
            const res = await fetch(`${base}/documents/import/anki`, { method: 'POST', body: form, headers: { Authorization: `Bearer ${tokens.author}` } });
            const text = await res.text();
            assert.equal(res.status, 201, text);
            assert.equal(JSON.parse(text).imported, 1);
        });

        it('imports a subscription issue', async () => {
            const zip = new AdmZip();
            zip.addFile('Issue1/article.md', Buffer.from('# Article\n'));
            const state = await upload('author', 'issue.zip', zip.toBuffer(), { kind: 'subscription', magazineId: 'mag-1', targetPath: '' });
            assert.equal(state.state, 'done', JSON.stringify(state));
            assert.ok(fs.existsSync(workspaceFile('article.md')), 'the issue lands in its target folder');
        });

        it('reports an import that fails as failed, with its error', async () => {
            const state = await upload('author', 'broken.zip', Buffer.from('not a zip at all'), { kind: 'package', targetPath: '' });
            assert.equal(state.state, 'failed');
            assert.ok(state.error);
        });
    });

    describe('chunks', () => {
        it('accepts a chunk twice, and reports what it has', async () => {
            const data = bytes(9 * 1024 * 1024, 2);
            const { body } = await open('author', 'twice.bin', data.length, { kind: 'document', parentPath: '' });
            const first = data.subarray(0, body.chunkSize);
            assert.equal((await putChunk('author', body.id, 0, first)).status, 200);
            assert.equal((await putChunk('author', body.id, 0, first)).status, 200);
            const state = await (await call('author', 'GET', `/uploads/${body.id}`)).json();
            assert.deepEqual(state, { state: 'open', received: [0], chunks: 2, chunkSize: body.chunkSize, size: data.length });
            await call('author', 'DELETE', `/uploads/${body.id}`);
        });

        it('refuses a chunk with the wrong hash, a wrong size or a wrong index, and stores none of them', async () => {
            const data = bytes(9 * 1024 * 1024, 3);
            const { body } = await open('author', 'bad.bin', data.length, { kind: 'document', parentPath: '' });
            const first = data.subarray(0, body.chunkSize);
            assert.equal((await putChunk('author', body.id, 0, first, sha(Buffer.from('other')))).status, 400);
            assert.equal((await putChunk('author', body.id, 0, Buffer.concat([first, Buffer.from('x')]))).status, 413);
            assert.equal((await putChunk('author', body.id, 0, first.subarray(1))).status, 400);
            assert.equal((await putChunk('author', body.id, 1, data.subarray(body.chunkSize + 1))).status, 400, 'the last chunk must be exactly the rest');
            assert.equal((await putChunk('author', body.id, 2, Buffer.from('x'))).status, 400);
            assert.equal((await putChunk('author', body.id, -1, Buffer.from('x'))).status, 400);
            const state = await (await call('author', 'GET', `/uploads/${body.id}`)).json();
            assert.deepEqual(state.received, []);
            const incomplete = await call('author', 'POST', `/uploads/${body.id}/complete`);
            assert.equal(incomplete.status, 409);
            assert.deepEqual((await incomplete.json()).missing, [0, 1]);
            await call('author', 'DELETE', `/uploads/${body.id}`);
        });

        it('takes a chunk without a hash, for a client that cannot make one', async () => {
            const { body } = await open('author', 'nohash.md', 3, { kind: 'document', parentPath: '' });
            assert.equal((await putChunk('author', body.id, 0, Buffer.from('abc'), null)).status, 200);
            assert.equal((await finish('author', body.id)).state, 'done');
        });

        it('keeps the received chunks across a restart of the server, and finishes after it', async () => {
            const data = bytes(9 * 1024 * 1024, 4);
            const { body } = await open('author', 'restart.bin', data.length, { kind: 'document', parentPath: '' });
            await sendAll('author', body.id, data.subarray(0, body.chunkSize), body.chunkSize);
            await Uploads.onVaultOpened();
            const state = await (await call('author', 'GET', `/uploads/${body.id}`)).json();
            assert.deepEqual(state.received, [0]);
            assert.equal((await putChunk('author', body.id, 1, data.subarray(body.chunkSize))).status, 200);
            assert.equal((await finish('author', body.id)).state, 'done');
            assert.equal(sha(fs.readFileSync(workspaceFile('restart.bin'))), sha(data));
        });

        it('reports a job that a restart interrupted as failed', async () => {
            const { body } = await open('author', 'cut.md', 1, { kind: 'document', parentPath: '' });
            fs.writeFileSync(path.join(staging(), body.id, 'job.json'), JSON.stringify({ state: 'processing' }));
            await Uploads.onVaultOpened();
            const state = await (await call('author', 'GET', `/uploads/${body.id}`)).json();
            assert.equal(state.state, 'failed');
            assert.match(state.error, /restarted/);
        });

        it('deletes a session after 24 hours', async () => {
            const { body } = await open('author', 'old.md', 1, { kind: 'document', parentPath: '' });
            const file = path.join(staging(), body.id, 'session.json');
            const session = JSON.parse(fs.readFileSync(file, 'utf-8'));
            fs.writeFileSync(file, JSON.stringify({ ...session, createdAt: new Date(Date.now() - 25 * 3600 * 1000).toISOString() }));
            await Uploads.onVaultOpened();
            assert.equal((await call('author', 'GET', `/uploads/${body.id}`)).status, 404);
            assert.equal(fs.existsSync(path.join(staging(), body.id)), false);
        });
    });

    describe('who may upload what', () => {
        it('lets nobody but its owner see or change a session', async () => {
            const { body } = await open('admin', 'mine.md', 1, { kind: 'document', parentPath: '' });
            for (const [method, url, data] of [
                ['GET', `/uploads/${body.id}`], ['PUT', `/uploads/${body.id}/0`, Buffer.from('x')],
                ['POST', `/uploads/${body.id}/complete`], ['DELETE', `/uploads/${body.id}`],
            ]) {
                assert.equal((await call('other', method, url, data)).status, 404, `${method} ${url}`);
            }
            assert.equal((await call('admin', 'DELETE', `/uploads/${body.id}`)).status, 200);
            assert.equal((await call('admin', 'GET', `/uploads/${body.id}`)).status, 404);
        });

        it('needs the role of the import that it replaces', async () => {
            for (const role of ['reader', 'collaborator']) {
                for (const target of [{ kind: 'document', parentPath: '' }, { kind: 'package', targetPath: '' }, { kind: 'subscription', magazineId: 'm', targetPath: '' }]) {
                    assert.equal((await open(role, 'x.md', 1, target)).status, 403, `${role} ${target.kind}`);
                }
            }
        });

        it('checks the role again when the import starts', async () => {
            const { id } = await accounts.createAccount({ name: 'demoted', email: 'demoted@example.invalid', role: 'admin' });
            const { token } = await accounts.issueToken(id, 'demoted');
            tokens.demoted = token;
            const { body } = await open('demoted', 'demoted.md', 1, { kind: 'document', parentPath: '' });
            assert.equal((await putChunk('demoted', body.id, 0, Buffer.from('x'))).status, 200);
            await accounts.updateAccount(id, { role: 'collaborator' });
            assert.equal((await call('demoted', 'POST', `/uploads/${body.id}/complete`)).status, 403);
            assert.equal(fs.existsSync(workspaceFile('demoted.md')), false);
        });

        it('refuses a bad request', async () => {
            for (const [name, size, target] of [
                ['x.md', 1, { kind: 'nothing' }], ['x.md', 1, null], ['', 1, { kind: 'document', parentPath: '' }],
                ['../x.md', 1, { kind: 'document', parentPath: '' }], ['x.md', -1, { kind: 'document', parentPath: '' }],
                ['x.md', 1.5, { kind: 'document', parentPath: '' }], ['x.md', '1', { kind: 'document', parentPath: '' }],
                ['x.md', 1, { kind: 'subscription', targetPath: '' }],
            ]) {
                assert.equal((await open('author', name, size, target)).status, 400, JSON.stringify([name, size, target]));
            }
        });
    });

    describe('limits', () => {
        const withConfig = async (extra, fn) => {
            const saved = config.get();
            config.set({ ...saved, ...extra });
            config.reload();
            try { await fn(); } finally { config.set(saved); config.reload(); }
        };

        it('refuses a file over the upload limit', async () => {
            await withConfig({ maxUpload: '1MB' }, async () => {
                const res = await open('author', 'big.md', 2 * 1024 * 1024, { kind: 'document', parentPath: '' });
                assert.equal(res.status, 413);
            });
        });

        it('refuses a file over the storage that is left', async () => {
            await withConfig({ storageLimit: '1KB' }, async () => {
                const res = await open('author', 'big.md', 1024 * 1024, { kind: 'document', parentPath: '' });
                assert.equal(res.status, 507);
                assert.equal(res.body.code, 'storage_full');
            });
        });

        it('refuses a form upload over the limit too, and keeps no temporary file', async () => {
            const temp = path.join((await import('os')).default.tmpdir(), 'flashback_uploads');
            const before = fs.existsSync(temp) ? fs.readdirSync(temp).length : 0;
            await withConfig({ maxUpload: '1KB' }, async () => {
                const form = new FormData();
                form.append('name', 'big.md');
                form.append('parentPath', '');
                form.append('file', new Blob([bytes(4096)]), 'big.md');
                const res = await fetch(`${base}/documents/import`, { method: 'POST', body: form, headers: { Authorization: `Bearer ${tokens.author}` } });
                assert.equal(res.status, 413);
            });
            await new Promise((r) => setTimeout(r, 100));
            assert.equal(fs.existsSync(temp) ? fs.readdirSync(temp).length : 0, before);
            assert.equal(fs.existsSync(workspaceFile('big.md')), false);
        });

        it('refuses a fourth open session of one account', async () => {
            const opened = [];
            for (let i = 0; i < 3; i += 1) opened.push((await open('admin', `s${i}.md`, 1, { kind: 'document', parentPath: '' })).body.id);
            assert.equal((await open('admin', 's3.md', 1, { kind: 'document', parentPath: '' })).status, 429);
            assert.equal((await open('author', 's3.md', 1, { kind: 'document', parentPath: '' })).status, 201, 'another account is not affected');
            for (const id of opened) await call('admin', 'DELETE', `/uploads/${id}`);
            assert.equal((await open('admin', 's4.md', 1, { kind: 'document', parentPath: '' })).status, 201);
        });
    });

    describe('the vault', () => {
        it('stages outside the workspace, where Seal never looks', () => {
            const rel = path.relative(config.getWorkspacePath(), staging());
            assert.ok(rel.startsWith('..'), rel);
        });

        it('lets a vault switch wait for a running import', async () => {
            const data = bytes(9 * 1024 * 1024, 5);
            const { body } = await open('author', 'wait.bin', data.length, { kind: 'document', parentPath: '' });
            await sendAll('author', body.id, data, body.chunkSize);
            assert.equal((await call('author', 'POST', `/uploads/${body.id}/complete`)).status, 202);
            await Uploads.whenIdle();
            assert.equal((await (await call('author', 'GET', `/uploads/${body.id}`)).json()).state, 'done');
        });
    });
});
