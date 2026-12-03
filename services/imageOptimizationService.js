"use strict";

const fs = require("fs");
const sharp = require("sharp");
const { getCategoryConfig } = require("../config/uploadLimits");
const { createValidationError } = require("./fileValidationService");

sharp.concurrency(2);
sharp.cache(false);

/**
 * Inspect whether this Sharp/libvips build supports HEIC/HEIF decoding.
 */
function checkHeicSupport() {
  return Boolean(sharp.format?.heif?.input?.buffer);
}

/**
 * Optimize an image buffer or temp file path according to its category profile.
 * Never processes PDFs, documents, or videos.
 */
async function optimizeImage(input, categoryKey, validationInfo) {
  const cfg = getCategoryConfig(categoryKey);
  const profile = cfg.imageProfile;
  const originalBuffer = Buffer.isBuffer(input) ? input : await fs.promises.readFile(input);
  const originalSize = originalBuffer.length;

  let meta;
  try {
    meta = await sharp(originalBuffer, { animated: true, failOn: "error" }).metadata();
  } catch (err) {
    if (validationInfo?.kind === "heic") {
      throw createValidationError(
        "HEIC/HEIF image could not be decoded on this server. Please upload JPEG or PNG.",
        "HEIC_UNSUPPORTED"
      );
    }
    throw createValidationError("Corrupted or unreadable image file.", "CORRUPTED_IMAGE");
  }

  // Preserve animated GIFs untouched so animation frames are not lost
  if (validationInfo?.kind === "gif" && (meta.pages || 1) > 1) {
    return {
      buffer: originalBuffer,
      mimeType: "image/gif",
      extension: ".gif",
      width: meta.width || null,
      height: meta.height || null,
      optimized: false,
      reason: "animated_gif_preserved",
    };
  }

  const resizeOpts = {
    width: profile.maxWidth,
    height: profile.maxHeight,
    fit: "inside",
    withoutEnlargement: true,
  };

  try {
    // KYC images: prioritize QR-code and text legibility; never force 2 MB
    if (cfg.isKyc) {
      const basePipeline = sharp(originalBuffer, { failOn: "error" })
        .rotate()
        .resize(resizeOpts);

      const webpBuffer = await basePipeline
        .clone()
        .webp({ quality: profile.quality, alphaQuality: profile.alphaQuality ?? 95, effort: 4 })
        .toBuffer();

      // Retain original format (EXIF-rotated & metadata-stripped) if WebP is not meaningfully smaller
      const shouldKeepOriginal =
        webpBuffer.length >= originalSize * 0.9 &&
        (validationInfo?.kind === "jpeg" || validationInfo?.kind === "png");

      if (shouldKeepOriginal) {
        if (validationInfo.kind === "png") {
          const pngBuffer = await basePipeline
            .clone()
            .png({ compressionLevel: 8, adaptiveFiltering: true })
            .toBuffer();
          return {
            buffer: pngBuffer.length > 0 ? pngBuffer : originalBuffer,
            mimeType: "image/png",
            extension: ".png",
            optimized: true,
            reason: "kyc_png_clarity_preserved",
          };
        }
        const jpgBuffer = await basePipeline
          .clone()
          .jpeg({ quality: 92, mozjpeg: true })
          .toBuffer();
        return {
          buffer: jpgBuffer.length > 0 ? jpgBuffer : originalBuffer,
          mimeType: "image/jpeg",
          extension: ".jpg",
          optimized: true,
          reason: "kyc_jpeg_clarity_preserved",
        };
      }

      if (!webpBuffer || webpBuffer.length === 0) {
        throw new Error("Empty Sharp KYC output");
      }

      return {
        buffer: webpBuffer,
        mimeType: "image/webp",
        extension: ".webp",
        optimized: true,
        reason: "kyc_webp_high_quality",
      };
    }

    // Standard images: EXIF auto-orient, strip metadata, compress to PNG (if alpha/PNG) or JPEG (no WebP)
    const preservePng =
      Boolean(meta.hasAlpha) ||
      validationInfo?.kind === "png" ||
      meta.format === "png";

    const encodeImage = (q) => {
      const pipeline = sharp(originalBuffer, { failOn: "error" })
        .rotate()
        .resize(resizeOpts);

      if (preservePng) {
        return pipeline
          .png({ compressionLevel: 9, adaptiveFiltering: true, palette: true })
          .toBuffer();
      }
      return pipeline
        .jpeg({ quality: q, mozjpeg: true })
        .toBuffer();
    };

    let outputBuffer = await encodeImage(profile.quality);

    // 2 MB soft target: retry once with gentler step-down (never below q=70)
    if (cfg.targetImageBytes && outputBuffer.length > cfg.targetImageBytes) {
      const steppedQuality = Math.max(70, profile.quality - 10);
      if (steppedQuality < profile.quality) {
        const smaller = await encodeImage(steppedQuality);
        if (smaller.length > 0 && smaller.length < outputBuffer.length) {
          outputBuffer = smaller;
        }
      }
    }

    if (!outputBuffer || outputBuffer.length === 0) {
      throw new Error("Empty Sharp output");
    }

    // Never inflate an already-small, properly-oriented JPEG/PNG that fits within max dimensions
    const withinBounds =
      (!meta.width || meta.width <= profile.maxWidth) &&
      (!meta.height || meta.height <= profile.maxHeight);
    const upright = !meta.orientation || meta.orientation === 1;
    const isAlreadyJpgOrPng = meta.format === "jpeg" || meta.format === "png";

    if (isAlreadyJpgOrPng && withinBounds && upright && outputBuffer.length >= originalSize) {
      return {
        buffer: originalBuffer,
        mimeType: meta.format === "png" ? "image/png" : "image/jpeg",
        extension: meta.format === "png" ? ".png" : ".jpg",
        optimized: false,
        reason: "original_already_smaller",
      };
    }

    return {
      buffer: outputBuffer,
      mimeType: preservePng ? "image/png" : "image/jpeg",
      extension: preservePng ? ".png" : ".jpg",
      optimized: true,
      reason: preservePng ? "png_optimized" : "jpeg_optimized",
    };
  } catch (err) {
    if (err.statusCode) throw err;
    throw createValidationError("Image optimization failed due to invalid or corrupted image data.", "IMAGE_OPTIMIZATION_FAILED");
  }
}

module.exports = {
  checkHeicSupport,
  optimizeImage,
};
