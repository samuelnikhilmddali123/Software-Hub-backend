import crypto from 'node:crypto';
import express from 'express';
import mongoose from 'mongoose';
import { Software } from '../models/Software.js';
import { Version } from '../models/Version.js';
import { DownloadLog } from '../models/DownloadLog.js';
import { optionalAdmin } from '../middleware/auth.js';
import { getStorageAdapter } from '../storage/index.js';

const router = express.Router();

function sanitizeDownloadFilename(name) {
  return String(name || 'download.bin').replace(/["\r\n\\/]/g, '_');
}

function shouldTrackDownload(req) {
  if (req.query.track === 'false') return false;
  const range = req.headers.range;
  if (!range) return true;
  return /^bytes=0-/i.test(range);
}

async function recordDownload(req, softwareId, version) {
  if (!shouldTrackDownload(req)) return;
  const ip = req.ip || req.socket?.remoteAddress || '';
  const ipHash = ip ? crypto.createHash('sha256').update(ip).digest('hex').slice(0, 16) : '';
  const platform = (version.platforms && version.platforms[0]) || 'Other';

  await Promise.all([
    Version.updateOne({ _id: version._id }, { $inc: { downloadCount: 1 } }),
    Software.updateOne({ _id: softwareId }, { $inc: { totalDownloads: 1 } }),
    DownloadLog.create({
      software: softwareId,
      version: version._id,
      platform,
      userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
      ipHash,
    }),
  ]).catch((err) => {
    console.warn('[download] Failed to record download stats:', err.message);
  });
}

async function streamVersionDownload(req, res, next, version, softwareId) {
  try {
    const storage = getStorageAdapter(version.file.storageProvider);
    const filename = sanitizeDownloadFilename(version.file.originalName);

    if (typeof storage.getPresignedDownloadUrl === 'function') {
      await recordDownload(req, softwareId, version);
      const signedUrl = await storage.getPresignedDownloadUrl(version.file.storageKey, filename, 900);
      return res.redirect(302, signedUrl);
    }

    const rangeHeader = req.headers.range || null;
    const fileStreamData = await storage.getFileStream(version.file.storageKey, rangeHeader);
    res.setHeader('Content-Type', version.file.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', String(fileStreamData.contentLength));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (version.file.sha256) {
      res.setHeader('X-File-Sha256', version.file.sha256);
    }
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Content-Disposition, Content-Length, X-File-Sha256'
    );

    if (fileStreamData.isPartial && fileStreamData.contentRange) {
      res.status(206);
      res.setHeader('Content-Range', fileStreamData.contentRange);
    }

    await recordDownload(req, softwareId, version);

    fileStreamData.stream.on('error', (err) => {
      if (!res.headersSent) {
        next(err);
      } else {
        res.destroy(err);
      }
    });

    req.on('close', () => {
      if (typeof fileStreamData.stream.destroy === 'function') {
        fileStreamData.stream.destroy();
      }
    });

    return fileStreamData.stream.pipe(res);
  } catch (err) {
    if (err.statusCode === 416) {
      res.setHeader('Content-Range', `bytes */${err.totalSize}`);
      return res.status(416).json({ error: 'Requested range not satisfiable.' });
    }
    if (err.code === 'ENOENT') {
      return res.status(404).json({ error: 'Installation file could not be found in storage.' });
    }
    return next(err);
  }
}

// Download latest active version of software by slug or id
router.get('/latest/:slugOrId', async (req, res, next) => {
  try {
    const query = mongoose.Types.ObjectId.isValid(req.params.slugOrId)
      ? { _id: req.params.slugOrId }
      : { slug: String(req.params.slugOrId).toLowerCase() };

    const software = await Software.findOne(query).lean();
    if (!software || !software.latestVersion) {
      return res.status(404).json({ error: 'No active release found for this software.' });
    }

    const version = await Version.findOne({
      _id: software.latestVersion,
      status: 'active',
    }).lean();

    if (!version) {
      return res.status(404).json({ error: 'Latest release is unavailable.' });
    }

    return streamVersionDownload(req, res, next, version, software._id);
  } catch (err) {
    return next(err);
  }
});

// Download specific version by ID (public for active versions, admin can also test archived)
router.get('/version/:versionId', optionalAdmin, async (req, res, next) => {
  try {
    const version = await Version.findById(req.params.versionId).lean();
    if (!version) {
      return res.status(404).json({ error: 'Version not found.' });
    }

    if (version.status !== 'active' && !req.admin) {
      return res.status(404).json({ error: 'This version is archived and not publicly available.' });
    }

    return streamVersionDownload(req, res, next, version, version.software);
  } catch (err) {
    return next(err);
  }
});

export default router;
