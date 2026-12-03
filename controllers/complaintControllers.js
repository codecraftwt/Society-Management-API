

const { User, Flat, Block, HouseHoldMember, Society } = require("../models");
const Complaint = require("../models/Complaint");
const ComplaintComment = require("../models/ComplaintComment");
const ComplaintReadStatus = require("../models/ComplaintReadStatus");
const UserSetting = require("../models/UserSetting");
const cloudinary = require("../config/cloudinary");
const { safeRemoveIfUnreferenced } = require("../utils/storageRefGuard");

async function destroyComplaintAsset(urlOrPublicId, modelName = "Complaint", recordId = null) {
  if (!urlOrPublicId) return;
  try {
    const res = await safeRemoveIfUnreferenced(
      urlOrPublicId,
      recordId ? { modelName, id: recordId } : null
    );
    if (!res.deleted && res.reason === "not_found_or_external" && !String(urlOrPublicId).startsWith("public/") && !String(urlOrPublicId).startsWith("private/")) {
      await cloudinary.uploader.destroy(urlOrPublicId).catch(() => {});
    }
  } catch (err) {
    console.error("[complaintControllers] asset cleanup failed:", err.message);
  }
}
const Floor = require("../models/Floor");
const { sendPushNotification } = require("../utils/pushNotification");
const { Op } = require("sequelize");
const notificationService = require("../services/notificationService");
const FlatMembership = require("../models/FlatMembership");
const { getOccupancyContextForFlats } = require("../utils/flatOccupancy");
const {
  getUserAuthorizedFlatIds,
  isUserAuthorizedForFlat,
} = require("../utils/accessHelpers");



/* =====
   HELPER
===== */
const getPrimaryResidentId = async (userId) => {
  const flat = await Flat.findOne({ where: { resident_id: userId } });
  if (flat) return flat.resident_id;

  const member = await HouseHoldMember.findOne({ where: { user_id: userId } });
  if (member) {
    const f = await Flat.findByPk(member.flat_id);
    if (f && f.resident_id) return f.resident_id;
  }

  return userId;
};


