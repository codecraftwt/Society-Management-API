"use strict";

const MB = 1024 * 1024;

const MAX_IMAGE_ORIGINAL_BYTES = 2 * MB;
const TARGET_IMAGE_OPTIMIZED_BYTES = 2 * MB;
const MAX_DOCUMENT_BYTES = 10 * MB;
const MAX_VIDEO_BYTES = 30 * MB;
const MAX_VIDEO_DURATION_SECONDS = 180;
const MAX_EVENT_AGGREGATE_BYTES = 175 * MB;

const STANDARD_IMAGE_MIMES = [
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/heic",
  "image/heif",
];

const LOGO_IMAGE_MIMES = [
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/avif",
];

const PDF_MIMES = ["application/pdf"];

const COMMENT_DOC_MIMES = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/zip",
  "application/x-zip-compressed",
  "text/plain",
];

const VIDEO_MIMES = [
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/3gpp",
];

const UPLOAD_CATEGORIES = {
  profiles: {
    key: "profiles",
    visibility: "public",
    folder: "profiles",
    allowedMimes: STANDARD_IMAGE_MIMES,
    maxImageBytes: MAX_IMAGE_ORIGINAL_BYTES,
    targetImageBytes: TARGET_IMAGE_OPTIMIZED_BYTES,
    enforceTargetSize: false,
    imageProfile: { maxWidth: 512, maxHeight: 512, quality: 82, alphaQuality: 95 },
  },
  societyLogos: {
    key: "societyLogos",
    visibility: "public",
    folder: "society-logos",
    allowedMimes: LOGO_IMAGE_MIMES,
    maxImageBytes: MAX_IMAGE_ORIGINAL_BYTES,
    targetImageBytes: TARGET_IMAGE_OPTIMIZED_BYTES,
    enforceTargetSize: false,
    imageProfile: { maxWidth: 800, maxHeight: 800, quality: 85, alphaQuality: 95 },
  },
  rules: {
    key: "rules",
    visibility: "private",
    folder: "rules",
    allowedMimes: [...STANDARD_IMAGE_MIMES, ...PDF_MIMES],
    maxImageBytes: MAX_IMAGE_ORIGINAL_BYTES,
    maxDocumentBytes: MAX_DOCUMENT_BYTES,
    targetImageBytes: TARGET_IMAGE_OPTIMIZED_BYTES,
    enforceTargetSize: false,
    imageProfile: { maxWidth: 1600, maxHeight: 1600, quality: 85, alphaQuality: 95 },
  },
  amenityRules: {
    key: "amenityRules",
    visibility: "public",
    folder: "amenity-rules",
    allowedMimes: [...STANDARD_IMAGE_MIMES, ...PDF_MIMES],
    maxImageBytes: MAX_IMAGE_ORIGINAL_BYTES,
    maxDocumentBytes: MAX_DOCUMENT_BYTES,
    targetImageBytes: TARGET_IMAGE_OPTIMIZED_BYTES,
    enforceTargetSize: false,
    imageProfile: { maxWidth: 1600, maxHeight: 1600, quality: 85, alphaQuality: 95 },
  },
  events: {
    key: "events",
    visibility: "public",
    folder: "events",
    allowedMimes: [...STANDARD_IMAGE_MIMES, ...VIDEO_MIMES],
    maxImageBytes: MAX_IMAGE_ORIGINAL_BYTES,
    maxVideoBytes: MAX_VIDEO_BYTES,
    maxVideoDurationSeconds: MAX_VIDEO_DURATION_SECONDS,
    maxAggregateBytes: MAX_EVENT_AGGREGATE_BYTES,
    targetImageBytes: TARGET_IMAGE_OPTIMIZED_BYTES,
    enforceTargetSize: false,
    imageProfile: { maxWidth: 1920, maxHeight: 1920, quality: 82, alphaQuality: 95 },
  },
  kycDocuments: {
    key: "kycDocuments",
    visibility: "private",
    folder: "kyc-documents",
    allowedMimes: [...STANDARD_IMAGE_MIMES, ...PDF_MIMES],
    maxImageBytes: MAX_IMAGE_ORIGINAL_BYTES,
    maxDocumentBytes: MAX_DOCUMENT_BYTES,
    targetImageBytes: null,
    enforceTargetSize: false,
    preserveOriginalIfBetter: true,
    isKyc: true,
    imageProfile: { maxWidth: 2400, maxHeight: 2400, quality: 92, alphaQuality: 95 },
  },
  expenseReceipts: {
    key: "expenseReceipts",
    visibility: "private",
    folder: "expense-receipts",
    allowedMimes: [...LOGO_IMAGE_MIMES, ...PDF_MIMES],
    maxImageBytes: MAX_IMAGE_ORIGINAL_BYTES,
    maxDocumentBytes: MAX_DOCUMENT_BYTES,
    targetImageBytes: TARGET_IMAGE_OPTIMIZED_BYTES,
    enforceTargetSize: false,
    imageProfile: { maxWidth: 1600, maxHeight: 1600, quality: 85, alphaQuality: 95 },
  },
  guardSelfies: {
    key: "guardSelfies",
    visibility: "private",
    folder: "guard-selfies",
    allowedMimes: STANDARD_IMAGE_MIMES,
    maxImageBytes: MAX_IMAGE_ORIGINAL_BYTES,
    targetImageBytes: TARGET_IMAGE_OPTIMIZED_BYTES,
    enforceTargetSize: false,
    imageProfile: { maxWidth: 1024, maxHeight: 1024, quality: 82, alphaQuality: 95 },
  },
  societyDocuments: {
    key: "societyDocuments",
    visibility: "private",
    folder: "society-documents",
    allowedMimes: [...STANDARD_IMAGE_MIMES, ...PDF_MIMES],
    maxImageBytes: MAX_IMAGE_ORIGINAL_BYTES,
    maxDocumentBytes: MAX_DOCUMENT_BYTES,
    targetImageBytes: TARGET_IMAGE_OPTIMIZED_BYTES,
    enforceTargetSize: false,
    imageProfile: { maxWidth: 1600, maxHeight: 1600, quality: 85, alphaQuality: 95 },
  },
  complaints: {
    key: "complaints",
    visibility: "private",
    folder: "complaints",
    allowedMimes: LOGO_IMAGE_MIMES,
    maxImageBytes: MAX_IMAGE_ORIGINAL_BYTES,
    targetImageBytes: TARGET_IMAGE_OPTIMIZED_BYTES,
    enforceTargetSize: false,
    imageProfile: { maxWidth: 1600, maxHeight: 1600, quality: 82, alphaQuality: 95 },
  },
  commentAttachments: {
    key: "commentAttachments",
    visibility: "private",
    folder: "comment-attachments",
    allowedMimes: [...STANDARD_IMAGE_MIMES, ...COMMENT_DOC_MIMES],
    maxImageBytes: MAX_IMAGE_ORIGINAL_BYTES,
    maxDocumentBytes: MAX_DOCUMENT_BYTES,
    targetImageBytes: TARGET_IMAGE_OPTIMIZED_BYTES,
    enforceTargetSize: false,
    imageProfile: { maxWidth: 1600, maxHeight: 1600, quality: 82, alphaQuality: 95 },
  },
  notices: {
    key: "notices",
    visibility: "private",
    folder: "notices",
    allowedMimes: [...STANDARD_IMAGE_MIMES, ...PDF_MIMES],
    maxImageBytes: MAX_IMAGE_ORIGINAL_BYTES,
    maxDocumentBytes: MAX_DOCUMENT_BYTES,
    targetImageBytes: TARGET_IMAGE_OPTIMIZED_BYTES,
    enforceTargetSize: false,
    imageProfile: { maxWidth: 1600, maxHeight: 1600, quality: 85, alphaQuality: 95 },
  },
  vendorDocuments: {
    key: "vendorDocuments", visibility: "private", folder: "vendor-documents",
    allowedMimes: [...STANDARD_IMAGE_MIMES, ...PDF_MIMES], maxImageBytes: MAX_IMAGE_ORIGINAL_BYTES,
    maxDocumentBytes: MAX_DOCUMENT_BYTES, targetImageBytes: TARGET_IMAGE_OPTIMIZED_BYTES, enforceTargetSize: false,
    imageProfile: { maxWidth: 1600, maxHeight: 1600, quality: 85, alphaQuality: 95 },
  },
  vendorAgreements: {
    key: "vendorAgreements", visibility: "private", folder: "vendor-agreements",
    allowedMimes: [...STANDARD_IMAGE_MIMES, ...PDF_MIMES], maxImageBytes: MAX_IMAGE_ORIGINAL_BYTES,
    maxDocumentBytes: MAX_DOCUMENT_BYTES, targetImageBytes: TARGET_IMAGE_OPTIMIZED_BYTES, enforceTargetSize: false,
    imageProfile: { maxWidth: 1600, maxHeight: 1600, quality: 85, alphaQuality: 95 },
  },
  vendorSettlements: {
    key: "vendorSettlements", visibility: "private", folder: "vendor-settlements",
    allowedMimes: ["application/pdf"], maxDocumentBytes: MAX_DOCUMENT_BYTES,
  },
};

const getCategoryConfig = (categoryKey) => {
  const cfg = UPLOAD_CATEGORIES[categoryKey];
  if (!cfg) {
    throw new Error(`Unknown upload category: ${categoryKey}`);
  }
  return cfg;
};

module.exports = {
  MB,
  MAX_IMAGE_ORIGINAL_BYTES,
  TARGET_IMAGE_OPTIMIZED_BYTES,
  MAX_DOCUMENT_BYTES,
  MAX_VIDEO_BYTES,
  MAX_VIDEO_DURATION_SECONDS,
  MAX_EVENT_AGGREGATE_BYTES,
  STANDARD_IMAGE_MIMES,
  LOGO_IMAGE_MIMES,
  PDF_MIMES,
  COMMENT_DOC_MIMES,
  VIDEO_MIMES,
  UPLOAD_CATEGORIES,
  getCategoryConfig,
};
