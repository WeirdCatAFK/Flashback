import { describe, it, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import process from 'process';
import { testDataDir } from '../support/testData.js';

const ROOT = testDataDir('patch');
process.env.USER_DATA_PATH = ROOT;

fs.rmSync(ROOT, { recursive: true, force: true });
fs.mkdirSync(ROOT, { recursive: true });

const { default: validate } = await import('../../src/api/config/validate.js');
if (!await validate()) {
    console.error('Validation failed.');
    process.exit(1);
}

const Documents = await import('../../src/api/access/modules/documents.js');
const documentRows = await import('../../src/api/access/resources/db/documents.js');
const highlightRows = await import('../../src/api/access/resources/db/highlights.js');
const Files = await import('../../src/api/access/resources/files.js');
const { default: db } = await import('../../src/api/access/primitives/database.js');
const { default: budget } = await import('../../src/api/access/resources/cardRemovalBudget.js');
const { ensureManifest } = await import('../../src/api/access/primitives/vault.js');
const { sealTools, sealEmitter } = await import('../../src/api/seal/seal.js');
const { runWithAccount } = await import('../../src/api/requestContext.js');
const { diffSidecar, applyOps } = await import('../../src/shared/sidecarDiff.js');
const { makeSplice } = await import('../../src/shared/splice.js');

const FOLDER = 'Patch';
const collaborator = { id: 'patch-collab', name: 'Sam', role: 'collaborator' };
const hl = (name, extra = {}) => ({ id: uid(name), color: 'amber', note: '', ...extra });
const wire = (value) => JSON.parse(JSON.stringify(value));
const tick = (ms) => new Promise((r) => setTimeout(r, ms));

let doc;
let counter = 0;
const uid = (name) => `${name}-${counter}`;
const bytes = (rel) => fs.readFileSync(Files.safePath(rel));
const sidecar = (rel = doc) => Files.getMetadata(rel);
const read = (rel = doc) => Documents.readEntry(rel);
const patch = (change, { base = read().etag, from = sidecar(), rel = doc } = {}) =>
    Documents.patchMetadata(rel, { base, ops: wire(diffSidecar(from, change(structuredClone(from)))) });
const addHighlight = (...added) => (meta) => ({ ...meta, highlights: [...(meta.highlights ?? []), ...added] });

async function rejectsWith(promise, status, code) {
    let err = null;
    await promise.catch((e) => { err = e; });
    assert.ok(err, 'the request must be refused');
    assert.equal(err.status, status, err.message);
    if (code) assert.equal(err.code, code);
    return err;
}

before(async () => {
    ensureManifest();
    await sealTools.init();
    await Documents.createFolder(FOLDER);
});

beforeEach(async () => {
    budget.reset();
    counter += 1;
    doc = path.join(FOLDER, `note${counter}.md`);
    await Documents.importFile(`note${counter}.md`, FOLDER, Buffer.from('# Note\n\nfirst\n\nlast\n'), {
        globalHash: crypto.randomUUID(),
        tags: ['a'],
        highlights: [hl('a'), hl('b')],
        flashcards: Array.from({ length: 30 }, (_, i) => ({
            globalHash: crypto.randomUUID(), cardType: 'basic', vanillaData: { frontText: `q${i}`, backText: `a${i}` },
        })),
    });
});

after(async () => {
    await sealEmitter.quiesce();
    db.close();
    await tick(50);
    try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch {}
});

describe('PATCH of a sidecar', () => {
    it('keeps both when two clients add a highlight to the same version', async () => {
        const base = read().etag;
        const from = sidecar();
        await patch(addHighlight(hl('mine')), { base, from });
        const second = await patch(addHighlight(hl('theirs')), { base, from });
        assert.deepEqual(sidecar().highlights.map((h) => h.id), ['a', 'b', 'mine', 'theirs'].map(uid));
        assert.equal(second.etag, Files.etag(doc));
        assert.equal(second.fix, undefined, 'an old base gets no fix, so the client reads again');
        const rows = await highlightRows.getByDocumentId((await documentRows.getByPath(doc)).id);
        assert.equal(rows.length, 4);
    });

    it('names the one field that two people changed, and writes nothing', async () => {
        const from = sidecar();
        const base = read().etag;
        await patch((m) => ({ ...m, highlights: [hl('a', { color: 'blue' }), hl('b')] }));
        const before = bytes(`${doc}.flashback`);
        const err = await rejectsWith(
            patch((m) => ({ ...m, tags: ['z'], highlights: [hl('a', { color: 'green', note: 'n' }), hl('b')] }), { base, from }),
            409, 'item_conflict');
        assert.deepEqual(err.items, [{ list: 'highlights', key: uid('a'), field: 'color' }]);
        assert.deepEqual(bytes(`${doc}.flashback`), before);
    });

    it('accepts the same request twice', async () => {
        const from = sidecar();
        const base = read().etag;
        const change = (m) => addHighlight(hl('mine'))({ ...m, tags: ['a', 'm'] });
        await patch(change, { base, from });
        await patch(change, { base, from });
        assert.deepEqual(sidecar().highlights.map((h) => h.id), ['a', 'b', 'mine'].map(uid));
        assert.deepEqual(sidecar().tags, ['a', 'm']);
    });

    it('returns the fix that makes the copy of the client equal to the file', async () => {
        const from = sidecar();
        const ops = wire(diffSidecar(from, { ...from, globalHash: 'forged', flashcards: [...from.flashcards, { globalHash: 'new', vanillaData: {} }] }));
        const { fix } = await runWithAccount(collaborator, () => Documents.patchMetadata(doc, { base: read().etag, ops }));
        assert.ok(fix.length, 'the server put the identity back');
        assert.deepEqual(applyOps(applyOps(from, ops).next, wire(fix)).next, sidecar());
    });

    it('updates a folder', async () => {
        const from = Files.getMetadata(FOLDER, true);
        await Documents.patchMetadata(FOLDER, {
            base: Files.etag(FOLDER, true), isFolder: true, ops: diffSidecar(from, { ...from, swatchColor: '#fff' }),
        });
        assert.equal(Files.getMetadata(FOLDER, true).swatchColor, '#fff');
    });

    it('charges the card removal budget, and writes nothing when it is spent', async () => {
        const before = bytes(`${doc}.flashback`);
        await rejectsWith(runWithAccount(collaborator, () => patch((m) => ({ ...m, flashcards: [] }))), 429, 'removal_budget');
        assert.deepEqual(bytes(`${doc}.flashback`), before);
    });

    it('keeps the identity and the cover that the server assigned', async () => {
        const real = sidecar();
        await runWithAccount(collaborator, () => patch((m) => ({
            ...m, globalHash: 'forged', createdBy: 'Forged <f@example.invalid>', cover: { kind: 'pattern', pattern: 'x' }, tags: ['ok'],
        })));
        assert.equal(sidecar().globalHash, real.globalHash);
        assert.equal(sidecar().createdBy, real.createdBy);
        assert.equal(sidecar().cover, undefined);
        assert.deepEqual(sidecar().tags, ['ok']);
    });

    it('refuses a sidecar that it cannot read, and leaves its bytes', async () => {
        fs.writeFileSync(Files.safePath(`${doc}.flashback`), '{broken');
        await rejectsWith(Documents.patchMetadata(doc, { base: null, ops: [{ op: 'include', set: 'tags', values: ['x'] }] }), 422, 'sidecar_unreadable');
        assert.equal(bytes(`${doc}.flashback`).toString(), '{broken');
    });

    it('refuses a missing document, and makes no sidecar', async () => {
        const rel = path.join(FOLDER, 'missing.md');
        await rejectsWith(Documents.patchMetadata(rel, { base: null, ops: [{ op: 'include', set: 'tags', values: ['x'] }] }), 404);
        await rejectsWith(Documents.patchMetadata(FOLDER, { base: null, ops: [] }), 404);
        await rejectsWith(Documents.patchMetadata(doc, { base: null, isFolder: true, ops: [] }), 404);
        assert.equal(fs.existsSync(Files.safePath(`${rel}.flashback`)), false);
    });

    it('refuses ops with a bad shape', async () => {
        await rejectsWith(Documents.patchMetadata(doc, { base: null, ops: [{ op: 'field', name: '__proto__', now: {} }] }), 400);
        await rejectsWith(Documents.patchMetadata(doc, { base: 7, ops: [] }), 400);
    });

    it('removes the index row of the last highlight', async () => {
        await patch((m) => ({ ...m, highlights: [] }));
        const rows = await highlightRows.getByDocumentId((await documentRows.getByPath(doc)).id);
        assert.deepEqual(rows, []);
    });

    it('makes no commit and no write when nothing changes', async () => {
        const before = (await sealTools.log(500)).length;
        const { etag, fix } = await Documents.patchMetadata(doc, { base: read().etag, ops: [] });
        assert.equal(etag, read().etag);
        assert.deepEqual(fix, []);
        assert.equal((await sealTools.log(500)).length, before);
    });
});

describe('PATCH of a text', () => {
    const save = (text, extra = {}) => {
        const { content, etag } = read();
        return Documents.patchFile(doc, { base: etag, splice: makeSplice(content, text), ops: [], ...extra });
    };

    it('applies a splice and the ops together', async () => {
        const from = sidecar();
        const { etag, fix } = await save('# Note\n\nfirst line\n\nlast\n', { ops: diffSidecar(from, addHighlight(hl('mine'))(from)) });
        assert.equal(read().content, '# Note\n\nfirst line\n\nlast\n');
        assert.deepEqual(sidecar().highlights.map((h) => h.id), ['a', 'b', 'mine'].map(uid));
        assert.equal(etag, read().etag);
        assert.deepEqual(applyOps(addHighlight(hl('mine'))(from), wire(fix)).next, sidecar());
    });

    it('refuses a splice for another body, and changes nothing', async () => {
        const base = read().etag;
        const splice = makeSplice(read().content, 'mine');
        await save('theirs\n');
        const before = [bytes(doc), bytes(`${doc}.flashback`)];
        const err = await rejectsWith(
            Documents.patchFile(doc, { base, splice, ops: [{ op: 'include', set: 'tags', values: ['x'] }] }), 409, 'stale');
        assert.equal(err.etag, read().etag);
        assert.deepEqual([bytes(doc), bytes(`${doc}.flashback`)], before);
    });

    it('changes no body when an op conflicts', async () => {
        const from = sidecar();
        await patch((m) => ({ ...m, highlights: [hl('a', { color: 'blue' }), hl('b')] }));
        const before = bytes(doc);
        await rejectsWith(save('mine', { ops: diffSidecar(from, { ...from, highlights: [hl('a', { color: 'green' }), hl('b')] }) }), 409, 'item_conflict');
        assert.deepEqual(bytes(doc), before);
    });

    it('names the newer body before a conflict on an item, so the client can merge', async () => {
        const from = sidecar();
        const { content, etag } = read();
        await patch((m) => ({ ...m, highlights: [hl('a', { start: 5 }), hl('b')] }));
        await save('theirs\n');
        await rejectsWith(Documents.patchFile(doc, {
            base: etag, splice: makeSplice(content, 'mine'), ops: wire(diffSidecar(from, { ...from, highlights: [hl('a', { start: 9 }), hl('b')] })),
        }), 409, 'stale');
    });

    it('accepts ops with an old body when it sends no text', async () => {
        const base = read().etag;
        await save('theirs\n');
        const before = bytes(doc);
        await Documents.patchFile(doc, { base, ops: [{ op: 'include', set: 'tags', values: ['x'] }] });
        assert.deepEqual(bytes(doc), before);
        assert.deepEqual(sidecar().tags, ['a', 'x']);
    });

    it('keeps a card that someone added after the client read the document', async () => {
        const from = sidecar();
        const { content, etag } = read();
        await Documents.createFlashcard(doc, { vanillaData: { frontText: 'theirs', backText: 'x' } });
        await Documents.patchFile(doc, { base: etag, splice: makeSplice(content, 'mine\n'), ops: diffSidecar(from, addHighlight(hl('mine'))(from)) });
        assert.equal(sidecar().flashcards.length, 31);
        assert.equal(read().content, 'mine\n');
    });

    it('splices the text that the client saw in a Latin-1 file', async () => {
        const text = 'El niño comió piña en el jardín de España.\nLa canción sonó mañana también.\n'.repeat(20);
        fs.writeFileSync(Files.safePath(doc), Buffer.from(text, 'latin1'));
        const seen = read().content;
        assert.ok(seen.includes('ñ'), 'precondition: the reader detects the encoding');
        await save(`${seen}árbol \u{1F600}\n`);
        assert.equal(read().content, `${seen}árbol \u{1F600}\n`);
    });

    it('refuses a splice made from a text of another length, and takes the whole text instead', async () => {
        const { content, etag } = read();
        const splice = { ...makeSplice(content, 'mine\n'), length: content.length + 1 };
        await rejectsWith(Documents.patchFile(doc, { base: etag, splice, ops: [] }), 409, 'splice_mismatch');
        await Documents.patchFile(doc, { base: etag, content: 'mine\n', ops: [] });
        assert.equal(read().content, 'mine\n');
        await rejectsWith(Documents.patchFile(doc, { base: etag, content: 'old base', ops: [] }), 409, 'stale');
    });

    it('needs a base for a text, and a valid splice', async () => {
        await rejectsWith(Documents.patchFile(doc, { content: 'x', ops: [] }), 400);
        const { content, etag } = read();
        await rejectsWith(Documents.patchFile(doc, { base: etag, splice: { at: 999, remove: 0, insert: '', length: content.length }, ops: [] }), 400);
        await rejectsWith(Documents.patchFile(doc, { base: etag, content: 5, ops: [] }), 400);
    });

    it('keeps the identity that the server assigned', async () => {
        const real = sidecar();
        await runWithAccount({ id: 'adm', name: 'A', role: 'admin' }, () =>
            save('x\n', { ops: diffSidecar(real, { ...real, globalHash: 'forged', createdBy: 'Forged <f@example.invalid>' }) }));
        assert.equal(sidecar().globalHash, real.globalHash);
        assert.equal(sidecar().createdBy, real.createdBy);
    });
});
