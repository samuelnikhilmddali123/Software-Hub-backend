import { createApp } from './app.js';
import { env } from './config/env.js';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import { getStorageAdapter } from './storage/index.js';
import { seedDatabase } from './utils/seed.js';

async function main() {
  await connectDatabase();
  await getStorageAdapter().ensureInitialized();
  await seedDatabase();

  const app = createApp();
  const server = app.listen(env.port, () => {
    console.log(`[server] Software Hub API listening on http://localhost:${env.port}`);
  });

  // Allow large file uploads/downloads without premature request timeout
  server.requestTimeout = 0;
  server.headersTimeout = 120000;

  const shutdown = async (signal) => {
    console.log(`[server] Received ${signal}, shutting down...`);
    server.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[server] Fatal startup error:', err);
  process.exit(1);
});