/* =====
   ✅ ADMIN GET ALL COMPLAINTS (WITH UNREAD COUNT)
===== */
/* =====
   ✅ ADMIN GET ALL COMPLAINTS (WITH UNREAD COUNT + PAGINATION)
===== */
const getComplaints = async (req, res) => {
  try {
    const adminId = req.user.id;

    const page   = Math.max(1, parseInt(req.query.page)  || 1);
    const limit  = Math.min(1000, parseInt(req.query.limit) || 10);
    const offset = (page - 1) * limit;

    const { block_id, floor_id, flat_id, search, date_from, date_to } = req.query;
    const filter = req.query.filter || req.query.status || "ALL";
    
    // ✅ Logic: Super Admin with no society_id header gets EVERYTHING
    const where = {};
    const isGlobalSuperAdmin = req.user.activeRole === "SUPER_ADMIN" && !req.headers["x-society-id"];

    if (!isGlobalSuperAdmin) {
      where.society_id = req.user.society_id;
    }

    if (filter && filter !== "ALL") {
      if (filter === "PENDING") {
        where.status = { [Op.in]: ["OPEN", "PENDING"] };
      } else {
        where.status = filter;
      }
    }

    if (search) {
      const q = `%${search}%`;
      where[Op.or] = [
        { title: { [Op.like]: q } },
        { description: { [Op.like]: q } },
      ];
    }

    if (date_from || date_to) {
      const createdAt = {};
      if (date_from) {
        const from = new Date(date_from);
        if (!Number.isNaN(from.getTime())) createdAt[Op.gte] = from;
      }
      if (date_to) {
        const to = new Date(date_to);
        if (!Number.isNaN(to.getTime())) createdAt[Op.lte] = to;
      }
      if (Object.keys(createdAt).length) where.created_at = createdAt;
    }

    if (flat_id) {
      where.flat_id = flat_id;
    } else if (floor_id || block_id) {
      const flatWhere = {};
      if (block_id) flatWhere.block_id = block_id;
      if (floor_id) flatWhere.floor_id = floor_id;
      const matchingFlats = await Flat.findAll({ where: flatWhere, attributes: ["id"] });
      const flatIds = matchingFlats.map(f => f.id);
      where.flat_id = { [Op.in]: flatIds.length ? flatIds : [-1] };
    }

    const { count, rows } = await Complaint.findAndCountAll({
      where,
      order: [["created_at", "DESC"]],
      limit,
      offset,
      include: [
        {
          model: User,
          attributes: ["id", "name", "email", "phone", "resident_type", "role"],
        },
        {
          model: Flat,
          attributes: ["id", "flat_number", "block_id", "floor_id"],
          include: [
            { model: Block, attributes: ["id", "name"] },
            { model: Floor, attributes: ["id", "floor_number"] }
          ],
        },
        {
          model: Society,
          attributes: ["id", "name"],
        },
      ],
    });

    // ✅ Get counts for status tabs (ALL, PENDING, IN_PROGRESS, RESOLVED)
    //    Counts must ignore the active status `filter` + `search`, but keep
    //    society/block/floor/flat scoping so tab numbers stay consistent
    //    regardless of the selected tab.
    const countWhere = { ...where };
    delete countWhere.status;
    delete countWhere[Op.or];

    const [totalAll, totalPending, totalInProgress, totalResolved] = await Promise.all([
      Complaint.count({ where: countWhere }),
      Complaint.count({ where: { ...countWhere, status: { [Op.in]: ["OPEN", "PENDING"] } } }),
      Complaint.count({ where: { ...countWhere, status: "IN_PROGRESS" } }),
      Complaint.count({ where: { ...countWhere, status: "RESOLVED" } }),
    ]);

    const complaintIds = rows.map(c => c.id);

    if (complaintIds.length === 0) {
      return res.status(200).json({
        data: [],
        counts: {
          ALL: totalAll,
          PENDING: totalPending,
          IN_PROGRESS: totalInProgress,
          RESOLVED: totalResolved,
        },
        pagination: {
          currentPage: page,
          totalPages: 0,
          totalItems: count,
          limit,
        },
      });
    }

    // ✅ Get read status for this admin
    const readStatuses = await ComplaintReadStatus.findAll({
      where: {
        complaint_id: { [Op.in]: complaintIds },
        user_id: adminId,
      },
    });

    const readMap = {};
    readStatuses.forEach(r => {
      readMap[r.complaint_id] = r.last_read_at;
    });

    // ✅ Get all comments except admin's own
    const comments = await ComplaintComment.findAll({
      where: {
        complaint_id: { [Op.in]: complaintIds },
        user_id: { [Op.ne]: adminId },
      },
      attributes: ["complaint_id", "created_at"],
      raw: true,
    });

    const unreadMap = {};
    comments.forEach(comment => {
      const lastRead = readMap[comment.complaint_id];

      if (!lastRead || new Date(comment.created_at) > new Date(lastRead)) {
        unreadMap[comment.complaint_id] =
          (unreadMap[comment.complaint_id] || 0) + 1;
      }
    });

    const finalData = rows.map(c => ({
      ...c.toJSON(),
      unread_count: unreadMap[c.id] || 0,
    }));

    res.status(200).json({
      data: finalData,
      counts: {
        ALL: totalAll,
        PENDING: totalPending,
        IN_PROGRESS: totalInProgress,
        RESOLVED: totalResolved,
      },
      pagination: {
        currentPage: page,
        totalPages: Math.ceil(count / limit),
        totalItems: count,
        limit,
      },
    });

  } catch (err) {
    console.error("Admin getComplaints Error:", err);
    res.status(500).json({ message: err.message });
  }
};

/* =====
   ADMIN UPDATE STATUS
===== */
const updateStatus = async (req, res) => {
  try {
    const { status } = req.body;

    const complaint = await Complaint.findByPk(req.params.id);
    if (!complaint) return res.status(404).json({ message: "Complaint not found" });

    complaint.status = status;
    await complaint.save();

    const flat = await Flat.findOne({ where: { resident_id: complaint.resident_id } });

    if (flat) {
      const members = await HouseHoldMember.findAll({
        where: { flat_id: flat.id },
        attributes: ["user_id"],
      });

      const allUserIds = new Set();
      if (flat.resident_id) allUserIds.add(flat.resident_id);
      for (const member of members) {
        if (member.user_id) allUserIds.add(member.user_id);
      }

      const usersToNotify = await User.findAll({
        where: { id: { [Op.in]: Array.from(allUserIds) } },
        attributes: ["id", "fcm_token"],
      });

      for (const user of usersToNotify) {
        const settings = await UserSetting.findOne({ where: { user_id: user.id } });
        const shouldNotify = !settings || settings.complaint_updates !== false;

        if (shouldNotify) {
          await notificationService.sendNotification({
            societyId: complaint.society_id,
            receiverUserId: user.id,
            senderUserId: req.user.id,
            receiverRole: "RESIDENT",
            title: "Complaint Status Updated",
            message: `Your complaint "${complaint.title}" is now ${status}`,
            type: "COMPLAINT",
            actionType: "VIEW_COMPLAINT",
            actionRoute: "/resident/complaints",
            fcmToken: user.fcm_token,
            sourceEventId: `COMPLAINT_STATUS:${complaint.id}:${status}:${user.id}`,
            extraData: {
              route: "/resident/complaints",
              complaintId: complaint.id.toString(),
            },
          });
        }
      }
    }

    res.status(200).json({ message: "Complaint Status updated successfully." });
  } catch (err) {
    console.error("Update Status Error:", err);
    res.status(500).json({ message: err.message });
  }
};


