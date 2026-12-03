const { Op } = require("sequelize");
const {
  GuardAttendance,
  GuardShift,
  GuardShiftPlace,
  Society,
  User,
} = require("../models");
const { getCurrentISTDate, getCurrentISTDateTime } = require("../utils/istTime");
const { getShiftTimings } = require("../utils/shiftTiming");
const {
  addDays,
  getShiftOccurrenceAt,
} = require("../utils/guardShiftOccurrence");
const {
  isGuardAttendanceAutomationEnabled,
  getGuardAttendanceAutomationConfig,
} = require("../utils/guardAttendanceAutomation");
const cloudinary = require("../config/cloudinary");
const { buildProfilePictureUrl } = require("../utils/profilePicture");
const { extractLocalStorageKey } = require("../services/localStorageService");
const { safeRemoveIfUnreferenced } = require("../utils/storageRefGuard");

/* �����������������������������������������������������������������
   HELPERS
   ����������������������������������������������������������������� */

const MAX_GPS_ACCURACY_METERS = Number(process.env.MAX_GPS_ACCURACY_METERS || 50);

/**
 * Haversine distance in metres between two lat/lng pairs.
 * Server is the sole authority for geofence verification.
 */
const haversineMetres = (lat1, lng1, lat2, lng2) => {
  const R = 6371000; // Earth radius in metres
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const destroySelfieByKey = (publicId) => {
  if (!publicId) return;
  if (extractLocalStorageKey(publicId)) {
    safeRemoveIfUnreferenced(publicId).catch(() => {});
    return;
  }
  cloudinary.uploader.destroy(publicId, { resource_type: "image" }).catch(() => {});
};

/** Wrap an async fn into a clean 500 handler. */
const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    console.error("[guardAttendance]", err);
    if (req.file?.filename) {
      destroySelfieByKey(req.file.filename);
    }
    res.status(500).json({ message: err.message || "Guard attendance request failed" });
  }
};

/** Build local private or legacy Cloudinary delivery URL from public_id. */
const buildSelfieUrl = (publicId) => {
  if (!publicId) return null;
  const localKey = extractLocalStorageKey(publicId);
  if (localKey) {
    return localKey.startsWith("private/")
      ? `/api/files/private/${localKey.slice("private/".length)}`
      : `/uploads/${localKey}`;
  }
  const cloudName = process.env.CLOUD_NAME || cloudinary.config().cloud_name || "";
  if (!cloudName) return null;
  return `https://res.cloudinary.com/${cloudName}/image/upload/f_auto,q_auto,w_400,h_400,c_fill/${publicId}`;
};

const removeUploadedFile = (file) => {
  if (file?.filename) {
    destroySelfieByKey(file.filename);
  }
};

const getShiftContext = async (guardId, societyId, timings, at = new Date()) => {
  const today = getCurrentISTDate();
  const shifts = await GuardShift.findAll({
    where: {
      guard_id: guardId,
      society_id: societyId,
      start_date: { [Op.lte]: today },
      end_date: { [Op.gte]: addDays(today, -1) },
    },
    order: [["updatedAt", "DESC"]],
  });

  const occurrences = shifts
    .map((shift) => ({
      shift,
      occurrence: getShiftOccurrenceAt(shift, timings, at),
    }))
    .filter((entry) => entry.occurrence);

  return { shifts, occurrences };
};

/* ─────────────────────────────────────────────────────────────────
   SERVER-AUTHORITATIVE PUNCH-IN
   ───────────────────────────────────────────────────────────────── */

/**
 * POST /api/guard-attendance/punch-in
 *
 * Validates (in order):
 *  1. Guard is authenticated (handled by auth middleware)
 *  2. Guard is ACTIVE (status = ACTIVE)
 *  3. Guard has exactly one valid active shift covering today
 *  4. Society location is configured (lat/lng not null)
 *  5. Guard's GPS coordinates are present and valid numbers
 *  6. Guard is within the configured radius
 *  7. A selfie file is present
 *  8. Selfie is within allowed MIME + size (handled by multer middleware)
 *  9. No attendance already exists for the same guard+shift+date
 * 10. Create the row
 *
 * Body (multipart/form-data):
 *   selfie  — image file (required)
 *   lat     — float string
 *   lng     — float string
 */
