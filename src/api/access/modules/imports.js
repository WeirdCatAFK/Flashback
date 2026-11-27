import AdmZip from 'adm-zip';
import * as Documents from './documents.js';
import * as AnkiImport from './ankiImport.js';
import * as ObsidianImport from './obsidianImport.js';

/** Imports a zip by what it holds: an Anki collection goes to the mapping step, then a Flashback package, then an Obsidian vault. */
export async function importPackage(zipPath, targetPath = '') {
    const names = new AdmZip(zipPath).getEntries().map((entry) => entry.entryName.toLowerCase());
    if (names.some((name) => name.includes('collection.anki2') || name.includes('collection.anki21'))) {
        return { ...(await AnkiImport.analyze(zipPath)), needsMapping: true };
    }
    const isFlashback = names.some((name) => name.includes('.flashback'));
    if (!isFlashback && names.some((name) => name.endsWith('.md'))) {
        return await ObsidianImport.importVault(zipPath, targetPath);
    }
    await Documents.processZipPackage(zipPath, targetPath);
    return { ok: true };
}
