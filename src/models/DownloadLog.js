import mongoose from 'mongoose';

const downloadLogSchema = new mongoose.Schema(
  {
    software: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Software',
      required: true,
      index: true,
    },
    version: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Version',
      required: true,
      index: true,
    },
    platform: {
      type: String,
      default: 'Unknown',
    },
    userAgent: {
      type: String,
      default: '',
    },
    ipHash: {
      type: String,
      default: '',
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

downloadLogSchema.index({ createdAt: -1 });

export const DownloadLog = mongoose.model('DownloadLog', downloadLogSchema);