const punchIn = handle(async (req, res) => {
  const guardId = req.user.id;
  let societyId = req.user.society_id;

  // ── 1. Guard status & society resolution ──
  const guard = await User.findByPk(guardId, { attributes: ["id", "society_id", "status", "role"] });
  if (!societyId && guard?.society_id) {
    societyId = guard.society_id;
  }

  if (!societyId) {
    if (req.file?.filename) {
      cloudinary.uploader.destroy(req.file.filename, { resource_type: "image" }).catch(() => {});
    }
    return res.status(403).json({ message: "You are not assigned to any society." });
  }

  if (!guard || guard.status !== "ACTIVE") {
    if (req.file?.filename) {
      cloudinary.uploader.destroy(req.file.filename, { resource_type: "image" }).catch(() => {});
    }
    return res.status(403).json({
      message: "Your account is not active. Please contact the society admin.",
      code: "GUARD_NOT_ACTIVE",
    });
  }

  // ── 2. Exactly one active shift occurrence ──
  const today = getCurrentISTDate();
  const timings = await getShiftTimings(societyId);
  const now = new Date();
  const { shifts: todayShifts, occurrences } = await getShiftContext(
    guardId,
    societyId,
    timings,
    now
  );

  if (todayShifts.length === 0) {
    removeUploadedFile(req.file);
    return res.status(403).json({
      message: "No shift is assigned to you for today.",
      code: "NO_SHIFT_TODAY",
    });
  }

  if (occurrences.length > 1) {
    removeUploadedFile(req.file);
    return res.status(409).json({
      message: "You have more than one active shift occurrence. Please contact admin to fix overlapping shifts.",
      code: "MULTIPLE_SHIFTS",
    });
  }

  // ── 3. Verify shift window is currently active ──
  if (occurrences.length === 0) {
    removeUploadedFile(req.file);
    const displayShift =
      todayShifts.find(
        (shift) =>
          String(shift.start_date) <= today && String(shift.end_date) >= today
      ) || todayShifts[0];
    const t = timings[displayShift.shift_type] || {};
    return res.status(403).json({
      message: `You are outside your shift window (${t.start || "?"} – ${t.end || "?"}).`,
      code: "OUTSIDE_SHIFT_WINDOW",
    });
  }

  const { shift: myShift, occurrence } = occurrences[0];

  // ── 4. Society geofence check ──
  const society = await Society.findByPk(societyId, {
    attributes: ["latitude", "longitude", "location_radius"],
  });

  const hasGeofence = Boolean(society && society.latitude != null && society.longitude != null);
  const lat = req.body?.lat != null ? parseFloat(req.body.lat) : null;
  const lng = req.body?.lng != null ? parseFloat(req.body.lng) : null;
  const accuracy = req.body?.accuracy != null ? parseFloat(req.body.accuracy) : null;

  let distanceMetres = null;
  let radiusMetres = null;
  let effectiveRadius = null;

  if (hasGeofence) {
    // ── 5. Guard GPS coordinates must be present and valid ──
    if (lat == null || lng == null || isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      if (req.file?.filename) {
        cloudinary.uploader.destroy(req.file.filename, { resource_type: "image" }).catch(() => {});
      }
      return res.status(400).json({
        message: "Valid GPS coordinates (lat, lng) are required.",
        code: "INVALID_GPS",
      });
    }

    // ── 6. Geofence check — server is authoritative ──
    distanceMetres = haversineMetres(
      parseFloat(society.latitude),
      parseFloat(society.longitude),
      lat,
      lng
    );
    radiusMetres = parseFloat(society.location_radius) || 50;

    const accuracyBuffer = Math.min(
      Math.max(accuracy != null && !isNaN(accuracy) ? accuracy * 0.75 : 15, 15),
      100
    );
    effectiveRadius = radiusMetres + accuracyBuffer;

    if (distanceMetres > effectiveRadius) {
      if (req.file?.filename) {
        cloudinary.uploader.destroy(req.file.filename, { resource_type: "image" }).catch(() => {});
      }
      return res.status(403).json({
        message: `You are outside the society location (${Math.round(distanceMetres)}m away, allowed within ${Math.round(radiusMetres)}m). Please move closer to the society gate and try again.`,
        code: "OUTSIDE_GEOFENCE",
        distance_metres: Math.round(distanceMetres),
        allowed_radius: Math.round(radiusMetres),
        effective_radius: Math.round(effectiveRadius),
      });
    }
  }

  // ── 7. Selfie must be present (MIME + size already validated by multer) ──
  if (!req.file) {
    return res.status(400).json({ message: "A selfie photo is required to punch in.", code: "SELFIE_REQUIRED" });
  }

  const selfiePublicId = req.file.filename;
  const selfieUrl = buildSelfieUrl(selfiePublicId);

  // ── 8. No existing attendance for same guard + shift + occurrence ──
  const existing = await GuardAttendance.findOne({
    where: {
      guard_id: guardId,
      shift_id: myShift.id,
      attendance_date: occurrence.occurrence_date,
    },
  });

  if (existing) {
    destroySelfieByKey(selfiePublicId);
    return res.status(409).json({
      message: "You have already punched in for this shift occurrence.",
      code: "ALREADY_PUNCHED_IN",
      attendance: existing,
    });
  }

  // ── 9. Create the attendance row with server timestamp ──
  const attendance = await GuardAttendance.create({
    guard_id: guardId,
    shift_id: myShift.id,
    society_id: societyId,
    attendance_date: occurrence.occurrence_date,
    punch_in: now,
    punch_in_lat: lat != null && !isNaN(lat) ? lat : null,
    punch_in_lng: lng != null && !isNaN(lng) ? lng : null,
    punch_in_accuracy: accuracy != null && !isNaN(accuracy) ? accuracy : null,
    punch_in_distance: distanceMetres != null ? Math.round(distanceMetres * 100) / 100 : null,
    punch_in_radius: radiusMetres != null ? radiusMetres : null,
    punch_in_selfie_public_id: selfiePublicId,
    punch_in_selfie_url: selfieUrl,
    punch_out_source: null,
    ...(isGuardAttendanceAutomationEnabled()
      ? { scheduled_end_at: occurrence.end }
      : {}),
    status: "PUNCHED_IN",
  });

  return res.status(201).json({
    success: true,
    message: "Punch-in recorded successfully.",
    attendance: attendance.toJSON(),
    server_now: getCurrentISTDateTime(),
    timezone: "Asia/Kolkata",
  });
});

