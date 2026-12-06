/**
 * The migration bundle: one zip that moves a whole vault between a desktop and a server, or between servers.
 * It holds workspace/ (with Seal's .git when asked), vault.json, a snapshot of progress.db, bundle.json,
 * and, from a server, a snapshot of accounts.db. The derived index is left out; the receiver rebuilds it.
 */
import fs from 'fs';
import path from 'path';
import AdmZip from 'adm-zip';
import { snapshotDatabase, hasProgress } from '../resources/db/snapshot.js';

export const BUNDLE_VERSION = 1;
const SCAFFOLDING = new Set(['.git', '_decks', '_categories.json']);
const TEMP_FILE = /\.tmp-\d+-\d+$/;

function addTree(zip, absDir, zipDir) {
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
        const abs = path.join(absDir, entry.name);
        const inZip = `${zipDir}/${entry.name}`;
        if (entry.isDirectory()) addTree(zip, abs, inZip);
        else if (entry.isFile() && !TEMP_FILE.test(entry.name)) zip.addLocalFile(abs, zipDir);
    }
}

/** Refuses a vault folder that still holds diary files from an older build. */
export function assertExportable(vaultDir) {
    const workspace = path.join(vaultDir, 'workspace');
    if (!fs.existsSync(workspace)) throw new Error(`No workspace/ in ${vaultDir}. Pass the vault folder itself.`);
    for (const old of [path.join(workspace, '_diary'), path.join(vaultDir, 'diary')]) {
        if (fs.existsSync(old)) throw new Error(`${old} still holds diary files from an older build. Open the vault once in Flashback, then export it.`);
    }
    return workspace;
}

/** Adds workspace/ to the zip. Seal's .git comes along only with includeHistory. */
export function addWorkspace(zip, workspace, { includeHistory = false } = {}) {
    for (const entry of fs.readdirSync(workspace, { withFileTypes: true })) {
        if (entry.name === '.git' && !includeHistory) continue;
        const abs = path.join(workspace, entry.name);
        if (entry.isDirectory()) addTree(zip, abs, `workspace/${entry.name}`);
        else if (entry.isFile()) zip.addLocalFile(abs, 'workspace');
    }
}

function addSnapshot(zip, file, name) {
    const snapshot = snapshotDatabase(file);
    try {
        zip.addFile(name, fs.readFileSync(snapshot));
    } finally {
        fs.rmSync(snapshot, { force: true });
    }
}

/**
 * Writes a migration bundle. meta = { appVersion, formatVersion, counts }.
 * workspace and progress default to their places inside vaultDir; a vault with custom paths passes them.
 */
export function writeBundle({ vaultDir, outFile, origin, includeHistory = true, accountsFile = null, meta, workspace = null, progress = null }) {
    if (origin !== 'desktop' && origin !== 'server') throw new Error(`Unknown bundle origin: ${origin}`);
    if (workspace) {
        if (!fs.existsSync(workspace)) throw new Error(`No workspace at ${workspace}.`);
    } else {
        workspace = assertExportable(vaultDir);
    }
    const zip = new AdmZip();
    addWorkspace(zip, workspace, { includeHistory });

    const manifest = path.join(vaultDir, 'vault.json');
    if (fs.existsSync(manifest)) zip.addLocalFile(manifest);
    const progressFile = progress ?? path.join(vaultDir, 'progress.db');
    if (fs.existsSync(progressFile)) addSnapshot(zip, progressFile, 'progress.db');
    if (origin === 'server' && accountsFile && fs.existsSync(accountsFile)) addSnapshot(zip, accountsFile, 'accounts.db');

    const bundle = { bundleVersion: BUNDLE_VERSION, origin, ...meta };
    zip.addFile('bundle.json', Buffer.from(JSON.stringify(bundle, null, 2)));
    zip.writeZip(outFile);
    return { outFile, size: fs.statSync(outFile).size, counts: meta?.counts ?? null };
}

/** Reads bundle.json, and refuses a zip that is not a migration bundle. */
export function readBundleMeta(zipFile) {
    const zip = new AdmZip(zipFile);
    return metaOf(zip);
}

