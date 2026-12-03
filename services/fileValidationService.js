"use strict";

const fs = require("fs");
const path = require("path");
const {
  getCategoryConfig,
  MAX_IMAGE_ORIGINAL_BYTES,
  MAX_DOCUMENT_BYTES,
  MAX_VIDEO_BYTES,
} = require("../config/uploadLimits");

const HEIF_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "mif1", "msf1", "avif", "avis"]);
const MP4_BRANDS = new Set(["isom", "iso2", "mp41", "mp42", "avc1", "M4V ", "m4v ", "qt  ", "3gp4", "3gp5", "3gp6", "3g2a"]);

const EXT_TO_KIND = {
  ".jpg": "jpeg",
  ".jpeg": "jpeg",
  ".png": "png",
  ".webp": "webp",
  ".gif": "gif",
  ".avif": "heic",
  ".heic": "heic",
  ".heif": "heic",
  ".pdf": "pdf",
  ".mp4": "mp4",
  ".mov": "mp4",
  ".m4v": "mp4",
  ".3gp": "mp4",
  ".webm": "webm",
  ".zip": "zip",
  ".docx": "ooxml",
  ".xlsx": "ooxml",
  ".doc": "ole2",
  ".xls": "ole2",
  ".txt": "txt",
};

const MIME_TO_KIND = {
  "image/jpeg": "jpeg",
  "image/jpg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "heic",
  "image/heic": "heic",
  "image/heif": "heic",
  "application/pdf": "pdf",
  "video/mp4": "mp4",
  "video/quicktime": "mp4",
  "video/3gpp": "mp4",
  "video/webm": "webm",
  "application/zip": "zip",
  "application/x-zip-compressed": "zip",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "ooxml",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "ooxml",
  "application/msword": "ole2",
  "application/vnd.ms-excel": "ole2",
  "text/plain": "txt",
};

const KIND_MEDIA_CLASS = {
  jpeg: "image",
  png: "image",
  webp: "image",
  gif: "image",
  heic: "image",
  bmp: "image",
  tiff: "image",
  pdf: "document",
  zip: "document",
  ooxml: "document",
  ole2: "document",
  txt: "document",
  mp4: "video",
  webm: "video",
};

const KIND_TO_MIME_EXT = {
  jpeg: { mime: "image/jpeg", ext: ".jpg" },
  png: { mime: "image/png", ext: ".png" },
  webp: { mime: "image/webp", ext: ".webp" },
  gif: { mime: "image/gif", ext: ".gif" },
  heic: { mime: "image/heic", ext: ".heic" },
  pdf: { mime: "application/pdf", ext: ".pdf" },
  mp4: { mime: "video/mp4", ext: ".mp4" },
  webm: { mime: "video/webm", ext: ".webm" },
  zip: { mime: "application/zip", ext: ".zip" },
};

/**
 * Inspect the leading bytes of a Buffer to identify its true file signature.
 */
