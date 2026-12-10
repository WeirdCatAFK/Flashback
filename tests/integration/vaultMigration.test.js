import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import git from 'isomorphic-git';
import { testDataDir } from '../support/testData.js';

process.env.USER_DATA_PATH = testDataDir('vaultMigration');
fs.rmSync(process.env.USER_DATA_PATH, { recursive: true, force: true });
process.env.FLASHBACK_PORT = '0';
process.env.FLASHBACK_HOST = '127.0.0.1';
process.env.FLASHBACK_VAULT_NAME = 'migsource';

const { applyServerConfig } = await import('../../src/server/serverConfig.js');
const applied = applyServerConfig();
const { default: validate } = await import('../../src/api/config/validate.js');
if (!await validate()) {
    console.error('Validation failed.');
    process.exit(1);
}

const { default: Api } = await import('../../src/api/api.js');
const { openVault, releaseVault, replaceVault } = await import('../../src/api/vaultSession.js');
const accounts = await import('../../src/api/access/primitives/accounts.js');
const config = await import('../../src/api/access/primitives/config.js');
const { sealTools, sealEmitter } = await import('../../src/api/seal/seal.js');
const Documents = await import('../../src/api/access/modules/documents.js');
const Uploads = await import('../../src/api/access/modules/uploads.js');
const Vault = await import('../../src/api/access/modules/vault.js');
const Transfer = await import('../../src/api/access/modules/vaultTransfer.js');
const { runWithAccount } = await import('../../src/api/requestContext.js');
const AdmZip = (await import('adm-zip')).default;

const BUNDLE = path.join(process.env.USER_DATA_PATH, 'source.flashback-vault.zip');
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function seedSource() {
    await openVault({ onFatal: (m) => { throw new Error(m); } });
    await sealTools.init();
    await Documents.createFolder('Notes');
    const cards = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    await Documents.importFile('a.md', 'Notes', Buffer.from('# A'), {
        globalHash: crypto.randomUUID(),
        flashcards: cards.slice(0, 2).map((globalHash) => ({ globalHash, vanillaData: { frontText: 'Q', backText: 'A' } })),
    });
    await Documents.importFile('b.md', 'Notes', Buffer.from('# B'), {
        globalHash: crypto.randomUUID(),
        flashcards: [{ globalHash: cards[2], vanillaData: { frontText: 'Q2', backText: 'A2' } }],
    });
    await Documents.submitReview(path.join('Notes', 'a.md'), cards[0], 1, 2.5, 1);
    await Documents.submitReview(path.join('Notes', 'a.md'), cards[0], 1, 2.5, 2);
    await Documents.submitReview(path.join('Notes', 'a.md'), cards[1], 1, 2.5, 1);
    await Documents.submitReview(path.join('Notes', 'b.md'), cards[2], 1, 2.5, 1);
    await sealEmitter.flushEdits();
    await sealEmitter.quiesce();

    const status = await Vault.migrationStatus();
    const history = (await git.log({ fs, dir: config.getWorkspacePath() })).length;
    const meta = { appVersion: status.appVersion, formatVersion: status.formatVersion, counts: status.counts };
    await releaseVault();
    Transfer.writeBundle({ vaultDir: config.getVaultPath(), outFile: BUNDLE, origin: 'desktop', meta });
    return { counts: status.counts, history, cards };
}

