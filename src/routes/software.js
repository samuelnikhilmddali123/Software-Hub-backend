import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import mongoose from 'mongoose';
import { Software } from '../models/Software.js';
import { Version } from '../models/Version.js';
import { Category } from '../models/Category.js';
import { DownloadLog } from '../models/DownloadLog.js';
import { optionalAdmin, requireAdmin } from '../middleware/auth.js';
import {
  uploadSoftwareFiles,
  uploadVersionBinary,
  cleanupUploadedTempFiles,
} from '../middleware/upload.js';
import { getStorageAdapter, computeFileSha256 } from '../storage/index.js';
import { generateUniqueSlug } from '../utils/slugify.js';
import { syncSoftwareVersions } from '../utils/versionSync.js';

const router = express.Router();

function parsePlatforms(raw, fallback = ['Windows']) {
  if (!raw) return fallback;
  if (Array.isArray(raw)) {
    const cleaned = raw.map((p) => String(p).trim()).filter(Boolean);
    return cleaned.length ? cleaned : fallback;
  }
  const str = String(raw).trim();
  if (!str) return fallback;
  try {
    const parsed = JSON.parse(str);
    if (Array.isArray(parsed)) {
      const cleaned = parsed.map((p) => String(p).trim()).filter(Boolean);
      return cleaned.length ? cleaned : fallback;
    }
  } catch {
    // Fallback to comma-separated string
  }
  const split = str.split(',').map((p) => p.trim()).filter(Boolean);
  return split.length ? split : fallback;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function resolveSoftware(slugOrId) {
  if (mongoose.Types.ObjectId.isValid(slugOrId)) {
    const byId = await Software.findById(slugOrId);
    if (byId) return byId;
  }
  return Software.findOne({ slug: String(slugOrId).toLowerCase() });
}

async function saveLogoFile(logoFile, softwareSlug) {
  const storage = getStorageAdapter();
  const ext = path.extname(logoFile.originalname || '.png').toLowerCase() || '.png';
  const key = `logos/${softwareSlug}-${crypto.randomUUID().slice(0, 8)}${ext}`;
  const stored = await storage.saveFromTempFile(logoFile.path, key, logoFile.mimetype);
  return {
    storageKey: stored.storageKey,
    storageProvider: stored.storageProvider,
    mimeType: logoFile.mimetype,
    sizeBytes: logoFile.size,
    originalName: logoFile.originalname,
  };
}

async function saveReleaseBinary(binaryFile, softwareSlug, versionNumber) {
  const storage = getStorageAdapter();
  const ext = path.extname(binaryFile.originalname || '').toLowerCase();
  const safeVersion = versionNumber.replace(/[^a-zA-Z0-9._-]/g, '_');
  const key = `releases/${softwareSlug}/${safeVersion}-${crypto.randomUUID().slice(0, 8)}${ext}`;
  const sha256 = await computeFileSha256(binaryFile.path);
  const stored = await storage.saveFromTempFile(
    binaryFile.path,
    key,
    binaryFile.mimetype || 'application/octet-stream'
  );
  return {
    storageKey: stored.storageKey,
    storageProvider: stored.storageProvider,
    originalName: binaryFile.originalname,
    mimeType: binaryFile.mimetype || 'application/octet-stream',
    extension: ext.replace(/^\./, '').toUpperCase(),
    sizeBytes: binaryFile.size,
    sha256,
  };
}

function parseJsonObject(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

async function resolvePreuploadedMeta(raw, expectedPrefix) {
  const data = parseJsonObject(raw);
  if (!data || !data.storageKey) return null;

  const cleanKey = String(data.storageKey).replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleanKey.startsWith(expectedPrefix) || cleanKey.includes('..')) {
    const err = new Error('Invalid pre-uploaded storage key.');
    err.statusCode = 400;
    throw err;
  }

  const provider = String(data.storageProvider || 's3').toLowerCase();
  const storage = getStorageAdapter(provider);
  let verifiedSize = Number(data.sizeBytes || 0);
  if (typeof storage.headObject === 'function') {
    const head = await storage.headObject(cleanKey);
    if (head.sizeBytes !== null) {
      verifiedSize = head.sizeBytes;
    }
  }

  const originalName = String(data.originalName || path.basename(cleanKey));
  const ext = path.extname(originalName).toLowerCase();
  return {
    storageKey: cleanKey,
    storageProvider: provider,
    originalName,
    mimeType: String(data.mimeType || 'application/octet-stream'),
    extension: ext.replace(/^\./, '').toUpperCase(),
    sizeBytes: verifiedSize,
    sha256: String(data.sha256 || '').slice(0, 128),
  };
}

// Public & Admin listing
router.get('/', optionalAdmin, async (req, res, next) => {
  try {
    const { q, category, platform, sort = 'updated', includeAll } = req.query;
    const filter = {};

    const showUnpublished = Boolean(req.admin && includeAll === 'true');
    if (!showUnpublished) {
      filter.latestVersion = { $ne: null };
    }

    if (q && String(q).trim()) {
      const regex = new RegExp(escapeRegex(String(q).trim()), 'i');
      filter.$or = [{ name: regex }, { description: regex }];
    }

    if (category && category !== 'all') {
      if (mongoose.Types.ObjectId.isValid(String(category))) {
        filter.category = category;
      } else {
        const catDoc = await Category.findOne({ slug: String(category).toLowerCase() }).lean();
        if (!catDoc) {
          return res.json({ software: [], total: 0 });
        }
        filter.category = catDoc._id;
      }
    }

    if (platform && platform !== 'all') {
      filter.platforms = { $in: [new RegExp(`^${escapeRegex(String(platform).trim())}$`, 'i')] };
    }

    let sortObj = { lastUpdatedAt: -1, createdAt: -1 };
    if (sort === 'downloads') {
      sortObj = { totalDownloads: -1, lastUpdatedAt: -1 };
    } else if (sort === 'name') {
      sortObj = { name: 1 };
    }

    const items = await Software.find(filter)
      .populate('category', 'name slug icon')
      .populate('latestVersion')
      .sort(sortObj)
      .lean();

    return res.json({ software: items, total: items.length });
  } catch (err) {
    return next(err);
  }
});

// Stream software logo image
router.get('/:slugOrId/logo', async (req, res, next) => {
  try {
    const software = await resolveSoftware(req.params.slugOrId);
    if (!software || !software.logo) {
      return res.status(404).json({ error: 'Logo not found.' });
    }

    const storage = getStorageAdapter(software.logo.storageProvider);
    if (typeof storage.getPresignedDownloadUrl === 'function') {
      const signedUrl = await storage.getPresignedDownloadUrl(software.logo.storageKey, null, 300);
      res.setHeader('Cache-Control', 'private, max-age=240');
      return res.redirect(302, signedUrl);
    }

    const { stream, contentLength } = await storage.getFileStream(software.logo.storageKey);

    res.setHeader('Content-Type', software.logo.mimeType || 'image/png');
    res.setHeader('Content-Length', String(contentLength));
    res.setHeader('Cache-Control', 'public, max-age=3600');
    stream.on('error', next);
    return stream.pipe(res);
  } catch (err) {
    if (err.code === 'ENOENT') {
      return res.status(404).json({ error: 'Logo file missing from storage.' });
    }
    return next(err);
  }
});

// Public & Admin software detail + version history
router.get('/:slugOrId', optionalAdmin, async (req, res, next) => {
  try {
    const doc = await resolveSoftware(req.params.slugOrId);
    if (!doc) {
      return res.status(404).json({ error: 'Software not found.' });
    }

    const software = await Software.findById(doc._id)
      .populate('category', 'name slug icon description')
      .populate('latestVersion')
      .lean();

    const includeArchived = Boolean(req.admin && req.query.includeArchived === 'true');
    const versionQuery = { software: software._id };
    if (!includeArchived) {
      versionQuery.status = 'active';
    }

    const versions = await Version.find(versionQuery)
      .sort({ isLatest: -1, publishedAt: -1, createdAt: -1 })
      .lean();

    return res.json({ software, versions });
  } catch (err) {
    return next(err);
  }
});

// Admin: Create new software (optionally with initial version binary + logo)
router.post('/', requireAdmin, uploadSoftwareFiles, async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const description = String(req.body.description || '').trim();
    const categoryId = req.body.category;
    const platforms = parsePlatforms(req.body.platforms, ['Windows']);

    if (!name || !description || !categoryId) {
      await cleanupUploadedTempFiles(req);
      return res.status(400).json({ error: 'Name, description, and category are required.' });
    }

    const categoryDoc = await Category.findById(categoryId);
    if (!categoryDoc) {
      await cleanupUploadedTempFiles(req);
      return res.status(400).json({ error: 'Selected category does not exist.' });
    }

    const binaryFile = req.files?.file?.[0] || null;
    const logoFile = req.files?.logo?.[0] || null;
    const preuploadedFile = !binaryFile
      ? await resolvePreuploadedMeta(req.body.uploadedFile, 'releases/')
      : null;
    const preuploadedLogo = !logoFile
      ? await resolvePreuploadedMeta(req.body.uploadedLogo, 'logos/')
      : null;
    const versionNumber = String(req.body.versionNumber || '').trim();

    if ((binaryFile || preuploadedFile) && !versionNumber) {
      await cleanupUploadedTempFiles(req);
      return res.status(400).json({ error: 'Version number is required when uploading an installation file.' });
    }

    const slug = await generateUniqueSlug(Software, name);
    let logoMeta = preuploadedLogo || null;
    if (logoFile) {
      logoMeta = await saveLogoFile(logoFile, slug);
    }

    const software = await Software.create({
      name,
      slug,
      description,
      category: categoryDoc._id,
      platforms,
      logo: logoMeta,
    });

    if (binaryFile || preuploadedFile) {
      const fileMeta = binaryFile
        ? await saveReleaseBinary(binaryFile, slug, versionNumber)
        : preuploadedFile;
      const versionPlatforms = parsePlatforms(req.body.versionPlatforms, platforms);
      const releaseNotes = String(req.body.releaseNotes || '').trim();

      await Version.create({
        software: software._id,
        versionNumber,
        platforms: versionPlatforms,
        releaseNotes,
        file: fileMeta,
        status: 'active',
        isLatest: true,
        publishedAt: new Date(),
      });

      await syncSoftwareVersions(software._id);
    }

    const populated = await Software.findById(software._id)
      .populate('category', 'name slug icon')
      .populate('latestVersion')
      .lean();

    return res.status(201).json({ software: populated });
  } catch (err) {
    return next(err);
  }
});