function detectMagicKind(headerBuf, declaredKind = null) {
  if (!Buffer.isBuffer(headerBuf) || headerBuf.length < 4) return null;

  // JPEG: FF D8 FF
  if (headerBuf[0] === 0xff && headerBuf[1] === 0xd8 && headerBuf[2] === 0xff) {
    return "jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    headerBuf.length >= 8 &&
    headerBuf[0] === 0x89 &&
    headerBuf[1] === 0x50 &&
    headerBuf[2] === 0x4e &&
    headerBuf[3] === 0x47 &&
    headerBuf[4] === 0x0d &&
    headerBuf[5] === 0x0a &&
    headerBuf[6] === 0x1a &&
    headerBuf[7] === 0x0a
  ) {
    return "png";
  }

  // GIF87a / GIF89a
  if (headerBuf.length >= 6) {
    const sig6 = headerBuf.subarray(0, 6).toString("ascii");
    if (sig6 === "GIF87a" || sig6 === "GIF89a") return "gif";
  }

  // WEBP: RIFF....WEBP
  if (
    headerBuf.length >= 12 &&
    headerBuf.subarray(0, 4).toString("ascii") === "RIFF" &&
    headerBuf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }

  // PDF: %PDF-
  if (headerBuf.length >= 5 && headerBuf.subarray(0, 5).toString("ascii") === "%PDF-") {
    return "pdf";
  }

  // ISO BMFF (HEIC / HEIF / MP4 / MOV / 3GP): "ftyp" at offset 4
  if (headerBuf.length >= 12 && headerBuf.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = headerBuf.subarray(8, 12).toString("ascii");
    if (HEIF_BRANDS.has(brand)) return "heic";
    if (MP4_BRANDS.has(brand) || brand.startsWith("3gp") || brand.startsWith("mp4")) return "mp4";
    if (declaredKind === "mp4") return "mp4";
  }

  // WebM / Matroska: 1A 45 DF A3
  if (
    headerBuf[0] === 0x1a &&
    headerBuf[1] === 0x45 &&
    headerBuf[2] === 0xdf &&
    headerBuf[3] === 0xa3
  ) {
    return "webm";
  }

  // ZIP / OOXML (DOCX, XLSX): PK\x03\x04
  if (
    headerBuf[0] === 0x50 &&
    headerBuf[1] === 0x4b &&
    (headerBuf[2] === 0x03 || headerBuf[2] === 0x05 || headerBuf[2] === 0x07) &&
    (headerBuf[3] === 0x04 || headerBuf[3] === 0x06 || headerBuf[3] === 0x08)
  ) {
    return declaredKind === "ooxml" ? "ooxml" : "zip";
  }

  // OLE2 (DOC, XLS): D0 CF 11 E0 A1 B1 1A E1
  if (
    headerBuf.length >= 8 &&
    headerBuf[0] === 0xd0 &&
    headerBuf[1] === 0xcf &&
    headerBuf[2] === 0x11 &&
    headerBuf[3] === 0xe0 &&
    headerBuf[4] === 0xa1 &&
    headerBuf[5] === 0xb1 &&
    headerBuf[6] === 0x1a &&
    headerBuf[7] === 0xe1
  ) {
    return "ole2";
  }

  // BMP: 42 4D
  if (headerBuf[0] === 0x42 && headerBuf[1] === 0x4d) {
    return "bmp";
  }

  // TIFF: 49 49 2A 00 or 4D 4D 00 2A
  if (
    (headerBuf[0] === 0x49 && headerBuf[1] === 0x49 && headerBuf[2] === 0x2a && headerBuf[3] === 0x00) ||
    (headerBuf[0] === 0x4d && headerBuf[1] === 0x4d && headerBuf[2] === 0x00 && headerBuf[3] === 0x2a)
  ) {
    return "tiff";
  }

  // Plain text: only allow if declared as text/plain and buffer has no NUL bytes
  if (declaredKind === "txt" && !headerBuf.includes(0x00)) {
    return "txt";
  }

  return null;
}

/**
 * Read the first 64 bytes of a file or buffer for magic-byte verification.
 */
async function readHeaderBytes(file) {
  if (file.buffer) {
    return file.buffer.subarray(0, 64);
  }
  if (file.path) {
    const fd = await fs.promises.open(file.path, "r");
    try {
      const buf = Buffer.alloc(64);
      const { bytesRead } = await fd.read(buf, 0, 64, 0);
      return buf.subarray(0, bytesRead);
    } finally {
      await fd.close();
    }
  }
  return Buffer.alloc(0);
}

/**
 * Sanitize user-supplied filename for safe DB metadata storage.
 */
function sanitizeDisplayName(originalname, fallbackExt = "") {
  const base = path.basename(String(originalname || "file"))
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  const clean = base.slice(0, 180) || "file";
  if (fallbackExt && !path.extname(clean)) {
    return `${clean}${fallbackExt}`;
  }
  return clean;
}

function createValidationError(message, code = "INVALID_FILE", status = 400) {
  const err = new Error(message);
  err.code = code;
  err.statusCode = status;
  return err;
}

/**
 * Validate a Multer file object (memory buffer or temp disk file) against category rules.
 */
