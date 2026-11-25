import { Router } from "express";
import multer from "multer";
import os from "os";
import path from "path";
import fs from "fs/promises";
import crypto from "crypto";
import * as Documents from '../access/modules/documents.js';
import * as Decks from '../access/modules/decks.js';
import { cleanTagName } from "../../shared/tagNames.js";
import { MAX_COVER_BYTES } from "../../shared/covers.js";
import { ETAG_HEADER } from "../../shared/etag.js";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fieldNestingDepth: 0 } });

const norm = (p) => (p ? path.normalize(p) : p);

const isEditableBody = (relPath) => Documents.EDITABLE_BODY_EXTENSIONS.has(path.extname(relPath).toLowerCase());

const refuseBody = (res, relPath) => res.status(400).json({
  error: `Only ${[...Documents.EDITABLE_BODY_EXTENSIONS].join(', ')} documents have editable bodies; ` +
    `${path.extname(relPath) || 'this format'} is read-only in the app. ` +
    `Its flashcards, tags and highlights are edited through its sidecar (PUT /api/documents/metadata).`,
});

const CONFLICT_PHRASES = ['already exists', 'already in use'];
const CLIENT_ERROR_PHRASES = ['Cannot create .flashback', 'Cannot overwrite the binary file', 'Invalid YouTube URL', 'Invalid URL', 'Failed to fetch', 'File not found'];
const isConflict = (err) => CONFLICT_PHRASES.some(p => err.message?.includes(p));
const isClientError = (err) => CLIENT_ERROR_PHRASES.some(p => err.message?.includes(p));

const catchError = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch((err) => {
    if (err.status) {
      const body = { error: err.message };
      if (err.code) body.code = err.code;
      if (err.etag !== undefined) body.etag = err.etag;
      if (err.items) body.items = err.items;
      if (err.retryAfter) res.set('Retry-After', String(err.retryAfter));
      return res.status(err.status).json(body);
    }
    if (isConflict(err)) return res.status(409).json({ error: err.message });
    if (isClientError(err)) return res.status(400).json({ error: err.message });
    next(err);
  });

router.get(
  "/list",
  catchError(async (req, res) => {
    const folderPath = norm(req.query.path ?? "");
    res.json(await Documents.listFolder(folderPath));
  }),
);

router.get(
  "/read",
  catchError((req, res) => {
    const relPath = norm(req.query.path);
    if (!relPath) return res.status(400).json({ error: "path required" });
    res.json(Documents.readEntry(relPath));
  }),
);

router.get(
  "/raw",
  catchError((req, res) => {
    const relPath = norm(req.query.path);
    if (!relPath) return res.status(400).json({ error: "path required" });
    res.sendFile(Documents.absolutePath(relPath));
  }),
);

router.get(
  "/search",
  catchError(async (req, res) => {
    const { q } = req.query;
    if (!q) return res.status(400).json({ error: "q required" });
    res.json(await Documents.search(q));
  }),
);

router.get(
  "/search/content",
  catchError(async (req, res) => {
    const { q } = req.query;
    if (!q) return res.status(400).json({ error: "q required" });
    const limit = Math.min(parseInt(req.query.limit ?? "20", 10), 100);
    res.json(await Documents.searchContent(q, limit));
  }),
);

router.get(
  "/links",
  catchError(async (req, res) => {
    const relPath = norm(req.query.path);
    if (!relPath) return res.status(400).json({ error: "path required" });
    try {
      res.json(await Documents.getLinks(relPath));
    } catch (err) {
      if (err.message?.includes("not found")) return res.status(404).json({ error: err.message });
      throw err;
    }
  }),
);

router.get(
  "/graph",
  catchError(async (req, res) => {
    res.json(await Documents.getGraphData());
  }),
);

router.get(
  "/tags",
  catchError(async (req, res) => {
    res.json({ tags: await Documents.listTags() });
  }),
);

router.get(
  "/tags/overview",
  catchError(async (req, res) => {
    res.json({ tags: await Documents.tagOverview() });
  }),
);

router.post(
  "/tags/rename",
  catchError(async (req, res) => {
    const from = cleanTagName(req.body?.from);
    const to = req.body?.to == null ? null : cleanTagName(req.body.to);
    if (!from) return res.status(400).json({ error: "from required" });
    if (to === "") return res.status(400).json({ error: "to must not be empty" });
    if (to === from) return res.json({ from, to, sidecars: 0, decks: 0 });
    const sidecars = await Documents.rewriteTag(from, to);
    const decks = await Decks.rewriteTag(from, to);
    res.json({ from, to, sidecars, decks });
  }),
);

