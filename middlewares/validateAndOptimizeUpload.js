"use strict";

const fs = require("fs");
const { getCategoryConfig } = require("../config/uploadLimits");
const { validateUploadedFile, createValidationError } = require("../services/fileValidationService");
const { optimizeImage } = require("../services/imageOptimizationService");
const { validateVideoFile } = require("../services/videoOptimizationService");
const { saveBuffer, saveTempFile, removeLocalFile } = require("../services/localStorageService");

async function cleanupTempFiles(files) {
  for (const f of files) {
    if (f?.path) {
      await fs.promises.unlink(f.path).catch(() => {});
    }
  }
}

function collectRequestFiles(req) {
  const list = [];
  if (req.file) list.push(req.file);
  if (Array.isArray(req.files)) {
    list.push(...req.files);
  } else if (req.files && typeof req.files === "object") {
    for (const key of Object.keys(req.files)) {
      if (Array.isArray(req.files[key])) {
        list.push(...req.files[key]);
      }
    }
  }
  return list;
}

/**
 * Process a single validated Multer file:
 * - Images -> Sharp optimization -> local disk write
 * - Documents/PDFs -> untouched -> local disk write
 * - Videos -> ffprobe duration check -> move temp file to local disk
 */
async function processSingleUploadedFile(file, categoryKey) {
  const cfg = getCategoryConfig(categoryKey);
  const validated = await validateUploadedFile(file, categoryKey);

  if (validated.mediaClass === "image") {
    const input = file.buffer || file.path;
    const optimized = await optimizeImage(input, categoryKey, validated);
    const saved = await saveBuffer(optimized.buffer, categoryKey, optimized.extension);

    file.path = saved.url;
    file.secure_url = saved.url;
    file.filename = saved.storageKey;
    file.size = saved.size;
    file.mimetype = optimized.mimeType;
    file.originalname = validated.displayName;
    file.localStorage = saved;
    file.validationInfo = validated;
    return file;
  }

  if (validated.mediaClass === "video") {
    if (!file.path) {
      throw createValidationError("Video uploads must use temporary disk storage.", "VIDEO_STORAGE_ERROR", 500);
    }
    const videoMeta = await validateVideoFile(file.path, cfg.maxVideoDurationSeconds);
    const saved = await saveTempFile(file.path, categoryKey, validated.extension, "_orig");

    file.path = saved.url;
    file.secure_url = saved.url;
    file.filename = saved.storageKey;
    file.size = saved.size;
    file.mimetype = validated.mimeType;
    file.originalname = validated.displayName;
    file.localStorage = saved;
    file.videoMeta = videoMeta;
    file.needsVideoCompression = true;
    return file;
  }

  // Document / PDF: bypass Sharp and FFmpeg untouched
  const saved = file.buffer
    ? await saveBuffer(file.buffer, categoryKey, validated.extension)
    : await saveTempFile(file.path, categoryKey, validated.extension);

  file.path = saved.url;
  file.secure_url = saved.url;
  file.filename = saved.storageKey;
  file.size = saved.size;
  file.mimetype = validated.mimeType;
  file.originalname = validated.displayName;
  file.localStorage = saved;
  file.validationInfo = validated;
  return file;
}

/**
 * Express middleware factory: validates, optimizes, and saves uploaded files to VPS disk.
 * Automatically cleans up Multer temp files and rolls back saved files if any file fails.
 */
function validateAndOptimizeUpload(categoryKey, options = {}) {
  const { required = false } = options;

  return async (req, res, next) => {
    const files = collectRequestFiles(req);
    if (files.length === 0) {
      if (required) {
        return res.status(400).json({ success: false, message: "No file uploaded." });
      }
      return next();
    }

    const cfg = getCategoryConfig(categoryKey);
    if (cfg.maxAggregateBytes) {
      const totalBytes = files.reduce((sum, f) => sum + (f.size ?? f.buffer?.length ?? 0), 0);
      if (totalBytes > cfg.maxAggregateBytes) {
        await cleanupTempFiles(files);
        return res.status(400).json({
          success: false,
          message: `Total upload size exceeds maximum allowed ${Math.round(cfg.maxAggregateBytes / (1024 * 1024))}MB.`,
        });
      }
    }

    const savedUrls = [];
    try {
      // Process sequentially to keep VPS RAM and CPU bounded
      for (const file of files) {
        const processed = await processSingleUploadedFile(file, categoryKey);
        if (processed?.localStorage?.url) {
          savedUrls.push(processed.localStorage.url);
        }
      }
      await cleanupTempFiles(files);
      return next();
    } catch (err) {
      await cleanupTempFiles(files);
      for (const u of savedUrls) {
        await removeLocalFile(u).catch(() => {});
      }
      return res.status(err.statusCode || 400).json({
        success: false,
        code: err.code || "UPLOAD_VALIDATION_FAILED",
        message: err.message || "Invalid file upload.",
      });
    }
  };
}

function wrapMulterMiddleware(multerMiddleware, categoryKey, options = {}) {
  const validator = validateAndOptimizeUpload(categoryKey, options);
  return (req, res, next) => {
    multerMiddleware(req, res, (err) => {
      if (err) return next(err);
      return validator(req, res, next);
    });
  };
}

function wrapMulterInstance(multerInstance, categoryKey, options = {}) {
  return {
    single: (fieldName) => wrapMulterMiddleware(multerInstance.single(fieldName), categoryKey, options),
    array: (fieldName, maxCount) => wrapMulterMiddleware(multerInstance.array(fieldName, maxCount), categoryKey, options),
    fields: (fields) => wrapMulterMiddleware(multerInstance.fields(fields), categoryKey, options),
    any: () => wrapMulterMiddleware(multerInstance.any(), categoryKey, options),
    none: () => multerInstance.none(),
  };
}

module.exports = {
  validateAndOptimizeUpload,
  processSingleUploadedFile,
  cleanupTempFiles,
  wrapMulterMiddleware,
  wrapMulterInstance,
};
