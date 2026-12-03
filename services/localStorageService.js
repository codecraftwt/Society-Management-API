"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { getCategoryConfig } = require("../config/uploadLimits");

function getUploadRoot() {
  return path.resolve(process.env.UPLOAD_ROOT || path.join(__dirname, "..", "uploads"));
}

function getSigningSecret() {
  return process.env.PRIVATE_FILE_SIGNING_SECRET || process.env.JWT_SECRET || "dev-private-file-secret";
}

function sanitizeStorageSegment(seg) {
  const clean = String(seg || "").trim();
  if (!clean || clean.includes("..") || clean.includes("/") || clean.includes("\\") || clean.includes("\0")) {
    return null;
  }
  return clean;
}

/**
 * Resolve a relative storageKey (e.g. "public/profiles/uuid.webp") inside UPLOAD_ROOT safely.
 */
function resolveSafePath(storageKey) {
  const root = getUploadRoot();
  const normalized = String(storageKey || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || normalized.includes("\0") || normalized.includes("..")) {
    throw new Error("Invalid storage path");
  }
  const resolved = path.resolve(root, normalized);
  if (!resolved.startsWith(root + path.sep) && resolved !== root) {
    throw new Error("Path traversal detected");
  }
  return resolved;
}

/**
 * Extract storageKey ("public/..." or "private/...") from a local URL or storage key.
 * Returns null for external URLs (e.g. https://res.cloudinary.com/...).
 */
function extractLocalStorageKey(urlOrKey) {
  if (!urlOrKey || typeof urlOrKey !== "string") return null;
  const raw = urlOrKey.trim().split("?")[0];
  if (!raw) return null;

  if (/^https?:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      if (parsed.hostname === "res.cloudinary.com") return null;
      return extractLocalStorageKey(parsed.pathname);
    } catch {
      return null;
    }
  }

  if (raw.startsWith("/uploads/")) {
    return raw.slice("/uploads/".length);
  }
  if (raw.startsWith("/api/files/private/")) {
    return "private/" + raw.slice("/api/files/private/".length);
  }
  if (raw.startsWith("public/") || raw.startsWith("private/")) {
    return raw;
  }
  return null;
}

function buildPublicOrPrivateUrl(visibility, folder, filename) {
  if (visibility === "private") {
    return `/api/files/private/${folder}/${filename}`;
  }
  return `/uploads/public/${folder}/${filename}`;
}

async function ensureDir(dirPath) {
  await fs.promises.mkdir(dirPath, { recursive: true });
}

/**
 * Save an in-memory Buffer to VPS local storage under a UUID filename.
 */
async function saveBuffer(buffer, categoryKey, extension, suffix = "") {
  const cfg = getCategoryConfig(categoryKey);
  const ext = extension && extension.startsWith(".") ? extension : extension ? `.${extension}` : "";
  const filename = `${crypto.randomUUID()}${suffix}${ext}`;
  const storageKey = `${cfg.visibility}/${cfg.folder}/${filename}`;
  const absPath = resolveSafePath(storageKey);

  await ensureDir(path.dirname(absPath));
  await fs.promises.writeFile(absPath, buffer);

  return {
    storageKey,
    filename,
    absolutePath: absPath,
    url: buildPublicOrPrivateUrl(cfg.visibility, cfg.folder, filename),
    size: buffer.length,
    visibility: cfg.visibility,
  };
}

/**
 * Move (or cross-device copy+unlink) a temp disk file to VPS local storage under a UUID filename.
 */
async function saveTempFile(tempPath, categoryKey, extension, suffix = "") {
  const cfg = getCategoryConfig(categoryKey);
  const ext = extension && extension.startsWith(".") ? extension : extension ? `.${extension}` : "";
  const filename = `${crypto.randomUUID()}${suffix}${ext}`;
  const storageKey = `${cfg.visibility}/${cfg.folder}/${filename}`;
  const absPath = resolveSafePath(storageKey);

  await ensureDir(path.dirname(absPath));
  try {
    await fs.promises.rename(tempPath, absPath);
  } catch (err) {
    if (err.code === "EXDEV") {
      await fs.promises.copyFile(tempPath, absPath);
      await fs.promises.unlink(tempPath).catch(() => {});
    } else {
      throw err;
    }
  }

  const stat = await fs.promises.stat(absPath);
  return {
    storageKey,
    filename,
    absolutePath: absPath,
    url: buildPublicOrPrivateUrl(cfg.visibility, cfg.folder, filename),
    size: stat.size,
    visibility: cfg.visibility,
  };
}

/**
 * Safely delete a local file by storageKey or local URL. No-op for missing or Cloudinary URLs.
 */
async function removeLocalFile(urlOrKey) {
  const key = extractLocalStorageKey(urlOrKey);
  if (!key) return false;
  try {
    const absPath = resolveSafePath(key);
    await fs.promises.unlink(absPath);
    return true;
  } catch (err) {
    if (err.code === "ENOENT") return false;
    throw err;
  }
}

/**
 * Generate a short-lived temporary bearer signature for a private file URL.
 */
function signPrivateAccess(folder, filename, userId, ttlSeconds = 120) {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const uid = String(userId);
  const payload = `${folder}/${filename}:${uid}:${exp}`;
  const sig = crypto.createHmac("sha256", getSigningSecret()).update(payload).digest("hex");
  return { uid, exp, sig, query: `uid=${encodeURIComponent(uid)}&exp=${exp}&sig=${sig}` };
}

function verifyPrivateSignature(folder, filename, uid, exp, sig) {
  if (!folder || !filename || !uid || !exp || !sig) return false;
  const expNum = Number(exp);
  if (!Number.isFinite(expNum) || expNum < Math.floor(Date.now() / 1000)) {
    return false;
  }
  const payload = `${folder}/${filename}:${String(uid)}:${expNum}`;
  const expected = crypto.createHmac("sha256", getSigningSecret()).update(payload).digest("hex");
  const sigBuf = Buffer.from(String(sig), "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

module.exports = {
  getUploadRoot,
  sanitizeStorageSegment,
  resolveSafePath,
  extractLocalStorageKey,
  buildPublicOrPrivateUrl,
  saveBuffer,
  saveTempFile,
  removeLocalFile,
  signPrivateAccess,
  verifyPrivateSignature,
};
