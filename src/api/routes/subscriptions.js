import { Router } from 'express';
import * as Subscriptions from '../access/modules/subscriptions.js';
import { singleFile } from './fileUpload.js';

const router = Router();
const catchError = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

router.post('/import', singleFile(), catchError(async (req, res) => {
    const { magazineId, targetPath = '' } = req.body;
    if (!req.file || !magazineId) {
        return res.status(400).json({ error: 'file and magazineId required' });
    }
    await Subscriptions.importIssue(magazineId, req.file.path, targetPath);
    res.status(201).json({ ok: true });
}));

router.get('/:magazineId', catchError(async (req, res) => {
    const sub = await Subscriptions.get(req.params.magazineId);
    if (!sub) return res.status(404).json({ error: 'Subscription not found' });
    res.json(sub);
}));

export default router;
