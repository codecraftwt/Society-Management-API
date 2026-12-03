"use strict";

const multer = require("multer");
const { STANDARD_IMAGE_MIMES, MAX_IMAGE_ORIGINAL_BYTES } = require("../config/uploadLimits");
const { wrapMulterInstance } = require("./validateAndOptimizeUpload");

const ALLOWED_MIMES = new Set(STANDARD_IMAGE_MIMES);

const fileFilter = (req, file, cb) => {
  if (ALLOWED_MIMES.has(String(file.mimetype || "").toLowerCase())) {
    return cb(null, true);
  }
  return cb(new Error("Only JPEG, PNG, WEBP, GIF, HEIC or HEIF images are allowed for a profile picture."));
};

const rawMulter = multer({
  storage: multer.memoryStorage(),
  fileFilter,
  limits: { fileSize: MAX_IMAGE_ORIGINAL_BYTES, files: 1 },
});

const uploadProfilePicture = wrapMulterInstance(rawMulter, "profiles");

module.exports = uploadProfilePicture;
module.exports.uploadProfilePicture = uploadProfilePicture;
