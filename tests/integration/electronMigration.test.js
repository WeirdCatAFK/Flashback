import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import http from 'http';
import path from 'path';
import crypto from 'crypto';
import AdmZip from 'adm-zip';
import { testDataDir } from '../support/testData.js';

process.env.USER_DATA_PATH = testDataDir('electronMigration');
fs.rmSync(process.env.USER_DATA_PATH, { recursive: true, force: true });
process.env.FLASHBACK_PORT = '0';
process.env.FLASHBACK_HOST = '127.0.0.1';
process.env.FLASHBACK_VAULT_NAME = 'emsource';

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
const { sealTools, sealEmitter } = await import('../../src/api/seal/seal.js');
const Documents = await import('../../src/api/access/modules/documents.js');
const Uploads = await import('../../src/api/access/modules/uploads.js');
const Vault = await import('../../src/api/access/modules/vault.js');
const { createMigrationClient } = await import('../../src/electron/migration.js');

const TMP = path.join(process.env.USER_DATA_PATH, 'tmp');
fs.mkdirSync(TMP, { recursive: true });

async function sourceBundle() {
    await openVault({ onFatal: (m) => { throw new Error(m); } });
    await sealTools.init();
    const card = crypto.randomUUID();
    await Documents.importFile('a.md', '', Buffer.from('# A'), {
        globalHash: crypto.randomUUID(),
        flashcards: [{ globalHash: card, vanillaData: { frontText: 'Q', backText: 'A' } }],
    });
    await Documents.submitReview('a.md', card, 1, 2.5, 1);
    await sealEmitter.flushEdits();
    await accounts.ensureLocalAuthor(null);
    const { token: oldToken } = await accounts.issueToken((await accounts.getAuthorAccount()).id, 'old server');
    config.set({ ...config.get(), singleVault: false });
    const bundle = await Vault.buildBundle();
    config.set({ ...config.get(), singleVault: true });
    const serverBundle = await Vault.buildBundle();
    await releaseVault();
    return { bundle, serverBundle, oldToken };
}

function serveBundle(file, liveCounts) {
    const server = http.createServer((req, res) => {
        if (req.url === '/api/vault/migration') {
            res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ counts: liveCounts.current }));
            return;
        }
        if (req.url !== '/api/vault/migration-bundle') {
            res.writeHead(404).end();
            return;
        }
        res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': fs.statSync(file).size });
        fs.createReadStream(file).pipe(res);
    });
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function useEmptyTargetVault(name) {
    await Uploads.whenIdle();
    await sealEmitter.quiesce();
    await releaseVault();
    config.set({ ...config.get(), vaultName: name });
    await openVault({ onFatal: (m) => { throw new Error(m); } });
}

