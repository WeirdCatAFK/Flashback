/**
 * Moves a vault between installs as two zips. The shared zip holds the portable files and vault.json. The personal zip holds progress.db.
 * Both leave out the derived index, which the import rebuilds. Seal's .git stays behind unless includeHistory is set.
 * The zip format and its checks live in src/api/access/modules/vaultTransfer.js.
 */
import fs from 'fs';
import path from 'path';
import AdmZip from 'adm-zip';
import { snapshotDatabase } from '../src/api/access/resources/db/snapshot.js';
import { addWorkspace, assertEmptyTarget, assertExportable, extractWorkspace } from '../src/api/access/modules/vaultTransfer.js';

export { assertEmptyTarget };

export const personalZipFor = (outFile) => outFile.replace(/(\.zip)?$/i, '-personal.zip');

export function exportVault(vaultDir, outFile, { includeHistory = false } = {}) {
    const workspace = assertExportable(vaultDir);

    const zip = new AdmZip();
    addWorkspace(zip, workspace, { includeHistory });
    const manifest = path.join(vaultDir, 'vault.json');
    if (fs.existsSync(manifest)) zip.addLocalFile(manifest);
    zip.writeZip(outFile);

    const progress = path.join(vaultDir, 'progress.db');
    const personalFile = fs.existsSync(progress) ? personalZipFor(outFile) : null;
    if (personalFile) {
        const snapshot = snapshotDatabase(progress);
        try {
            const personal = new AdmZip();
            personal.addLocalFile(snapshot, '', 'progress.db');
            personal.writeZip(personalFile);
        } finally {
            fs.rmSync(snapshot, { force: true });
        }
    }
    return { entries: zip.getEntries().length, outFile, personalFile };
}

/** Extracts the zips from exportVault into the open config's vault, then rebuilds the index. The server must be stopped. */
export async function importVault(zipFile, personalFile = null) {
    const config = await import('../src/api/access/primitives/config.js');
    const workspace = config.getWorkspacePath();
    const progress = config.getProgressDatabasePath();
    assertEmptyTarget({ workspace, progress });

    const zip = new AdmZip(zipFile);
    const names = zip.getEntries().map((e) => e.entryName);
    if (!names.some((n) => n.startsWith('workspace/'))) throw new Error('This zip has no workspace/ folder. Make it with npm run vault:export.');
    const personal = personalFile && new AdmZip(personalFile).getEntry('progress.db');
    if (personalFile && !personal) throw new Error('The personal zip has no progress.db. Make it with npm run vault:export.');

    extractWorkspace(zip, workspace);

    fs.mkdirSync(config.getVaultPath(), { recursive: true });
    if (personal) {
        for (const suffix of ['', '-wal', '-shm']) fs.rmSync(`${progress}${suffix}`, { force: true });
        fs.writeFileSync(progress, personal.getData());
    }
    if (names.includes('vault.json')) fs.writeFileSync(path.join(config.getVaultPath(), 'vault.json'), zip.getEntry('vault.json').getData());

    const { openVault, releaseVault } = await import('../src/api/vaultSession.js');
    if (!await openVault({ onFatal: (msg) => { throw new Error(msg); } })) throw new Error('The vault did not open after the import.');
    const Doctor = await import('../src/api/access/modules/doctor.js');
    const result = await Doctor.rebuildIndex();
    await releaseVault();
    return result;
}
