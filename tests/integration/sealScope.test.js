import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import process from 'process';
import git from 'isomorphic-git';
import { testDataDir } from '../support/testData.js';

const ROOT = testDataDir('sealScope');
process.env.USER_DATA_PATH = ROOT;
fs.rmSync(ROOT, { recursive: true, force: true });
fs.mkdirSync(ROOT, { recursive: true });

const { default: validate } = await import('../../src/api/config/validate.js');
if (!await validate()) {
    console.error('Validation failed.');
    process.exit(1);
}
const { default: db } = await import('../../src/api/access/primitives/database.js');
const { sealTools, sealEmitter } = await import('../../src/api/seal/seal.js');
const { getWorkspacePath } = await import('../../src/api/access/primitives/config.js');
const { ensureManifest } = await import('../../src/api/access/primitives/vault.js');
const Documents = await import('../../src/api/access/modules/documents.js');
const Decks = await import('../../src/api/access/modules/decks.js');
const Files = await import('../../src/api/access/resources/files.js');

const repo = () => ({ fs, dir: getWorkspacePath() });
const tracked = async () => (await git.listFiles(repo())).sort();
const inHead = async () => (await git.listFiles({ ...repo(), ref: 'HEAD' })).sort();
const abs = (rel) => path.join(getWorkspacePath(), rel);

describe('what Seal versions', () => {
    before(async () => {
        ensureManifest();
        await sealTools.init();
        await Decks.onVaultOpened();
    });

    after(async () => {
        await sealEmitter.quiesce();
        db.close();
    });

    it('versions a note and its sidecar', async () => {
        await Documents.importFile('note.md', '', Buffer.from('# Note\n'), {});
        await sealEmitter.quiesce();
        assert.ok((await inHead()).includes('note.md'));
        assert.ok((await inHead()).includes('note.md.flashback'));
    });

    it('keeps a PDF out of the history, and versions its sidecar', async () => {
        await Documents.importFile('paper.pdf', '', Buffer.from('%PDF-1.4 not really'), {});
        await sealEmitter.quiesce();
        assert.ok(!(await inHead()).includes('paper.pdf'));
        assert.ok((await inHead()).includes('paper.pdf.flashback'));
    });

    it('keeps an EPUB, a clip, a video and card media out of the history', async () => {
        for (const name of ['book.epub', 'page.clip', 'video.youtube']) {
            await Documents.importFile(name, '', Buffer.from(`content of ${name}`), {});
        }
        fs.mkdirSync(abs('media'), { recursive: true });
        fs.writeFileSync(abs('media/picture.png'), 'png');
        await sealEmitter.edit('note.md.flashback', ['media/picture.png']);
        await sealEmitter.quiesce();
        const head = await inHead();
        for (const name of ['book.epub', 'page.clip', 'video.youtube', 'media/picture.png']) assert.ok(!head.includes(name), name);
        for (const name of ['book.epub.flashback', 'page.clip.flashback', 'video.youtube.flashback']) assert.ok(head.includes(name), name);
    });

    it('versions decks and categories', async () => {
        const hash = await Decks.createDeck('Scoped', '');
        await sealEmitter.quiesce();
        assert.ok((await inHead()).includes(`_decks/${hash}.json`));
    });

    it('ignores a binary that appears outside the app, and records a note that does', async () => {
        fs.writeFileSync(abs('dropped.pdf'), 'binary');
        fs.writeFileSync(abs('dropped.md'), '# dropped');
        await sealTools.commitDrift();
        const head = await inHead();
        assert.ok(!head.includes('dropped.pdf'));
        assert.ok(head.includes('dropped.md'));
    });

    it('stops tracking the binaries that an older build committed, and keeps the files', async () => {
        fs.writeFileSync(abs('legacy.pdf'), 'old binary');
        await git.add({ ...repo(), filepath: 'legacy.pdf' });
        await git.commit({ ...repo(), message: 'an older build', author: { name: 'Old', email: 'old@example.invalid' } });
        assert.ok((await tracked()).includes('legacy.pdf'));

        await sealTools.init();
        assert.ok(!(await tracked()).includes('legacy.pdf'));
        assert.ok(!(await inHead()).includes('legacy.pdf'));
        assert.equal(fs.readFileSync(abs('legacy.pdf'), 'utf-8'), 'old binary');

        const commits = (await sealTools.log(5)).length;
        await sealTools.init();
        assert.equal((await sealTools.log(5)).length, commits, 'a second start commits nothing');
    });

    it('leaves the binaries alone on a rollback', async () => {
        const [{ oid }] = await sealTools.log(1);
        await Documents.importFile('later.md', '', Buffer.from('# later'), {});
        await sealEmitter.quiesce();
        await sealTools.rollback(oid);
        assert.ok(fs.existsSync(abs('paper.pdf')));
        assert.ok(fs.existsSync(abs('book.epub')));
        assert.ok(!fs.existsSync(abs('later.md')));
    });

    it('imports a large binary without reading all of it to guess its encoding', async () => {
        const big = Buffer.alloc(40 * 1024 * 1024, 0x41);
        big.write('%PDF-1.4', 0);
        const started = Date.now();
        await Documents.importFile('large.pdf', '', big, {});
        await sealEmitter.quiesce();
        assert.ok(Date.now() - started < 4000, `took ${Date.now() - started} ms`);
        assert.equal(fs.statSync(abs('large.pdf')).size, big.length);
        assert.ok(Files.getMetadata('large.pdf').encoding);
    });
});