/* ─────────────────────────────────────────────────────────────────
   SERVER-AUTHORITATIVE PUNCH-OUT (NO PHOTO REQUIRED)
   ───────────────────────────────────────────────────────────────── */

/**
 * POST /api/guard-attendance/punch-out
 *
 * Validates:
 *  1. Guard has an existing PUNCHED_IN record for today
 *  2. Guard GPS coordinates present & inside geofence
 *  3. Computes worked_minutes = (punchOutTime - punchInTime)
 *  4. Updates row to PUNCHED_OUT
 */
const punchOut = handle(async (req, res) => {
  const guardId = req.user.id;
  let societyId = req.user.society_id;

  const guard = await User.findByPk(guardId, { attributes: ["id", "society_id", "status", "role"] });
  if (!societyId && guard?.society_id) {
    societyId = guard.society_id;
  }

  if (!societyId) {
    return res.status(403).json({ message: "You are not assigned to any society." });
  }

  // ── 1. Must have an existing open PUNCHED_IN record ──
  const attendance = await GuardAttendance.findOne({
    where: {
      guard_id: guardId,
      society_id: societyId,
      status: "PUNCHED_IN",
      punch_out: { [Op.is]: null },
    },
    order: [["punch_in", "DESC"]],
  });

  if (!attendance) {
    return res.status(404).json({
      message: "No active punch-in found. Please punch in first.",
      code: "NO_ACTIVE_PUNCH_IN",
    });
  }

  // ── 2. Society geofence check ──
  const society = await Society.findByPk(societyId, {
    attributes: ["latitude", "longitude", "location_radius"],
  });

  const hasGeofence = Boolean(society && society.latitude != null && society.longitude != null);
  const lat = req.body?.lat != null ? parseFloat(req.body.lat) : null;
  const lng = req.body?.lng != null ? parseFloat(req.body.lng) : null;
  const accuracy = req.body?.accuracy != null ? parseFloat(req.body.accuracy) : null;

  let distanceMetres = null;
  let radiusMetres = null;
  let effectiveRadius = null;

  if (hasGeofence) {
    // ── 3. GPS coordinates ──
    if (lat == null || lng == null || isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return res.status(400).json({ message: "Valid GPS coordinates (lat, lng) are required.", code: "INVALID_GPS" });
    }

    // ── 4. Geofence check ──
    distanceMetres = haversineMetres(
      parseFloat(society.latitude),
      parseFloat(society.longitude),
      lat,
      lng
    );
    radiusMetres = parseFloat(society.location_radius) || 50;
    const accuracyBuffer = Math.min(
      Math.max(accuracy != null && !isNaN(accuracy) ? accuracy * 0.75 : 15, 15),
      100
    );
    effectiveRadius = radiusMetres + accuracyBuffer;

    if (distanceMetres > effectiveRadius) {
      return res.status(403).json({
        message: `You are outside the society location (${Math.round(distanceMetres)}m away, allowed within ${Math.round(radiusMetres)}m). Please move closer to the society gate and try again.`,
        code: "OUTSIDE_GEOFENCE",
        distance_metres: Math.round(distanceMetres),
        allowed_radius: Math.round(radiusMetres),
        effective_radius: Math.round(effectiveRadius),
      });
    }
  }

  // Optional selfie if provided, but NOT required
  const selfiePublicId = req.file?.filename || null;
  const selfieUrl = selfiePublicId ? buildSelfieUrl(selfiePublicId) : null;

  // ── 5. Compute worked_minutes ──
  const punchOutTime = new Date();
  // Manual punch-out remains valid during the post-shift response window.
  // Once the automation deadline passes, only the system may close it.
  const punchOutDeadline = attendance.auto_punch_out_due_at || attendance.scheduled_end_at;
  if (punchOutDeadline && punchOutTime >= new Date(punchOutDeadline)) {
    return res.status(403).json({
      message: "The response window has ended and attendance is being closed automatically. Please refresh.",
      code: "SHIFT_ENDED_AUTO_PUNCH_OUT",
    });
  }
  const punchInTime = new Date(attendance.punch_in);
  const workedMinutes = Math.max(0, Math.round((punchOutTime - punchInTime) / 60000));

  // ── 6. Conditionally update the row ──
  const [affected] = await GuardAttendance.update(
    {
      punch_out: punchOutTime,
      punch_out_lat: lat != null && !isNaN(lat) ? lat : null,
      punch_out_lng: lng != null && !isNaN(lng) ? lng : null,
      punch_out_accuracy: accuracy != null && !isNaN(accuracy) ? accuracy : null,
      punch_out_distance: distanceMetres != null ? Math.round(distanceMetres * 100) / 100 : null,
      ...(selfiePublicId
        ? { punch_out_selfie_public_id: selfiePublicId, punch_out_selfie_url: selfieUrl }
        : {}),
      worked_minutes: workedMinutes,
      punch_out_source: "GUARD",
      status: "PUNCHED_OUT",
    },
    {
      where: {
        id: attendance.id,
        guard_id: guardId,
        society_id: societyId,
        status: "PUNCHED_IN",
        punch_out: { [Op.is]: null },
      },
    }
  );

  if (!affected) {
    if (selfiePublicId) {
      destroySelfieByKey(selfiePublicId);
    }
    return res.status(409).json({
      message: "This attendance record was already closed. Please refresh.",
      code: "ATTENDANCE_ALREADY_CLOSED",
    });
  }

  await attendance.reload();

  return res.status(200).json({
    success: true,
    message: "Punch-out recorded successfully.",
    attendance: attendance.toJSON(),
    worked_minutes: workedMinutes,
    server_now: getCurrentISTDateTime(),
    timezone: "Asia/Kolkata",
  });
});

