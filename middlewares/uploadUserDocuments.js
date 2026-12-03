"use strict";

const multer = require("multer");
const {
  STANDARD_IMAGE_MIMES,
  PDF_MIMES,
  MAX_DOCUMENT_BYTES,
} = require("../config/uploadLimits");
const { wrapMulterInstance } = require("./validateAndOptimizeUpload");

const ALLOWED_MIMES = new Set([...STANDARD_IMAGE_MIMES, ...PDF_MIMES]);

const upload = () => {
  const rawMulter = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_DOCUMENT_BYTES }, // 10MB document ceiling; 2MB image cap enforced in validator
    fileFilter: (req, file, cb) => {
      const mime = String(file.mimetype || "").toLowerCase();
      if (ALLOWED_MIMES.has(mime)) {
        return cb(null, true);
      }
      return cb(new Error("Only PDF or Image (JPEG, PNG, WEBP, GIF, HEIC) allowed"), false);
    },
  });

  return wrapMulterInstance(rawMulter, "kycDocuments");
};

module.exports = upload;
