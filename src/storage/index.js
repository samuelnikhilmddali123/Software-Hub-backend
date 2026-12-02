import crypto from 'node:crypto';
import fs from 'node:fs';
import { env } from '../config/env.js';
import { LocalStorageAdapter } from './localStorage.js';
import { S3StorageAdapter } from './s3Storage.js';

let defaultAdapter = null;
const localFallback = new LocalStorageAdapter(env.storageLocalDir);

export function getStorageAdapter(providerOverride = null) {
  const provider = (providerOverride || env.storageProvider || 'local').toLowerCase();
  if (provider === 's3') {
    if (defaultAdapter && defaultAdapter.provider === 's3') {
      return defaultAdapter;
    }
    const s3Adapter = new S3StorageAdapter(env.s3);
    if (!providerOverride) {
      defaultAdapter = s3Adapter;
    }
    return s3Adapter;
  }

  return localFallback;
}

export async function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}