/* ─────────────────────────────────────────────────────────────────
   ACKNOWLEDGE SHIFT END (ONE 10-MINUTE HOLD)
   ───────────────────────────────────────────────────────────────── */

const acknowledgeShiftEnd = handle(async (req, res) => {
  const guardId = req.user.id;
  let societyId = req.user.society_id;
  const { id } = req.params;
  const { holdMinutes } = getGuardAttendanceAutomationConfig();

  if (!societyId) {
    const guard = await User.findByPk(guardId, { attributes: ["society_id"] });
    societyId = guard?.society_id ?? null;
  }

  if (!societyId) {
    return res.status(403).json({ message: "You are not assigned to any society." });
  }

  const now = new Date();
  const newDueAt = new Date(now.getTime() + holdMinutes * 60 * 1000);

  const [affected] = await GuardAttendance.update(
    {
      acknowledged_at: now,
      auto_punch_out_due_at: newDueAt,
    },
    {
      where: {
        id,
        guard_id: guardId,
        society_id: societyId,
        status: "PUNCHED_IN",
        punch_out: { [Op.is]: null },
        shift_end_notified_at: { [Op.ne]: null },
        acknowledged_at: { [Op.is]: null },
        auto_punch_out_due_at: { [Op.gt]: now },
      },
    }
  );

  if (!affected) {
    const attendance = await GuardAttendance.findOne({
      where: { id, guard_id: guardId, society_id: societyId },
    });

    if (!attendance) {
      return res.status(404).json({ message: "Attendance record not found.", code: "NOT_FOUND" });
    }
    if (attendance.status === "PUNCHED_OUT" || attendance.punch_out) {
      return res.status(409).json({
        message: "This attendance record is already closed.",
        code: "ATTENDANCE_ALREADY_CLOSED",
      });
    }
    if (attendance.acknowledged_at) {
      return res.status(409).json({
        message: "You have already used the hold for this shift.",
        code: "ALREADY_ACKNOWLEDGED",
      });
    }
    if (!attendance.shift_end_notified_at || !attendance.auto_punch_out_due_at) {
      return res.status(409).json({
        message: "The shift-end notification has not been sent yet.",
        code: "NOT_NOTIFIED",
      });
    }
    return res.status(409).json({
      message: "The response window has already passed.",
      code: "DEADLINE_PASSED",
    });
  }

  const attendance = await GuardAttendance.findByPk(id);
  return res.status(200).json({
    success: true,
    message: "Hold confirmed. You have 10 more minutes to punch out.",
    attendance: attendance.toJSON(),
    server_now: getCurrentISTDateTime(),
    timezone: "Asia/Kolkata",
  });
});

