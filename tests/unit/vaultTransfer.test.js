import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import AdmZip from 'adm-zip';
import Database from 'better-sqlite3';
import git from 'isomorphic-git';
import { testDataDir } from '../support/testData.js';

const ROOT = testDataDir('vaultTransfer');
fs.rmSync(ROOT, { recursive: true, force: true });
fs.mkdirSync(ROOT, { recursive: true });

const Transfer = await import('../../src/api/access/modules/vaultTransfer.js');

const META = { appVersion: '0.6.0', formatVersion: 3, counts: { documents: 1, cards: 0, reviews: 1 } };

async function makeVault(dir) {
    const workspace = path.join(dir, 'workspace');
    fs.mkdirSync(path.join(workspace, 'Notes'), { recursive: true });
    fs.writeFileSync(path.join(workspace, 'Notes', 'a.md'), '# A\n');
    fs.writeFileSync(path.join(workspace, 'Notes', 'a.md.flashback'), '{"formatVersion":3}');
    await git.init({ fs, dir: workspace });
    const author = { name: 'T', email: 't@example.com' };
    await git.add({ fs, dir: workspace, filepath: 'Notes/a.md' });
    await git.commit({ fs, dir: workspace, message: 'one', author });
    await git.add({ fs, dir: workspace, filepath: 'Notes/a.md.flashback' });
    await git.commit({ fs, dir: workspace, message: 'two', author });
    fs.writeFileSync(path.join(dir, 'vault.json'), '{"id":"v1"}');
    const db = new Database(path.join(dir, 'progress.db'));
    db.exec('CREATE TABLE ReviewLogs (id INTEGER PRIMARY KEY, card_hash TEXT)');
    db.prepare('INSERT INTO ReviewLogs (card_hash) VALUES (?)').run('c1');
    db.close();
    return dir;
}

function makeAccounts(file) {
    const db = new Database(file);
    db.exec('CREATE TABLE Accounts (id TEXT)');
    db.prepare('INSERT INTO Accounts VALUES (?)').run('a1');
    db.close();
    return file;
}

function emptyTarget(name) {
    const dir = path.join(ROOT, name);
    fs.mkdirSync(path.join(dir, 'workspace'), { recursive: true });
    return {
        workspace: path.join(dir, 'workspace'),
        progress: path.join(dir, 'progress.db'),
        vaultPath: dir,
        accounts: path.join(dir, 'accounts.db'),
    };
}

