import { Software } from '../models/Software.js';
import { Version } from '../models/Version.js';

/**
 * Keeps Software.latestVersion, versionCount, totalDownloads, and lastUpdatedAt
 * synchronized with its Version documents.
 */
export async function syncSoftwareVersions(softwareId) {
  const allVersions = await Version.find({ software: softwareId })
    .sort({ publishedAt: -1, createdAt: -1 })
    .lean();

  const activeVersions = allVersions.filter((v) => v.status === 'active');
  let latest = activeVersions.find((v) => v.isLatest) || activeVersions[0] || null;

  // Ensure exactly one active version is marked isLatest
  await Version.updateMany({ software: softwareId }, { $set: { isLatest: false } });
  if (latest) {
    await Version.updateOne({ _id: latest._id }, { $set: { isLatest: true } });
  }

  const totalDownloads = allVersions.reduce((acc, v) => acc + (v.downloadCount || 0), 0);

  const softwareUpdate = {
    latestVersion: latest ? latest._id : null,
    versionCount: activeVersions.length,
    totalDownloads,
    lastUpdatedAt: latest ? latest.publishedAt || latest.createdAt : new Date(),
  };

  return Software.findByIdAndUpdate(softwareId, { $set: softwareUpdate }, { new: true });
}