/* ─────────────────────────────────────────────────────────────────
   GET TODAY'S RECORD (Guard self-view)
   ───────────────────────────────────────────────────────────────── */

const getTodayAttendance = handle(async (req, res) => {
  const guardId = req.user.id;
  const societyId = req.user.society_id;
  const today = getCurrentISTDate();

  const [records, society] = await Promise.all([
    GuardAttendance.findAll({
      where: {
        guard_id: guardId,
        society_id: societyId,
        attendance_date: { [Op.in]: [addDays(today, -1), today] },
      },
      include: [
        {
          model: GuardShift,
          as: "shift",
          attributes: ["shift_type", "start_date", "end_date", "shift_place_id"],
          include: [{ model: GuardShiftPlace, as: "shiftPlace", attributes: ["id", "name"] }],
        },
      ],
      order: [["punch_in", "DESC"]],
    }),
    societyId
      ? Society.findByPk(societyId, { attributes: ["latitude", "longitude", "location_radius"] })
      : null,
  ]);

  const attendance =
    records.find((record) => record.status === "PUNCHED_IN" && !record.punch_out) ||
    records.find((record) => String(record.attendance_date) === today) ||
    null;

  return res.status(200).json({
    success: true,
    today: today,
    attendance: attendance || null,
    geofence: society
      ? {
          latitude: society.latitude ? parseFloat(society.latitude) : null,
          longitude: society.longitude ? parseFloat(society.longitude) : null,
          radius: society.location_radius ? parseFloat(society.location_radius) : 50,
          is_set: Boolean(society.latitude != null && society.longitude != null),
        }
      : null,
    server_now: getCurrentISTDateTime(),
    timezone: "Asia/Kolkata",
  });
});

/* ─────────────────────────────────────────────────────────────────
   ADMIN & SUPER ADMIN — LIST ATTENDANCE (with filters)
   ───────────────────────────────────────────────────────────────── */

