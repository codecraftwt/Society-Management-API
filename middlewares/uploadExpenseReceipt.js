"use strict";

const multer = require("multer");
const { LOGO_IMAGE_MIMES, PDF_MIMES, MAX_DOCUMENT_BYTES } = require("../config/uploadLimits");
const { validateAndOptimizeUpload } = require("./validateAndOptimizeUpload");

const ALLOWED = new Set([...LOGO_IMAGE_MIMES, ...PDF_MIMES]);

const rawSingle = multer({
  storage: multer.memoryStorage(),
    limits: { fileSize: MAX_DOCUMENT_BYTES }, // 10MB document ceiling; 2MB image limit enforced in validator
  fileFilter: (_, file, cb) =>
    ALLOWED.has(String(file.mimetype || "").toLowerCase())
      ? cb(null, true)
      : cb(new Error("Only JPEG, PNG, WEBP, or PDF files are allowed")),
}).single("receipt");

const validator = validateAndOptimizeUpload("expenseReceipts");

module.exports = (req, res, next) =>
  rawSingle(req, res, (err) => {
    if (err) {
      return res.status(400).json({ message: err.message });
    }
    return validator(req, res, next);
  });
