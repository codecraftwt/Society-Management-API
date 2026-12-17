"use strict";

const fs = require("fs");
const path = require("path");
const express = require("express");
const { Op } = require("sequelize");
const authMiddleware = require("../middlewares/authMiddleware");
const {
  sanitizeStorageSegment,
  resolveSafePath,
  verifyPrivateSignature,
} = require("../services/localStorageService");

const router = express.Router();

const EXT_MIME = {
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".zip": "application/zip",
  ".txt": "text/plain",
};

const PRIVATE_FOLDERS = new Set([
  "kyc-documents",
  "expense-receipts",
  "guard-selfies",
  "society-documents",
  "complaints",
  "comment-attachments",
  "vendor-documents",
  "vendor-agreements",
  "vendor-invoices",
  "vendor-settlements",
  "notices",
  "rules",
]);

function getEffectiveRoles(user) {
  const list = Array.isArray(user?.roles) ? user.roles : [user?.role].filter(Boolean);
  return new Set(list.map((r) => String(r).toUpperCase()));
}

async function resolveAuthContext(req, res, folder, filename) {
  const { uid, exp, sig } = req.query || {};

  // Primary path: JWT Authorization header
  if (req.headers.authorization && req.headers.authorization.startsWith("Bearer ")) {
    let passed = false;
    await authMiddleware(req, res, () => {
      passed = true;
    });
    return passed ? req.user : null;
  }

  // Fallback path: temporary signed bearer token (validated + still loads user for resource check)
  if (uid && exp && sig && verifyPrivateSignature(folder, filename, uid, exp, sig)) {
    const { User } = require("../models");
    const user = await User.findByPk(uid);
    if (!user || user.status !== "ACTIVE") {
      res.status(401).json({ message: "Unauthorized" });
      return null;
    }
    let roles = user.roles;
    if (typeof roles === "string") {
      try { roles = JSON.parse(roles); } catch { roles = []; }
    }
    return {
      ...user.toJSON(),
      roles: Array.isArray(roles) && roles.length > 0 ? roles : [user.role],
    };
  }

  res.status(401).json({ message: "Authentication required for private files" });
  return null;
}

