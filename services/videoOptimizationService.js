"use strict";

const fs = require("fs");
const crypto = require("crypto");
const { execFile, spawn } = require("child_process");
const { MAX_VIDEO_DURATION_SECONDS } = require("../config/uploadLimits");
const { createValidationError } = require("./fileValidationService");

const FFMPEG_BIN = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE_BIN = process.env.FFPROBE_PATH || "ffprobe";

/**
 * Run ffprobe on a local video file and return parsed JSON metadata.
 */
function probeVideo(filePath) {
  return new Promise((resolve, reject) => {
    execFile(
      FFPROBE_BIN,
      [
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        filePath,
      ],
      { timeout: 15000, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          return reject(err);
        }
        try {
          const parsed = JSON.parse(stdout || "{}");
          resolve(parsed);
        } catch (parseErr) {
          reject(parseErr);
        }
      }
    );
  });
}

function parseProbeSummary(probe) {
  const streams = Array.isArray(probe?.streams) ? probe.streams : [];
  const videoStream = streams.find((s) => s.codec_type === "video") || null;
  const audioStream = streams.find((s) => s.codec_type === "audio") || null;
  const duration = Number(probe?.format?.duration || videoStream?.duration || 0);
  const bitRate = Number(probe?.format?.bit_rate || videoStream?.bit_rate || 0);

  return {
    videoStream,
    audioStream,
    hasAudio: Boolean(audioStream),
    duration: Number.isFinite(duration) ? duration : 0,
    bitRate: Number.isFinite(bitRate) ? bitRate : 0,
    width: Number(videoStream?.width || 0),
    height: Number(videoStream?.height || 0),
    videoCodec: String(videoStream?.codec_name || "").toLowerCase(),
    pixFmt: String(videoStream?.pix_fmt || "").toLowerCase(),
    audioCodec: String(audioStream?.codec_name || "").toLowerCase(),
  };
}

/**
 * Validate that the uploaded video has a valid video stream and fits duration limit.
 */
async function validateVideoFile(filePath, maxDurationSeconds = MAX_VIDEO_DURATION_SECONDS) {
  let probe;
  try {
    probe = await probeVideo(filePath);
  } catch (err) {
    throw createValidationError(
      "Could not inspect video file. Ensure it is a valid video.",
      "INVALID_VIDEO"
    );
  }

  const summary = parseProbeSummary(probe);
  if (!summary.videoStream || summary.width <= 0 || summary.height <= 0 || summary.duration <= 0) {
    throw createValidationError("Uploaded file does not contain a valid video stream.", "INVALID_VIDEO");
  }

  if (summary.duration > maxDurationSeconds) {
    throw createValidationError(
      `Video duration (${Math.ceil(summary.duration)}s) exceeds maximum allowed ${maxDurationSeconds}s.`,
      "VIDEO_DURATION_EXCEEDED"
    );
  }

  return summary;
}

/**
 * Skip re-encoding if video is already H.264 yuv420p <= 1080p <= 3 Mbps with AAC (or silent).
 */
function isAlreadyOptimalVideo(summary) {
  if (!summary || !summary.videoStream) return false;
  const isH264 = summary.videoCodec === "h264" && summary.pixFmt === "yuv420p";
  const within1080p = summary.width <= 1920 && summary.height <= 1080;
  const reasonableBitrate = summary.bitRate > 0 && summary.bitRate <= 3_000_000;
  const audioOk = !summary.hasAudio || summary.audioCodec === "aac";
  return isH264 && within1080p && reasonableBitrate && audioOk;
}

/**
 * Transcode a video to MP4 (H.264 yuv420p + optional AAC, max 1080p, faststart).
 */
