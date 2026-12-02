import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { env } from '../config/env.js';
import { getStorageAdapter } from '../storage/index.js';
import { slugify } from '../utils/slugify.js';

const router = express.Router();

router.post('/presign-upload', requireAdmin, async (req, res, next) => {
  try {
    if (env.storageProvider !== 's3') {
      return res.json({ mode: 'multipart', storageProvider: env.storageProvider });
    }

    const kind = req.body.kind === 'logo' ? 'logo' : 'release';
    const filename = String(req.body.filename || 'package.bin');
    const contentType = String(req.body.contentType || 'application/octet-stream');
    const ext = path.extname(filename).toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 20);
    const safeSlug = slugify(req.body.softwareSlug || req.body.softwareName || 'software') || 'software';
    const safeVersion = String(req.body.versionNumber || '1.0.0').replace(/[^a-zA-Z0-9._-]/g, '_');

    const destKey =
      kind === 'logo'
        ? `logos/${safeSlug}-${crypto.randomUUID().slice(0, 8)}${ext || '.png'}`
        : `releases/${safeSlug}/${safeVersion}-${crypto.randomUUID().slice(0, 8)}${ext}`;

    const storage = getStorageAdapter('s3');
    const signed = await storage.getPresignedUploadUrl(destKey, contentType, 900);

    return res.json({
      mode: 'presigned',
      uploadUrl: signed.uploadUrl,
      storageKey: signed.storageKey,
      storageProvider: 's3',
      contentType,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