const listAttendance = handle(async (req, res) => {
  let societyId = req.user.society_id;
  if (req.user.role === "SUPER_ADMIN") {
    const raw = req.query.society_id || req.headers["x-society-id"];
    societyId = raw && raw !== "ALL" ? parseInt(raw, 10) : null;
  }

  if (!societyId && req.user.role !== "SUPER_ADMIN") {
    return res.status(403).json({ message: "You are not assigned to any society." });
  }

  const { date, guard_id, status, page = 1, limit = 50 } = req.query;
  const where = {};
  if (societyId) where.society_id = societyId;

  if (req.user.role === "GUARD") {
    // Guards can only view their own attendance history
    where.guard_id = req.user.id;
  } else if (guard_id && guard_id !== "ALL") {
    where.guard_id = parseInt(guard_id, 10);
  }

  if (date && date !== "ALL") where.attendance_date = date;
  if (status && status !== "ALL") where.status = status;

  const offset = (parseInt(page, 10) - 1) * parseInt(limit, 10);

  const { rows, count } = await GuardAttendance.findAndCountAll({
    where,
    include: [
      {
        model: User,
        as: "guard",
        attributes: ["id", "name", "phone", "profile_picture"],
      },
      {
        model: GuardShift,
        as: "shift",
        attributes: ["shift_type", "start_date", "end_date", "shift_place_id"],
        include: [{ model: GuardShiftPlace, as: "shiftPlace", attributes: ["id", "name"] }],
      },
      {
        model: Society,
        as: "society",
        attributes: ["id", "name"],
      },
    ],
    order: [["attendance_date", "DESC"], ["punch_in", "DESC"]],
    limit: parseInt(limit, 10),
    offset,
  });

  return res.status(200).json({
    success: true,
    total: count,
    page: parseInt(page, 10),
    limit: parseInt(limit, 10),
    data: rows,
  });
});

/* ─────────────────────────────────────────────────────────────────
   ADMIN & SUPER ADMIN — GET TODAY'S GUARD ATTENDANCE SUMMARY
   ───────────────────────────────────────────────────────────────── */

const getTodaySummary = handle(async (req, res) => {
  let societyId = req.user.society_id;
  if (req.user.role === "SUPER_ADMIN") {
    const raw = req.query.society_id || req.headers["x-society-id"];
    societyId = raw && raw !== "ALL" ? parseInt(raw, 10) : null;
  }

  if (!societyId && req.user.role !== "SUPER_ADMIN") {
    return res.status(403).json({ message: "You are not assigned to any society." });
  }

  const today = getCurrentISTDate();
  const where = { attendance_date: today };
  if (societyId) where.society_id = societyId;

  const records = await GuardAttendance.findAll({
    where,
    include: [
      { model: User, as: "guard", attributes: ["id", "name", "phone", "profile_picture"] },
      {
        model: GuardShift,
        as: "shift",
        attributes: ["shift_type", "shift_place_id"],
        include: [{ model: GuardShiftPlace, as: "shiftPlace", attributes: ["id", "name"] }],
      },
      { model: Society, as: "society", attributes: ["id", "name"] },
    ],
    order: [["punch_in", "ASC"]],
  });

  return res.status(200).json({
    success: true,
    date: today,
    total: records.length,
    punched_in: records.filter((r) => r.status === "PUNCHED_IN").length,
    punched_out: records.filter((r) => r.status === "PUNCHED_OUT").length,
    data: records,
    server_now: getCurrentISTDateTime(),
  });
});

/* ─────────────────────────────────────────────────────────────────
   ADMIN & SUPER ADMIN — MANUAL CORRECTION
   ───────────────────────────────────────────────────────────────── */

const manualCorrection = handle(async (req, res) => {
  let societyId = req.user.society_id;
  if (req.user.role === "SUPER_ADMIN") {
    const raw = req.query.society_id || req.body?.society_id;
    societyId = raw && raw !== "ALL" ? parseInt(raw, 10) : null;
  }
  const { id } = req.params;
  const { punch_in, punch_out, notes } = req.body;

  const where = { id };
  if (societyId) where.society_id = societyId;

  const attendance = await GuardAttendance.findOne({ where });
  if (!attendance) {
    return res.status(404).json({ message: "Attendance record not found." });
  }

  const updates = { is_manual: true, manually_edited_by: req.user.id, notes: notes || attendance.notes };

  if (punch_in) updates.punch_in = new Date(punch_in);
  if (punch_out) {
    updates.punch_out = new Date(punch_out);
    updates.punch_out_source = "ADMIN";
    updates.status = "PUNCHED_OUT";
    const pIn = new Date(punch_in || attendance.punch_in);
    const pOut = new Date(punch_out);
    if (!isNaN(pIn) && !isNaN(pOut) && pOut > pIn) {
      updates.worked_minutes = Math.round((pOut - pIn) / 60000);
    }
  }

  await attendance.update(updates);

  return res.status(200).json({
    success: true,
    message: "Attendance manually corrected.",
    attendance: attendance.toJSON(),
  });
});

module.exports = {
  punchIn,
  punchOut,
  acknowledgeShiftEnd,
  getTodayAttendance,
  listAttendance,
  getTodaySummary,
  manualCorrection,
};