function transcodeVideo(inputPath, outputTmpPath, { hasAudio = true, onHeartbeat, timeoutMs = 180000 } = {}) {
  return new Promise((resolve, reject) => {
    const args = [
      "-y",
      "-i",
      inputPath,
      "-threads",
      "2",
      "-preset",
      "veryfast",
      "-crf",
      "23",
      "-maxrate",
      "3000k",
      "-bufsize",
      "6000k",
      "-vf",
      "scale='min(1920,iw)':'min(1080,ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2",
      "-pix_fmt",
      "yuv420p",
      "-c:v",
      "libx264",
      "-profile:v",
      "high",
      "-level",
      "4.1",
    ];

    if (hasAudio) {
      args.push("-c:a", "aac", "-b:a", "128k", "-ar", "48000");
    } else {
      args.push("-an");
    }

    args.push("-movflags", "+faststart", outputTmpPath);

    const child = spawn(FFMPEG_BIN, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderrTail = "";
    let timedOut = false;

    const heartbeatTimer = onHeartbeat
      ? setInterval(() => {
          Promise.resolve(onHeartbeat()).catch(() => {});
        }, 30000)
      : null;

    const killTimer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stderr.on("data", (chunk) => {
      stderrTail = (stderrTail + chunk.toString("utf8")).slice(-2000);
    });

    child.on("error", (err) => {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      clearTimeout(killTimer);
      reject(err);
    });

    child.on("close", (code) => {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      clearTimeout(killTimer);
      if (timedOut) {
        return reject(new Error("FFmpeg transcoding timed out"));
      }
      if (code !== 0) {
        return reject(new Error(`FFmpeg exited with code ${code}: ${stderrTail}`));
      }
      resolve();
    });
  });
}

async function computeFileChecksum(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (d) => hash.update(d));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

/**
 * Verify compressed output via ffprobe (stream integrity, duration tolerance, smaller size).
 */
async function verifyCompressedVideo(origSummary, origSize, outputPath) {
  const stat = await fs.promises.stat(outputPath);
  if (stat.size <= 0 || stat.size >= origSize) {
    return { valid: false, reason: "compressed_not_smaller", size: stat.size };
  }

  const outProbe = await probeVideo(outputPath);
  const outSummary = parseProbeSummary(outProbe);
  if (!outSummary.videoStream || outSummary.duration <= 0) {
    return { valid: false, reason: "invalid_output_streams", size: stat.size };
  }

  const tolerance = Math.max(0.5, origSummary.duration * 0.01);
  if (Math.abs(outSummary.duration - origSummary.duration) > tolerance) {
    return { valid: false, reason: "duration_mismatch", size: stat.size };
  }

  if (origSummary.hasAudio && !outSummary.hasAudio) {
    return { valid: false, reason: "missing_audio_stream", size: stat.size };
  }

  const checksum = await computeFileChecksum(outputPath);
  return { valid: true, size: stat.size, checksum, summary: outSummary };
}

/**
 * Extract a single poster frame from a video into a JPEG at outputPath.
 * Used to provide thumbnails for event video media.
 */
function extractPosterFrame(inputPath, outputPath, atSeconds = 0.5) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      FFMPEG_BIN,
      [
        "-y",
        "-ss",
        String(atSeconds),
        "-i",
        inputPath,
        "-frames:v",
        "1",
        "-vf",
        "scale='min(720,iw)':-2",
        "-q:v",
        "3",
        outputPath,
      ],
      { stdio: ["ignore", "ignore", "pipe"] }
    );

    let stderrTail = "";
    const killTimer = setTimeout(() => child.kill("SIGKILL"), 30000);

    child.stderr.on("data", (chunk) => {
      stderrTail = (stderrTail + chunk.toString("utf8")).slice(-1000);
    });

    child.on("error", (err) => {
      clearTimeout(killTimer);
      reject(err);
    });

    child.on("close", (code) => {
      clearTimeout(killTimer);
      if (code === 0) return resolve(outputPath);
      reject(new Error(`FFmpeg poster extraction failed (code ${code}): ${stderrTail}`));
    });
  });
}

module.exports = {
  probeVideo,
  parseProbeSummary,
  validateVideoFile,
  isAlreadyOptimalVideo,
  transcodeVideo,
  verifyCompressedVideo,
  computeFileChecksum,
  extractPosterFrame,
};
