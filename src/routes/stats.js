import express from 'express';
import { Software } from '../models/Software.js';
import { Version } from '../models/Version.js';
import { Category } from '../models/Category.js';
import { DownloadLog } from '../models/DownloadLog.js';
import { requireAdmin } from '../middleware/auth.js';
import { getStorageAdapter } from '../storage/index.js';

const router = express.Router();

router.get('/', requireAdmin, async (_req, res, next) => {
  try {
    const storage = getStorageAdapter();
    const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);

    const [
      totalSoftware,
      totalVersions,
      activeVersions,
      archivedVersions,
      totalCategories,
      downloadAgg,
      topSoftware,
      recentLogs,
      dailyAgg,
      categoryStats,
      storageStats,
    ] = await Promise.all([
      Software.countDocuments(),
      Version.countDocuments(),
      Version.countDocuments({ status: 'active' }),
      Version.countDocuments({ status: 'archived' }),
      Category.countDocuments(),
      Software.aggregate([{ $group: { _id: null, total: { $sum: '$totalDownloads' } } }]),
      Software.find()
        .populate('category', 'name slug')
        .populate('latestVersion', 'versionNumber file.sizeBytes')
        .sort({ totalDownloads: -1 })
        .limit(5)
        .lean(),
      DownloadLog.find()
        .populate('software', 'name slug')
        .populate('version', 'versionNumber file.originalName')
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),
      DownloadLog.aggregate([
        { $match: { createdAt: { $gte: fourteenDaysAgo } } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      Software.aggregate([
        {
          $group: {
            _id: '$category',
            softwareCount: { $sum: 1 },
            downloads: { $sum: '$totalDownloads' },
          },
        },
        {
          $lookup: {
            from: 'categories',
            localField: '_id',
            foreignField: '_id',
            as: 'category',
          },
        },
        { $unwind: { path: '$category', preserveNullAndEmptyArrays: true } },
        { $sort: { downloads: -1, softwareCount: -1 } },
      ]),
      storage.getStorageStats(),
    ]);

    return res.json({
      overview: {
        totalSoftware,
        totalVersions,
        activeVersions,
        archivedVersions,
        totalCategories,
        totalDownloads: downloadAgg[0]?.total || 0,
        storage: storageStats,
      },
      topSoftware,
      recentDownloads: recentLogs,
      dailyDownloads: dailyAgg.map((d) => ({ date: d._id, count: d.count })),
      categoryStats: categoryStats.map((c) => ({
        categoryId: c._id,
        name: c.category?.name || 'Uncategorized',
        softwareCount: c.softwareCount,
        downloads: c.downloads,
      })),
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
