import { createApp } from '../src/app.js';
import { connectDatabase } from '../src/config/db.js';
import { getStorageAdapter } from '../src/storage/index.js';
import { seedDatabase } from '../src/utils/seed.js';

const app = createApp();
let initPromise = null;

async function ensureInitialized() {
  if (!initPromise) {
    initPromise = (async () => {
      await connectDatabase();
      await getStorageAdapter().ensureInitialized();
      await seedDatabase();
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

export default async function handler(req, res) {
  await ensureInitialized();
  return app(req, res);
}
