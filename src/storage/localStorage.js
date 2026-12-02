import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export class LocalStorageAdapter {
  constructor(baseDir) {
    this.provider = 'local';
    this.baseDir = path.resolve(baseDir);
  }

  resolveSafePath(storageKey) {
    const normalized = storageKey.replace(/\\/g, '/').replace(/^\/+/, '');
    const target = path.resolve(this.baseDir, normalized);
    if (!target.startsWith(this.baseDir + path.sep) && target !== this.baseDir) {
      throw new Error('Invalid storage key path');
    }
    return target;
  }

  async ensureInitialized() {
    await fsp.mkdir(path.join(this.baseDir, 'releases'), { recursive: true });
    await fsp.mkdir(path.join(this.baseDir, 'logos'), { recursive: true });
    await fsp.mkdir(path.join(this.baseDir, 'tmp'), { recursive: true });
  }

  async saveFromTempFile(tempFilePath, destKey) {
    await this.ensureInitialized();
    const targetPath = this.resolveSafePath(destKey);
    await fsp.mkdir(path.dirname(targetPath), { recursive: true });

    try {
      await fsp.rename(tempFilePath, targetPath);
    } catch (err) {
      if (err.code === 'EXDEV') {
        await new Promise((resolve, reject) => {
          const read = fs.createReadStream(tempFilePath);
          const write = fs.createWriteStream(targetPath);
          read.on('error', reject);
          write.on('error', reject);
          write.on('finish', resolve);
          read.pipe(write);
        });
        await fsp.unlink(tempFilePath).catch(() => {});
      } else {
        throw err;
      }
    }

    return {
      storageKey: destKey.replace(/\\/g, '/'),
      storageProvider: this.provider,
    };
  }

  async getFileStream(storageKey, rangeHeader = null) {
    const targetPath = this.resolveSafePath(storageKey);
    const stat = await fsp.stat(targetPath);
    const totalSize = stat.size;

    if (rangeHeader && rangeHeader.startsWith('bytes=')) {
      const [startStr, endStr] = rangeHeader.replace('bytes=', '').split('-');
      const start = startStr ? Number.parseInt(startStr, 10) : 0;
      const end = endStr ? Number.parseInt(endStr, 10) : totalSize - 1;

      if (
        Number.isNaN(start) ||
        Number.isNaN(end) ||
        start < 0 ||
        end >= totalSize ||
        start > end
      ) {
        const err = new Error('Requested range not satisfiable');
        err.statusCode = 416;
        err.totalSize = totalSize;
        throw err;
      }

      const contentLength = end - start + 1;
      return {
        stream: fs.createReadStream(targetPath, { start, end }),
        totalSize,
        contentLength,
        contentRange: `bytes ${start}-${end}/${totalSize}`,
        isPartial: true,
        start,
      };
    }

    return {
      stream: fs.createReadStream(targetPath),
      totalSize,
      contentLength: totalSize,
      contentRange: null,
      isPartial: false,
      start: 0,
    };
  }

  async deleteFile(storageKey) {
    if (!storageKey) return;
    try {
      const targetPath = this.resolveSafePath(storageKey);
      await fsp.unlink(targetPath);
    } catch (err) {
      if (err.code !== 'ENOENT') {
        throw err;
      }
    }
  }

  async getStorageStats() {
    await this.ensureInitialized();
    let totalBytes = 0;
    let fileCount = 0;

    async function walk(dir) {
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== 'tmp') {
            await walk(full);
          }
        } else if (entry.isFile()) {
          const st = await fsp.stat(full);
          totalBytes += st.size;
          fileCount += 1;
        }
      }
    }

    await walk(this.baseDir);
    return { provider: this.provider, totalBytes, fileCount };
  }
}
