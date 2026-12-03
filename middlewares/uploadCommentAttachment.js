"use strict";

const multer = require("multer");
const {
  STANDARD_IMAGE_MIMES,
  COMMENT_DOC_MIMES,
  MAX_DOCUMENT_BYTES,
} = require("../config/uploadLimits");
const { wrapMulterInstance } = require("./validateAndOptimizeUpload");

const ALLOWED_IMAGE = new Set(STANDARD_IMAGE_MIMES);
const ALLOWED_RAW = new Set(COMMENT_DOC_MIMES);

const fileFilter = (req, file, cb) => {
  const mime = String(file.mimetype || "").toLowerCase();
  if (ALLOWED_IMAGE.has(mime) || ALLOWED_RAW.has(mime)) {
    return cb(null, true);
  }
  return cb(new Error("Unsupported file type"), false);
};

const rawMulter = multer({
  storage: multer.memoryStorage(),
  fileFilter,
    limits: { fileSize: MAX_DOCUMENT_BYTES }, // 10MB document ceiling; 2MB image limit enforced in validator
});

module.exports = wrapMulterInstance(rawMulter, "commentAttachments");
