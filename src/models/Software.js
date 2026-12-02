import mongoose from 'mongoose';

const logoSchema = new mongoose.Schema(
  {
    storageKey: { type: String, required: true },
    storageProvider: { type: String, required: true, default: 'local' },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, required: true },
    originalName: { type: String, required: true },
  },
  { _id: false }
);

const softwareSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: 4000,
    },
    category: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Category',
      required: true,
      index: true,
    },
    platforms: {
      type: [String],
      default: ['Windows'],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: 'At least one platform must be selected.',
      },
    },
    logo: {
      type: logoSchema,
      default: null,
    },
    latestVersion: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Version',
      default: null,
    },
    versionCount: {
      type: Number,
      default: 0,
    },
    totalDownloads: {
      type: Number,
      default: 0,
    },
    lastUpdatedAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  { timestamps: true }
);

softwareSchema.index({ name: 'text', description: 'text' });

export const Software = mongoose.model('Software', softwareSchema);
