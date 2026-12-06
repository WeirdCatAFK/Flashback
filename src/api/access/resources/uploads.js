/**
 * The staging folder of chunked uploads, beside the workspace, so Seal and the index never see it.
 * A session is a folder: session.json, one <index>.part file for each chunk received, and job.json once it runs.
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { getVaultPath } from '../primitives/config.js';
import { renameWithRetry } from './files.js';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PART = /^(\d+)\.part$/;
const ASSEMBLED = 'file';

export const root = () => path.join(getVaultPath(), 'uploads');
const dirOf = (id) => (typeof id === 'string' && ID.test(id) ? path.join(root(), id) : null);

const readJson = (file) => {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf-8'));
    } catch {
        return null;
    }
};

function writeJson(file, value) {
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(value));
    renameWithRetry(tmp, file);
}

export function create(session) {
    const id = crypto.randomUUID();
    fs.mkdirSync(path.join(root(), id), { recursive: true });
    writeJson(path.join(root(), id, 'session.json'), { ...session, id });
    return id;
}

/** Gives a session to another account: after a vault import replaced accounts.db, its uploader's account no longer exists. */
export function handOver(id, accountId) {
    const session = read(id);
    if (!session) return;
    writeJson(path.join(dirOf(id), 'session.json'), { ...session, accountId });
}

export function list() {
    if (!fs.existsSync(root())) return [];
    return fs.readdirSync(root()).filter((name) => ID.test(name));
}

export function read(id) {
    const dir = dirOf(id);
    return dir ? readJson(path.join(dir, 'session.json')) : null;
}

export function received(id) {
    const dir = dirOf(id);
    if (!dir || !fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).map((name) => PART.exec(name)?.[1]).filter(Boolean).map(Number).sort((a, b) => a - b);
}

/** Stores one chunk under a temporary name first, so a chunk that was cut off never counts as received. */
export function writeChunk(id, index, data) {
    const file = path.join(dirOf(id), `${index}.part`);
    const tmp = `${file}.tmp-${crypto.randomUUID()}`;
    fs.writeFileSync(tmp, data);
    renameWithRetry(tmp, file);
}

/** Joins the chunks in order into one file with the name of the upload, and deletes them. Returns the path of that file. */
export async function assemble(id, count, name) {
    const dir = dirOf(id);
    fs.mkdirSync(path.join(dir, ASSEMBLED), { recursive: true });
    const out = path.join(dir, ASSEMBLED, path.basename(name));
    const handle = await fs.promises.open(out, 'w');
    try {
        for (let index = 0; index < count; index += 1) {
            await handle.write(await fs.promises.readFile(path.join(dir, `${index}.part`)));
        }
    } finally {
        await handle.close();
    }
    for (let index = 0; index < count; index += 1) fs.rmSync(path.join(dir, `${index}.part`), { force: true });
    return out;
}

/** Deletes the chunks and the assembled file, and keeps session.json and job.json for the client to read. */
export function dropData(id) {
    const dir = dirOf(id);
    if (!dir || !fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir)) {
        if (name !== 'session.json' && name !== 'job.json') fs.rmSync(path.join(dir, name), { recursive: true, force: true });
    }
}

export const readJob = (id) => {
    const dir = dirOf(id);
    return dir ? readJson(path.join(dir, 'job.json')) : null;
};

export function writeJob(id, job) {
    const dir = dirOf(id);
    if (dir && fs.existsSync(dir)) writeJson(path.join(dir, 'job.json'), job);
}

export function remove(id) {
    const dir = dirOf(id);
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
}

export const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

/** The free bytes on the disk of the staging folder. */
export function freeSpace() {
    fs.mkdirSync(root(), { recursive: true });
    const { bavail, bsize } = fs.statfsSync(root());
    return bavail * bsize;
}
