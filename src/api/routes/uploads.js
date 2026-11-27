import { Router } from 'express';
import * as Uploads from '../access/modules/uploads.js';

const router = Router();

const catchError = (fn) => (req, res, next) =>
    Promise.resolve().then(() => fn(req, res, next)).catch((err) => {
        if (!err.status) return next(err);
        const body = { error: err.message };
        for (const key of ['code', 'missing', 'required']) if (err[key] !== undefined) body[key] = err[key];
        if (err.retryAfter) res.set('Retry-After', String(err.retryAfter));
        return res.status(err.status).json(body);
    });

/** Reads a raw chunk, and stops keeping bytes past the limit so an oversize request cannot fill the memory. */
async function readChunk(req, limit) {
    const parts = [];
    let size = 0;
    for await (const part of req) {
        size += part.length;
        if (size <= limit) parts.push(part);
    }
    return size <= limit ? Buffer.concat(parts) : null;
}

router.post('/', catchError((req, res) => {
    res.status(201).json(Uploads.open(req.account, req.body ?? {}));
}));

router.get('/:id', catchError((req, res) => {
    res.json(Uploads.status(req.account, req.params.id));
}));

router.put('/:id/:index', catchError(async (req, res) => {
    const data = await readChunk(req, Uploads.CHUNK_SIZE);
    if (!data) return res.status(413).json({ error: `A chunk is at most ${Uploads.CHUNK_SIZE} bytes.` });
    const index = /^\d+$/.test(req.params.index) ? Number(req.params.index) : -1;
    res.json(Uploads.putChunk(req.account, req.params.id, index, data, req.get('X-Flashback-Chunk-Sha256')));
}));

router.post('/:id/complete', catchError((req, res) => {
    res.status(202).json(Uploads.complete(req.account, req.params.id));
}));

router.delete('/:id', catchError((req, res) => {
    res.json(Uploads.cancel(req.account, req.params.id));
}));

export default router;
