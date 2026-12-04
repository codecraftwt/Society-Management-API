const Notice = require("../models/Notice");
const NoticeAcknowledgement = require("../models/NoticeAcknowledgement");
const NoticeCategory = require("../models/NoticeCategory");
const sequelize = require("../config/db");
const User = require("../models/User");
const UserSetting = require("../models/UserSetting");
const Flat = require("../models/Flat");
const Block = require("../models/Block");
const Floor = require("../models/Floor");
const FlatMembership = require("../models/FlatMembership");
const AccountantAssignment = require("../models/AccountantAssignment");
const { sendPushNotification } = require("../utils/pushNotification");
const { Op } = require("sequelize");
const notificationService = require("../services/notificationService");
const {
  getUserAuthorizedFlatIds,
  getFlatAuthorizedUserIds,
  isUserAuthorizedForFlat,
  getSocietyMemberUserIds,
  isUserResidentOfSociety,
} = require("../utils/accessHelpers");

const isUserAuthorizedForSociety = async (user, societyId, headerSocId) => {
  if (!user || !societyId) return false;
  const callerRole = String(user.activeRole || user.role || "").toUpperCase();
  if (callerRole === "SUPER_ADMIN") return true;

  if (String(user.society_id) === String(societyId)) return true;
  if (headerSocId && String(headerSocId) === String(societyId)) return true;

  try {
    const isResident = await isUserResidentOfSociety(user, Number(societyId));
    if (isResident) return true;
  } catch (_) { }

  try {
    const UserSociety = require("../models/UserSociety");
    const us = await UserSociety.findOne({
      where: {
        user_id: user.id,
        society_id: Number(societyId),
        membership_status: "ACTIVE",
      },
    });
    if (us) return true;
  } catch (_) { }

  return false;
};

async function resolveNoticeCategory(societyId, noticeCategoryId, categoryName, existingCatId = null) {
  if (noticeCategoryId !== undefined && noticeCategoryId !== null && noticeCategoryId !== "") {
    const cat = await NoticeCategory.findByPk(noticeCategoryId);
    if (!cat || Number(cat.society_id) !== Number(societyId)) {
      return { error: "Selected notice category does not belong to this society." };
    }
    if (!cat.is_active && Number(cat.id) !== Number(existingCatId)) {
      return { error: "Selected notice category is inactive." };
    }
    return { cat };
  }
  if (categoryName && String(categoryName).trim()) {
    const trimmed = String(categoryName).trim();
    const cat = await NoticeCategory.findOne({
      where: {
        society_id: societyId,
        [Op.or]: [
          sequelize.where(sequelize.fn("LOWER", sequelize.col("name")), trimmed.toLowerCase()),
        ],
      },
    });
    if (!cat) {
      return { error: "Invalid notice category for this society." };
    }
    return { cat };
  }
  const generalCat = await NoticeCategory.findOne({
    where: { society_id: societyId, name: "General" },
  });
  return { cat: generalCat };
}

