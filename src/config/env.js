import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverRoot = path.resolve(__dirname, '..', '..');
const repoRoot = path.resolve(serverRoot, '..');

// Load root .env first, then backend/.env if present
dotenv.config({ path: path.join(repoRoot, '.env') });
dotenv.config({ path: path.join(serverRoot, '.env'), override: true });

const isVercel = Boolean(process.env.VERCEL);
const defaultStorageDir = isVercel
  ? '/tmp/software-hub-storage'
  : path.resolve(serverRoot, './storage');

export const env = {
  serverRoot,
  repoRoot,
  isVercel,
  port: Number(process.env.PORT || 6700),
  nodeEnv: process.env.NODE_ENV || 'development',
  clientUrl:
    process.env.CLIENT_URL ||
    'http://localhost:5412,https://software.stackvil.com,https://software-lake-alpha.vercel.app',
  mongodbUri: process.env.MONGODB_URI || '',
  useEmbeddedMongo: process.env.USE_EMBEDDED_MONGO === 'true',
  jwtSecret: process.env.JWT_SECRET || 'software-hub-dev-secret-change-in-production',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  adminEmail: (process.env.ADMIN_EMAIL || 'admin@softwarehub.local').toLowerCase().trim(),
  adminPassword: process.env.ADMIN_PASSWORD || 'ChangeMe123!',
  adminName: process.env.ADMIN_NAME || 'Administrator',
  storageProvider: (process.env.STORAGE_PROVIDER || 'local').toLowerCase().trim(),
  storageLocalDir: process.env.STORAGE_LOCAL_DIR
    ? path.resolve(serverRoot, process.env.STORAGE_LOCAL_DIR)
    : defaultStorageDir,
  maxFileSizeMb: Number(process.env.MAX_FILE_SIZE_MB || 2048),
  s3: {
    bucket: process.env.S3_BUCKET || '',
    region: process.env.S3_REGION || 'auto',
    endpoint: process.env.S3_ENDPOINT || '',
    accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
  },
};
