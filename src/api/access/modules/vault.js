import * as vaultRows from '../resources/db/vault.js';
import * as Transfer from './vaultTransfer.js';
import { maxUpload } from './uploads.js';
import { get as getConfig, getWorkspacePath, getProgressDatabasePath, getVaultPath } from '../primitives/config.js';
import { getAccountsPath } from '../primitives/accounts.js';
import { getStorageReport } from '../primitives/storage.js';
import { APP_VERSION } from '../../appVersion.js';

/** shortcut: canonicalVersion repeats formatVersion for remotes on older builds. Remove it one release after 2026-11. */
export async function versions() {
    const formatVersion = Math.max(0, ...await vaultRows.getFormatVersions(), 0);
    return {
        schemaVersion: await vaultRows.getSchemaVersion(),
        formatVersion,
        canonicalVersion: formatVersion,
    };
}

const target = () => ({
    workspace: getWorkspacePath(),
    progress: getProgressDatabasePath(),
    vaultPath: getVaultPath(),
});

function isEmpty() {
    try {
        Transfer.assertEmptyTarget(target());
        return true;
    } catch {
        return false;
    }
}

/** What a migration needs to know before it sends a vault here, and what it compares afterwards. */
export async function migrationStatus() {
    return {
        empty: isEmpty(),
        appVersion: APP_VERSION,
        formatVersion: (await versions()).formatVersion,
        maxUpload: maxUpload(),
        storage: getStorageReport(),
        counts: await vaultRows.countContent(),
    };
}

/**
 * Replaces this empty vault with a migration bundle, then rebuilds the index.
 * A server takes the bundle's accounts.db too, when it carries one; a desktop never does.
 */
export async function receiveBundle(file) {
    const meta = Transfer.readBundleMeta(file);
    Transfer.assertCompatible(meta, { formatVersion: (await versions()).formatVersion });
    Transfer.assertEmptyTarget(target());
    const accounts = getConfig()?.singleVault ? getAccountsPath() : null;
    const { replaceVault } = await import('../../vaultSession.js');
    await replaceVault(async () => {
        Transfer.extractBundle(file, { ...target(), accounts });
    });
    return { ok: true, counts: await vaultRows.countContent() };
}
