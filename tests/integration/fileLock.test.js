import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'fs';
import path from 'path';
import process from 'process';
import { testDataDir } from '../support/testData.js';

const ROOT = testDataDir('fileLock');
process.env.USER_DATA_PATH = ROOT;
fs.rmSync(ROOT, { recursive: true, force: true });
fs.mkdirSync(ROOT, { recursive: true });

const { default: validate } = await import('../../src/api/config/validate.js');
if (!await validate()) {
    console.error('Validation failed.');
    process.exit(1);
}
const Files = await import('../../src/api/access/resources/files.js');

/** Opens a file the way a sync client or a virus scanner does, without letting others replace it, for a moment. */
function holdOpen(abs, ms) {
    const script = `$f=[IO.File]::Open('${abs.replace(/'/g, "''")}','Open','Read','Read'); 'open'; Start-Sleep -Milliseconds ${ms}; $f.Close()`;
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
    const opened = new Promise((resolve, reject) => {
        child.stdout.on('data', (d) => { if (String(d).includes('open')) resolve(); });
        child.on('exit', (code) => reject(new Error(`the holder exited with ${code} before it opened the file`)));
    });
    return { opened, closed: new Promise((resolve) => child.on('exit', resolve)) };
}

describe('a write while another program has the file open', { skip: process.platform !== 'win32' && 'only Windows refuses a rename over an open file' }, () => {
    before(() => fs.mkdirSync(Files.ensureRoot(), { recursive: true }));

    it('replaces a sidecar once the other program lets go', async () => {
        fs.writeFileSync(Files.safePath('held.md'), 'body');
        Files.writeMetadata('held.md', { tags: ['before'] });
        const hold = holdOpen(Files.safePath('held.md.flashback'), 400);
        await hold.opened;
        Files.writeMetadata('held.md', { tags: ['after'] });
        await hold.closed;
        assert.deepEqual(Files.getMetadata('held.md').tags, ['after']);
        assert.deepEqual(fs.readdirSync(Files.workspaceRoot()).filter((n) => n.includes('.tmp-')), [], 'no temporary file is left');
    });

    it('moves a folder once the other program lets go of a file inside it', async () => {
        fs.mkdirSync(Files.safePath('box'), { recursive: true });
        fs.writeFileSync(Files.safePath(path.join('box', 'inside.md')), 'x');
        const hold = holdOpen(Files.safePath(path.join('box', 'inside.md')), 400);
        await hold.opened;
        Files.move('box', 'moved', true);
        await hold.closed;
        assert.ok(fs.existsSync(Files.safePath(path.join('moved', 'inside.md'))));
    });

    it('still fails when the other program keeps the file open', async () => {
        const hold = holdOpen(Files.safePath('held.md.flashback'), 4000);
        await hold.opened;
        const started = Date.now();
        assert.throws(() => Files.writeMetadata('held.md', { tags: ['late'] }), (err) => err.code === 'EPERM' || err.code === 'EACCES');
        assert.ok(Date.now() - started < 3000, 'it gives up within a few seconds');
        await hold.closed;
        assert.deepEqual(Files.getMetadata('held.md').tags, ['after'], 'the old sidecar is whole');
    });
});
