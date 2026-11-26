import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { testDataDir } from '../support/testData.js';

process.env.USER_DATA_PATH = testDataDir('patchServer');
fs.rmSync(process.env.USER_DATA_PATH, { recursive: true, force: true });
process.env.FLASHBACK_PORT = '0';
process.env.FLASHBACK_HOST = '127.0.0.1';
process.env.FLASHBACK_VAULT_NAME = 'patching';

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
const { getWorkspacePath } = await import('../../src/api/access/primitives/config.js');
const { sealEmitter } = await import('../../src/api/seal/seal.js');
const Documents = await import('../../src/api/access/modules/documents.js');
const documentRows = await import('../../src/api/access/resources/db/documents.js');
const highlightRows = await import('../../src/api/access/resources/db/highlights.js');
const { diffSidecar, applyOps } = await import('../../src/shared/sidecarDiff.js');
const { makeSplice } = await import('../../src/shared/splice.js');
const { initClient } = await import('../../src/ui/api/client.js');
const client = await import('../../src/ui/api/documents.js');

const wire = (value) => JSON.parse(JSON.stringify(value));
const hl = (id, extra = {}) => ({ id, color: 'amber', ...extra });

describe('saves over HTTP, with accounts', () => {
    const tokens = {};
    let api, base, counter = 0;

    const call = (role, method, url, body) => fetch(base + url, {
        method,
        headers: { Authorization: `Bearer ${tokens[role]}`, ...(body && { 'Content-Type': 'application/json' }) },
        body: body && (typeof body === 'string' ? body : JSON.stringify(body)),
    });
    const disk = (rel) => fs.readFileSync(path.join(getWorkspacePath(), rel));
    const readSidecar = async (rel) => {
        const res = await call('author', 'GET', `/documents/sidecar?path=${encodeURIComponent(rel)}&isFolder=false`);
        return { meta: await res.json(), etag: res.headers.get('x-flashback-etag') };
    };
    const newDoc = async (cards = 0) => {
        counter += 1;
        const name = `doc${counter}.md`;
        await Documents.importFile(name, '', Buffer.from('# Doc\n\nfirst\n\nlast\n'), {
            globalHash: crypto.randomUUID(),
            highlights: [hl(`a${counter}`)],
            flashcards: Array.from({ length: cards }, (_, i) => ({ globalHash: crypto.randomUUID(), vanillaData: { frontText: `q${i}`, backText: 'a' } })),
        });
        return name;
    };
    const indexed = async (rel) => (await highlightRows.getByDocumentId((await documentRows.getByPath(rel)).id)).length;

    before(async () => {
        await openVault({ onFatal: (m) => { throw new Error(m); } });
        await accounts.ensureLocalAuthor(null);
        const author = await accounts.getAuthorAccount();
        ({ token: tokens.author } = await accounts.issueToken(author.id, 'author'));
        for (const role of ['reader', 'collaborator', 'admin']) {
            const { id } = await accounts.createAccount({ name: role, email: `${role}@example.invalid`, role });
            ({ token: tokens[role] } = await accounts.issueToken(id, role));
        }
        api = new Api({ ...applied.config, apiToken: null });
        base = `http://127.0.0.1:${(await api.start()).address().port}/api`;
    });

    after(async () => {
        await api.stop();
        await sealEmitter.quiesce();
        await releaseVault();
    });

    describe('who may save what', () => {
        it('lets a reader change nothing', async () => {
            const doc = await newDoc();
            const { meta, etag } = await readSidecar(doc);
            const ops = diffSidecar(meta, { ...meta, tags: ['x'] });
            const before = [disk(doc), disk(`${doc}.flashback`)];
            assert.equal((await call('reader', 'PATCH', '/documents/metadata', { path: doc, base: etag, ops })).status, 403);
            assert.equal((await call('reader', 'PATCH', '/documents/file', { path: doc, base: etag, ops, content: 'x' })).status, 403);
            assert.deepEqual([disk(doc), disk(`${doc}.flashback`)], before);
        });

        it('lets a collaborator annotate, but not change a text', async () => {
            const doc = await newDoc();
            const { meta, etag } = await readSidecar(doc);
            const ops = diffSidecar(meta, { ...meta, highlights: [...meta.highlights, hl('collab')] });
            assert.equal((await call('collaborator', 'PATCH', '/documents/metadata', { path: doc, base: etag, ops })).status, 200);
            const body = disk(doc);
            assert.equal((await call('collaborator', 'PATCH', '/documents/file', { path: doc, base: etag, ops: [], content: 'x' })).status, 403);
            assert.equal((await call('collaborator', 'PATCH', '/documents/file', { path: doc, base: etag, ops })).status, 403, 'not even with ops alone');
            assert.deepEqual(disk(doc), body);
            assert.equal((await call('admin', 'PATCH', '/documents/file', { path: doc, base: (await readSidecar(doc)).etag, ops: [], content: 'by admin' })).status, 200);
        });

        it('charges a collaborator for removed cards, and keeps the identity of the document', async () => {
            const doc = await newDoc(30);
            const { meta, etag } = await readSidecar(doc);
            const before = disk(`${doc}.flashback`);
            const clear = await call('collaborator', 'PATCH', '/documents/metadata', { path: doc, base: etag, ops: diffSidecar(meta, { ...meta, flashcards: [] }) });
            assert.equal(clear.status, 429);
            assert.equal((await clear.json()).code, 'removal_budget');
            assert.deepEqual(disk(`${doc}.flashback`), before);

            const forged = await call('collaborator', 'PATCH', '/documents/metadata', {
                path: doc, base: etag, ops: diffSidecar(meta, { ...meta, globalHash: 'forged', createdBy: 'Forged <f@example.invalid>' }),
            });
            assert.equal(forged.status, 200);
            const now = (await readSidecar(doc)).meta;
            assert.equal(now.globalHash, meta.globalHash);
            assert.equal(now.createdBy, meta.createdBy);
        });

        it('refuses the private corners for every role', async () => {
            for (const role of ['collaborator', 'admin', 'author']) {
                for (const [url, body] of [
                    ['/documents/metadata', { path: '_decks', isFolder: true, ops: [{ op: 'field', name: 'x', now: 1 }] }],
                    ['/documents/file', { path: '_diary/owner/x.md', base: 'a.b', ops: [], content: 'x' }],
                    ['/documents/metadata', { path: '.git', isFolder: true, ops: [] }],
                ]) {
                    assert.equal((await call(role, 'PATCH', url, body)).status, 403, `${role} ${body.path}`);
                }
            }
        });

        it('refuses a request over the body limit cleanly, and changes nothing', async () => {
            const doc = await newDoc();
            const { etag } = await readSidecar(doc);
            const before = [disk(doc), disk(`${doc}.flashback`)];
            const res = await call('admin', 'PATCH', '/documents/file', { path: doc, base: etag, ops: [], content: 'x'.repeat(51 * 1024 * 1024) });
            assert.equal(res.status, 413);
            assert.deepEqual([disk(doc), disk(`${doc}.flashback`)], before);
        });

        it('answers bad JSON with an error, not a crash', async () => {
            const res = await call('admin', 'PATCH', '/documents/metadata', '{"path": "x", "ops": [');
            assert.equal(res.status, 400);
            assert.equal((await call('admin', 'GET', '/documents/list?path=')).status, 200, 'the server still answers');
        });
    });

    describe('many saves at once', () => {
        it('keeps all 25 highlights that 25 clients add from the same version', async () => {
            const doc = await newDoc();
            const { meta, etag } = await readSidecar(doc);
            const results = await Promise.all(Array.from({ length: 25 }, (_, i) => call('collaborator', 'PATCH', '/documents/metadata', {
                path: doc, base: etag,
                ops: diffSidecar(meta, { ...meta, tags: [`t${i % 5}`], highlights: [...meta.highlights, hl(`many-${counter}-${i}`)] }),
            })));
            assert.deepEqual(results.map((r) => r.status), Array(25).fill(200));
            const now = (await readSidecar(doc)).meta;
            assert.equal(now.highlights.length, 26);
            assert.deepEqual([...now.tags].sort(), ['t0', 't1', 't2', 't3', 't4']);
            assert.equal(await indexed(doc), 26, 'the index agrees with the sidecar');
        });

        it('lets one of 10 texts from the same version win, and refuses the rest', async () => {
            const doc = await newDoc();
            const { etag } = await readSidecar(doc);
            const text = '# Doc\n\nfirst\n\nlast\n';
            const results = await Promise.all(Array.from({ length: 10 }, (_, i) => call('admin', 'PATCH', '/documents/file', {
                path: doc, base: etag, ops: [], splice: makeSplice(text, `${text}writer ${i}\n`),
            })));
            const codes = results.map((r) => r.status).sort();
            assert.deepEqual(codes, [200, ...Array(9).fill(409)]);
            assert.match(disk(doc).toString(), /^# Doc\n\nfirst\n\nlast\nwriter \d\n$/);
        });

        it('mixes saves with the other routes that write the same sidecar, and loses none', async () => {
            const doc = await newDoc(3);
            const { meta, etag } = await readSidecar(doc);
            const card = meta.flashcards[0].globalHash;
            await Promise.all([
                ...Array.from({ length: 5 }, (_, i) => call('admin', 'PATCH', '/documents/metadata', {
                    path: doc, base: etag, ops: diffSidecar(meta, { ...meta, highlights: [...meta.highlights, hl(`mix-${counter}-${i}`)] }),
                })),
                ...Array.from({ length: 5 }, (_, i) => call('admin', 'POST', '/highlights', { path: doc, start: i, end: i + 2, color: 'green' })),
                call('admin', 'PUT', `/flashcards/${card}`, { documentPath: doc, frontText: 'changed by the card route' }),
                call('admin', 'PATCH', '/documents/file', { path: doc, base: etag, ops: [], splice: makeSplice('# Doc\n\nfirst\n\nlast\n', '# Doc\n\nfirst\n\nlast\nmore\n') }),
            ]);
            const now = (await readSidecar(doc)).meta;
            assert.equal(now.highlights.length, 11);
            assert.equal(now.flashcards.find((c) => c.globalHash === card).vanillaData.frontText, 'changed by the card route');
            assert.equal(await indexed(doc), 11);
            assert.match(disk(doc).toString(), /more\n$/);
        });

        it('keeps three clients that save in random order with old copies correct', async () => {
            const doc = await newDoc();
            const shared = (await readSidecar(doc)).meta.highlights[0].id;
            let seed = 7;
            const rand = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
            const clients = await Promise.all([0, 1, 2].map(async (who) => ({ who, ...(await readSidecar(doc)), added: [], tags: new Set(), conflicts: 0 })));

            const step = async (c) => {
                const change = rand(4);
                const next = wire(c.meta);
                let added = null;
                if (change === 0) {
                    c.made = (c.made ?? 0) + 1;
                    added = `c${who(c)}-${c.made}`;
                    next.highlights = [...(next.highlights ?? []), hl(added)];
                } else if (change === 1) {
                    const tag = `c${who(c)}-${rand(3)}`;
                    next.tags = (next.tags ?? []).includes(tag) ? next.tags.filter((t) => t !== tag) : [...(next.tags ?? []), tag];
                } else if (change === 2) {
                    next.highlights = next.highlights.map((h) => (h.id === shared ? { ...h, color: `c${who(c)}-${rand(9)}` } : h));
                } else {
                    const mine = c.added.filter((id) => next.highlights.some((h) => h.id === id));
                    if (!mine.length) return;
                    const gone = mine[rand(mine.length)];
                    next.highlights = next.highlights.filter((h) => h.id !== gone);
                    c.added = c.added.filter((id) => id !== gone);
                }
                const ops = wire(diffSidecar(c.meta, next));
                if (!ops.length) return;
                const res = await call('collaborator', 'PATCH', '/documents/metadata', { path: doc, base: c.etag, ops });
                const body = await res.json();
                if (res.status === 200) {
                    if (added) c.added.push(added);
                    if (body.fix) Object.assign(c, { meta: applyOps(applyOps(c.meta, ops).next, body.fix).next, etag: body.etag });
                    else Object.assign(c, await readSidecar(doc));
                } else {
                    assert.equal(body.code, 'item_conflict', JSON.stringify(body));
                    assert.deepEqual(body.items.map((i) => i.key), [shared], `only the shared highlight conflicts: ${JSON.stringify({ items: body.items, ops })}`);
                    c.conflicts += 1;
                    Object.assign(c, await readSidecar(doc));
                }
            };
            const who = (c) => c.who;
            for (let round = 0; round < 40; round += 1) await Promise.all(clients.map(step));

            const now = (await readSidecar(doc)).meta;
            for (const c of clients) {
                for (const id of c.added) assert.ok(now.highlights.some((h) => h.id === id), `${id} of client ${c.who} is kept`);
            }
            const ids = now.highlights.map((h) => h.id);
            assert.equal(new Set(ids).size, ids.length, 'no highlight twice');
            assert.equal(ids.length, 1 + clients.reduce((n, c) => n + c.added.length, 0), 'no highlight that a client removed comes back');
            assert.equal(await indexed(doc), ids.length);
            assert.ok(clients.some((c) => c.conflicts > 0), 'the run did meet conflicts on the shared highlight');
        });
    });

    describe('the client code against a real server', () => {
        it('saves highlights, tags and a text with the client functions, and reads back the same', async () => {
            const doc = await newDoc();
            initClient(base.replace(/\/api$/, ''), tokens.admin);
            const opened = await client.readFile(doc);
            await client.mergeMetadata(doc, (m) => ({ ...m, tags: ['client'], highlights: [...m.highlights, hl(`client-${counter}`)] }));
            const saved = await client.saveDocument(doc, { base: { body: opened.content, etag: opened.etag }, body: `${opened.content}typed\n` }, (m) => m);
            const now = await client.readFile(doc);
            assert.equal(now.content, `${opened.content}typed\n`);
            assert.deepEqual(now.metadata.tags, ['client']);
            assert.equal(now.metadata.highlights.length, 2);
            assert.equal(saved.etag, now.etag);
            assert.deepEqual(saved.metadata, now.metadata, 'the copy that the client keeps equals the server');
        });
    });
});