describe('vaultTransfer', () => {
    let source;
    let bundle;

    before(async () => {
        source = await makeVault(path.join(ROOT, 'source'));
        bundle = path.join(ROOT, 'desktop.zip');
        Transfer.writeBundle({ vaultDir: source, outFile: bundle, origin: 'desktop', meta: META });
    });

    it('round-trips workspace, history and progress', async () => {
        const target = emptyTarget('roundtrip');
        const meta = Transfer.extractBundle(bundle, target);
        assert.equal(meta.origin, 'desktop');
        assert.equal(meta.bundleVersion, 1);
        const log = await git.log({ fs, dir: target.workspace });
        assert.equal(log.length, 2);
        assert.deepEqual(
            fs.readFileSync(path.join(target.workspace, 'Notes', 'a.md')),
            fs.readFileSync(path.join(source, 'workspace', 'Notes', 'a.md')),
        );
        const db = new Database(target.progress, { readonly: true });
        assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ReviewLogs').get().n, 1);
        db.close();
        assert.equal(fs.readFileSync(path.join(target.vaultPath, 'vault.json'), 'utf8'), '{"id":"v1"}');
    });

    it('keeps the target vault.json when asked', () => {
        const target = emptyTarget('keep-manifest');
        fs.writeFileSync(path.join(target.vaultPath, 'vault.json'), '{"id":"local"}');
        Transfer.extractBundle(bundle, { ...target, keepManifest: true });
        assert.equal(fs.readFileSync(path.join(target.vaultPath, 'vault.json'), 'utf8'), '{"id":"local"}');
    });

    it('leaves the target untouched when extraction fails partway', () => {
        const broken = path.join(ROOT, 'broken.zip');
        const zip = new AdmZip();
        zip.addFile('bundle.json', Buffer.from(JSON.stringify({ bundleVersion: 1, origin: 'server', ...META })));
        zip.addFile('workspace/a.md', Buffer.from('a'));
        zip.addFile('workspace/x', Buffer.from('a file'));
        zip.addFile('workspace/x/y.md', Buffer.from('cannot live under a file'));
        zip.addFile('progress.db', Buffer.from('new progress'));
        zip.addFile('accounts.db', Buffer.from('new accounts'));
        zip.writeZip(broken);

        const target = emptyTarget('broken');
        fs.writeFileSync(path.join(target.workspace, '_categories.json'), '[]');
        new Database(target.progress).close();
        const oldProgress = fs.readFileSync(target.progress);
        fs.writeFileSync(target.accounts, 'old accounts');
        assert.throws(() => Transfer.extractBundle(broken, target));

        assert.deepEqual(fs.readdirSync(target.workspace), ['_categories.json']);
        assert.deepEqual(fs.readFileSync(target.progress), oldProgress);
        assert.equal(fs.readFileSync(target.accounts, 'utf8'), 'old accounts');
        assert.deepEqual(fs.readdirSync(target.vaultPath).sort(), ['accounts.db', 'progress.db', 'workspace'], 'no staging folder is left behind');
    });

    it('rejects zip-slip entries', () => {
        const evil = path.join(ROOT, 'evil.zip');
        const zip = new AdmZip();
        // AdmZip strips ".." when adding, so the traversal name is patched into the raw bytes.
        zip.addFile('bundle.json', Buffer.from(JSON.stringify({ bundleVersion: 1, origin: 'desktop', ...META })));
        zip.addFile('workspace/ok.md', Buffer.from('ok'));
        zip.addFile('workspace/zz/evil.txt', Buffer.from('bad'));
        const raw = zip.toBuffer().toString('latin1').split('workspace/zz/').join('workspace/../');
        fs.writeFileSync(evil, Buffer.from(raw, 'latin1'));
        const target = emptyTarget('slip');
        assert.throws(() => Transfer.extractBundle(evil, target), /Unsafe path/);
        assert.equal(fs.existsSync(path.join(target.vaultPath, 'evil.txt')), false);
        assert.equal(fs.existsSync(path.join(target.workspace, 'ok.md')), false, 'nothing is written before every entry is checked');
    });

    it('refuses a non-empty target', () => {
        const target = emptyTarget('busy');
        fs.writeFileSync(path.join(target.workspace, 'a.md'), 'x');
        assert.throws(() => Transfer.extractBundle(bundle, target), /already holds files/);
    });

    it('refuses a newer formatVersion', () => {
        assert.throws(() => Transfer.assertCompatible({ formatVersion: 9 }, { formatVersion: 3 }), /update the server/i);
        assert.doesNotThrow(() => Transfer.assertCompatible({ formatVersion: 3 }, { formatVersion: 3 }));
    });

    it('writes accounts.db only for a server bundle extracted with an accounts target', () => {
        const serverZip = path.join(ROOT, 'server.zip');
        const accountsFile = makeAccounts(path.join(ROOT, 'src-accounts.db'));
        Transfer.writeBundle({ vaultDir: source, outFile: serverZip, origin: 'server', accountsFile, meta: META });

        const withAccounts = emptyTarget('server-in');
        Transfer.extractBundle(serverZip, withAccounts);
        assert.equal(fs.existsSync(withAccounts.accounts), true);

        const without = emptyTarget('server-in-local');
        Transfer.extractBundle(serverZip, { ...without, accounts: null });
        assert.equal(fs.existsSync(without.accounts), false);
    });

    it('rejects a zip without bundle.json', () => {
        const plain = path.join(ROOT, 'plain.zip');
        const zip = new AdmZip();
        zip.addFile('workspace/a.md', Buffer.from('a'));
        zip.writeZip(plain);
        assert.throws(() => Transfer.readBundleMeta(plain), /Not a Flashback vault bundle/);
    });
});
