"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const {
  STANDARD_IMAGE_MIMES,
  VIDEO_MIMES,
  MAX_VIDEO_BYTES,
} = require("../config/uploadLimits");
const { wrapMulterMiddleware } = require("./validateAndOptimizeUpload");

const IMAGE_MIMES = new Set(STANDARD_IMAGE_MIMES);
const ALLOWED_VIDEO_MIMES = new Set(VIDEO_MIMES);

const TMP_DIR = path.join(os.tmpdir(), "society-uploads-tmp");
fs.mkdirSync(TMP_DIR, { recursive: true });

const diskStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    fs.mkdir(TMP_DIR, { recursive: true }, (err) => cb(err, TMP_DIR));
  },
  filename: (req, file, cb) => {
    const ext = path.extname(String(file.originalname || "")).toLowerCase().replace(/[^a-z0-9.]/g, "");
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

const fileFilter = (req, file, cb) => {
  const mime = String(file.mimetype || "").toLowerCase();
  if (IMAGE_MIMES.has(mime) || ALLOWED_VIDEO_MIMES.has(mime)) {
    return cb(null, true);
  }
  return cb(new Error("Invalid file type. Supported formats: JPG, PNG, WEBP, GIF, HEIC, MP4, WEBM, MOV, 3GP."), false);
};

const rawUploadEventMedia = multer({
  storage: diskStorage,
  fileFilter,
    limits: { fileSize: MAX_VIDEO_BYTES }, // 30MB video ceiling; 2MB image cap enforced in validator
}).fields([
  { name: "photos", maxCount: 10 },
  { name: "videos", maxCount: 5 },
]);

module.exports = wrapMulterMiddleware(rawUploadEventMedia, "events");
