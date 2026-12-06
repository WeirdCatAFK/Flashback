/** Whole-file SQLite operations used to move a vault: consistent copies and an emptiness probe. */
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';

/** SQLite's VACUUM INTO writes a consistent copy, even while a WAL file is beside the database. Returns the copy's temp path. */
export function snapshotDatabase(file) {
    const copy = path.join(os.tmpdir(), `flashback-snapshot-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
    const db = new Database(file, { readonly: true });
    try {
        db.prepare('VACUUM INTO ?').run(copy);
    } finally {
        db.close();
    }
    return copy;
}

const PROGRESS_TABLES = ['CardProgress', 'ReviewLogs', 'ReadProgress', 'DiaryEntries'];

/** True when the progress database holds any per-person row. */
export function hasProgress(file) {
    const db = new Database(file, { readonly: true });
    try {
        const placeholders = PROGRESS_TABLES.map(() => '?').join(', ');
        const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${placeholders})`).all(...PROGRESS_TABLES);
        return tables.some(({ name }) => db.prepare(`SELECT 1 FROM ${name} LIMIT 1`).get());
    } finally {
        db.close();
    }
}
