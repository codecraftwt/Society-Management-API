"use strict";

const multer = require("multer");
const { LOGO_IMAGE_MIMES, MAX_IMAGE_ORIGINAL_BYTES } = require("../config/uploadLimits");
const { wrapMulterInstance } = require("./validateAndOptimizeUpload");

const ALLOWED_MIMES = new Set(LOGO_IMAGE_MIMES);

const fileFilter = (req, file, cb) => {
  if (ALLOWED_MIMES.has(String(file.mimetype || "").toLowerCase())) {
    return cb(null, true);
  }
  const error = new Error("Only JPEG, PNG, or WEBP images are allowed for society logo.");
  error.code = "INVALID_FILE_TYPE";
  return cb(error, false);
};

const rawMulter = multer({
  storage: multer.memoryStorage(),
  fileFilter,
  limits: { fileSize: MAX_IMAGE_ORIGINAL_BYTES, files: 1 },
});

const uploadSocietyLogo = wrapMulterInstance(rawMulter, "societyLogos");

module.exports = uploadSocietyLogo;
