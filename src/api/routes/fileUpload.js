import multer from 'multer';
import os from 'os';
import path from 'path';
import fs from 'fs';
import { maxUpload } from '../access/modules/uploads.js';

const TEMP = path.join(os.tmpdir(), 'flashback_uploads');

/** Takes one file of a form into a temporary file on disk, never into memory, and deletes it when the response ends. */
export const singleFile = (field = 'file') => (req, res, next) => {
    res.on('close', () => { if (req.file?.path) fs.rm(req.file.path, { force: true }, () => {}); });
    multer({ dest: TEMP, limits: { fileSize: maxUpload(), fieldNestingDepth: 0 } }).single(field)(req, res, (err) => {
        if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'This file is larger than the upload limit.' });
        return next(err);
    });
};