async function isAuthorizedForPrivateFile(user, folder, storageKey) {
  const models = require("../models");
  const roles = getEffectiveRoles(user);
  if (roles.has("SUPER_ADMIN")) return true;

  const userSocId = user.society_id ? Number(user.society_id) : null;
  const likePattern = `%${storageKey}%`;

  if (folder === "kyc-documents") {
    const doc = await models.UserDocuments.findOne({
      where: {
        [Op.or]: [
          { aadhar_url: { [Op.like]: likePattern } },
          { aadhar_public_id: { [Op.like]: likePattern } },
          { pan_url: { [Op.like]: likePattern } },
          { pan_public_id: { [Op.like]: likePattern } },
        ],
      },
    });
    if (!doc) return false;
    if (Number(doc.user_id) === Number(user.id)) return true;

    if (roles.has("SOCIETY_ADMIN") || roles.has("COMMITTEE_MEMBER")) {
      if (!userSocId) return false;
      const membership = await models.UserSociety.findOne({
        where: { user_id: doc.user_id, society_id: userSocId },
      });
      return Boolean(membership);
    }
    return false;
  }

  if (folder === "expense-receipts") {
    const expense = await models.Expense.findOne({
      where: {
        [Op.or]: [
          { receipt_url: { [Op.like]: likePattern } },
          { receipt_public_id: { [Op.like]: likePattern } },
        ],
      },
    });
    if (!expense || !userSocId || Number(expense.society_id) !== userSocId) return false;
    return roles.has("SOCIETY_ADMIN") || roles.has("ACCOUNTANT") || roles.has("COMMITTEE_MEMBER");
  }

  if (folder === "guard-selfies") {
    const att = await models.GuardAttendance.findOne({
      where: {
        [Op.or]: [
          { punch_in_selfie_url: { [Op.like]: likePattern } },
          { punch_in_selfie_public_id: { [Op.like]: likePattern } },
          { punch_out_selfie_url: { [Op.like]: likePattern } },
          { punch_out_selfie_public_id: { [Op.like]: likePattern } },
        ],
      },
    });
    if (!att) return false;
    if (Number(att.guard_id) === Number(user.id)) return true;
    return Boolean(userSocId && Number(att.society_id) === userSocId && (roles.has("SOCIETY_ADMIN") || roles.has("COMMITTEE_MEMBER")));
  }

  if (folder === "society-documents") {
    const doc = await models.Document.findOne({ where: { file_url: { [Op.like]: likePattern } } });
    if (!doc || !userSocId) return false;
    return Number(doc.society_id) === userSocId;
  }

  if (folder === "notices") {
    const notice = await models.Notice.findOne({ where: { file_url: { [Op.like]: likePattern } } });
    if (!notice || !userSocId) return false;
    return Number(notice.society_id) === userSocId;
  }

  if (folder === "rules") {
    const version = await models.RuleVersion.findOne({
      where: { file_url: { [Op.like]: likePattern } },
      include: [{ model: models.Rule, as: "rule", attributes: ["id", "society_id"] }],
    });
    const ruleSocietyId = version?.rule?.society_id;
    if (!ruleSocietyId || !userSocId) return false;
    return Number(ruleSocietyId) === userSocId;
  }

  if (folder === "complaints") {
    const complaint = await models.Complaint.findOne({
      where: {
        [Op.or]: [
          { photo_url: { [Op.like]: likePattern } },
          { photo_public_id: { [Op.like]: likePattern } },
        ],
      },
    });
    if (!complaint || !userSocId || Number(complaint.society_id) !== userSocId) return false;
    if (roles.has("SOCIETY_ADMIN") || roles.has("COMMITTEE_MEMBER")) return true;
    return Number(complaint.resident_id) === Number(user.id);
  }

  if (folder === "comment-attachments") {
    const comment = await models.ComplaintComment.findOne({
      where: { attachment_url: { [Op.like]: likePattern } },
      include: [{ model: models.Complaint }],
    });
    const complaint = comment?.Complaint;
    if (!complaint || !userSocId || Number(complaint.society_id) !== userSocId) return false;
    if (roles.has("SOCIETY_ADMIN") || roles.has("COMMITTEE_MEMBER")) return true;
    return Number(complaint.resident_id) === Number(user.id) || Number(comment.user_id) === Number(user.id);
  }

  if (["vendor-documents", "vendor-agreements", "vendor-invoices", "vendor-settlements"].includes(folder)) {
    const models = require("../models");
    const Model = folder === "vendor-documents" ? models.VendorDocument
      : folder === "vendor-agreements" ? models.VendorAgreement
      : folder === "vendor-settlements" ? models.VendorSettlementDocument : models.VendorInvoice;
    const row = await Model.findOne({ where: { storage_key: { [Op.like]: likePattern } } });
    if (!row || !userSocId || Number(row.society_id) !== userSocId) return false;
    if (roles.has("SOCIETY_ADMIN") || roles.has("ACCOUNTANT") || roles.has("SUPER_ADMIN")) return true;
    return roles.has("COMMITTEE_MEMBER") && folder !== "vendor-documents";
  }

  return false;
}

router.get("/:categoryFolder/:filename", async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store, no-cache");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");

  const folder = sanitizeStorageSegment(req.params.categoryFolder);
  const filename = sanitizeStorageSegment(req.params.filename);
  if (!folder || !filename || !PRIVATE_FOLDERS.has(folder)) {
    return res.status(403).json({ message: "Forbidden" });
  }

  const user = await resolveAuthContext(req, res, folder, filename);
  if (!user) return;

  const storageKey = `private/${folder}/${filename}`;

  try {
    const allowed = await isAuthorizedForPrivateFile(user, folder, storageKey);
    if (!allowed) {
      return res.status(403).json({ message: "Access denied to private file" });
    }

    const absPath = resolveSafePath(storageKey);
    const stat = await fs.promises.stat(absPath).catch(() => null);
    if (!stat || !stat.isFile()) {
      return res.status(404).json({ message: "File not found" });
    }

    const ext = path.extname(filename).toLowerCase();
    const mime = EXT_MIME[ext] || "application/octet-stream";
    res.setHeader("Content-Type", mime);
    res.setHeader("Accept-Ranges", "bytes");

    const range = req.headers.range;
    if (range) {
      const match = range.match(/bytes=(\d+)-(\d*)/);
      if (match) {
        const start = parseInt(match[1], 10);
        const end = match[2] ? Math.min(parseInt(match[2], 10), stat.size - 1) : stat.size - 1;
        if (start <= end && start < stat.size) {
          res.status(206);
          res.setHeader("Content-Range", `bytes ${start}-${end}/${stat.size}`);
          res.setHeader("Content-Length", end - start + 1);
          return fs.createReadStream(absPath, { start, end }).pipe(res);
        }
      }
    }

    res.setHeader("Content-Length", stat.size);
    return fs.createReadStream(absPath).pipe(res);
  } catch (err) {
    console.error("[privateFileRoutes]", err);
    return res.status(500).json({ message: "Failed to stream private file" });
  }
});

module.exports = router;
module.exports.isAuthorizedForPrivateFile = isAuthorizedForPrivateFile;