/* ════════════════════════════════════════
   CREATE NOTICE
════════════════════════════════════════ */
const createNotice = async (req, res) => {
  try {
    const {
      title,
      description,
      acknowledgement_required,
      society_id,
      target_type,
      target_flat_id,
      notice_category_id,
      category,
    } = req.body;

    let fileUrl = null;
    if (req.file) {
      const originalName = encodeURIComponent(req.file.originalname);
      fileUrl = `${req.file.path}?filename=${originalName}`;
    }

    const isAckRequired =
      acknowledgement_required === true || acknowledgement_required === "true";

    const targetSocietyId = society_id
      ? parseInt(society_id, 10)
      : req.headers["x-society-id"]
        ? parseInt(req.headers["x-society-id"], 10)
        : req.user.society_id;

    if (!targetSocietyId || isNaN(targetSocietyId)) {
      return res
        .status(400)
        .json({ message: "Please select a valid society to publish this notice." });
    }

    // Audience targeting validation
    let finalTargetType = "SOCIETY";
    let finalTargetFlatId = null;

    if (target_type === "FLAT") {
      if (!target_flat_id) {
        return res
          .status(400)
          .json({ message: "A specific flat must be selected for flat-targeted notices." });
      }

      const flatIdNum = parseInt(target_flat_id, 10);
      const verifiedFlat = await Flat.findOne({
        where: { id: flatIdNum },
        include: [
          {
            model: Block,
            where: { society_id: targetSocietyId },
            required: true,
          },
        ],
      });

      if (!verifiedFlat) {
        return res.status(400).json({
          message: "The selected flat does not belong to the chosen society.",
        });
      }

      finalTargetType = "FLAT";
      finalTargetFlatId = flatIdNum;
    }

    const resolvedCat = await resolveNoticeCategory(targetSocietyId, notice_category_id, category);
    if (resolvedCat.error) {
      return res.status(400).json({ message: resolvedCat.error });
    }
    const noticeCat = resolvedCat.cat;

    const callerRole = req.user.activeRole || req.user.role;
    const notice = await Notice.create({
      title,
      description,
      society_id: targetSocietyId,
      file_url: fileUrl,
      acknowledgement_required: isAckRequired,
      target_type: finalTargetType,
      target_flat_id: finalTargetFlatId,
      notice_category_id: noticeCat ? noticeCat.id : null,
      category: noticeCat ? noticeCat.name : (category ? String(category).trim() : "General"),
      created_by_user_id: req.user.id,
      created_by_name:
        req.user.name ||
        (callerRole === "COMMITTEE_MEMBER" ? "Committee Member" : "Society Admin"),
      created_by_role: callerRole,
    });

    const fullNotice = await Notice.findByPk(notice.id, {
      include: [
        { model: NoticeCategory, as: "noticeCategory", attributes: ["id", "name", "is_active"], required: false },
        {
          model: Flat,
          as: "targetFlat",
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
    });

    // ── Immediate Success Response (Unblocks Frontend Instantly) ──
    res.status(200).json(fullNotice || notice);

    // ── Targeted Notifications & Socket.IO (Asynchronous Non-Blocking) ──
    setImmediate(async () => {
      try {
        if (finalTargetType === "FLAT") {
          // 1. Resolve authorized users of this specific flat
          const targetUserIds = await getFlatAuthorizedUserIds(
            finalTargetFlatId,
            targetSocietyId
          );
          const recipientUserIds = targetUserIds.filter((id) => id !== req.user.id);

          // Emit to targeted user rooms only
          if (global.io) {
            for (const uid of targetUserIds) {
              global.io.to(`user_${uid}`).emit("notice_created", fullNotice || notice);
              global.io.to(`user_${uid}`).emit("noticeCreated", fullNotice || notice);
            }
            // Also emit to society admin room so admins see it on their panel
            global.io
              .to(`society_${targetSocietyId}_admins`)
              .emit("notice_created", fullNotice || notice);
            global.io
              .to(`society_${targetSocietyId}_admins`)
              .emit("noticeCreated", fullNotice || notice);
          }

          if (recipientUserIds.length > 0) {
            const recipients = await User.findAll({
              where: {
                id: { [Op.in]: recipientUserIds },
                status: "ACTIVE",
              },
              attributes: ["id", "fcm_token"],
            });

            const allSettings = await UserSetting.findAll({
              where: { user_id: recipientUserIds },
              attributes: ["user_id", "notice_updates"],
            });
            const settingsMap = Object.fromEntries(
              allSettings.map((s) => [s.user_id, s])
            );

            for (const recipient of recipients) {
              const settings = settingsMap[recipient.id];
              if (!settings || settings.notice_updates === true) {
                await notificationService.sendNotification({
                  societyId: targetSocietyId,
                  receiverUserId: recipient.id,
                  senderUserId: req.user.id,
                  receiverRole: "RESIDENT",
                  title: "Flat Notice",
                  message: `📢 Notice for your flat: "${title}"`,
                  type: "NOTICE",
                  actionType: "VIEW_NOTICE",
                  actionRoute: "/resident/notices",
                  fcmToken: recipient.fcm_token,
                  sourceEventId: `NOTICE:${notice.id}:${recipient.id}`,
                  extraData: {
                    route: "/resident/notices",
                    noticeId: notice.id.toString(),
                  },
                });
              }
            }
          }
        } else {
          // Society-wide notice: broadcast to society room
          if (global.io) {
            global.io
              .to(`society_${targetSocietyId}`)
              .emit("notice_created", fullNotice || notice);
            global.io
              .to(`society_${targetSocietyId}`)
              .emit("noticeCreated", fullNotice || notice);
          }

          const societyMemberIds = await getSocietyMemberUserIds(targetSocietyId);
          const residentIds = societyMemberIds.filter((id) => id !== req.user.id);

          const residents =
            residentIds.length > 0
              ? await User.findAll({
                where: {
                  id: { [Op.in]: residentIds },
                  role: {
                    [Op.in]: [
                      "RESIDENT",
                      "FAMILY_MEMBER",
                      "COMMITTEE_MEMBER",
                      "SOCIETY_ADMIN",
                    ],
                  },
                  status: "ACTIVE",
                },
                attributes: ["id", "fcm_token"],
              })
              : [];
          const allSettings = await UserSetting.findAll({
            where: { user_id: residentIds },
            attributes: ["user_id", "notice_updates"],
          });
          const settingsMap = Object.fromEntries(
            allSettings.map((s) => [s.user_id, s])
          );

          for (const resident of residents) {
            const settings = settingsMap[resident.id];

            if (!settings || settings.notice_updates === true) {
              await notificationService.sendNotification({
                societyId: targetSocietyId,
                receiverUserId: resident.id,
                senderUserId: req.user.id,
                receiverRole: "RESIDENT",
                title: "Society Notice",
                message: `📢 New notice posted: "${title}"`,
                type: "NOTICE",
                actionType: "VIEW_NOTICE",
                actionRoute: "/resident/notices",
                fcmToken: resident.fcm_token,
                sourceEventId: `NOTICE:${notice.id}:${resident.id}`,
                extraData: {
                  route: "/resident/notices",
                  noticeId: notice.id.toString(),
                },
              });
            }
          }
        }
      } catch (bgError) {
        console.error("Async notice notifications error:", bgError);
      }
    });
  } catch (err) {
    console.error("Create Notice Error:", err);
    res.status(500).json({ message: err.message });
  }
};


/* ════════════════════════════════════════
   UPDATE NOTICE
════════════════════════════════════════ */
const updateNotice = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      title,
      description,
      acknowledgement_required,
      target_type,
      target_flat_id,
      notice_category_id,
      category,
    } = req.body;

    const notice = await Notice.findByPk(id);
    if (!notice) return res.status(404).json({ message: "Notice not found" });

    if (
      req.user.role !== "SUPER_ADMIN" &&
      String(notice.society_id) !== String(req.user.society_id)
    ) {
      return res.status(403).json({ message: "Access denied" });
    }

    const callerRole = req.user.activeRole || req.user.role;
    if (callerRole === "COMMITTEE_MEMBER") {
      const isCreatedByAdmin =
        notice.created_by_role === "SOCIETY_ADMIN" ||
        notice.created_by_role === "SUPER_ADMIN" ||
        !notice.created_by_role;
      const isDifferentUser =
        notice.created_by_user_id &&
        Number(notice.created_by_user_id) !== Number(req.user.id);
      if (isCreatedByAdmin || isDifferentUser) {
        return res.status(403).json({
          message: "Committee members cannot modify Admin-created notices",
        });
      }
    }

    let fileUrl = notice.file_url;
    if (req.file) {
      if (notice.file_url) {
        const { safeRemoveIfUnreferenced } = require("../utils/storageRefGuard");
        await safeRemoveIfUnreferenced(notice.file_url, { modelName: "Notice", id: notice.id }).catch(() => {});
      }
      const originalName = encodeURIComponent(req.file.originalname);
      fileUrl = `${req.file.path}?filename=${originalName}`;
    }

    let isAckRequired = notice.acknowledgement_required;
    if (acknowledgement_required !== undefined) {
      isAckRequired =
        acknowledgement_required === true || acknowledgement_required === "true";
    }

    let finalTargetType = notice.target_type || "SOCIETY";
    let finalTargetFlatId = notice.target_flat_id || null;

    if (target_type !== undefined) {
      if (target_type === "FLAT") {
        const flatIdNum = parseInt(target_flat_id || notice.target_flat_id, 10);
        if (!flatIdNum) {
          return res.status(400).json({
            message: "A specific flat must be selected for flat-targeted notices.",
          });
        }

        const verifiedFlat = await Flat.findOne({
          where: { id: flatIdNum },
          include: [
            {
              model: Block,
              where: { society_id: notice.society_id },
              required: true,
            },
          ],
        });

        if (!verifiedFlat) {
          return res.status(400).json({
            message: "The selected flat does not belong to the notice's society.",
          });
        }

        finalTargetType = "FLAT";
        finalTargetFlatId = flatIdNum;
      } else {
        finalTargetType = "SOCIETY";
        finalTargetFlatId = null;
      }
    }

    let nextCategoryId = notice.notice_category_id;
    let nextCategoryName = notice.category;
    if (notice_category_id !== undefined || category !== undefined) {
      if (notice_category_id === null || notice_category_id === "") {
        if (category) {
          const resolved = await resolveNoticeCategory(notice.society_id, null, category, notice.notice_category_id);
          if (resolved.error) return res.status(400).json({ message: resolved.error });
          nextCategoryId = resolved.cat ? resolved.cat.id : null;
          nextCategoryName = resolved.cat ? resolved.cat.name : String(category).trim();
        }
      } else {
        const resolved = await resolveNoticeCategory(notice.society_id, notice_category_id, category, notice.notice_category_id);
        if (resolved.error) return res.status(400).json({ message: resolved.error });
        nextCategoryId = resolved.cat ? resolved.cat.id : notice.notice_category_id;
        nextCategoryName = resolved.cat ? resolved.cat.name : notice.category;
      }
    }

    await notice.update({
      title: title || notice.title,
      description: description || notice.description,
      file_url: fileUrl,
      acknowledgement_required: isAckRequired,
      target_type: finalTargetType,
      target_flat_id: finalTargetFlatId,
      notice_category_id: nextCategoryId,
      category: nextCategoryName,
    });

    const updatedNotice = await Notice.findByPk(notice.id, {
      include: [
        { model: NoticeCategory, as: "noticeCategory", attributes: ["id", "name", "is_active"], required: false },
        {
          model: Flat,
          as: "targetFlat",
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
    });

    res.status(200).json(updatedNotice || notice);
  } catch (err) {
    console.error("Update Notice Error:", err);
    res.status(500).json({ message: err.message });
  }
};

/* ════════════════════════════════════════
   DELETE NOTICE
════════════════════════════════════════ */
const deleteNotice = async (req, res) => {
  try {
    const { id } = req.params;
    const notice = await Notice.findByPk(id);
    if (!notice) return res.status(404).json({ message: "Notice not found" });

    if (
      req.user.role !== "SUPER_ADMIN" &&
      String(notice.society_id) !== String(req.user.society_id)
    ) {
      return res.status(403).json({ message: "Access denied" });
    }

    const callerRole = req.user.activeRole || req.user.role;
    if (callerRole === "COMMITTEE_MEMBER") {
      const isCreatedByAdmin =
        notice.created_by_role === "SOCIETY_ADMIN" ||
        notice.created_by_role === "SUPER_ADMIN" ||
        !notice.created_by_role;
      const isDifferentUser =
        notice.created_by_user_id &&
        Number(notice.created_by_user_id) !== Number(req.user.id);
      if (isCreatedByAdmin || isDifferentUser) {
        return res.status(403).json({
          message: "Committee members cannot delete Admin-created notices",
        });
      }
    }

    if (notice.file_url) {
      const { safeRemoveIfUnreferenced } = require("../utils/storageRefGuard");
      await safeRemoveIfUnreferenced(notice.file_url, { modelName: "Notice", id: notice.id }).catch(() => {});
    }
    await NoticeAcknowledgement.destroy({ where: { notice_id: id } });
    await notice.destroy();
    res.status(200).json({ message: "Notice deleted successfully" });
  } catch (err) {
    console.error("Delete Notice Error:", err);
    res.status(500).json({ message: err.message });
  }
};

/* ════════════════════════════════════════
   GET NOTICES  (paginated + search + ack state + audience filter)
════════════════════════════════════════ */
const getNotices = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, parseInt(req.query.limit) || 10);
    const offset = (page - 1) * limit;

    const search = (req.query.search || req.query.q || "").trim();
    const targetSocId =
      req.headers["x-society-id"] ||
      req.query.society_id ||
      req.user.society_id;

    const callerRole = req.user.activeRole || req.user.role;
    const isAdminOrStaff = [
      "SUPER_ADMIN",
      "SOCIETY_ADMIN",
      "COMMITTEE_MEMBER",
      "ACCOUNTANT",
    ].includes(callerRole);

    const andConditions = [];
    if (targetSocId) {
      andConditions.push({ society_id: targetSocId });
    }

    // ── Audience Scoping for Residents / Family Members ──
    if (!isAdminOrStaff) {
      const authorizedFlatIds = await getUserAuthorizedFlatIds(
        req.user.id,
        targetSocId
      );

      const audienceOr = [
        { target_type: "SOCIETY" },
        { target_type: null },
      ];

      if (authorizedFlatIds.length > 0) {
        audienceOr.push({
          target_type: "FLAT",
          target_flat_id: { [Op.in]: authorizedFlatIds },
        });
      }

      andConditions.push({ [Op.or]: audienceOr });
    }

    if (req.query.notice_category_id) {
      const catIdNum = parseInt(req.query.notice_category_id, 10);
      if (!isNaN(catIdNum)) andConditions.push({ notice_category_id: catIdNum });
    } else if (req.query.category && req.query.category !== "ALL") {
      andConditions.push(
        sequelize.where(sequelize.fn("LOWER", sequelize.col("Notice.category")), String(req.query.category).trim().toLowerCase())
      );
    }

    if (search) {
      andConditions.push({
        [Op.or]: [
          { title: { [Op.like]: `%${search}%` } },
          { description: { [Op.like]: `%${search}%` } },
        ],
      });
    }

    const where = andConditions.length > 0 ? { [Op.and]: andConditions } : {};

    const { count, rows: notices } = await Notice.findAndCountAll({
      where,
      include: [
        { model: NoticeCategory, as: "noticeCategory", attributes: ["id", "name", "is_active"], required: false },
        {
          model: Flat,
          as: "targetFlat",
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

    const totalAll = search
      ? await Notice.count({
        where:
          andConditions.filter((c) => !c[Op.or] || c[Op.or][0]?.title === undefined).length > 0
            ? {
              [Op.and]: andConditions.filter(
                (c) => !c[Op.or] || c[Op.or][0]?.title === undefined
              ),
            }
            : {},
      })
      : count;

    // Attach acknowledgement status for logged-in user
    const noticeIds = notices.map((n) => n.id);
    const acks =
      noticeIds.length > 0
        ? await NoticeAcknowledgement.findAll({
          where: { notice_id: noticeIds, user_id: req.user.id },
        })
        : [];
    const ackMap = Object.fromEntries(acks.map((a) => [a.notice_id, a]));

    const decoratedNotices = notices.map((n) => {
      const noticeJson = n.toJSON();
      const ack = ackMap[n.id];

      let status = "NOT_REQUIRED";
      if (n.acknowledgement_required) {
        if (!ack || !ack.viewed_at) {
          status = "NOT_VIEWED";
        } else if (!ack.acknowledged_at) {
          status = "VIEWED_NOT_ACKNOWLEDGED";
        } else {
          status = "ACKNOWLEDGED";
        }
      }

      noticeJson.acknowledgement_status = status;
      noticeJson.viewed_at = ack?.viewed_at || null;
      noticeJson.acknowledged_at = ack?.acknowledged_at || null;
      return noticeJson;
    });

    res.status(200).json({
      data: decoratedNotices,
      pagination: {
        currentPage: page,
        totalPages: Math.ceil(count / limit),
        totalItems: count,
        limit,
      },
      totalAll,
    });
  } catch (err) {
    console.error("Get Notices Error:", err);
    res.status(500).json({ message: err.message });
  }
};

/* ════════════════════════════════════════
   VIEW NOTICE (Record viewed_at)
════════════════════════════════════════ */
const viewNotice = async (req, res) => {
  try {
    const { id } = req.params;
    const notice = await Notice.findByPk(id);
    if (!notice) return res.status(404).json({ message: "Notice not found" });

    const isSocAuthorized = await isUserAuthorizedForSociety(
      req.user,
      notice.society_id,
      req.headers["x-society-id"]
    );
    if (!isSocAuthorized) {
      return res.status(403).json({ message: "Access denied" });
    }

    const callerRole = req.user.activeRole || req.user.role;
    const isAdminOrStaff = [
      "SUPER_ADMIN",
      "SOCIETY_ADMIN",
      "COMMITTEE_MEMBER",
      "ACCOUNTANT",
    ].includes(callerRole);

    if (!isAdminOrStaff && notice.target_type === "FLAT") {
      const isAuthorized = await isUserAuthorizedForFlat(
        req.user.id,
        notice.target_flat_id,
        notice.society_id
      );
      if (!isAuthorized) {
        return res.status(403).json({ message: "Access denied" });
      }
    }

    let ack = await NoticeAcknowledgement.findOne({
      where: { notice_id: id, user_id: req.user.id },
    });

    const now = new Date();
    if (!ack) {
      ack = await NoticeAcknowledgement.create({
        notice_id: id,
        user_id: req.user.id,
        viewed_at: now,
      });
    } else if (!ack.viewed_at) {
      ack.viewed_at = now;
      await ack.save();
    }

    let status = "NOT_REQUIRED";
    if (notice.acknowledgement_required) {
      if (!ack.viewed_at) status = "NOT_VIEWED";
      else if (!ack.acknowledged_at) status = "VIEWED_NOT_ACKNOWLEDGED";
      else status = "ACKNOWLEDGED";
    }

    res.status(200).json({
      success: true,
      acknowledgement_status: status,
      viewed_at: ack.viewed_at,
      acknowledged_at: ack.acknowledged_at,
    });
  } catch (err) {
    console.error("View Notice Error:", err);
    res.status(500).json({ message: err.message });
  }
};

/* ════════════════════════════════════════
   ACKNOWLEDGE NOTICE (Record acknowledged_at)
════════════════════════════════════════ */
const acknowledgeNotice = async (req, res) => {
  try {
    const { id } = req.params;
    const notice = await Notice.findByPk(id);
    if (!notice) return res.status(404).json({ message: "Notice not found" });

    const isSocAuthorized = await isUserAuthorizedForSociety(
      req.user,
      notice.society_id,
      req.headers["x-society-id"]
    );
    if (!isSocAuthorized) {
      return res.status(403).json({ message: "Access denied" });
    }

    const callerRole = req.user.activeRole || req.user.role;
    const isAdminOrStaff = [
      "SUPER_ADMIN",
      "SOCIETY_ADMIN",
      "COMMITTEE_MEMBER",
      "ACCOUNTANT",
    ].includes(callerRole);

    if (!isAdminOrStaff && notice.target_type === "FLAT") {
      const isAuthorized = await isUserAuthorizedForFlat(
        req.user.id,
        notice.target_flat_id,
        notice.society_id
      );
      if (!isAuthorized) {
        return res.status(403).json({ message: "Access denied" });
      }
    }

    if (!notice.acknowledgement_required) {
      return res
        .status(400)
        .json({ message: "Acknowledgement is not required for this notice" });
    }

    let ack = await NoticeAcknowledgement.findOne({
      where: { notice_id: id, user_id: req.user.id },
    });

    const now = new Date();
    if (!ack) {
      ack = await NoticeAcknowledgement.create({
        notice_id: id,
        user_id: req.user.id,
        viewed_at: now,
        acknowledged_at: now,
      });
    } else {
      if (!ack.viewed_at) ack.viewed_at = now;
      if (!ack.acknowledged_at) ack.acknowledged_at = now;
      await ack.save();
    }

    if (global.io) {
      global.io.to(`user_${req.user.id}`).emit("notice_acknowledged", {
        notice_id: Number(id),
        user_id: req.user.id,
        acknowledgement_status: "ACKNOWLEDGED",
        acknowledged_at: ack.acknowledged_at,
      });

      global.io.to(`society_${notice.society_id}`).emit("notice_acknowledgement_updated", {
        notice_id: Number(id),
        user_id: req.user.id,
        acknowledgement_status: "ACKNOWLEDGED",
        acknowledged_at: ack.acknowledged_at,
      });
    }

    res.status(200).json({
      success: true,
      message: "Notice acknowledged successfully",
      acknowledgement_status: "ACKNOWLEDGED",
      viewed_at: ack.viewed_at,
      acknowledged_at: ack.acknowledged_at,
    });
  } catch (err) {
    console.error("Acknowledge Notice Error:", err);
    res.status(500).json({ message: err.message });
  }
};

/* ════════════════════════════════════════
   GET NOTICE ACKNOWLEDGEMENTS HISTORY
   Authorized for SUPER_ADMIN, SOCIETY_ADMIN, COMMITTEE_MEMBER, ACCOUNTANT.
   Rejects residents with 403 Forbidden.
════════════════════════════════════════ */
const getNoticeAcknowledgements = async (req, res) => {
  try {
    const { id } = req.params;
    const { search, status } = req.query;

    const notice = await Notice.findByPk(id);
    if (!notice) return res.status(404).json({ message: "Notice not found" });

    const userRoles = new Set(req.user.roles || []);
    if (req.user.role) userRoles.add(req.user.role);
    if (req.user.activeRole) userRoles.add(req.user.activeRole);
    if (req.user.is_committee_member || req.user.is_committee) {
      userRoles.add("COMMITTEE_MEMBER");
    }
    if (userRoles.has("SOCIETY_ADMIN")) {
      userRoles.add("COMMITTEE_MEMBER");
    }

    let hasAccountantAccess = userRoles.has("ACCOUNTANT");
    if (!hasAccountantAccess && req.user.id) {
      const assignment = await AccountantAssignment.findOne({
        where: { user_id: req.user.id, status: "ACTIVE" },
      });
      if (assignment) hasAccountantAccess = true;
    }

    const isAllowed =
      userRoles.has("SUPER_ADMIN") ||
      userRoles.has("SOCIETY_ADMIN") ||
      userRoles.has("COMMITTEE_MEMBER") ||
      userRoles.has("COMMITTEE") ||
      hasAccountantAccess;

    if (!isAllowed) {
      return res.status(403).json({
        message: "Access denied: Resident cannot view acknowledgement history",
      });
    }

    if (
      !userRoles.has("SUPER_ADMIN") &&
      String(notice.society_id) !== String(req.user.society_id)
    ) {
      return res.status(403).json({
        message: "Access denied: Notice belongs to another society",
      });
    }

    // Find intended recipients.
    //
    // The audience must be resolved from real society membership, not from
    // `users.society_id` — that column only stores a user's PRIMARY society,
    // so a multi-society resident (e.g. someone who owns a flat here but whose
    // primary society is another one) was silently dropped from the report
    // even though their acknowledgement had been recorded. The resident-side
    // audience check (getUserAuthorizedFlatIds) is membership based, so the
    // admin-side report has to use the same source of truth.
    const societyMemberIds = await getSocietyMemberUserIds(notice.society_id);
    const societyMemberIdSet = new Set(societyMemberIds);

    const recipientsWhere = {
      status: "ACTIVE",
    };

    if (notice.target_type === "FLAT" && notice.target_flat_id) {
      const flatAuthorizedUserIds = await getFlatAuthorizedUserIds(
        notice.target_flat_id,
        notice.society_id
      );
      const audienceIds = flatAuthorizedUserIds.filter((id) =>
        societyMemberIdSet.has(Number(id))
      );
      recipientsWhere.id = { [Op.in]: audienceIds.length ? audienceIds : [-1] };
    } else {
      recipientsWhere.id = {
        [Op.in]: societyMemberIds.length ? societyMemberIds : [-1],
      };
      recipientsWhere.role = {
        [Op.in]: [
          "RESIDENT",
          "FAMILY_MEMBER",
          "COMMITTEE_MEMBER",
          "SOCIETY_ADMIN",
        ],
      };
    }

    if (search && search.trim()) {
      recipientsWhere[Op.or] = [
        { name: { [Op.like]: `%${search.trim()}%` } },
        { email: { [Op.like]: `%${search.trim()}%` } },
      ];
    }

    const recipients = await User.findAll({
      where: recipientsWhere,
      attributes: ["id", "name", "email", "phone", "role", "roles", "resident_type"],
      order: [["name", "ASC"]],
    });

    const recipientIds = recipients.map((r) => r.id);

    // Fetch FlatMemberships for flat numbers & roles
    const memberships =
      recipientIds.length > 0
        ? await FlatMembership.findAll({
          where: { user_id: { [Op.in]: recipientIds }, is_current: true },
          include: [{ model: Flat, attributes: ["id", "flat_number"] }],
        })
        : [];

    const HouseHoldMember = require("../models/HouseHoldMember");
    const householdMembers =
      recipientIds.length > 0
        ? await HouseHoldMember.findAll({
          where: { user_id: { [Op.in]: recipientIds } },
          include: [{ model: Flat, attributes: ["id", "flat_number"] }],
        })
        : [];

    const directFlats =
      recipientIds.length > 0
        ? await Flat.findAll({
          where: { resident_id: { [Op.in]: recipientIds } },
          attributes: ["id", "flat_number", "resident_id"],
        })
        : [];

    const flatMap = {};
    const roleTypeMap = {};

    memberships.forEach((m) => {
      if (m.Flat?.flat_number && !flatMap[m.user_id]) {
        flatMap[m.user_id] = m.Flat.flat_number;
      }
      if (m.role && !roleTypeMap[m.user_id]) {
        roleTypeMap[m.user_id] = m.role;
      }
    });

    householdMembers.forEach((h) => {
      if (h.Flat?.flat_number && !flatMap[h.user_id]) {
        flatMap[h.user_id] = h.Flat.flat_number;
      }
      if (!roleTypeMap[h.user_id]) {
        roleTypeMap[h.user_id] = "FAMILY_MEMBER";
      }
    });

    directFlats.forEach((f) => {
      if (f.flat_number && !flatMap[f.resident_id]) {
        flatMap[f.resident_id] = f.flat_number;
      }
      if (!roleTypeMap[f.resident_id]) {
        roleTypeMap[f.resident_id] = "OWNER";
      }
    });

    // For a flat-targeted notice the target flat is the authoritative unit.
    if (notice.target_type === "FLAT" && notice.target_flat_id) {
      const targetFlat = await Flat.findByPk(notice.target_flat_id, {
        attributes: ["id", "flat_number"],
      });
      if (targetFlat?.flat_number) {
        const targetUserIds = await getFlatAuthorizedUserIds(
          notice.target_flat_id,
          notice.society_id
        );
        targetUserIds.forEach((uid) => {
          flatMap[uid] = targetFlat.flat_number;
        });
      }
    }

    // Fetch acknowledgements
    const acks =
      recipientIds.length > 0
        ? await NoticeAcknowledgement.findAll({
          where: { notice_id: id, user_id: { [Op.in]: recipientIds } },
        })
        : [];
    const ackMap = Object.fromEntries(acks.map((a) => [a.user_id, a]));

    let total = recipients.length;
    let viewedCount = 0;
    let ackCount = 0;

    let userList = recipients.map((r) => {
      const ack = ackMap[r.id];
      let userStatus = "NOT_VIEWED";
      if (ack && ack.acknowledged_at) {
        userStatus = "ACKNOWLEDGED";
        ackCount++;
        viewedCount++;
      } else if (ack && ack.viewed_at) {
        userStatus = "VIEWED_NOT_ACKNOWLEDGED";
        viewedCount++;
      }

      const membershipRole = roleTypeMap[r.id];
      let effectiveType = "OWNER";
      let roleLabel = "Owner";

      if (r.role === "FAMILY_MEMBER" || membershipRole === "FAMILY_MEMBER") {
        effectiveType = "FAMILY_MEMBER";
        roleLabel = "Family Member";
      } else if (membershipRole === "TENANT" || r.resident_type === "TENANT") {
        effectiveType = "TENANT";
        roleLabel = "Tenant";
      } else if (membershipRole === "OWNER" || r.resident_type === "OWNER" || flatMap[r.id]) {
        effectiveType = "OWNER";
        roleLabel = "Owner";
      } else if (r.role === "COMMITTEE_MEMBER") {
        effectiveType = "COMMITTEE_MEMBER";
        roleLabel = "Committee Member";
      } else if (r.role === "SOCIETY_ADMIN") {
        effectiveType = "SOCIETY_ADMIN";
        roleLabel = "Society Admin";
      } else if (r.role === "GUARD") {
        effectiveType = "GUARD";
        roleLabel = "Guard";
      }

      return {
        user_id: r.id,
        name: r.name,
        email: r.email,
        phone: r.phone,
        role: r.role,
        resident_type: effectiveType,
        role_label: roleLabel,
        flat_number: flatMap[r.id] || "—",
        viewed_at: ack?.viewed_at || null,
        acknowledged_at: ack?.acknowledged_at || null,
        status: userStatus,
      };
    });

    // Apply status filter
    if (status && status !== "ALL") {
      if (status === "ACKNOWLEDGED") {
        userList = userList.filter((u) => u.status === "ACKNOWLEDGED");
      } else if (status === "VIEWED" || status === "VIEWED_NOT_ACKNOWLEDGED") {
        userList = userList.filter(
          (u) => u.status === "VIEWED_NOT_ACKNOWLEDGED"
        );
      } else if (status === "NOT_VIEWED") {
        userList = userList.filter((u) => u.status === "NOT_VIEWED");
      } else if (status === "PENDING") {
        userList = userList.filter((u) => u.status !== "ACKNOWLEDGED");
      }
    }

    res.status(200).json({
      notice: {
        id: notice.id,
        title: notice.title,
        description: notice.description,
        acknowledgement_required: Boolean(notice.acknowledgement_required),
        target_type: notice.target_type,
        target_flat_id: notice.target_flat_id,
        created_at: notice.created_at,
      },
      summary: {
        total,
        viewed: viewedCount,
        acknowledged: ackCount,
        pending: total - ackCount,
      },
      users: userList,
    });
  } catch (err) {
    console.error("Get Notice Acknowledgements Error:", err);
    res.status(500).json({ message: err.message });
  }
};

module.exports = {
  createNotice,
  updateNotice,
  deleteNotice,
  getNotices,
  viewNotice,
  acknowledgeNotice,
  getNoticeAcknowledgements,
};
