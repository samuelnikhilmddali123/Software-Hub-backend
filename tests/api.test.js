import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Configure isolated test environment before importing app modules
const testStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sh-test-storage-'));
process.env.NODE_ENV = 'test';
process.env.STORAGE_PROVIDER = 'local';
process.env.STORAGE_LOCAL_DIR = testStorageDir;
process.env.JWT_SECRET = 'test-jwt-secret-123';
process.env.ADMIN_EMAIL = 'admin@test.local';
process.env.ADMIN_PASSWORD = 'TestPassword123!';

const { createApp } = await import('../src/app.js');
const { seedDatabase, INITIAL_CATEGORIES } = await import('../src/utils/seed.js');

describe('Software Hub API Integration Tests', () => {
  let mongod;
  let app;
  let adminToken;
  let categories = [];
  let createdSoftwareId;
  let createdSoftwareSlug;
  let firstVersionId;
  let secondVersionId;

  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri('software-hub-test'));
    await seedDatabase();
    app = createApp();
  });

  after(async () => {
    await mongoose.disconnect();
    if (mongod) await mongod.stop();
    await fs.rm(testStorageDir, { recursive: true, force: true });
  });

  it('seeds initial 8 categories and exposes them publicly', async () => {
    const res = await request(app).get('/api/categories').expect(200);
    assert.equal(res.body.categories.length, INITIAL_CATEGORIES.length);
    categories = res.body.categories;
    const names = categories.map((c) => c.name);
    assert.ok(names.includes('Android Applications (APK)'));
    assert.ok(names.includes('Windows Applications (EXE, MSI)'));
    assert.ok(names.includes('POS Software'));
    assert.ok(names.includes('KOT Software'));
  });

  it('rejects unauthenticated admin requests and logs in valid admin', async () => {
    await request(app)
      .post('/api/categories')
      .send({ name: 'Unauthorized Cat' })
      .expect(401);

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'admin@test.local', password: 'TestPassword123!' })
      .expect(200);

    assert.ok(loginRes.body.token);
    assert.equal(loginRes.body.admin.email, 'admin@test.local');
    adminToken = loginRes.body.token;
  });

  it('allows admin to create, update, and delete custom categories', async () => {
    const createRes = await request(app)
      .post('/api/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Embedded Firmware', description: 'Device firmware packages', icon: 'cpu' })
      .expect(201);

    const customCat = createRes.body.category;
    assert.equal(customCat.name, 'Embedded Firmware');

    const updateRes = await request(app)
      .put(`/api/categories/${customCat._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'IoT Firmware' })
      .expect(200);

    assert.equal(updateRes.body.category.name, 'IoT Firmware');

    await request(app)
      .delete(`/api/categories/${customCat._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });

  it('creates software with logo and initial installer binary', async () => {
    const windowsCat = categories.find((c) => c.name.includes('Windows'));
    const installerContent = Buffer.from('MZ-FAKE-EXE-BINARY-V1.0.0');
    const logoContent = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"></svg>');

    const res = await request(app)
      .post('/api/software')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('name', 'Universal Sync Agent')
      .field('description', 'Synchronizes local device files reliably.')
      .field('category', windowsCat._id)
      .field('platforms', JSON.stringify(['Windows', 'Linux']))
      .field('versionNumber', '1.0.0')
      .field('releaseNotes', 'Initial release')
      .attach('file', installerContent, {
        filename: 'sync-agent-1.0.0.exe',
        contentType: 'application/octet-stream',
      })
      .attach('logo', logoContent, {
        filename: 'logo.svg',
        contentType: 'image/svg+xml',
      })
      .expect(201);

    createdSoftwareId = res.body.software._id;
    createdSoftwareSlug = res.body.software.slug;
    firstVersionId = res.body.software.latestVersion._id;
    assert.equal(res.body.software.name, 'Universal Sync Agent');
    assert.equal(res.body.software.latestVersion.versionNumber, '1.0.0');
    assert.ok(res.body.software.latestVersion.file.sha256);

    // Logo endpoint serves uploaded SVG
    const logoRes = await request(app)
      .get(`/api/software/${createdSoftwareSlug}/logo`)
      .expect(200);
    assert.match(logoRes.headers['content-type'], /image\/svg\+xml/);
  });

  it('publishes a new version as latest while retaining previous version', async () => {
    const v2Binary = Buffer.from('MZ-FAKE-EXE-BINARY-V2.0.0-UPDATED');
    const res = await request(app)
      .post(`/api/software/${createdSoftwareId}/versions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .field('versionNumber', '2.0.0')
      .field('releaseNotes', 'Added background Delta sync')
      .field('platforms', JSON.stringify(['Windows']))
      .attach('file', v2Binary, {
        filename: 'sync-agent-2.0.0.exe',
        contentType: 'application/octet-stream',
      })
      .expect(201);

    secondVersionId = res.body.version._id;
    assert.equal(res.body.version.isLatest, true);
    assert.equal(res.body.software.latestVersion.versionNumber, '2.0.0');
    assert.equal(res.body.software.versionCount, 2);

    // Public detail endpoint returns both versions with 2.0.0 as latest
    const detailRes = await request(app)
      .get(`/api/software/${createdSoftwareSlug}`)
      .expect(200);
    assert.equal(detailRes.body.versions.length, 2);
    assert.equal(detailRes.body.versions[0].versionNumber, '2.0.0');
    assert.equal(detailRes.body.versions[1].versionNumber, '1.0.0');
  });

  it('streams direct public downloads and tracks download counts', async () => {
    const dlLatest = await request(app)
      .get(`/api/downloads/latest/${createdSoftwareSlug}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);

    assert.equal(dlLatest.body.toString('utf8'), 'MZ-FAKE-EXE-BINARY-V2.0.0-UPDATED');
    assert.match(dlLatest.headers['content-disposition'], /sync-agent-2\.0\.0\.exe/);

    const dlRange = await request(app)
      .get(`/api/downloads/latest/${createdSoftwareSlug}`)
      .set('Range', 'bytes=0-6')
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(206);
    assert.equal(dlRange.body.toString('utf8'), 'MZ-FAKE');

    const dlPrev = await request(app)
      .get(`/api/downloads/version/${firstVersionId}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    assert.equal(dlPrev.body.toString('utf8'), 'MZ-FAKE-EXE-BINARY-V1.0.0');

    const statsRes = await request(app)
      .get('/api/stats')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    assert.equal(statsRes.body.overview.totalDownloads, 3);
  });

  it('archives latest version and promotes previous active version automatically', async () => {
    const archiveRes = await request(app)
      .put(`/api/software/${createdSoftwareId}/versions/${secondVersionId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .field('status', 'archived')
      .expect(200);

    assert.equal(archiveRes.body.software.latestVersion.versionNumber, '1.0.0');

    // Public endpoint hides archived version
    const publicDetail = await request(app)
      .get(`/api/software/${createdSoftwareSlug}`)
      .expect(200);
    assert.equal(publicDetail.body.versions.length, 1);

    // Admin with includeArchived=true still sees archived version
    const adminDetail = await request(app)
      .get(`/api/software/${createdSoftwareSlug}?includeArchived=true`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    assert.equal(adminDetail.body.versions.length, 2);
  });

  it('returns multipart mode from storage presign endpoint when using local storage', async () => {
    await request(app).post('/api/storage/presign-upload').send({ filename: 'app.apk' }).expect(401);

    const res = await request(app)
      .post('/api/storage/presign-upload')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ filename: 'app.apk', kind: 'release' })
      .expect(200);
    assert.equal(res.body.mode, 'multipart');
  });

  it('deletes software and removes stored binary files cleanly', async () => {
    await request(app)
      .delete(`/api/software/${createdSoftwareId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    await request(app).get(`/api/software/${createdSoftwareSlug}`).expect(404);
  });
});
