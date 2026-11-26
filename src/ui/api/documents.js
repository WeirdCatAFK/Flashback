import {
  request,
  requestWithEtag,
  getConnectionId,
  isItemConflict,
  isStale,
  upload,
  uploadWithProgress,
  getBaseUrl,
  getToken,
  appendToken,
} from "./client.js";
import { applyOps, diffSidecar } from "../../shared/sidecarDiff.js";
import { makeSplice } from "../../shared/splice.js";

export const listFolder = (path = "") =>
  request("GET", `/api/documents/list?path=${encodeURIComponent(path)}`);
export const getTags = () => request("GET", "/api/documents/tags");
export const getEntityTags = (path, isFolder = false) =>
  request(
    "GET",
    `/api/documents/tags/entity?path=${encodeURIComponent(path)}&isFolder=${isFolder}`,
  );
export const getSidecar = (path, isFolder = false) =>
  request(
    "GET",
    `/api/documents/sidecar?path=${encodeURIComponent(path)}&isFolder=${isFolder}`,
  );
export const getGraph = () => request("GET", "/api/documents/graph");

/** shortcut: 8 sidecars stay in memory, use a byte limit when sidecars pass 20 MB */
const KEPT_SIDECARS = 8;
const sidecars = new Map();
let olderServer = null;

function forget(path) {
  sidecars.delete(path);
}

function remember(path, metadata, etag) {
  forget(path);
  if (!metadata || !etag) return;
  sidecars.set(path, { metadata, etag, connection: getConnectionId() });
  if (sidecars.size > KEPT_SIDECARS) forget(sidecars.keys().next().value);
}

async function fetchSidecar(path, isFolder = false) {
  const { data, etag } = await requestWithEtag(
    "GET",
    `/api/documents/sidecar?path=${encodeURIComponent(path)}&isFolder=${isFolder}`,
  );
  if (data && !etag) throw new Error("The server sent no version for this document, so it was not saved.");
  if (!isFolder) remember(path, data, etag);
  return { metadata: data ?? {}, etag };
}

/** The sidecar that the last read returned. A folder is always read, so an old copy cannot hide a change. */
async function baseSidecar(path, isFolder = false) {
  const kept = isFolder ? null : sidecars.get(path);
  return kept?.connection === getConnectionId() ? kept : fetchSidecar(path, isFolder);
}

/** A server without PATCH routes answers 404 with its own code to an admin, and 403 to everyone else. */
const mayLackPatch = (err) => err.code === 404 || err.status === 403;

/** Sends a save as ops. An older server gets the whole save instead, for the rest of this connection. */
async function withPatch(path, patch, whole) {
  if (olderServer !== getConnectionId()) {
    try {
      return await patch();
    } catch (err) {
      if (isItemConflict(err)) forget(path);
      if (!mayLackPatch(err)) throw err;
    }
  }
  forget(path);
  const connection = getConnectionId();
  const saved = await whole();
  olderServer = connection;
  return saved;
}

/** The sidecar after a save. Without a fix, someone else changed it too, so this reads it again. The save itself succeeded, so a failed read is no error. */
async function settled(path, base, ops, { etag, fix }, isFolder = false) {
  const mine = applyOps(base.metadata, ops).next;
  if (!fix) {
    forget(path);
    return fetchSidecar(path, isFolder).then((read) => read.metadata, () => mine);
  }
  const metadata = applyOps(mine, fix).next;
  if (!isFolder) remember(path, metadata, etag);
  return metadata;
}

function change(base, transform) {
  const next = transform(structuredClone(base.metadata));
  return diffSidecar(base.metadata, next);
}

/** Saves what transform changes in the sidecar, and returns the sidecar that the server has after it. */
export const mergeMetadata = (path, transform, isFolder = false) =>
  withPatch(
    path,
    async () => {
      const base = await baseSidecar(path, isFolder);
      const ops = change(base, transform);
      if (!ops.length) return base.metadata;
      const saved = await request("PATCH", "/api/documents/metadata", { path, isFolder, base: base.etag, ops });
      return settled(path, base, ops, saved, isFolder);
    },
    () => putMetadata(path, transform, isFolder),
  );

async function putMetadata(path, transform, isFolder) {
  for (let attempt = 1; ; attempt++) {
    const { metadata, etag } = await fetchSidecar(path, isFolder);
    const next = transform(metadata);
    forget(path);
    try {
      await updateMetadata(path, next, isFolder, { ifMatch: etag ?? undefined });
      return next;
    } catch (err) {
      if (!isStale(err) || attempt >= 3) throw err;
    }
  }
}

const half = (etag, i) => etag?.split(".")[i] ?? "-";

