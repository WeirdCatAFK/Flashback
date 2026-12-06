/**
 * Chunked imports: a session takes the chunks of one file in any order, then runs the import as a job.
 * Every target needs the role of the direct route that it replaces, checked when the session opens and again when it runs.
 */
import fs from 'fs';
import path from 'path';
import * as Staging from '../resources/uploads.js';
import * as Documents from './documents.js';
import * as AnkiImport from './ankiImport.js';
import * as ObsidianImport from './obsidianImport.js';
import * as Subscriptions from './subscriptions.js';
import * as Imports from './imports.js';
import * as Vault from './vault.js';
import { get as getConfig } from '../primitives/config.js';
import { getStorageReport, parseSize } from '../primitives/storage.js';
import { runWithAccount } from '../../requestContext.js';
import { getAuthorAccount } from '../primitives/accounts.js';
import { requiredRole } from '../../auth/permissions.js';
import { atLeast } from '../../../shared/roles.js';

export const CHUNK_SIZE = 8 * 1024 * 1024;
const MAX_OPEN_SESSIONS = 3;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MAX_UPLOAD = 2 * 1024 ** 3;

/** The largest file that an import may send, from FLASHBACK_MAX_UPLOAD through config.json. */
export const maxUpload = () => parseSize(getConfig()?.maxUpload) ?? DEFAULT_MAX_UPLOAD;

const norm = (p) => (p ? path.normalize(p) : '');
const isPath = (value) => value === undefined || typeof value === 'string';

const TARGETS = {
    document: {
        route: ['documents', 'POST', '/import'],
        valid: (t) => isPath(t.parentPath),
        run: async (file, t, session) => {
            await Documents.importFile(session.name, norm(t.parentPath), fs.readFileSync(file), {});
            return { ok: true };
        },
    },
    package: {
        route: ['documents', 'POST', '/import/zip'],
        valid: (t) => isPath(t.targetPath),
        run: (file, t) => Imports.importPackage(file, norm(t.targetPath)),
    },
    anki: {
        route: ['documents', 'POST', '/import/anki/analyze'],
        valid: () => true,
        run: async (file) => ({ ...(await AnkiImport.analyze(file)), needsMapping: true }),
    },
    obsidian: {
        route: ['documents', 'POST', '/import/obsidian'],
        valid: (t) => isPath(t.targetPath),
        run: (file, t) => ObsidianImport.importVault(file, norm(t.targetPath)),
    },
    vault: {
        route: ['vault', 'POST', '/migrate'],
        valid: () => true,
        run: async (file, t, session) => {
            const result = await Vault.receiveBundle(file);
            if (result.accountsReplaced) Staging.handOver(session.id, (await getAuthorAccount()).id);
            return result;
        },
    },
    subscription: {
        route: ['subscriptions', 'POST', '/import'],
        valid: (t) => typeof t.magazineId === 'string' && t.magazineId !== '' && isPath(t.targetPath),
        run: async (file, t) => {
            await Subscriptions.importIssue(t.magazineId, file, norm(t.targetPath));
            return { ok: true };
        },
    },
};

const jobs = new Map();

function refuse(status, message, extra = {}) {
    throw Object.assign(new Error(message), { status, ...extra });
}

const chunkCount = (size) => Math.max(1, Math.ceil(size / CHUNK_SIZE));
const chunkLength = (session, index) => (index < session.chunks - 1 ? CHUNK_SIZE : session.size - CHUNK_SIZE * (session.chunks - 1));

function assertRole(account, target) {
    const needed = requiredRole(...TARGETS[target.kind].route);
    if (!atLeast(account?.role, needed)) refuse(403, `Forbidden: this import requires the ${needed} role.`, { required: needed });
}

const validName = (name) => typeof name === 'string' && name.length > 0 && name.length <= 255
    && !/[\\/\0]/.test(name) && name !== '.' && name !== '..';

/** The session, when it belongs to this account. Any other session looks missing to the caller. */
function owned(account, id) {
    const session = Staging.read(id);
    if (!session || session.accountId !== account?.id) refuse(404, 'Upload not found');
    return session;
}

const stateOf = (id) => Staging.readJob(id)?.state ?? 'open';

/** A vault moves in one upload at a time: a new one replaces the account's unfinished ones, which a crash or a closed app left behind. */
function dropAbandonedVaultUploads(account) {
    for (const id of Staging.list()) {
        const session = Staging.read(id);
        if (session?.accountId === account.id && session.target?.kind === 'vault' && stateOf(id) === 'open') Staging.remove(id);
    }
}