/* =====
   RESIDENT CREATE COMPLAINT
   ✅ FIX: emits "new_complaint" to the society room so
   the admin list auto-refreshes in real time without reload.
===== */
/* =====
   ✅ RESIDENT CREATE COMPLAINT
   - Creates complaint
   - Creates notification for all admins
   - Emits real-time bell update
===== */
// const createComplaint = async (req, res) => {
//   try {
//     const { title, description } = req.body;
//     const name = req.user.name || "A resident";
//     const primaryId = await getPrimaryResidentId(req.user.id);

//     const complaint = await Complaint.create({
//       title,
//       description,
//       resident_id: primaryId,
//       society_id: req.user.society_id,
//       flat_id,
//       status: "OPEN",
//       photo_url: req.file ? req.file.path : null,
//       photo_public_id: req.file ? req.file.filename : null,
//     });

//     /* ✅ Fetch full complaint for real-time emit */
//     const fullComplaint = await Complaint.findByPk(complaint.id, {
//      include: [
//   {
//     model: User,
//     attributes: ["id", "name"],
//     include: [
//       {
//         model: Flat,
//         attributes: ["id", "flat_number"],
//         include: [
//           {
//             model: Floor,
//             attributes: ["id", "floor_number"],
//             include: [
//               {
//                 model: Block,
//                 attributes: ["id", "name"],
//               },
//             ],
//           },
//         ],
//       },
//     ],
//   },
// ],
//     });

//     /* ✅ Notify all admins */
//     const admins = await User.findAll({
//       where: {
//         society_id: complaint.society_id,
//         role: { [Op.in]: ["SOCIETY_ADMIN", "COMMITTEE_MEMBER"] },
//       },
//       attributes: ["id"],
//     });

//     for (const admin of admins) {
//       const notification = await Notification.create({
//         title: "New Complaint Raised",
//         message: `${name} raised a complaint: "${title}"`,
//         type: "COMPLAINT",
//         action_type: "VIEW_COMPLAINT",
//         action_route: "/admin/complaints",
//         society_id: complaint.society_id,
//         user_id: req.user.id,
//         receiver_role: "SOCIETY_ADMIN",
//         receiver_user_id: admin.id,
//       });

//       if (global.io) {
//         global.io.to(`user_${admin.id}`).emit("new_notification", notification);
//       }
//     }

//     /* ✅ Emit real-time complaint update */
//     if (global.io) {
//       global.io
//         .to(`society_${complaint.society_id}`)
//         .emit("new_complaint", fullComplaint);
//     }

