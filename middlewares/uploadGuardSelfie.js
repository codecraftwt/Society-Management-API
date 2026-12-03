"use strict";

const multer = require("multer");
const { STANDARD_IMAGE_MIMES, MAX_IMAGE_ORIGINAL_BYTES } = require("../config/uploadLimits");
const { wrapMulterInstance } = require("./validateAndOptimizeUpload");

const SELFIE_MIMES = new Set(STANDARD_IMAGE_MIMES.filter((m) => m !== "image/gif"));

const fileFilter = (req, file, cb) => {
  if (SELFIE_MIMES.has(String(file.mimetype || "").toLowerCase())) {
    return cb(null, true);
  }
  const err = new Error("Only JPEG, PNG, WEBP, HEIC or HEIF images are allowed for guard selfies.");
  err.code = "INVALID_SELFIE_TYPE";
  return cb(err, false);
};

const rawMulter = multer({
  storage: multer.memoryStorage(),
  fileFilter,
  limits: { fileSize: MAX_IMAGE_ORIGINAL_BYTES, files: 1 },
});

module.exports = wrapMulterInstance(rawMulter, "guardSelfies");