router.get(
  "/tags/usage",
  catchError(async (req, res) => {
    res.json({ tags: await Documents.tagUsage() });
  }),
);

router.get(
  "/tags/entity",
  catchError(async (req, res) => {
    const relPath = norm(req.query.path);
    if (!relPath) return res.status(400).json({ error: "path required" });
    const isFolder = req.query.isFolder === "true";

    const tags = await Documents.entityTags(relPath, isFolder);
    if (!tags) return res.status(404).json({ error: "entity not found" });
    res.json(tags);
  }),
);

router.get(
  "/sidecar",
  catchError((req, res) => {
    const relPath = norm(req.query.path);
    if (!relPath) return res.status(400).json({ error: "path required" });
    const isFolder = req.query.isFolder === "true";
    const found = Documents.readSidecar(relPath, isFolder);
    if (!found) return res.status(404).json({ error: "sidecar not found" });
    if (found.etag) res.set({ ETag: found.etag, [ETAG_HEADER]: found.etag });
    res.json(found.sidecar);
  }),
);

router.get(
  "/export",
  catchError((req, res, next) => {
    const relPath = norm(req.query.path);
    if (!relPath) return res.status(400).json({ error: "path required" });
    const zipPath = Documents.exportPackage(relPath);
    res.download(zipPath, path.basename(zipPath), (err) => {
      fs.rm(zipPath, { force: true }).catch(() => {});
      if (err && !res.headersSent) next(err);
    });
  }),
);

router.post(
  "/folder",
  catchError(async (req, res) => {
    const { name, parentPath = "" } = req.body;
    if (!name) return res.status(400).json({ error: "name required" });
    await Documents.createFolder(name, norm(parentPath));
    res.status(201).json({ ok: true });
  }),
);

router.post(
  "/file",
  catchError(async (req, res) => {
    const { name, parentPath = "" } = req.body;
    if (!name) return res.status(400).json({ error: "name required" });
    await Documents.createFile(name, norm(parentPath));
    res.status(201).json({ ok: true });
  }),
);

router.put(
  "/file",
  catchError(async (req, res) => {
    const relPath = norm(req.body.path);
    if (!relPath) return res.status(400).json({ error: "path required" });
    if (req.body.content != null && !isEditableBody(relPath)) return refuseBody(res, relPath);
    const { etag } = await Documents.updateFile(
      relPath, req.body.content, req.body.metadata, { ifMatch: req.body.ifMatch });
    res.json({ ok: true, etag });
  }),
);

router.put(
  "/metadata",
  catchError(async (req, res) => {
    const relPath = norm(req.body.path);
    if (!relPath) return res.status(400).json({ error: "path required" });
    const { etag } = await Documents.updateMetadata(
      relPath,
      req.body.metadata,
      req.body.isFolder ?? false,
      { ifMatch: req.body.ifMatch },
    );
    res.json({ ok: true, etag });
  }),
);

router.patch(
  "/file",
  catchError(async (req, res) => {
    const { base, splice, content, ops } = req.body ?? {};
    const relPath = norm(req.body?.path);
    if (!relPath) return res.status(400).json({ error: "path required" });
    if ((splice != null || content != null) && !isEditableBody(relPath)) return refuseBody(res, relPath);
    const saved = await Documents.patchFile(relPath, { base, splice, content, ops });
    res.json({ ok: true, ...saved });
  }),
);

router.patch(
  "/metadata",
  catchError(async (req, res) => {
    const { base, ops, isFolder = false } = req.body ?? {};
    const relPath = norm(req.body?.path);
    if (!relPath) return res.status(400).json({ error: "path required" });
    const saved = await Documents.patchMetadata(relPath, { base, ops, isFolder: isFolder === true });
    res.json({ ok: true, ...saved });
  }),
);

const coverUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_COVER_BYTES, fieldNestingDepth: 0 } });