//     res.status(200).json(complaint);
//   } catch (err) {
//     console.error("createComplaint error:", err);
//     res.status(500).json({ message: err.message });
//   }
// };


 const createComplaint = async (req, res) => {
  try {
    const { title, description, flat_id } = req.body;
    const user = req.user; // Attached by your auth middleware

    if (!title || !title.trim()) {
      return res.status(400).json({ message: "Complaint title is required." });
    }

    /* Resident-only creation.
       roleMiddleware.js implicitly adds "RESIDENT" to every SOCIETY_ADMIN (and
       COMMITTEE_MEMBER), so the route-level role("RESIDENT") gate alone lets an
       admin through. Check the caller's actual primary/active role instead —
       never the expanded roles array — and reject before any write. */
    const primaryRole = user.activeRole || user.role;
    if (primaryRole !== "RESIDENT") {
      return res.status(403).json({
        message: "Only residents can raise complaints.",
      });
    }

    let targetFlatId = flat_id;

    if (!targetFlatId) {
      // Auto-fetch active flat in this society
      const membership = await FlatMembership.findOne({
        where: { user_id: user.id, is_current: true, society_id: user.society_id }
      });
      if (membership) {
        targetFlatId = membership.flat_id;
      } else {
        const legacyFlat = await Flat.findOne({
          where: { resident_id: user.id },
          include: [{ model: Block, where: { society_id: user.society_id }, required: true }]
        });
        if (legacyFlat) {
          targetFlatId = legacyFlat.id;
        }
      }
      if (!targetFlatId) {
        return res.status(400).json({ message: "No active flat assigned to this user in this society." });
      }
    } else {
      const isAuth = await isUserAuthorizedForFlat(user.id, targetFlatId, user.society_id);
      if (!isAuth) {
        return res.status(403).json({ message: "You are not authorized for the selected flat in this society." });
      }
    }

    // Verify whether this flat is rented to a tenant and if caller is an owner
    const occMap = await getOccupancyContextForFlats([targetFlatId]);
    const occ = occMap.get(Number(targetFlatId));
    const flat = await Flat.findByPk(targetFlatId);

    const isFlatRented = Boolean(occ?.activeTenant) || occ?.occupancyStatus === "RENTED" || String(flat?.occupancy_status || "").toUpperCase() === "RENTED";

    // Caller is the tenant for this flat if activeTenant's user_id matches user.id
    const isCallerTheTenant = occ?.activeTenant && (
      Number(occ.activeTenant.user_id) === Number(user.id) ||
      Number(occ.activeTenant.User?.id) === Number(user.id)
    );

    // If the flat is rented and the caller is NOT the tenant (e.g. caller is owner or landlord):
    if (isFlatRented && !isCallerTheTenant) {
      return res.status(400).json({
        message: "Owners cannot raise complaints for units that are currently rented to a tenant. The tenant must raise complaints for this unit."
      });
    }

    const photoUrl = req.file ? (req.file.path || req.file.secure_url || req.file.url || null) : null;
    const photoPublicId = req.file ? (req.file.filename || null) : null;

    // Create the complaint
    const complaint = await Complaint.create({
      resident_id: user.id,
      society_id: user.society_id,
      flat_id: targetFlatId, // Auto-assigned for tenants, manually selected for owners
      title: title.trim(),
      description: (description || "").trim(),
      photo_url: photoUrl,
      photo_public_id: photoPublicId,
      status: 'OPEN'
    });

    /* ✅ Notify all admins */
    try {
      const admins = await User.findAll({
        where: {
          society_id: user.society_id,
          role: { [Op.in]: ["SOCIETY_ADMIN", "COMMITTEE_MEMBER"] },
        },
        attributes: ["id"],
      });

      const name = user.name || "A resident";
      for (const admin of admins) {
        await notificationService.sendNotification({
          societyId: user.society_id,
          receiverUserId: admin.id,
          senderUserId: user.id,
          receiverRole: "SOCIETY_ADMIN",
          title: "New Complaint Raised",
          message: `${name} raised a complaint: "${complaint.title}"`,
          type: "COMPLAINT",
          actionType: "VIEW_COMPLAINT",
          actionRoute: "/admin/complaints",
          sourceEventId: `COMPLAINT_RAISED:${complaint.id}:${admin.id}`,
        });
      }

      if (global.io) {
        global.io.to(`society_${user.society_id}`).emit("new_complaint", complaint);
      }
    } catch (notifErr) {
      console.warn("Complaint notification error (non-fatal):", notifErr.message);
    }

    res.status(201).json({ message: "Complaint submitted successfully", complaint });
  } catch (error) {
    console.error("Complaint Creation Error:", error);
    res.status(500).json({ error: error.message });
  }
};