export function open(account, { name, size, target } = {}) {
    if (!validName(name)) refuse(400, 'name must be a file name');
    if (!Number.isInteger(size) || size < 0) refuse(400, 'size must be a whole number of bytes');
    if (!target || typeof target !== 'object' || !Object.hasOwn(TARGETS, target.kind) || !TARGETS[target.kind].valid(target)) {
        refuse(400, 'target is not a known import');
    }
    assertRole(account, target);

    const max = maxUpload();
    if (size > max) refuse(413, `This file is larger than the upload limit of ${max} bytes.`);
    const { remaining } = getStorageReport();
    if ((remaining !== null && size > remaining) || Staging.freeSpace() < size * 2) {
        refuse(507, 'The vault does not have the space for this file.', { code: 'storage_full' });
    }
    if (target.kind === 'vault') dropAbandonedVaultUploads(account);
    const busy = Staging.list().filter((id) => Staging.read(id)?.accountId === account.id
        && ['open', 'processing'].includes(stateOf(id)));
    if (busy.length >= MAX_OPEN_SESSIONS) {
        refuse(429, `You have ${MAX_OPEN_SESSIONS} uploads open. Finish or cancel one first.`, { retryAfter: 60 });
    }

    const chunks = chunkCount(size);
    const id = Staging.create({ accountId: account.id, name, size, chunks, chunkSize: CHUNK_SIZE, target, createdAt: new Date().toISOString() });
    return { id, chunkSize: CHUNK_SIZE, chunks };
}

export function status(account, id) {
    const session = owned(account, id);
    const job = Staging.readJob(id);
    if (job) return job;
    return { state: 'open', received: Staging.received(id), chunks: session.chunks, chunkSize: session.chunkSize, size: session.size };
}

export function putChunk(account, id, index, data, hash) {
    const session = owned(account, id);
    if (stateOf(id) !== 'open') refuse(409, 'This upload is not open for chunks any more.');
    if (!Number.isInteger(index) || index < 0 || index >= session.chunks) refuse(400, 'chunk index out of range');
    const expected = chunkLength(session, index);
    if (data.length > expected) refuse(413, `chunk ${index} must be ${expected} bytes`);
    if (data.length !== expected) refuse(400, `chunk ${index} must be ${expected} bytes`);
    if (hash && Staging.sha256(data) !== String(hash).toLowerCase()) refuse(400, `chunk ${index} does not match its hash`);
    Staging.writeChunk(id, index, data);
    return { received: index };
}

/** Starts the import. A repeated call for a running or finished import answers as the first one did. */
export function complete(account, id) {
    const session = owned(account, id);
    assertRole(account, session.target);
    if (stateOf(id) !== 'open') return { state: stateOf(id) };
    const have = new Set(Staging.received(id));
    const missing = [...Array(session.chunks).keys()].filter((index) => !have.has(index));
    if (missing.length) refuse(409, 'Some chunks are missing.', { code: 'incomplete', missing });

    Staging.writeJob(id, { state: 'processing' });
    const job = runWithAccount(account, async () => {
        const file = await Staging.assemble(id, session.chunks, session.name);
        return TARGETS[session.target.kind].run(file, session.target, session);
    })
        .then(
            (result) => Staging.writeJob(id, { state: 'done', result }),
            (err) => Staging.writeJob(id, { state: 'failed', error: err?.message ?? String(err) }),
        )
        .finally(() => {
            Staging.dropData(id);
            jobs.delete(id);
        });
    jobs.set(id, job);
    return { state: 'processing' };
}

export function cancel(account, id) {
    owned(account, id);
    if (jobs.has(id)) refuse(409, 'This upload is being imported and cannot be cancelled.');
    Staging.remove(id);
    return { ok: true };
}

/** Resolves when no import job runs, so a vault switch or a shutdown never cuts one off. */
export async function whenIdle() {
    while (jobs.size) await Promise.allSettled([...jobs.values()]);
}

/** Deletes old sessions, and reports a job that a restart cut off as failed. */
export function onVaultOpened() {
    const now = Date.now();
    for (const id of Staging.list()) {
        const session = Staging.read(id);
        const age = now - Date.parse(session?.createdAt ?? 0);
        if (!session || !(age < SESSION_TTL_MS)) {
            Staging.remove(id);
            continue;
        }
        if (stateOf(id) === 'processing' && !jobs.has(id)) {
            Staging.writeJob(id, { state: 'failed', error: 'The server restarted during the import. Import the file again.' });
            Staging.dropData(id);
        }
    }
}