router.post(
  "/cover",
  (req, res, next) => coverUpload.single("file")(req, res, (err) => {
    if (err?.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "Cover image too large" });
    return err ? next(err) : next();
  }),
  catchError(async (req, res) => {
    const relPath = norm(req.body.path);
    if (!relPath) return res.status(400).json({ error: "path required" });
    if (!req.file) return res.status(400).json({ error: "file required" });
    const cover = await Documents.uploadCover(relPath, req.file.buffer, req.file.mimetype);
    res.status(201).json({ cover });
  }),
);

router.put(
  "/cover",
  catchError(async (req, res) => {
    const relPath = norm(req.body.path);
    const { pattern, y } = req.body;
    if (!relPath) return res.status(400).json({ error: "path required" });
    if (pattern === undefined && y === undefined) return res.status(400).json({ error: "pattern or y required" });
    res.json({ cover: await Documents.setCover(relPath, pattern !== undefined ? { pattern } : { y }) });
  }),
);

router.delete(
  "/cover",
  catchError(async (req, res) => {
    const relPath = norm(req.body?.path ?? req.query.path);
    if (!relPath) return res.status(400).json({ error: "path required" });
    await Documents.setCover(relPath, null);
    res.json({ ok: true });
  }),
);

router.delete(
  "/",
  catchError(async (req, res) => {
    const relPath = norm(req.body.path);
    if (!relPath) return res.status(400).json({ error: "path required" });
    await Documents.remove(relPath, req.body.isFolder ?? false);
    res.json({ ok: true });
  }),
);

router.post(
  "/move",
  catchError(async (req, res) => {
    const srcPath = norm(req.body.srcPath);
    const destPath = norm(req.body.destPath);
    if (!srcPath || !destPath)
      return res.status(400).json({ error: "srcPath and destPath required" });
    await Documents.move(srcPath, destPath, req.body.isFolder ?? false);
    res.json({ ok: true });
  }),
);

router.post(
  "/copy",
  catchError(async (req, res) => {
    const srcPath = norm(req.body.srcPath);
    const destPath = norm(req.body.destPath);
    if (!srcPath || !destPath)
      return res.status(400).json({ error: "srcPath and destPath required" });
    await Documents.copy(srcPath, destPath, req.body.isFolder ?? false);
    res.json({ ok: true });
  }),
);

router.post(
  "/rename",
  catchError(async (req, res) => {
    const relPath = norm(req.body.path);
    const { newName, isFolder = false } = req.body;
    if (!relPath || !newName)
      return res.status(400).json({ error: "path and newName required" });
    await Documents.rename(relPath, newName, isFolder);
    res.json({ ok: true });
  }),
);

router.post(
  "/import",
  upload.single("file"),
  catchError(async (req, res) => {
    const { name, parentPath = "" } = req.body;
    if (!req.file || !name)
      return res.status(400).json({ error: "file and name required" });
    await Documents.importFile(name, norm(parentPath), req.file.buffer, {});
    res.status(201).json({ ok: true });
  }),
);

router.post(
  "/youtube",
  catchError(async (req, res) => {
    const { url, parentPath = "" } = req.body ?? {};
    if (!url) return res.status(400).json({ error: "url required" });
    const result = await Documents.createYoutube(url, norm(parentPath));
    res.status(201).json(result);
  }),
);

router.post(
  "/clip",
  catchError(async (req, res) => {
    const { url, parentPath = "" } = req.body ?? {};
    if (!url) return res.status(400).json({ error: "url required" });
    const result = await Documents.createClip(url, norm(parentPath));
    res.status(201).json(result);
  }),
);

router.put(
  "/youtube",
  catchError(async (req, res) => {
    const { path: relPath, url } = req.body ?? {};
    if (!relPath || !url) return res.status(400).json({ error: "path and url required" });
    const result = await Documents.setYoutubeSource(norm(relPath), url);
    res.json(result);
  }),
);

router.post(
  "/youtube/transcript",
  catchError(async (req, res) => {
    const { path: relPath, lang } = req.body ?? {};
    if (!relPath) return res.status(400).json({ error: "path required" });
    const result = await Documents.fetchYoutubeTranscript(norm(relPath), { lang });
    res.json(result);
  }),
);

router.put(
  "/clip",
  catchError(async (req, res) => {
    const { path: relPath, url } = req.body ?? {};
    if (!relPath || !url) return res.status(400).json({ error: "path and url required" });
    const result = await Documents.setClipSource(norm(relPath), url);
    res.json(result);
  }),
);