/* =====
   ✅ RESIDENT GET MY COMPLAINTS (WITH UNREAD COUNT)
===== */
const getMyComplaints = async (req, res) => {
  try {
    const userId = req.user.id;
    const primaryId = await getPrimaryResidentId(userId);
    const userSocietyId = req.user.society_id;
    const authorizedFlatIds = await getUserAuthorizedFlatIds(userId, userSocietyId);

    const page   = Math.max(1, parseInt(req.query.page)  || 1);
    const limit  = Math.min(100, parseInt(req.query.limit) || 10);
    const offset = (page - 1) * limit;

    const search   = req.query.search?.trim() || "";
    const filter   = req.query.filter || "ALL";
    const dateFrom = req.query.dateFrom || "";
    const dateTo   = req.query.dateTo   || "";

    // ── Build Base Visibility WHERE (Creator OR Authorized Flat Member) ──
    const creatorConditions = [{ resident_id: userId }];
    if (primaryId && primaryId !== userId) {
      creatorConditions.push({ resident_id: primaryId });
    }

    const visibilityOr = [...creatorConditions];
    if (authorizedFlatIds.length > 0) {
      visibilityOr.push({ flat_id: { [Op.in]: authorizedFlatIds } });
    }

    const baseWhere = {
      society_id: userSocietyId,
      [Op.or]: visibilityOr,
    };

    const where = { ...baseWhere };

    if (filter === "PENDING") {
      where.status = { [Op.in]: ["OPEN", "PENDING"] };
    } else if (filter === "IN_PROGRESS") {
      where.status = "IN_PROGRESS";
    } else if (filter === "RESOLVED") {
      where.status = "RESOLVED";
    }

    if (search) {
      where[Op.and] = [
        {
          [Op.or]: [
            { title:       { [Op.like]: `%${search}%` } },
            { description: { [Op.like]: `%${search}%` } },
          ],
        },
      ];
    }

    if (dateFrom || dateTo) {
      const createdAtFilter = {};
      if (dateFrom) {
        const from = new Date(dateFrom);
        from.setHours(0, 0, 0, 0);
        createdAtFilter[Op.gte] = from;
      }
      if (dateTo) {
        const to = new Date(dateTo);
        to.setHours(23, 59, 59, 999);
        createdAtFilter[Op.lte] = to;
      }
      where.created_at = createdAtFilter;
    }

    const { count, rows } = await Complaint.findAndCountAll({
      where,
      include: [
        {
          model: User,
          attributes: ["id", "name", "role", "resident_type"],
        },
        {
          model: Flat,
          attributes: ["id", "flat_number"],
          include: [
            {
              model: Floor,
              attributes: ["id", "floor_number"],
              include: [{ model: Block, attributes: ["id", "name"] }],
            },
          ],
        },
      ],
      order: [["created_at", "DESC"]],
      limit,
      offset,
    });

    const complaintIds = rows.map(c => c.id);

    // ── Tab counts (always resident/flat-scoped, ignoring search/date) ──
    const [totalAll, totalPending, totalInProgress, totalResolved] = await Promise.all([
      Complaint.count({ where: baseWhere }),
      Complaint.count({ where: { ...baseWhere, status: { [Op.in]: ["OPEN", "PENDING"] } } }),
      Complaint.count({ where: { ...baseWhere, status: "IN_PROGRESS" } }),
      Complaint.count({ where: { ...baseWhere, status: "RESOLVED" } }),
    ]);

    if (complaintIds.length === 0) {
      return res.status(200).json({
        data: [],
        pagination: { currentPage: page, totalPages: 0, totalItems: 0, limit },
        counts: {
          ALL:         totalAll,
          PENDING:     totalPending,
          IN_PROGRESS: totalInProgress,
          RESOLVED:    totalResolved,
        },
      });
    }

    // ── Unread count logic ──
    const readStatuses = await ComplaintReadStatus.findAll({
      where: {
        complaint_id: { [Op.in]: complaintIds },
        user_id: userId,
      },
    });

    const readMap = {};
    readStatuses.forEach(r => {
      readMap[r.complaint_id] = r.last_read_at;
    });

    const comments = await ComplaintComment.findAll({
      where: {
        complaint_id: { [Op.in]: complaintIds },
        user_id: { [Op.ne]: userId },
      },
      attributes: ["complaint_id", "created_at"],
      raw: true,
    });

    const unreadMap = {};
    comments.forEach(comment => {
      const lastRead = readMap[comment.complaint_id];
      if (!lastRead || new Date(comment.created_at) > new Date(lastRead)) {
        unreadMap[comment.complaint_id] = (unreadMap[comment.complaint_id] || 0) + 1;
      }
    });

    const finalData = rows.map(c => ({
      ...c.toJSON(),
      unread_count: unreadMap[c.id] || 0,
    }));

    res.status(200).json({
      data: finalData,
      pagination: {
        currentPage: page,
        totalPages:  Math.ceil(count / limit),
        totalItems:  count,
        limit,
      },
      counts: {
        ALL:         totalAll,
        PENDING:     totalPending,
        IN_PROGRESS: totalInProgress,
        RESOLVED:    totalResolved,
      },
    });

  } catch (err) {
    console.error("getMyComplaints Error:", err);
    res.status(500).json({ message: err.message });
  }
};


