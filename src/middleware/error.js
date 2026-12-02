import multer from 'multer';
import { cleanupUploadedTempFiles } from './upload.js';
import { env } from '../config/env.js';

export async function errorHandler(err, req, res, _next) {
  await cleanupUploadedTempFiles(req);

  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        error: `Uploaded file exceeds maximum allowed size (${env.maxFileSizeMb} MB).`,
      });
    }
    return res.status(400).json({ error: err.message });
  }

  if (err.code === 11000) {
    const fields = Object.keys(err.keyPattern || {});
    return res.status(409).json({
      error: fields.length
        ? `Duplicate value for ${fields.join(', ')}.`
        : 'A record with these values already exists.',
    });
  }

  if (err.name === 'ValidationError') {
    const firstMsg = Object.values(err.errors || {})[0]?.message || err.message;
    return res.status(400).json({ error: firstMsg });
  }

  if (err.name === 'CastError') {
    return res.status(400).json({ error: 'Invalid resource identifier.' });
  }

  const statusCode = err.statusCode || 500;
  if (statusCode >= 500) {
    console.error('[error]', err);
  }
  return res.status(statusCode).json({
    error: err.message || 'Internal server error',
  });
}
