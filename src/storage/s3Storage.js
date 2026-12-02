import fs from 'node:fs';
import fsp from 'node:fs/promises';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export class S3StorageAdapter {
  constructor(s3Config) {
    this.provider = 's3';
    this.bucket = s3Config.bucket;
    if (!this.bucket) {
      throw new Error('S3_BUCKET is required when STORAGE_PROVIDER=s3');
    }

    const clientOptions = {
      region: s3Config.region || 'auto',
      forcePathStyle: Boolean(s3Config.forcePathStyle),
    };
    if (s3Config.endpoint) {
      clientOptions.endpoint = s3Config.endpoint;
    }
    if (s3Config.accessKeyId && s3Config.secretAccessKey) {
      clientOptions.credentials = {
        accessKeyId: s3Config.accessKeyId,
        secretAccessKey: s3Config.secretAccessKey,
      };
    }

    this.client = new S3Client(clientOptions);
  }

  async ensureInitialized() {
    // S3 bucket is provisioned externally
  }

  async saveFromTempFile(tempFilePath, destKey, contentType = 'application/octet-stream') {
    const cleanKey = destKey.replace(/\\/g, '/').replace(/^\/+/, '');
    const stat = await fsp.stat(tempFilePath);
    const bodyStream = fs.createReadStream(tempFilePath);

    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: cleanKey,
        Body: bodyStream,
        ContentLength: stat.size,
        ContentType: contentType,
      })
    );

    await fsp.unlink(tempFilePath).catch(() => {});
    return {
      storageKey: cleanKey,
      storageProvider: this.provider,
    };
  }

  async getFileStream(storageKey, rangeHeader = null) {
    const cleanKey = storageKey.replace(/\\/g, '/').replace(/^\/+/, '');
    const head = await this.client.send(
      new HeadObjectCommand({
        Bucket: this.bucket,
        Key: cleanKey,
      })
    );
    const totalSize = head.ContentLength || 0;

    const getParams = {
      Bucket: this.bucket,
      Key: cleanKey,
    };
    if (rangeHeader && rangeHeader.startsWith('bytes=')) {
      getParams.Range = rangeHeader;
    }

    const obj = await this.client.send(new GetObjectCommand(getParams));
    const isPartial = Boolean(obj.ContentRange);

    return {
      stream: obj.Body,
      totalSize,
      contentLength: obj.ContentLength || totalSize,
      contentRange: obj.ContentRange || null,
      isPartial,
      start: 0,
    };
  }

  async deleteFile(storageKey) {
    if (!storageKey) return;
    const cleanKey = storageKey.replace(/\\/g, '/').replace(/^\/+/, '');
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: cleanKey,
      })
    );
  }

  async getPresignedUploadUrl(destKey, contentType = 'application/octet-stream', expiresIn = 900) {
    const cleanKey = destKey.replace(/\\/g, '/').replace(/^\/+/, '');
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: cleanKey,
      ContentType: contentType || 'application/octet-stream',
    });
    const uploadUrl = await getSignedUrl(this.client, command, { expiresIn });
    return { uploadUrl, storageKey: cleanKey, storageProvider: this.provider };
  }

  async getPresignedDownloadUrl(storageKey, downloadFilename = null, expiresIn = 900) {
    const cleanKey = storageKey.replace(/\\/g, '/').replace(/^\/+/, '');
    const params = {
      Bucket: this.bucket,
      Key: cleanKey,
    };
    if (downloadFilename) {
      params.ResponseContentDisposition = `attachment; filename="${downloadFilename}"`;
    }
    const command = new GetObjectCommand(params);
    return getSignedUrl(this.client, command, { expiresIn });
  }

  async headObject(storageKey) {
    const cleanKey = storageKey.replace(/\\/g, '/').replace(/^\/+/, '');
    const head = await this.client.send(
      new HeadObjectCommand({
        Bucket: this.bucket,
        Key: cleanKey,
      })
    );
    return {
      sizeBytes: head.ContentLength ?? null,
      contentType: head.ContentType ?? null,
    };
  }

  async getStorageStats() {
    return { provider: this.provider, totalBytes: null, fileCount: null };
  }
}