describe('receiving a vault bundle on a server', () => {
    const tokens = {};
    let api, base, source, collaboratorId;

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
    const uploadBundle = async (role, data, roleAfterSwap = role) => {
        const opened = await call(role, 'POST', '/uploads', { name: 'v.zip', size: data.length, target: { kind: 'vault' } });
        const session = await opened.json();
        if (opened.status !== 201) return { status: opened.status, session };
        const count = Math.max(1, Math.ceil(data.length / session.chunkSize));
        for (let i = 0; i < count; i += 1) {
            const chunk = data.subarray(i * session.chunkSize, (i + 1) * session.chunkSize);
            const res = await call(role, 'PUT', `/uploads/${session.id}/${i}`, chunk, { 'X-Flashback-Chunk-Sha256': sha(chunk) });
            assert.equal(res.status, 200, await res.text());
        }
        const done = await call(role, 'POST', `/uploads/${session.id}/complete`);
        assert.equal(done.status, 202, await done.text());
        for (let i = 0; i < 600; i += 1) {
            let res = await call(role, 'GET', `/uploads/${session.id}`);
            if (res.status === 401 && roleAfterSwap !== role) {
                role = roleAfterSwap;
                res = await call(role, 'GET', `/uploads/${session.id}`);
            }
            if (res.status === 503) {
                await new Promise((r) => setTimeout(r, 50));
                continue;
            }
            const state = await res.json();
            if (state.state === 'done' || state.state === 'failed') return state;
            await new Promise((r) => setTimeout(r, 50));
        }
        throw new Error('the job never finished');
    };

    before(async () => {
        source = await seedSource();
        config.set({ ...config.get(), vaultName: 'migtarget' });
        await openVault({ onFatal: (m) => { throw new Error(m); } });
        await accounts.ensureLocalAuthor(null);
        const author = await accounts.getAuthorAccount();
        ({ token: tokens.author } = await accounts.issueToken(author.id, 'author'));
        const { id } = await accounts.createAccount({ name: 'c', email: 'c@example.invalid', role: 'collaborator' });
        collaboratorId = id;
        ({ token: tokens.collaborator } = await accounts.issueToken(id, 'collaborator'));
        const reader = await accounts.createAccount({ name: 'r', email: 'r@example.invalid', role: 'reader' });
        ({ token: tokens.reader } = await accounts.issueToken(reader.id, 'reader'));
        api = new Api({ ...applied.config, apiToken: null });
        base = `http://127.0.0.1:${(await api.start()).address().port}/api`;
    });

    after(async () => {
        await api.stop();
        await Uploads.whenIdle();
        await sealEmitter.quiesce();
        await releaseVault();
    });

    it('the source holds 2 documents, 3 cards, 4 reviews and some Seal history', () => {
        assert.deepEqual(source.counts, { documents: 2, cards: 3, reviews: 4 });
        assert.ok(source.history >= 1);
    });

    it('preflight reports an empty server to the author only', async () => {
        const res = await call('author', 'GET', '/vault/migration');
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.empty, true);
        assert.equal(body.counts.documents, 0);
        assert.equal(typeof body.maxUpload, 'number');
        assert.equal((await call('collaborator', 'GET', '/vault/migration')).status, 403);
    });

    it('collaborator cannot open a vault upload', async () => {
        const res = await call('collaborator', 'POST', '/uploads', { name: 'v.zip', size: 10, target: { kind: 'vault' } });
        assert.equal(res.status, 403);
    });

    it('a new vault upload replaces the abandoned ones of the same account', async () => {
        const ids = [];
        for (let i = 0; i < 4; i += 1) {
            const res = await call('author', 'POST', '/uploads', { name: 'v.zip', size: 10, target: { kind: 'vault' } });
            assert.equal(res.status, 201, await res.clone().text());
            ids.push((await res.json()).id);
        }
        for (const id of ids.slice(0, 3)) assert.equal((await call('author', 'GET', `/uploads/${id}`)).status, 404);
        assert.equal((await call('author', 'GET', `/uploads/${ids[3]}`)).status, 200);
        await call('author', 'DELETE', `/uploads/${ids[3]}`);
    });

    it('author uploads a desktop bundle, and the job finishes', async () => {
        const data = fs.readFileSync(BUNDLE);
        const state = await Promise.race([
            uploadBundle('author', data),
            new Promise((_, reject) => setTimeout(() => reject(new Error('the vault upload deadlocked')), 30000)),
        ]);
        assert.equal(state.state, 'done', JSON.stringify(state));
        assert.deepEqual(state.result.counts, source.counts);

        const status = await (await call('author', 'GET', '/vault/migration')).json();
        assert.deepEqual(status.counts, source.counts);
        assert.equal(status.empty, false);
        const history = await git.log({ fs, dir: config.getWorkspacePath() });
        assert.ok(history.length >= source.history, 'the Seal history came along');
        assert.equal((await call('author', 'GET', '/vault')).status, 200, 'the server\'s own author token still works');
    });

    it('refuses a second upload and changes nothing', async () => {
        const state = await uploadBundle('author', fs.readFileSync(BUNDLE));
        assert.equal(state.state, 'failed');
        assert.match(state.error, /already holds/);
        const status = await (await call('author', 'GET', '/vault/migration')).json();
        assert.deepEqual(status.counts, source.counts);
    });

    it('a swap that fails reopens the vault and reports the error', async () => {
        await assert.rejects(() => replaceVault(() => { throw new Error('disk full'); }), /disk full/);
        assert.equal((await call('author', 'GET', '/vault')).status, 200);
        const status = await (await call('author', 'GET', '/vault/migration')).json();
        assert.deepEqual(status.counts, source.counts, 'the index still answers');
    });

    it('requests during the swap get 503 switching, then normal service', async () => {
        let release;
        const gate = new Promise((r) => { release = r; });
        const swapping = replaceVault(() => gate);
        const during = await call('author', 'GET', '/vault');
        assert.equal(during.status, 503);
        assert.equal((await during.json()).switching, true);
        release();
        await swapping;
        assert.equal((await call('author', 'GET', '/vault')).status, 200);
    });

    describe('downloading a bundle', () => {
        it('reader cannot download', async () => {
            assert.equal((await call('reader', 'GET', '/vault/migration-bundle')).status, 403);
        });

        it('server bundle carries every member to a new server', async () => {
            const collaborator = await accounts.getAccount(collaboratorId);
            await runWithAccount(collaborator, () => Documents.submitReview(path.join('Notes', 'b.md'), source.cards[2], 1, 2.5, 1));
            const expected = { ...source.counts, reviews: source.counts.reviews + 1 };

            const res = await call('author', 'GET', '/vault/migration-bundle');
            assert.equal(res.status, 200);
            assert.match(res.headers.get('content-disposition') ?? '', /migtarget-\d{4}-\d{2}-\d{2}\.flashback-vault\.zip/);
            const data = Buffer.from(await res.arrayBuffer());
            const zip = new AdmZip(data);
            assert.equal(JSON.parse(zip.getEntry('bundle.json').getData()).origin, 'server');
            assert.ok(zip.getEntry('accounts.db'), 'the server bundle carries the accounts');

            const oldAuthor = tokens.author;
            tokens.oldAuthor = oldAuthor;
            await sealEmitter.quiesce();
            await releaseVault();
            accounts.closeAccounts();
            fs.rmSync(accounts.getAccountsPath(), { force: true });
            config.set({ ...config.get(), vaultName: 'migB' });
            await openVault({ onFatal: (m) => { throw new Error(m); } });
            await accounts.ensureLocalAuthor(null);
            ({ token: tokens.author } = await accounts.issueToken((await accounts.getAuthorAccount()).id, 'author on B'));
            assert.equal(await accounts.resolveToken(tokens.collaborator), null, 'precondition: B does not know the collaborator');

            const state = await uploadBundle('author', data, 'oldAuthor');
            assert.equal(state.state, 'done', JSON.stringify(state));
            assert.deepEqual(state.result.counts, expected);
            assert.ok(await accounts.resolveToken(tokens.collaborator), 'the collaborator token works on B');
            assert.ok(await accounts.resolveToken(oldAuthor), 'and so does the old author token');
            assert.equal(await accounts.resolveToken(tokens.author), null, 'the bootstrap token of B is gone');
            tokens.author = oldAuthor;
        });
    });
});