async function validateUploadedFile(file, categoryKey) {
  const cfg = getCategoryConfig(categoryKey);
  if (!file) {
    throw createValidationError("No file provided.", "FILE_REQUIRED");
  }

  const mime = String(file.mimetype || "").toLowerCase().split(";")[0].trim();
  if (mime === "image/svg+xml" || path.extname(String(file.originalname || "")).toLowerCase() === ".svg") {
    throw createValidationError("SVG files are not permitted for security reasons.", "SVG_NOT_ALLOWED");
  }

  if (!cfg.allowedMimes.includes(mime)) {
    throw createValidationError(
      `Unsupported file type (${mime || "unknown"}) for ${categoryKey}.`,
      "UNSUPPORTED_MIME"
    );
  }

  const size = file.size ?? file.buffer?.length ?? 0;
  if (size <= 0) {
    throw createValidationError("Uploaded file is empty.", "EMPTY_FILE");
  }

  const declaredKind = MIME_TO_KIND[mime] || null;
  const ext = path.extname(String(file.originalname || "")).toLowerCase();
  const extKind = ext ? EXT_TO_KIND[ext] : null;
  if (ext && extKind && declaredKind && extKind !== declaredKind) {
    // Allow .jpg/.jpeg mismatch only within jpeg; disallow e.g. .exe or .html renamed to .jpg
    throw createValidationError("File extension does not match declared MIME type.", "EXTENSION_MISMATCH");
  }
  if (ext && !extKind) {
    throw createValidationError(`Unsupported file extension (${ext}).`, "UNSUPPORTED_EXTENSION");
  }

  const headerBuf = await readHeaderBytes(file);
  let magicKind = detectMagicKind(headerBuf, declaredKind);

  // If header bytes didn't match a known signature for an image upload, check if Sharp can decode it
  // (handles valid AVIF/BMP/JPEG variants, while still rejecting HTML/EXE/SVG/corrupted files).
  if (!magicKind && KIND_MEDIA_CLASS[declaredKind] === "image" && file.buffer) {
    try {
      const sharp = require("sharp");
      const meta = await sharp(file.buffer, { failOn: "error" }).metadata();
      const fmtMap = { jpeg: "jpeg", png: "png", webp: "webp", gif: "gif", heif: "heic", avif: "heic", tiff: "tiff" };
      if (meta?.format && fmtMap[meta.format]) {
        magicKind = fmtMap[meta.format];
      }
    } catch {
      // Not a valid decodable image
    }
  }

  if (!magicKind) {
    console.warn(
      `[fileValidation] Invalid magic bytes: name=${file.originalname}, mime=${mime}, hex=${headerBuf.subarray(0, 16).toString("hex")}`
    );
    throw createValidationError("File signature could not be verified or is corrupted.", "INVALID_MAGIC_BYTES");
  }

  // Allow cross-image format mismatches (e.g., WebP/AVIF downloaded with .jpg/.png name) since Sharp re-encodes safely,
  // but strictly block non-image disguised as image or vice versa.
  const declaredClass = KIND_MEDIA_CLASS[declaredKind];
  const actualClass = KIND_MEDIA_CLASS[magicKind];
  if (declaredKind && magicKind !== declaredKind && !(declaredClass === "image" && actualClass === "image")) {
    throw createValidationError("File contents do not match the declared file type.", "SPOOFED_FILE_TYPE");
  }

  const mediaClass = KIND_MEDIA_CLASS[magicKind];
  if (mediaClass === "image") {
    const maxBytes = cfg.maxImageBytes ?? MAX_IMAGE_ORIGINAL_BYTES;
    if (size > maxBytes) {
      throw createValidationError(
        `Image exceeds maximum allowed size of ${Math.round(maxBytes / (1024 * 1024))}MB.`,
        "LIMIT_FILE_SIZE"
      );
    }
  } else if (mediaClass === "document") {
    const maxBytes = cfg.maxDocumentBytes ?? MAX_DOCUMENT_BYTES;
    if (size > maxBytes) {
      throw createValidationError(
        `Document exceeds maximum allowed size of ${Math.round(maxBytes / (1024 * 1024))}MB.`,
        "LIMIT_FILE_SIZE"
      );
    }
  } else if (mediaClass === "video") {
    const maxBytes = cfg.maxVideoBytes ?? MAX_VIDEO_BYTES;
    if (size > maxBytes) {
      throw createValidationError(
        `Video exceeds maximum allowed size of ${Math.round(maxBytes / (1024 * 1024))}MB.`,
        "LIMIT_FILE_SIZE"
      );
    }
  }

  const info = KIND_TO_MIME_EXT[magicKind] || { mime, ext: ext || "" };
  return {
    mediaClass,
    kind: magicKind,
    mimeType: info.mime,
    extension: info.ext,
    size,
    displayName: sanitizeDisplayName(file.originalname, info.ext),
  };
}

/**
 * Parse and validate a Base64 data URI (e.g. from authControllers registration).
 */
async function parseAndValidateBase64(dataUri, categoryKey, defaultName = "upload") {
  if (typeof dataUri !== "string" || !dataUri.startsWith("data:")) {
    throw createValidationError("Invalid data URI format.", "INVALID_BASE64");
  }
  const match = dataUri.match(/^data:([a-zA-Z0-9.+/-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) {
    throw createValidationError("Malformed base64 upload payload.", "INVALID_BASE64");
  }

  const mime = match[1].toLowerCase();
  const base64Body = match[2].replace(/\s+/g, "");
  const buffer = Buffer.from(base64Body, "base64");
  const fakeFile = {
    mimetype: mime,
    originalname: `${defaultName}`,
    buffer,
    size: buffer.length,
  };

  const validated = await validateUploadedFile(fakeFile, categoryKey);
  return { buffer, ...validated };
}

module.exports = {
  detectMagicKind,
  sanitizeDisplayName,
  validateUploadedFile,
  parseAndValidateBase64,
  createValidationError,
};
