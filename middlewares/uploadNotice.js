"use strict";

const multer = require("multer");
const {
  STANDARD_IMAGE_MIMES,
  PDF_MIMES,
  MAX_DOCUMENT_BYTES,
} = require("../config/uploadLimits");
const { wrapMulterInstance } = require("./validateAndOptimizeUpload");

const ALLOWED_MIMES = new Set([...STANDARD_IMAGE_MIMES, ...PDF_MIMES]);

const FOLDER_TO_CATEGORY = {
  notices: "notices",
  documents: "societyDocuments",
  rules: "rules",
  "amenities/rules": "amenityRules",
};

const upload = (folder = "notices") => {
  const categoryKey = FOLDER_TO_CATEGORY[folder] || "notices";

  const fileFilter = (req, file, cb) => {
    const mime = String(file.mimetype || "").toLowerCase();
    if (ALLOWED_MIMES.has(mime)) {
      return cb(null, true);
    }
    return cb(new Error("Invalid file type. Only PDF documents and Image files (JPG, PNG, WEBP, GIF, HEIC) are allowed."), false);
  };

  const rawMulter = multer({
    storage: multer.memoryStorage(),
    fileFilter,
    limits: { fileSize: MAX_DOCUMENT_BYTES }, // 10MB document ceiling; 2MB image limit enforced in validator
  });

  return wrapMulterInstance(rawMulter, categoryKey);
};

module.exports = upload;
