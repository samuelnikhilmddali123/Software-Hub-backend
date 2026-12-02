import { Admin } from '../models/Admin.js';
import { Category } from '../models/Category.js';
import { env } from '../config/env.js';
import { slugify } from './slugify.js';

export const INITIAL_CATEGORIES = [
  {
    name: 'Android Applications (APK)',
    description: 'Android installation packages (.apk) for mobile and tablet devices.',
    icon: 'smartphone',
    sortOrder: 1,
  },
  {
    name: 'Windows Applications (EXE, MSI)',
    description: 'Desktop installers and executables (.exe, .msi) for Windows.',
    icon: 'monitor',
    sortOrder: 2,
  },
  {
    name: 'POS Software',
    description: 'Point-of-sale terminals, billing clients, and register utilities.',
    icon: 'store',
    sortOrder: 3,
  },
  {
    name: 'KOT Software',
    description: 'Kitchen order ticket displays, print agents, and order routing tools.',
    icon: 'utensils',
    sortOrder: 4,
  },
  {
    name: 'Business Applications',
    description: 'Inventory, accounting, CRM, and operational business software.',
    icon: 'briefcase',
    sortOrder: 5,
  },
  {
    name: 'Development Tools',
    description: 'SDKs, CLI utilities, debuggers, and developer productivity tools.',
    icon: 'code',
    sortOrder: 6,
  },
  {
    name: 'Utilities',
    description: 'System utilities, drivers, sync agents, and maintenance tools.',
    icon: 'wrench',
    sortOrder: 7,
  },
  {
    name: 'Other Software',
    description: 'Cross-platform archives, firmware packages, and miscellaneous releases.',
    icon: 'package',
    sortOrder: 8,
  },
];

export async function seedDatabase() {
  try {
    const adminCount = await Admin.countDocuments();
    if (adminCount === 0) {
      const passwordHash = await Admin.hashPassword(env.adminPassword);
      await Admin.create({
        email: env.adminEmail,
        name: env.adminName,
        passwordHash,
      });
      console.log(`[seed] Created initial admin account: ${env.adminEmail}`);
    }

    const categoryCount = await Category.countDocuments();
    if (categoryCount === 0) {
      const docs = INITIAL_CATEGORIES.map((cat) => ({
        ...cat,
        slug: slugify(cat.name),
      }));
      await Category.insertMany(docs, { ordered: false });
      console.log(`[seed] Seeded ${docs.length} default software categories.`);
    }
  } catch (err) {
    // Ignore duplicate key races on concurrent cold starts
    if (err.code !== 11000) {
      throw err;
    }
  }
}