/** Saves a text as one splice on base.body, together with what transform changes in the sidecar. */
export const saveDocument = (path, { base, body }, transform) =>
  withPatch(
    path,
    async () => {
      const sidecar = await baseSidecar(path);
      const ops = change(sidecar, transform);
      const splice = makeSplice(base.body, body);
      if (!splice && !ops.length) return { etag: base.etag, metadata: sidecar.metadata };
      const send = (text) => request("PATCH", "/api/documents/file", {
        path, base: `${half(base.etag, 0)}.${half(sidecar.etag, 1)}`, ops, ...text,
      });
      const saved = await send({ splice }).catch((err) => {
        if (err.code !== "splice_mismatch") throw err;
        return send({ content: body });
      });
      return { etag: saved.etag, metadata: await settled(path, sidecar, ops, saved) };
    },
    async () => {
      const metadata = transform((await readFile(path)).metadata ?? {});
      forget(path);
      const saved = await updateFile(path, body, metadata, { ifMatch: base.etag ?? undefined });
      return { etag: saved.etag ?? null, metadata };
    },
  );

export const createFolder = (name, parentPath) =>
  request("POST", "/api/documents/folder", { name, parentPath });
export async function readFile(path) {
  const data = await request("GET", `/api/documents/read?path=${encodeURIComponent(path)}`);
  remember(path, data.metadata, data.etag);
  return data;
}
export const readMetadata = async (path) => (await readFile(path)).metadata ?? {};
export const createFile = (name, parentPath) =>
  request("POST", "/api/documents/file", { name, parentPath });
export const updateFile = (path, content, metadata, { ifMatch } = {}) =>
  request("PUT", "/api/documents/file", { path, content, metadata, ifMatch });
export const updateMetadata = (
  path,
  metadata,
  isFolder = false,
  { ifMatch } = {},
) =>
  request("PUT", "/api/documents/metadata", {
    path,
    metadata,
    isFolder,
    ifMatch,
  });
export const documentCoverUrl = (path, file) =>
  appendToken(`${getBaseUrl()}/api/media/file?docPath=${encodeURIComponent(path)}&name=${encodeURIComponent(file)}`);

export const uploadDocumentCover = (path, file) => {
  const form = new FormData();
  form.append("path", path);
  form.append("file", file);
  return upload("/api/documents/cover", form);
};

export const setDocumentCover = (path, change) =>
  request("PUT", "/api/documents/cover", { path, ...change });

export const removeDocumentCover = (path) =>
  request("DELETE", "/api/documents/cover", { path });

export const deleteItem = (path, isFolder) =>
  request("DELETE", "/api/documents", { path, isFolder });
export const moveItem = (srcPath, destPath, isFolder) =>
  request("POST", "/api/documents/move", { srcPath, destPath, isFolder });
export const renameItem = (path, newName, isFolder) =>
  request("POST", "/api/documents/rename", { path, newName, isFolder });

export const importFileWithProgress = (formData, onProgress) =>
  uploadWithProgress("/api/documents/import", formData, onProgress);
export const importZipWithProgress = (formData, onProgress) =>
  uploadWithProgress("/api/documents/import/zip", formData, onProgress);

export const ankiSessionMediaSrc = (sessionId, name) =>
  sessionId && name
    ? appendToken(
        `${getBaseUrl()}/api/documents/import/anki/media?sessionId=${encodeURIComponent(sessionId)}&name=${encodeURIComponent(name)}`,
      )
    : null;

export const applyAnkiMapping = (sessionId, mapping, targetPath = "") => {
  const fd = new FormData();
  fd.append("sessionId", sessionId);
  fd.append("mapping", JSON.stringify(mapping));
  fd.append("targetPath", targetPath);
  return uploadWithProgress("/api/documents/import/anki", fd, () => {});
};

export const getDocumentByHash = (hash) =>
  request("GET", `/api/documents/by-hash/${encodeURIComponent(hash)}`);

export const rawDocumentUrl = (path) =>
  appendToken(
    `${getBaseUrl()}/api/documents/raw?path=${encodeURIComponent(path)}`,
  );

export async function fetchRaw(path) {
  const token = getToken();
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const res = await fetch(
    `${getBaseUrl()}/api/documents/raw?path=${encodeURIComponent(path)}`,
    { headers },
  );
  if (!res.ok)
    throw Object.assign(new Error(`Failed to load file (${res.status})`), {
      status: res.status,
    });
  return res.arrayBuffer();
}

export const clipYoutube = (url, parentPath = "") =>
  request("POST", "/api/documents/youtube", { url, parentPath });
export const clipUrl = (url, parentPath = "") =>
  request("POST", "/api/documents/clip", { url, parentPath });
export const setYoutubeSource = (path, url) =>
  request("PUT", "/api/documents/youtube", { path, url });
export const setClipSource = (path, url) =>
  request("PUT", "/api/documents/clip", { path, url });
export const fetchYoutubeTranscript = (path, lang) =>
  request("POST", "/api/documents/youtube/transcript", { path, lang });

export const saveClipAsset = (path, href) =>
  request("POST", "/api/documents/clip/asset", { path, href });