// Admin: Update software metadata / logo
router.put('/:id', requireAdmin, uploadSoftwareFiles, async (req, res, next) => {
  try {
    const software = await Software.findById(req.params.id);
    if (!software) {
      await cleanupUploadedTempFiles(req);
      return res.status(404).json({ error: 'Software not found.' });
    }

    if (req.body.name !== undefined) {
      const nextName = String(req.body.name || '').trim();
      if (!nextName) {
        await cleanupUploadedTempFiles(req);
        return res.status(400).json({ error: 'Software name cannot be empty.' });
      }
      if (nextName !== software.name) {
        software.name = nextName;
        software.slug = await generateUniqueSlug(Software, nextName, software._id);
      }
    }

    if (req.body.description !== undefined) {
      const nextDesc = String(req.body.description || '').trim();
      if (!nextDesc) {
        await cleanupUploadedTempFiles(req);
        return res.status(400).json({ error: 'Description cannot be empty.' });
      }
      software.description = nextDesc;
    }

    if (req.body.category !== undefined) {
      const catDoc = await Category.findById(req.body.category);
      if (!catDoc) {
        await cleanupUploadedTempFiles(req);
        return res.status(400).json({ error: 'Selected category does not exist.' });
      }
      software.category = catDoc._id;
    }

    if (req.body.platforms !== undefined) {
      software.platforms = parsePlatforms(req.body.platforms, software.platforms);
    }

    const logoFile = req.files?.logo?.[0] || null;
    const preuploadedLogo = !logoFile
      ? await resolvePreuploadedMeta(req.body.uploadedLogo, 'logos/')
      : null;

    if (logoFile || preuploadedLogo) {
      if (software.logo?.storageKey) {
        const prevStorage = getStorageAdapter(software.logo.storageProvider);
        await prevStorage.deleteFile(software.logo.storageKey).catch(() => {});
      }
      software.logo = logoFile ? await saveLogoFile(logoFile, software.slug) : preuploadedLogo;
    } else if (req.body.removeLogo === 'true' && software.logo?.storageKey) {
      const prevStorage = getStorageAdapter(software.logo.storageProvider);
      await prevStorage.deleteFile(software.logo.storageKey).catch(() => {});
      software.logo = null;
    }

    await software.save();
    const populated = await Software.findById(software._id)
      .populate('category', 'name slug icon')
      .populate('latestVersion')
      .lean();

    return res.json({ software: populated });
  } catch (err) {
    return next(err);
  }
});

