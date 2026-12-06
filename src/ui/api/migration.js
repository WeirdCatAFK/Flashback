const ipc = () => window.flashback ?? null;
const unavailable = { ok: false, error: "Not available outside the desktop app." };

export const migrationPreflight = async (server) => (await ipc()?.migrationPreflight?.(server)) ?? unavailable;
export const migrationStart = async (server) => (await ipc()?.migrationStart?.(server)) ?? unavailable;
export const migrationSendFile = async (server) => (await ipc()?.migrationSendFile?.(server)) ?? unavailable;
export const migrationCancel = async () => (await ipc()?.migrationCancel?.()) ?? unavailable;
export const migrationDownload = async () => (await ipc()?.migrationDownload?.()) ?? unavailable;
export const restoreBundle = async (name) => (await ipc()?.restoreBundle?.(name)) ?? unavailable;
export const archiveVault = async (id, migratedTo) => (await ipc()?.archiveVault?.(id, migratedTo)) ?? unavailable;
export const unarchiveVault = async (id) => (await ipc()?.unarchiveVault?.(id)) ?? unavailable;
export const onMigrationProgress = (handler) => ipc()?.onMigrationProgress?.(handler) ?? (() => {});
