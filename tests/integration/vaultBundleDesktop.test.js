import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import AdmZip from 'adm-zip';
import { testDataDir } from '../support/testData.js';

process.env.USER_DATA_PATH = testDataDir('vaultBundleDesktop');
fs.rmSync(process.env.USER_DATA_PATH, { recursive: true, force: true });

const { default: validate } = await import('../../src/api/config/validate.js');
if (!await validate()) {
    console.error('Validation failed.');
    process.exit(1);
}

const { openVault, releaseVault } = await import('../../src/api/vaultSession.js');
const accounts = await import('../../src/api/access/primitives/accounts.js');
const Documents = await import('../../src/api/access/modules/documents.js');
const Vault = await import('../../src/api/access/modules/vault.js');
const config = await import('../../src/api/access/primitives/config.js');

describe('a desktop vault bundle', () => {
    before(async () => {
        await openVault({ onFatal: (m) => { throw new Error(m); } });
        await accounts.ensureLocalAuthor(null);
        await Documents.importFile('a.md', '', Buffer.from('# A'), {});
    });

    after(async () => await releaseVault());

    it('is a desktop bundle and never carries accounts.db', async () => {
        assert.ok(!config.get()?.singleVault, 'precondition: not a server');
        assert.ok(fs.existsSync(accounts.getAccountsPath()), 'precondition: the desktop has an accounts.db');
        const bundle = await Vault.buildBundle();
        try {
            const zip = new AdmZip(bundle.file);
            const meta = JSON.parse(zip.getEntry('bundle.json').getData());
            assert.equal(meta.origin, 'desktop');
            assert.equal(meta.counts.documents, 1);
            assert.equal(zip.getEntry('accounts.db'), null);
            assert.ok(zip.getEntry('workspace/a.md'));
            assert.ok(zip.getEntries().some((e) => e.entryName.startsWith('workspace/.git/')), 'the Seal history comes along');
        } finally {
            fs.rmSync(bundle.file, { force: true });
        }
    });
});
