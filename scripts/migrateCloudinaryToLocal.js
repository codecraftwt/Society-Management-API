"use strict";

require("dotenv").config();
const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");
const crypto = require("crypto");
const { Op } = require("sequelize");
const { saveBuffer } = require("../services/localStorageService");

const MIGRATION_TARGETS = [
  { modelName: "User", urlColumn: "profile_picture", publicIdColumn: "profile_picture_public_id", category: "profiles" },
  { modelName: "Society", urlColumn: "logo_url", publicIdColumn: "logo_public_id", category: "societyLogos" },
  { modelName: "UserDocuments", urlColumn: "aadhar_url", publicIdColumn: "aadhar_public_id", category: "kycDocuments" },
  { modelName: "UserDocuments", urlColumn: "pan_url", publicIdColumn: "pan_public_id", category: "kycDocuments" },
  { modelName: "RuleVersion", urlColumn: "file_url", publicIdColumn: null, category: "rules" },
  { modelName: "AmenityRuleAttachment", urlColumn: "file_url", publicIdColumn: null, category: "amenityRules" },
  { modelName: "Document", urlColumn: "file_url", publicIdColumn: null, category: "societyDocuments" },
  { modelName: "Complaint", urlColumn: "photo_url", publicIdColumn: "photo_public_id", category: "complaints" },
  { modelName: "ComplaintComment", urlColumn: "attachment_url", publicIdColumn: null, category: "commentAttachments" },
  { modelName: "EventMedia", urlColumn: "url", publicIdColumn: "public_id", category: "events" },
  { modelName: "Expense", urlColumn: "receipt_url", publicIdColumn: "receipt_public_id", category: "expenseReceipts" },
  { modelName: "GuardAttendance", urlColumn: "punch_in_selfie_url", publicIdColumn: "punch_in_selfie_public_id", category: "guardSelfies" },
  { modelName: "GuardAttendance", urlColumn: "punch_out_selfie_url", publicIdColumn: "punch_out_selfie_public_id", category: "guardSelfies" },
  { modelName: "Notice", urlColumn: "file_url", publicIdColumn: null, category: "notices" },
  { modelName: "CleaningStaff", urlColumn: "profile_picture", publicIdColumn: "profile_picture_public_id", category: "profiles" },
  { modelName: "Parcel", urlColumn: "image", publicIdColumn: null, category: "complaints" },
];

function downloadBuffer(url, redirectsLeft = 3) {
  return new Promise((resolve, reject) => {
    const cleanUrl = String(url || "").split("?")[0];
    const client = cleanUrl.startsWith("https:") ? https : http;
    const req = client.get(url, { timeout: 30000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirectsLeft > 0) {
        return resolve(downloadBuffer(res.headers.location, redirectsLeft - 1));
      }
      if (res.statusCode !== 200) {
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ buffer: Buffer.concat(chunks), contentType: res.headers["content-type"] || "" }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("Download timeout")));
    req.on("error", reject);
  });
}

function inferExtension(url, contentType = "") {
  const clean = String(url || "").split("?")[0];
  const ext = path.extname(clean).toLowerCase();
  if (ext && ext.length <= 6) return ext;
  if (contentType.includes("pdf")) return ".pdf";
  if (contentType.includes("png")) return ".png";
  if (contentType.includes("webp")) return ".webp";
  if (contentType.includes("mp4")) return ".mp4";
  return ".jpg";
}