router.post(
  "/clip/asset",
  catchError(async (req, res) => {
    const { path: relPath, href } = req.body ?? {};
    if (!relPath || !href) return res.status(400).json({ error: "path and href required" });
    const result = await Documents.saveClipAsset(norm(relPath), href);
    res.json(result);
  }),
);

router.post(
  "/import/zip",
  upload.single("file"),
  catchError(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: "file required" });
    const targetPath = norm(req.body.targetPath ?? "");
    const tempPath = path.join(
      os.tmpdir(),
      `flashback_${crypto.randomUUID()}_import.zip`,
    );
    await fs.writeFile(tempPath, req.file.buffer);
    try {
      const { default: AdmZip } = await import("adm-zip");
      const zip = new AdmZip(tempPath);
      let isAnki = false;
      let isObsidian = false;
      let isFlashback = false;

      const entries = zip.getEntries();
      for (const entry of entries) {
        const name = entry.entryName.toLowerCase();
        if (name.includes("collection.anki2") || name.includes("collection.anki21")) {
          isAnki = true;
          break;
        }
        if (name.includes(".flashback")) {
          isFlashback = true;
        }
      }

      if (isAnki) {
        const AnkiImport = await import('../access/modules/ankiImport.js');
        const report = await AnkiImport.analyze(req.file.buffer);
        return res.status(200).json({ ...report, needsMapping: true });
      }

      if (!isFlashback) {
        const hasMd = entries.some(e => e.entryName.toLowerCase().endsWith(".md"));
        if (hasMd) {
          isObsidian = true;
        }
      }

      if (isObsidian) {
        const ObsidianImport = await import('../access/modules/obsidianImport.js');
        const result = await ObsidianImport.importVault(req.file.buffer, targetPath);
        return res.status(201).json(result);
      }

      await Documents.processZipPackage(tempPath, targetPath);
      res.status(201).json({ ok: true });
    } finally {
      await fs.rm(tempPath, { force: true });
    }
  }),
);

router.post(
  "/import/anki/analyze",
  upload.single("file"),
  catchError(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: "file required" });
    const AnkiImport = await import('../access/modules/ankiImport.js');
    res.status(200).json(await AnkiImport.analyze(req.file.buffer));
  }),
);

router.get(
  "/import/anki/media",
  catchError(async (req, res) => {
    const { sessionId, name } = req.query;
    if (!sessionId || !name) return res.status(400).json({ error: "sessionId and name required" });

    const AnkiImport = await import('../access/modules/ankiImport.js');
    const asset = AnkiImport.readSessionMedia(String(sessionId), String(name));
    if (!asset) return res.status(404).json({ error: "asset not found in import session" });

    res.type(path.extname(asset.filename) || "application/octet-stream").send(asset.buffer);
  }),
);

router.post(
  "/import/anki",
  upload.single("file"),
  catchError(async (req, res) => {
    const sessionId = req.body.sessionId || null;
    if (!req.file && !sessionId) return res.status(400).json({ error: "file or sessionId required" });
    const targetPath = norm(req.body.targetPath ?? "");

    let mapping = null;
    if (req.body.mapping) {
      try {
        mapping = typeof req.body.mapping === "string" ? JSON.parse(req.body.mapping) : req.body.mapping;
      } catch {
        return res.status(400).json({ error: "mapping must be valid JSON" });
      }
    }

    const AnkiImport = await import('../access/modules/ankiImport.js');
    const result = await AnkiImport.importApkg(req.file?.buffer ?? null, targetPath, mapping, sessionId);
    res.status(201).json(result);
  }),
);

router.post(
  "/import/obsidian",
  upload.single("file"),
  catchError(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: "file required" });
    const targetPath = norm(req.body.targetPath ?? "");
    const ObsidianImport = await import('../access/modules/obsidianImport.js');
    const result = await ObsidianImport.importVault(req.file.buffer, targetPath);
    res.status(201).json(result);
  }),
);

router.get(
  '/by-hash/:hash',
  catchError(async (req, res) => {
    const doc = await Documents.getByHash(req.params.hash);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    res.json({ relativePath: doc.relative_path, name: doc.name });
  }),
);

router.post(
  '/links/sync',
  catchError(async (req, res) => {
    const relPath = norm(req.body.path);
    if (!relPath) return res.status(400).json({ error: 'path required' });
    await Documents.syncDocumentLinks(relPath);
    res.json({ ok: true });
  }),
);

export default router;
