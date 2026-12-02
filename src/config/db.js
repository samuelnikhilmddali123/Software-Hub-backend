import mongoose from 'mongoose';
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from './env.js';

let embeddedServer = null;

export async function connectDatabase() {
  if (mongoose.connection.readyState === 1) {
    return;
  }

  mongoose.set('strictQuery', true);

  if (env.mongodbUri) {
    try {
      await mongoose.connect(env.mongodbUri, {
        serverSelectionTimeoutMS: 10000,
      });
      console.log('[db] Connected to MongoDB');
      return;
    } catch (err) {
      if (!env.useEmbeddedMongo || env.nodeEnv === 'production') {
        throw err;
      }
      console.warn(
        `[db] Could not reach ${env.mongodbUri} (${err.message}). Falling back to embedded local MongoDB...`
      );
    }
  } else if (!env.useEmbeddedMongo) {
    throw new Error('MONGODB_URI is required when USE_EMBEDDED_MONGO is not enabled.');
  }

  const { MongoMemoryServer } = await import('mongodb-memory-server');
  const dbPath = path.join(env.serverRoot, '.local-db');
  await fs.mkdir(dbPath, { recursive: true });

  try {
    embeddedServer = await MongoMemoryServer.create({
      instance: {
        dbPath,
        storageEngine: 'wiredTiger',
      },
    });
  } catch (err) {
    console.warn(`[db] Persistent wiredTiger startup failed (${err.message}); starting ephemeral MongoMemoryServer.`);
    embeddedServer = await MongoMemoryServer.create();
  }

  const uri = embeddedServer.getUri('software-hub');
  await mongoose.connect(uri);
  console.log(`[db] Connected to embedded MongoDB (${uri})`);
}

export async function disconnectDatabase() {
  await mongoose.disconnect();
  if (embeddedServer) {
    await embeddedServer.stop();
    embeddedServer = null;
  }
}
