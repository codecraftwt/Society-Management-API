"use strict";
const multer = require("multer");
const { STANDARD_IMAGE_MIMES, PDF_MIMES, MAX_DOCUMENT_BYTES } = require("../config/uploadLimits");
const { wrapMulterInstance } = require("./validateAndOptimizeUpload");
const allowed = new Set([...STANDARD_IMAGE_MIMES, ...PDF_MIMES, "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"]);
const raw = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_DOCUMENT_BYTES }, fileFilter: (req, file, cb) => cb(null, allowed.has(String(file.mimetype).toLowerCase())) });
module.exports = {
  document: wrapMulterInstance(raw, "vendorDocuments"),
  agreement: wrapMulterInstance(raw, "vendorAgreements"),
};