async function runMigration({
  dryRun = false,
  batchSize = 50,
  manifestPath = path.join(__dirname, "migration_manifest.json"),
  failedPath = path.join(__dirname, "migration_failed.json"),
  fetcher = downloadBuffer,
} = {}) {
  const models = require("../models");
  const manifest = fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, "utf8"))
    : [];
  const failed = [];
  const checksumMap = new Map(manifest.map((m) => [m.sha256, { url: m.newUrl, storageKey: m.newPublicId }]));
  const migratedSet = new Set(manifest.map((m) => `${m.modelName}:${m.id}:${m.urlColumn}`));

  let scanned = 0;
  let migrated = 0;

  for (const target of MIGRATION_TARGETS) {
    const Model = models[target.modelName];
    if (!Model) continue;

    let offset = 0;
    while (true) {
      const rows = await Model.findAll({
        where: { [target.urlColumn]: { [Op.like]: "%res.cloudinary.com%" } },
        limit: batchSize,
        offset,
        order: [["id", "ASC"]],
      });

      if (!rows || rows.length === 0) break;

      for (const row of rows) {
        scanned += 1;
        const rowKey = `${target.modelName}:${row.id}:${target.urlColumn}`;
        if (migratedSet.has(rowKey)) continue;

        const oldUrl = row[target.urlColumn];
        const oldPublicId = target.publicIdColumn ? row[target.publicIdColumn] : null;

        if (dryRun) {
          migrated += 1;
          continue;
        }

        try {
          const { buffer, contentType } = await fetcher(oldUrl);
          const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");

          let stored = checksumMap.get(sha256);
          if (!stored) {
            const ext = inferExtension(oldUrl, contentType);
            const saved = await saveBuffer(buffer, target.category, ext);
            stored = { url: saved.url, storageKey: saved.storageKey };
            checksumMap.set(sha256, stored);
          }

          const updatePayload = { [target.urlColumn]: stored.url };
          if (target.publicIdColumn) {
            updatePayload[target.publicIdColumn] = stored.storageKey;
          }
          await row.update(updatePayload);

          manifest.push({
            modelName: target.modelName,
            id: row.id,
            urlColumn: target.urlColumn,
            publicIdColumn: target.publicIdColumn,
            oldUrl,
            oldPublicId,
            newUrl: stored.url,
            newPublicId: stored.storageKey,
            sha256,
          });
          migratedSet.add(rowKey);
          migrated += 1;
        } catch (err) {
          failed.push({
            modelName: target.modelName,
            id: row.id,
            urlColumn: target.urlColumn,
            oldUrl,
            error: err.message,
          });
        }
      }

      if (rows.length < batchSize) break;
      offset += dryRun ? batchSize : 0;
      if (failed.length > 0 && !dryRun) offset += batchSize;
    }
  }

  if (!dryRun) {
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    fs.writeFileSync(failedPath, JSON.stringify(failed, null, 2));
  }

  return { scanned, migrated, failedCount: failed.length, dryRun };
}

/**
 * Rollback DB URLs ONLY when current DB value still equals entry.newUrl (safe against post-migration edits).
 */
async function rollbackMigration({
  manifestPath = path.join(__dirname, "migration_manifest.json"),
  dryRun = false,
} = {}) {
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Manifest not found: ${manifestPath}`);
  }
  const models = require("../models");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  let restored = 0;
  let skippedChanged = 0;

  for (const entry of manifest) {
    const Model = models[entry.modelName];
    if (!Model) continue;

    const updatePayload = { [entry.urlColumn]: entry.oldUrl };
    if (entry.publicIdColumn) {
      updatePayload[entry.publicIdColumn] = entry.oldPublicId || null;
    }

    if (dryRun) {
      const count = await Model.count({ where: { id: entry.id, [entry.urlColumn]: entry.newUrl } });
      if (count > 0) restored += 1;
      else skippedChanged += 1;
      continue;
    }

    const [affected] = await Model.update(updatePayload, {
      where: { id: entry.id, [entry.urlColumn]: entry.newUrl },
    });
    if (affected > 0) restored += 1;
    else skippedChanged += 1;
  }

  return { total: manifest.length, restored, skippedChanged, dryRun };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const isRollback = args.includes("--rollback");
  const batchArg = args.find((a) => a.startsWith("--batch-size="));
  const batchSize = batchArg ? Math.max(1, parseInt(batchArg.split("=")[1], 10)) : 50;

  const runner = isRollback
    ? rollbackMigration({ dryRun })
    : runMigration({ dryRun, batchSize });

  runner
    .then((summary) => {
      console.log("[migrateCloudinaryToLocal] Summary:", JSON.stringify(summary));
      process.exit(0);
    })
    .catch((err) => {
      console.error("[migrateCloudinaryToLocal] Error:", err);
      process.exit(1);
    });
}

module.exports = {
  MIGRATION_TARGETS,
  runMigration,
  rollbackMigration,
};
