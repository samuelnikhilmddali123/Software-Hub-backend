import { createApp } from '../src/app.js';
import { connectDatabase } from '../src/config/db.js';
import { getStorageAdapter } from '../src/storage/index.js';
import { seedDatabase } from '../src/utils/seed.js';

let initPromise = null;
let lastInitError = null;

async function ensureInitialized() {
  if (!initPromise) {
    lastInitError = null;
    initPromise = (async () => {
      await connectDatabase();
      await getStorageAdapter().ensureInitialized();
      await seedDatabase();
    })().catch((err) => {
      lastInitError = err;
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

const app = createApp({
  onRequestInit: async (req) => {
    if (req.method === 'OPTIONS') return;
    if (req.path === '/' || req.path === '/api/health') {
      try {
        await ensureInitialized();
      } catch (err) {
        console.error('[vercel-init-health]', err.message);
      }
      return;
    }
    await ensureInitialized();
  },
  getInitError: () => lastInitError?.message || null,
});

export default async function handler(req, res) {
  return app(req, res);
}