function metaOf(zip) {
    const entry = zip.getEntry('bundle.json');
    const hasWorkspace = zip.getEntries().some((e) => e.entryName.startsWith('workspace/'));
    if (!entry || !hasWorkspace) throw new Error('Not a Flashback vault bundle.');
    let meta;
    try {
        meta = JSON.parse(entry.getData().toString('utf8'));
    } catch {
        throw new Error('Not a Flashback vault bundle.');
    }
    if (meta.bundleVersion !== BUNDLE_VERSION) throw new Error(`This bundle has version ${meta.bundleVersion}, which this Flashback cannot read. Update Flashback.`);
    return meta;
}

/** Refuses a bundle written by a newer Flashback than the receiver. */
export function assertCompatible(meta, { formatVersion }) {
    if (Number(meta?.formatVersion ?? 0) > Number(formatVersion ?? 0)) {
        throw new Error(`This vault was saved by a newer Flashback (format ${meta.formatVersion}, here ${formatVersion}). Update the server first.`);
    }
}

/** Refuses a target that holds documents or progress. A server that started once holds only scaffolding: .git, the system deck, the default categories and an empty progress.db. */
export function assertEmptyTarget({ workspace, progress }) {
    const content = fs.existsSync(workspace)
        ? fs.readdirSync(workspace).filter((name) => !SCAFFOLDING.has(name))
        : [];
    if (content.length) throw new Error(`The target workspace already holds files (${content.slice(0, 3).join(', ')}). Import only into a new vault.`);
    if (fs.existsSync(progress) && hasProgress(progress)) throw new Error('The target progress.db already holds progress. Import only into a new vault.');
}

/** Maps every workspace/ entry to its target path, refusing any that would land outside the workspace. Nothing is written. */
function planWorkspace(zip, workspace) {
    const root = path.resolve(workspace);
    const plan = [];
    for (const entry of zip.getEntries()) {
        if (entry.isDirectory || !entry.entryName.startsWith('workspace/')) continue;
        const relative = entry.entryName.slice('workspace/'.length);
        const target = path.resolve(root, relative);
        if (path.isAbsolute(relative) || !target.startsWith(root + path.sep)) throw new Error(`Unsafe path in zip: ${entry.entryName}`);
        plan.push({ entry, target });
    }
    return plan;
}

/** Empties the workspace and writes the zip's workspace/ entries into it. Every path is checked before the first write. */
export function extractWorkspace(zip, workspace) {
    const plan = planWorkspace(zip, workspace);
    fs.mkdirSync(workspace, { recursive: true });
    for (const name of fs.readdirSync(workspace)) fs.rmSync(path.join(workspace, name), { recursive: true, force: true });
    for (const { entry, target } of plan) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, entry.getData());
    }
}

function replaceDatabase(file, data) {
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(`${file}${suffix}`, { force: true });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
}

/**
 * Extracts a migration bundle into an empty vault. The databases must be closed.
 * accounts.db is written only when `accounts` names a path and the bundle carries one.
 * keepManifest keeps the target's vault.json, so a desktop vault restored from a bundle keeps the id its registry knows.
 */
export function extractBundle(zipFile, { workspace, progress, vaultPath, accounts = null, keepManifest = false }) {
    const zip = new AdmZip(zipFile);
    const meta = metaOf(zip);
    assertEmptyTarget({ workspace, progress });
    planWorkspace(zip, workspace);

    extractWorkspace(zip, workspace);
    const progressEntry = zip.getEntry('progress.db');
    if (progressEntry) replaceDatabase(progress, progressEntry.getData());
    const manifest = zip.getEntry('vault.json');
    if (manifest && !keepManifest) {
        fs.mkdirSync(vaultPath, { recursive: true });
        fs.writeFileSync(path.join(vaultPath, 'vault.json'), manifest.getData());
    }
    const accountsEntry = zip.getEntry('accounts.db');
    if (accounts && accountsEntry) replaceDatabase(accounts, accountsEntry.getData());
    return meta;
}