describe('the desktop migration service', () => {
    let api, sourceServer, bundle, serverBundle, oldToken, source, target, readerTarget;
    const liveCounts = { current: null };

    before(async () => {
        ({ bundle, serverBundle, oldToken } = await sourceBundle());
        liveCounts.current = bundle.counts;
        sourceServer = await serveBundle(bundle.file, liveCounts);
        source = { url: `http://127.0.0.1:${sourceServer.address().port}`, token: 'local' };

        await useEmptyTargetVault('emtarget1');
        await accounts.ensureLocalAuthor(null);
        const author = await accounts.getAuthorAccount();
        const { token } = await accounts.issueToken(author.id, 'author');
        const reader = await accounts.createAccount({ name: 'r', email: 'r@example.invalid', role: 'reader' });
        const { token: readerToken } = await accounts.issueToken(reader.id, 'reader');
        api = new Api({ ...applied.config, apiToken: null });
        const url = `http://127.0.0.1:${(await api.start()).address().port}`;
        target = { url, token };
        readerTarget = { url, token: readerToken };
    });

    after(async () => {
        sourceServer.close();
        await api.stop();
        await Uploads.whenIdle();
        await sealEmitter.quiesce();
        await releaseVault();
        fs.rmSync(bundle.file, { force: true });
        fs.rmSync(serverBundle.file, { force: true });
    });

    it('downloadBundle writes a readable desktop bundle', async () => {
        const client = createMigrationClient();
        const dest = path.join(TMP, 'download.zip');
        const seen = [];
        const { size } = await client.downloadBundle(source, dest, { onProgress: (p) => seen.push(p) });
        assert.equal(size, fs.statSync(bundle.file).size);
        assert.equal(JSON.parse(new AdmZip(dest).getEntry('bundle.json').getData()).origin, 'desktop');
        assert.equal(seen.at(-1), 100);
    });

    it('migrate refuses a non-author token and opens no upload', async () => {
        const client = createMigrationClient();
        let archived = false;
        await assert.rejects(
            () => client.migrate({ source, target: readerTarget, tmpDir: TMP, archive: () => { archived = true; } }),
            (err) => err.code === 'not-author',
        );
        assert.equal(archived, false);
        assert.equal((await client.preflight(target)).empty, true, 'nothing reached the server');
    });

    it('migrate does not archive when verification fails', async () => {
        let uploaded = false;
        const fetchImpl = async (url, init) => {
            const res = await fetch(url, init);
            if (String(url).endsWith('/complete')) uploaded = true;
            if (uploaded && String(url).endsWith('/api/vault/migration')) {
                const body = await res.json();
                return Response.json({ ...body, counts: { ...body.counts, documents: body.counts.documents + 1 } });
            }
            return res;
        };
        const client = createMigrationClient({ fetchImpl });
        let archived = false;
        await assert.rejects(
            () => client.migrate({ source, target, tmpDir: TMP, archive: () => { archived = true; } }),
            (err) => err.code === 'mismatch' && err.expected.documents === 1 && err.actual.documents === 2,
        );
        assert.equal(archived, false);
    });

    it('migrate refuses a server that is not empty', async () => {
        const client = createMigrationClient();
        await assert.rejects(
            () => client.migrate({ source, target, tmpDir: TMP, archive: () => {} }),
            (err) => err.code === 'not-empty',
        );
    });

    it('migrate does not archive when the local vault changed during the move', async () => {
        await useEmptyTargetVault('emtarget-changed');
        liveCounts.current = { ...bundle.counts, reviews: bundle.counts.reviews + 1 };
        const client = createMigrationClient();
        let archived = false;
        try {
            await assert.rejects(
                () => client.migrate({ source, target, tmpDir: TMP, archive: () => { archived = true; } }),
                (err) => err.code === 'changed-during-move',
            );
        } finally {
            liveCounts.current = bundle.counts;
        }
        assert.equal(archived, false);
    });

    it('migrate moves the vault, verifies the counts, archives, and reports each phase', async () => {
        await useEmptyTargetVault('emtarget2');
        const client = createMigrationClient();
        const phases = [];
        let archived = false;
        const result = await client.migrate({
            source,
            target,
            tmpDir: TMP,
            onEvent: (e) => { if (phases.at(-1) !== e.phase) phases.push(e.phase); },
            archive: () => { archived = true; },
        });
        assert.deepEqual(result.counts, bundle.counts);
        assert.deepEqual(result.counts, { documents: 1, cards: 1, reviews: 1 });
        assert.equal(archived, true);
        assert.deepEqual(phases, ['preflight', 'bundle', 'upload', 'import', 'verify', 'done']);
        assert.deepEqual(fs.readdirSync(TMP).filter((n) => n.startsWith('migration-')), [], 'the temp bundle is removed');
    });

    it('sendBundle moves a server copy and finishes with the old server token', async () => {
        await useEmptyTargetVault('emtarget-server');
        const { token: fresh } = await accounts.issueToken((await accounts.getAuthorAccount()).id, 'new server');
        const client = createMigrationClient();
        const { counts, meta } = await client.sendBundle({
            file: serverBundle.file,
            target: { url: target.url, token: fresh, fallbackToken: oldToken },
        });
        assert.equal(meta.origin, 'server');
        assert.deepEqual(counts, serverBundle.counts);
        assert.equal(await accounts.resolveToken(fresh), null, 'the new server token went with the replaced accounts');
        assert.ok(await accounts.resolveToken(oldToken));
    });
});