// Admin: Delete software and all versions + stored files
router.delete('/:id', requireAdmin, async (req, res, next) => {
  try {
    const software = await Software.findById(req.params.id);
    if (!software) {
      return res.status(404).json({ error: 'Software not found.' });
    }

    const versions = await Version.find({ software: software._id }).lean();
    for (const version of versions) {
      if (version.file?.storageKey) {
        const storage = getStorageAdapter(version.file.storageProvider);
        await storage.deleteFile(version.file.storageKey).catch(() => {});
      }
    }

    if (software.logo?.storageKey) {
      const logoStorage = getStorageAdapter(software.logo.storageProvider);
      await logoStorage.deleteFile(software.logo.storageKey).catch(() => {});
    }

    await Promise.all([
      Version.deleteMany({ software: software._id }),
      DownloadLog.deleteMany({ software: software._id }),
      software.deleteOne(),
    ]);

    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

// Admin: Publish a new version (automatically becomes latest while retaining previous versions)
router.post('/:id/versions', requireAdmin, uploadVersionBinary, async (req, res, next) => {
  try {
    const software = await Software.findById(req.params.id);
    if (!software) {
      await cleanupUploadedTempFiles(req);
      return res.status(404).json({ error: 'Software not found.' });
    }

    const preuploadedFile = !req.file
      ? await resolvePreuploadedMeta(req.body.uploadedFile, 'releases/')
      : null;

    if (!req.file && !preuploadedFile) {
      return res.status(400).json({ error: 'Installation file is required.' });
    }

    const versionNumber = String(req.body.versionNumber || '').trim();
    if (!versionNumber) {
      await cleanupUploadedTempFiles(req);
      return res.status(400).json({ error: 'Version number is required.' });
    }

    const existing = await Version.findOne({ software: software._id, versionNumber });
    if (existing) {
      await cleanupUploadedTempFiles(req);
      return res.status(409).json({
        error: `Version ${versionNumber} already exists for ${software.name}. Choose a new version number or replace the existing version.`,
      });
    }

    const fileMeta = req.file
      ? await saveReleaseBinary(req.file, software.slug, versionNumber)
      : preuploadedFile;
    const platforms = parsePlatforms(req.body.platforms, software.platforms);
    const releaseNotes = String(req.body.releaseNotes || '').trim();
    const makeLatest = req.body.makeLatest !== 'false';

    if (makeLatest) {
      await Version.updateMany({ software: software._id }, { $set: { isLatest: false } });
    }

    const version = await Version.create({
      software: software._id,
      versionNumber,
      platforms,
      releaseNotes,
      file: fileMeta,
      status: 'active',
      isLatest: makeLatest,
      publishedAt: new Date(),
    });

    const updatedSoftware = await syncSoftwareVersions(software._id);
    const populatedSoftware = await Software.findById(updatedSoftware._id)
      .populate('category', 'name slug icon')
      .populate('latestVersion')
      .lean();

    return res.status(201).json({ version, software: populatedSoftware });
  } catch (err) {
    return next(err);
  }
});

// Admin: Replace binary or update/archive/promote an existing version
router.put('/:id/versions/:versionId', requireAdmin, uploadVersionBinary, async (req, res, next) => {
  try {
    const software = await Software.findById(req.params.id);
    if (!software) {
      await cleanupUploadedTempFiles(req);
      return res.status(404).json({ error: 'Software not found.' });
    }

    const version = await Version.findOne({ _id: req.params.versionId, software: software._id });
    if (!version) {
      await cleanupUploadedTempFiles(req);
      return res.status(404).json({ error: 'Version not found.' });
    }

    if (req.body.versionNumber !== undefined) {
      const nextVer = String(req.body.versionNumber || '').trim();
      if (!nextVer) {
        await cleanupUploadedTempFiles(req);
        return res.status(400).json({ error: 'Version number cannot be empty.' });
      }
      version.versionNumber = nextVer;
    }

    if (req.body.releaseNotes !== undefined) {
      version.releaseNotes = String(req.body.releaseNotes || '').trim();
    }

    if (req.body.platforms !== undefined) {
      version.platforms = parsePlatforms(req.body.platforms, version.platforms);
    }

    if (req.body.status === 'active' || req.body.status === 'archived') {
      version.status = req.body.status;
      if (version.status === 'archived') {
        version.isLatest = false;
      }
    }

    const preuploadedFile = !req.file
      ? await resolvePreuploadedMeta(req.body.uploadedFile, 'releases/')
      : null;

    if (req.file || preuploadedFile) {
      const oldStorageKey = version.file?.storageKey;
      const oldProvider = version.file?.storageProvider;
      version.file = req.file
        ? await saveReleaseBinary(req.file, software.slug, version.versionNumber)
        : preuploadedFile;
      if (oldStorageKey) {
        const oldStorage = getStorageAdapter(oldProvider);
        await oldStorage.deleteFile(oldStorageKey).catch(() => {});
      }
    }

    const promoteLatest = req.body.isLatest === true || req.body.isLatest === 'true';
    if (promoteLatest && version.status === 'active') {
      await Version.updateMany({ software: software._id }, { $set: { isLatest: false } });
      version.isLatest = true;
    }

    await version.save();
    await syncSoftwareVersions(software._id);

    const updatedSoftware = await Software.findById(software._id)
      .populate('category', 'name slug icon')
      .populate('latestVersion')
      .lean();
    const freshVersion = await Version.findById(version._id).lean();

    return res.json({ version: freshVersion, software: updatedSoftware });
  } catch (err) {
    return next(err);
  }
});

// Admin: Delete a specific version and its stored binary
router.delete('/:id/versions/:versionId', requireAdmin, async (req, res, next) => {
  try {
    const version = await Version.findOne({
      _id: req.params.versionId,
      software: req.params.id,
    });
    if (!version) {
      return res.status(404).json({ error: 'Version not found.' });
    }

    if (version.file?.storageKey) {
      const storage = getStorageAdapter(version.file.storageProvider);
      await storage.deleteFile(version.file.storageKey).catch(() => {});
    }

    await Promise.all([
      DownloadLog.deleteMany({ version: version._id }),
      version.deleteOne(),
    ]);

    await syncSoftwareVersions(req.params.id);
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

export default router;
