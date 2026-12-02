import express from 'express';
import { Category } from '../models/Category.js';
import { Software } from '../models/Software.js';
import { requireAdmin } from '../middleware/auth.js';
import { generateUniqueSlug } from '../utils/slugify.js';

const router = express.Router();

router.get('/', async (_req, res, next) => {
  try {
    const [categories, counts] = await Promise.all([
      Category.find().sort({ sortOrder: 1, name: 1 }).lean(),
      Software.aggregate([
        { $match: { latestVersion: { $ne: null } } },
        { $group: { _id: '$category', count: { $sum: 1 } } },
      ]),
    ]);

    const allCounts = await Software.aggregate([
      { $group: { _id: '$category', totalCount: { $sum: 1 } } },
    ]);

    const publishedMap = new Map(counts.map((c) => [String(c._id), c.count]));
    const totalMap = new Map(allCounts.map((c) => [String(c._id), c.totalCount]));

    const result = categories.map((cat) => ({
      ...cat,
      softwareCount: publishedMap.get(String(cat._id)) || 0,
      totalSoftwareCount: totalMap.get(String(cat._id)) || 0,
    }));

    return res.json({ categories: result });
  } catch (err) {
    return next(err);
  }
});

router.post('/', requireAdmin, async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const description = String(req.body.description || '').trim();
    const icon = String(req.body.icon || 'package').trim();
    const sortOrder = Number.isFinite(Number(req.body.sortOrder))
      ? Number(req.body.sortOrder)
      : (await Category.countDocuments()) + 1;

    if (!name) {
      return res.status(400).json({ error: 'Category name is required.' });
    }

    const slug = await generateUniqueSlug(Category, name);
    const category = await Category.create({
      name,
      slug,
      description,
      icon,
      sortOrder,
    });

    return res.status(201).json({ category });
  } catch (err) {
    return next(err);
  }
});

router.put('/:id', requireAdmin, async (req, res, next) => {
  try {
    const category = await Category.findById(req.params.id);
    if (!category) {
      return res.status(404).json({ error: 'Category not found.' });
    }

    if (req.body.name !== undefined) {
      const nextName = String(req.body.name || '').trim();
      if (!nextName) {
        return res.status(400).json({ error: 'Category name cannot be empty.' });
      }
      if (nextName !== category.name) {
        category.name = nextName;
        category.slug = await generateUniqueSlug(Category, nextName, category._id);
      }
    }

    if (req.body.description !== undefined) {
      category.description = String(req.body.description || '').trim();
    }
    if (req.body.icon !== undefined) {
      category.icon = String(req.body.icon || 'package').trim();
    }
    if (req.body.sortOrder !== undefined && Number.isFinite(Number(req.body.sortOrder))) {
      category.sortOrder = Number(req.body.sortOrder);
    }

    await category.save();
    return res.json({ category });
  } catch (err) {
    return next(err);
  }
});

router.delete('/:id', requireAdmin, async (req, res, next) => {
  try {
    const category = await Category.findById(req.params.id);
    if (!category) {
      return res.status(404).json({ error: 'Category not found.' });
    }

    const assignedCount = await Software.countDocuments({ category: category._id });
    if (assignedCount > 0) {
      const reassignTo = req.query.reassignTo || req.body?.reassignTo;
      if (!reassignTo) {
        return res.status(409).json({
          error: `Cannot delete "${category.name}" because ${assignedCount} software item(s) belong to it. Reassign them first or specify reassignTo.`,
          assignedCount,
        });
      }
      if (String(reassignTo) === String(category._id)) {
        return res.status(400).json({ error: 'Cannot reassign software to the same category.' });
      }
      const target = await Category.findById(reassignTo);
      if (!target) {
        return res.status(404).json({ error: 'Target reassignment category not found.' });
      }
      await Software.updateMany({ category: category._id }, { $set: { category: target._id } });
    }

    await category.deleteOne();
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

export default router;