/* =====
   ✅ RESIDENT DELETE COMPLAINT
   FIX: cascade-delete all comments + read statuses first
   so FK constraints don't block the delete.
===== */
const deleteComplaint = async (req, res) => {
  try {
    const complaint = await Complaint.findByPk(req.params.id);
    if (!complaint) return res.status(404).json({ message: "Not found" });

    const primaryId = await getPrimaryResidentId(req.user.id);
    const authorizedFlatIds = await getUserAuthorizedFlatIds(req.user.id, req.user.society_id);
    const isCreator = complaint.resident_id === req.user.id || complaint.resident_id === primaryId;
    const isFlatAuthorized = complaint.flat_id && authorizedFlatIds.includes(Number(complaint.flat_id));

    if (!isCreator && !isFlatAuthorized) {
      return res.status(403).json({ message: "Unauthorized to delete this complaint." });
    }

    // ✅ Delete dependent rows and attachments before deleting the complaint itself.
    const commentsWithFiles = await ComplaintComment.findAll({
      where: { complaint_id: complaint.id, attachment_url: { [Op.ne]: null } },
      attributes: ["id", "attachment_url"],
    });
    for (const c of commentsWithFiles) {
      await destroyComplaintAsset(c.attachment_url, "ComplaintComment", c.id);
    }

    await ComplaintComment.destroy({ where: { complaint_id: complaint.id } });
    await ComplaintReadStatus.destroy({ where: { complaint_id: complaint.id } });

    // Delete the attached photo if one was attached and unreferenced
    if (complaint.photo_url || complaint.photo_public_id) {
      await destroyComplaintAsset(complaint.photo_url || complaint.photo_public_id, "Complaint", complaint.id);
    }

    await complaint.destroy();

    // ✅ Notify the admin's society room so their list removes this row in real time
    if (global.io) {
      global.io
        .to(`society_${complaint.society_id}`)
        .emit("complaint_deleted", { complaint_id: complaint.id });
    }

    res.json({ message: "Complaint cancelled successfully" });
  } catch (err) {
    console.error("[deleteComplaint] Error:", err);
    res.status(500).json({ message: err.message });
  }
};


/* =====
   ✅ RESIDENT UPDATE COMPLAINT
   Only complaints in status OPEN or PENDING can be edited.
   IN_PROGRESS or RESOLVED complaints cannot be edited.
===== */
const updateComplaint = async (req, res) => {
  try {
    const { title, description, flat_id } = req.body;
    const user = req.user;
    const primaryId = await getPrimaryResidentId(user.id);

    const complaint = await Complaint.findByPk(req.params.id);
    if (!complaint) {
      return res.status(404).json({ message: "Complaint not found" });
    }

    // Verify ownership
    if (complaint.resident_id !== primaryId && complaint.resident_id !== user.id) {
      return res.status(403).json({ message: "Unauthorized to edit this complaint." });
    }

    // Status check: ONLY OPEN or PENDING can be edited
    if (complaint.status !== "OPEN" && complaint.status !== "PENDING") {
      return res.status(400).json({ message: "Only pending complaints can be edited. Complaints in progress or resolved cannot be modified." });
    }

    if (title && title.trim()) {
      complaint.title = title.trim();
    }
    if (description !== undefined) {
      complaint.description = description.trim();
    }

    if (flat_id && user.resident_type === "OWNER") {
      const flat = await Flat.findByPk(flat_id);
      if (flat && flat.occupancy_status === "RENTED") {
        return res.status(400).json({ message: "Owners cannot set complaints for rented units." });
      }
      complaint.flat_id = flat_id;
    }

    if (req.file) {
      if (complaint.photo_url || complaint.photo_public_id) {
        await destroyComplaintAsset(complaint.photo_url || complaint.photo_public_id, "Complaint", complaint.id);
      }
      complaint.photo_url = req.file.path || req.file.secure_url || req.file.url;
      complaint.photo_public_id = req.file.filename;
    }

    await complaint.save();

    if (global.io) {
      global.io.to(`society_${user.society_id}`).emit("complaint_updated", complaint);
    }

    res.status(200).json({ message: "Complaint updated successfully", complaint });
  } catch (err) {
    console.error("updateComplaint error:", err);
    res.status(500).json({ message: err.message });
  }
};


module.exports = {
  getComplaints,
  updateStatus,
  createComplaint,
  getMyComplaints,
  deleteComplaint,
  updateComplaint,
};
