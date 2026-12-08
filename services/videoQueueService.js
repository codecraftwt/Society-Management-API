"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Op } = require("sequelize");
const sequelize = require("../config/db");
const {
  probeVideo,
  parseProbeSummary,
  isAlreadyOptimalVideo,
  transcodeVideo,
  verifyCompressedVideo,
  computeFileChecksum,
  extractPosterFrame,
} = require("./videoOptimizationService");
const { buildPublicOrPrivateUrl } = require("./localStorageService");

const LEASE_SECONDS = 180;
const WORKER_ID = `pid-${process.pid}`;

let pollingTimer = null;
let isProcessing = false;

async function safeUnlink(filePath) {
  if (!filePath) return;
  await fs.promises.unlink(filePath).catch((err) => {
    if (err.code !== "ENOENT") console.warn("[videoQueue] unlink warning:", err.message);
  });
}

async function fileExists(filePath) {
  if (!filePath) return false;
  try {
    const s = await fs.promises.stat(filePath);
    return s.isFile();
  } catch {
    return false;
  }
}

/**
 * Enqueue a newly saved video for background FFmpeg optimization.
 */
async function enqueueVideoJob({ eventMediaId, originalPath, transaction = null }) {
  const { VideoCompressionJob } = require("../models");
  const job = await VideoCompressionJob.create(
    {
      event_media_id: eventMediaId,
      status: "PENDING",
      original_path: originalPath,
    },
    transaction ? { transaction } : {}
  );
  setImmediate(() => tickQueue().catch(() => {}));
  return job;
}

/**
 * Atomically claim the next PENDING job using FOR UPDATE SKIP LOCKED (with MySQL 5.7 fallback).
 */
async function claimNextJob() {
  const { VideoCompressionJob } = require("../models");
  const t = await sequelize.transaction();
  try {
    let rows;
    try {
      [rows] = await sequelize.query(
        `SELECT id FROM video_compression_jobs
         WHERE status = 'PENDING' AND attempts < max_attempts
         ORDER BY id ASC LIMIT 1 FOR UPDATE SKIP LOCKED`,
        { transaction: t }
      );
    } catch {
      [rows] = await sequelize.query(
        `SELECT id FROM video_compression_jobs
         WHERE status = 'PENDING' AND attempts < max_attempts
         ORDER BY id ASC LIMIT 1 FOR UPDATE`,
        { transaction: t }
      );
    }

    if (!rows || rows.length === 0) {
      await t.rollback();
      return null;
    }

    const job = await VideoCompressionJob.findByPk(rows[0].id, { transaction: t });
    if (!job || job.status !== "PENDING") {
      await t.rollback();
      return null;
    }

    const now = new Date();
    const leaseExpires = new Date(now.getTime() + LEASE_SECONDS * 1000);

    await job.update(
      {
        status: "PROCESSING",
        attempts: job.attempts + 1,
        worker_id: WORKER_ID,
        heartbeat_at: now,
        lease_expires_at: leaseExpires,
      },
      { transaction: t }
    );

    await t.commit();
    return job;
  } catch (err) {
    await t.rollback();
    throw err;
  }
}

async function renewLease(jobId) {
  const { VideoCompressionJob } = require("../models");
  const now = new Date();
  await VideoCompressionJob.update(
    {
      heartbeat_at: now,
      lease_expires_at: new Date(now.getTime() + LEASE_SECONDS * 1000),
    },
    { where: { id: jobId, status: "PROCESSING", worker_id: WORKER_ID } }
  );
}

/**
 * Generate and persist a poster thumbnail for an event video media record.
 * Failures are logged but never fail the compression job.
 */
async function generatePosterForMedia(eventMediaId, videoAbsPath) {
  const { EventMedia } = require("../models");
  try {
    if (!(await fileExists(videoAbsPath))) return;
    const posterFilename = `${crypto.randomUUID()}.jpg`;
    const posterAbsPath = path.join(path.dirname(videoAbsPath), posterFilename);
    await extractPosterFrame(videoAbsPath, posterAbsPath);
    if (!(await fileExists(posterAbsPath))) return;
    const thumbUrl = buildPublicOrPrivateUrl("public", "events", posterFilename);
    await EventMedia.update({ thumb_url: thumbUrl }, { where: { id: eventMediaId } });
  } catch (err) {
    console.warn(`[videoQueue] Poster generation failed for media ${eventMediaId}:`, err.message);
  }
}

/**
 * Step 5 & Step 6: Transactionally update EventMedia, mark job COMPLETED, then unlink original.
 */
async function finalizeReplacement(job, finalAbsPath, finalSize) {
  const { EventMedia, VideoCompressionJob } = require("../models");
  const finalFilename = path.basename(finalAbsPath);
  const newUrl = buildPublicOrPrivateUrl("public", "events", finalFilename);
  const newPublicId = `public/events/${finalFilename}`;

  const t = await sequelize.transaction();
  try {
    await EventMedia.update(
      { url: newUrl, public_id: newPublicId, size_bytes: finalSize },
      { where: { id: job.event_media_id }, transaction: t }
    );
    await VideoCompressionJob.update(
      {
        status: "COMPLETED",
        output_final_path: finalAbsPath,
        output_tmp_path: null,
        lease_expires_at: null,
      },
      { where: { id: job.id }, transaction: t }
    );
    await t.commit();
  } catch (err) {
    await t.rollback();
    throw err;
  }

  // Step 6: Delete original ONLY after DB commit succeeded
  if (job.original_path && job.original_path !== finalAbsPath) {
    await safeUnlink(job.original_path);
  }
}

