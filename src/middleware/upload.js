import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import multer from 'multer';
import { env } from '../config/env.js';

function getTmpDir() {
  if (env.isVercel || env.storageProvider === 's3') {
    return path.join(os.tmpdir(), 'software-hub-uploads');
  }
  return path.join(env.storageLocalDir, 'tmp');
}

const diskStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    const tmpDir = getTmpDir();
    fs.mkdirSync(tmpDir, { recursive: true });
    cb(null, tmpDir);
  },
  filename: (_req, file, cb) => {
    const safeExt = path.extname(file.originalname || '').slice(0, 20).replace(/[^a-zA-Z0-9.]/g, '');
    cb(null, `${Date.now()}-${crypto.randomUUID()}${safeExt}`);
  },
});

const LOGO_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/svg+xml',
  'image/x-icon',
  'image/vnd.microsoft.icon',
]);

export const uploadSoftwareFiles = multer({
  storage: diskStorage,
  limits: {
    fileSize: env.maxFileSizeMb * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    if (file.fieldname === 'logo') {
      if (!LOGO_MIME_TYPES.has(file.mimetype)) {
        const err = new Error('Logo must be a valid image file (PNG, JPG, WebP, SVG, or ICO).');
        err.statusCode = 400;
        return cb(err);
      }
    }
    return cb(null, true);
  },
}).fields([
  { name: 'file', maxCount: 1 },
  { name: 'logo', maxCount: 1 },
]);

export const uploadVersionBinary = multer({
  storage: diskStorage,
  limits: {
    fileSize: env.maxFileSizeMb * 1024 * 1024,
  },
}).single('file');

export async function cleanupUploadedTempFiles(req) {
  const filesToDelete = [];
  if (req.file?.path) {
    filesToDelete.push(req.file.path);
  }
  if (req.files) {
    for (const arr of Object.values(req.files)) {
      if (Array.isArray(arr)) {
        for (const f of arr) {
          if (f?.path) filesToDelete.push(f.path);
        }
      }
    }
  }
  await Promise.all(filesToDelete.map((p) => fsp.unlink(p).catch(() => {})));
}
