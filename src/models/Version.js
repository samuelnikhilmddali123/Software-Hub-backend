import mongoose from 'mongoose';

const fileMetaSchema = new mongoose.Schema(
  {
    storageKey: { type: String, required: true },
    storageProvider: { type: String, required: true, default: 'local' },
    originalName: { type: String, required: true },
    mimeType: { type: String, required: true },
    extension: { type: String, default: '' },
    sizeBytes: { type: Number, required: true },
    sha256: { type: String, default: '' },
  },
  { _id: false }
);

const versionSchema = new mongoose.Schema(
  {
    software: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Software',
      required: true,
      index: true,
    },
    versionNumber: {
      type: String,
      required: true,
      trim: true,
      maxlength: 60,
    },
    platforms: {
      type: [String],
      default: [],
    },
    releaseNotes: {
      type: String,
      default: '',
      trim: true,
      maxlength: 10000,
    },
    file: {
      type: fileMetaSchema,
      required: true,
    },
    status: {
      type: String,
      enum: ['active', 'archived'],
      default: 'active',
      index: true,
    },
    isLatest: {
      type: Boolean,
      default: false,
      index: true,
    },
    downloadCount: {
      type: Number,
      default: 0,
    },
    publishedAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  { timestamps: true }
);

versionSchema.index({ software: 1, versionNumber: 1 }, { unique: true });
versionSchema.index({ software: 1, status: 1, publishedAt: -1 });

export const Version = mongoose.model('Version', versionSchema);
