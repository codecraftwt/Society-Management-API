"use strict";

const { Op } = require("sequelize");
const { extractLocalStorageKey } = require("../services/localStorageService");

const REFERENCE_TARGETS = [
  { modelName: "User", columns: ["profile_picture", "profile_picture_public_id"] },
  { modelName: "Society", columns: ["logo_url", "logo_public_id"] },
  { modelName: "UserDocuments", columns: ["aadhar_url", "aadhar_public_id", "pan_url", "pan_public_id"] },
  { modelName: "RuleVersion", columns: ["file_url"] },
  { modelName: "AmenityRuleAttachment", columns: ["file_url"] },
  { modelName: "Document", columns: ["file_url"] },
  { modelName: "Complaint", columns: ["photo_url", "photo_public_id"] },
  { modelName: "ComplaintComment", columns: ["attachment_url"] },
  { modelName: "EventMedia", columns: ["url", "public_id", "thumb_url"] },
  { modelName: "Expense", columns: ["receipt_url", "receipt_public_id"] },
  {
    modelName: "GuardAttendance",
    columns: [
      "punch_in_selfie_url",
      "punch_in_selfie_public_id",
      "punch_out_selfie_url",
      "punch_out_selfie_public_id",
    ],
  },
  { modelName: "Notice", columns: ["file_url"] },
  { modelName: "CleaningStaff", columns: ["profile_picture", "profile_picture_public_id"] },
  { modelName: "Parcel", columns: ["image"] },
];

/**
 * Count how many DB records reference a given local file key or URL.
 * Optionally exclude a specific { modelName, id } (e.g. the row currently being updated/deleted).
 */
async function countFileReferences(urlOrKey, exclude = null) {
  const storageKey = extractLocalStorageKey(urlOrKey);
  if (!storageKey) return 0;

  // Lazy-require models to avoid circular initialization issues
  const models = require("../models");
  let totalRefs = 0;

  for (const target of REFERENCE_TARGETS) {
    const Model = models[target.modelName];
    if (!Model) continue;

    const orClauses = target.columns.map((col) => ({
      [col]: { [Op.like]: `%${storageKey}%` },
    }));

    const where = { [Op.or]: orClauses };
    if (exclude && exclude.modelName === target.modelName && exclude.id != null) {
      where.id = { [Op.ne]: exclude.id };
    }

    const count = await Model.count({ where });
    totalRefs += count;
    if (totalRefs > 0) return totalRefs;
  }

  return totalRefs;
}

/**
 * Safely unlink a local file ONLY when zero other DB records reference it.
 */
async function safeRemoveIfUnreferenced(urlOrKey, exclude = null) {
  const { removeLocalFile } = require("../services/localStorageService");
  const refs = await countFileReferences(urlOrKey, exclude);
  if (refs > 0) {
    return { deleted: false, reason: "referenced_by_other_records", refs };
  }
  const deleted = await removeLocalFile(urlOrKey);
  return { deleted, reason: deleted ? "unlinked" : "not_found_or_external", refs: 0 };
}

module.exports = {
  countFileReferences,
  safeRemoveIfUnreferenced,
};