/**
 * Job-aware crash recovery for expired PROCESSING leases on boot.
 */
async function recoverStaleJobs() {
  const { VideoCompressionJob, EventMedia } = require("../models");
  const now = new Date();
  const staleJobs = await VideoCompressionJob.findAll({
    where: {
      status: "PROCESSING",
      lease_expires_at: { [Op.lt]: now },
    },
  });

  for (const job of staleJobs) {
    try {
      // Check if Step 4 already produced a verified final file before a crash prior to Step 5
      if (job.output_final_path && job.output_checksum && (await fileExists(job.output_final_path))) {
        const actualChecksum = await computeFileChecksum(job.output_final_path);
        const media = await EventMedia.findByPk(job.event_media_id);
        if (actualChecksum === job.output_checksum && media) {
          const stat = await fs.promises.stat(job.output_final_path);
          await finalizeReplacement(job, job.output_final_path, stat.size);
          continue;
        }
      }

      // Otherwise discard incomplete temp output and retry or fail
      await safeUnlink(job.output_tmp_path);
      const nextStatus = job.attempts < job.max_attempts ? "PENDING" : "FAILED";
      await job.update({
        status: nextStatus,
        output_tmp_path: null,
        lease_expires_at: null,
        worker_id: null,
        last_error: "Recovered after expired worker lease",
      });
    } catch (err) {
      console.error(`[videoQueue] Recovery failed for job ${job.id}:`, err.message);
    }
  }
}

async function processJob(job) {
  const { VideoCompressionJob } = require("../models");
  const origPath = job.original_path;

  if (!(await fileExists(origPath))) {
    await job.update({ status: "FAILED", lease_expires_at: null, last_error: "Original file missing" });
    return;
  }

  const origStat = await fs.promises.stat(origPath);
  const origProbe = await probeVideo(origPath);
  const origSummary = parseProbeSummary(origProbe);

  if (isAlreadyOptimalVideo(origSummary)) {
    await job.update({ status: "SKIPPED", lease_expires_at: null, last_error: null });
    await generatePosterForMedia(job.event_media_id, origPath);
    return;
  }

  const dir = path.dirname(origPath);
  const finalFilename = `${crypto.randomUUID()}.mp4`;
  const tmpPath = path.join(dir, `${finalFilename}.tmp.mp4`);
  const finalPath = path.join(dir, finalFilename);

  await job.update({ output_tmp_path: tmpPath });

  await transcodeVideo(origPath, tmpPath, {
    hasAudio: origSummary.hasAudio,
    onHeartbeat: () => renewLease(job.id),
  });

  const verification = await verifyCompressedVideo(origSummary, origStat.size, tmpPath);
  if (!verification.valid) {
    await safeUnlink(tmpPath);
    await job.update({
      status: "SKIPPED",
      output_tmp_path: null,
      lease_expires_at: null,
      last_error: `Skipped compression: ${verification.reason}`,
    });
    return;
  }

  // Record checksum & final path before rename + DB commit for crash recovery
  await job.update({ output_checksum: verification.checksum, output_final_path: finalPath });

  // Step 4: Atomic move to final path
  await fs.promises.rename(tmpPath, finalPath);

  // Step 5 & 6: Update DB & unlink original
  await finalizeReplacement(job, finalPath, verification.size);
  await generatePosterForMedia(job.event_media_id, finalPath);
}

async function tickQueue() {
  if (isProcessing) return;
  isProcessing = true;
  try {
    while (true) {
      const job = await claimNextJob();
      if (!job) break;
      try {
        await processJob(job);
      } catch (err) {
        await safeUnlink(job.output_tmp_path);
        const exhausted = job.attempts >= job.max_attempts;
        await job.update({
          status: exhausted ? "FAILED" : "PENDING",
          output_tmp_path: null,
          lease_expires_at: null,
          worker_id: null,
          last_error: err.message,
        });
      }
    }
  } finally {
    isProcessing = false;
  }
}

function startVideoWorker(intervalMs = 15000) {
  if (pollingTimer) return;
  recoverStaleJobs()
    .then(() => tickQueue())
    .catch((err) => console.error("[videoQueue] Startup error:", err.message));
  pollingTimer = setInterval(() => {
    recoverStaleJobs()
      .then(() => tickQueue())
      .catch(() => {});
  }, intervalMs);
  if (pollingTimer.unref) pollingTimer.unref();
}

function stopVideoWorker() {
  if (pollingTimer) {
    clearInterval(pollingTimer);
    pollingTimer = null;
  }
}

module.exports = {
  enqueueVideoJob,
  claimNextJob,
  recoverStaleJobs,
  processJob,
  tickQueue,
  startVideoWorker,
  stopVideoWorker,
};
