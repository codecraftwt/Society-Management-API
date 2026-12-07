const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { Op } = require("sequelize");
const sequelize = require("../config/db");
const {
  Flat,
  Block,
  User,
  UserSociety,
  UserSocietyRole,
  FlatMembership,
  ResidentHistory,
  UserDocuments,
} = require("../models");
const { createRentConfig } = require("./tenantRentService");

async function assignTenantToVacantFlat(input) {
  return sequelize.transaction(async (transaction) => {
    const flat = await Flat.findOne({
      where: { id: input.flatId },
      include: [{ model: Block, required: true }],
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!flat || String(flat.Block.society_id) !== String(input.societyId)) {
      const e = new Error("Flat not found in society");
      e.status = 403;
      throw e;
    }

    const activeMembership = await FlatMembership.findOne({
      where: { flat_id: flat.id, is_current: true },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    const activeHistory = await ResidentHistory.findOne({
      where: { flat_id: flat.id, is_current: true },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (flat.resident_id || flat.occupancy_status !== "VACANT" || activeMembership || activeHistory) {
      const e = new Error("Target flat is not completely vacant");
      e.status = 409;
      throw e;
    }

    const mode = String(input.mode || "new").toLowerCase();
    const existing = mode === "existing";
    let user;
    let generatedPassword = null;

    if (existing) {
      if (!input.existingUserId) {
        const e = new Error("existing_user_id is required");
        e.status = 400;
        throw e;
      }
      user = await User.findByPk(input.existingUserId, { lock: transaction.LOCK.UPDATE, transaction });
      if (!user) {
        const e = new Error("Tenant user not found");
        e.status = 404;
        throw e;
      }
      if (user.status !== "ACTIVE" || user.approval_status !== "APPROVED") {
        const e = new Error("Selected user account is not active and approved");
        e.status = 409;
        throw e;
      }
      if (user.resident_type === "OWNER" || user.role !== "RESIDENT") {
        const e = new Error("User cannot be assigned as tenant");
        e.status = 409;
        throw e;
      }

      const activeSocietyRow = await UserSociety.findOne({
        where: { user_id: user.id, society_id: input.societyId, membership_status: "ACTIVE" },
        transaction,
      });
      if (!activeSocietyRow && String(user.society_id) !== String(input.societyId)) {
        const e = new Error("Selected resident does not belong to this society");
        e.status = 403;
        throw e;
      }

      const ownerElsewhere = await FlatMembership.findOne({
        where: { user_id: user.id, role: "OWNER", is_current: true },
        transaction,
      });
      if (ownerElsewhere) {
        const e = new Error("OWNER account cannot be converted to tenant");
        e.status = 409;
        throw e;
      }

      const tenantElsewhere = await FlatMembership.findOne({
        where: { user_id: user.id, role: "TENANT", is_current: true },
        transaction,
      });
      if (tenantElsewhere) {
        const e = new Error("User already has an active tenant membership");
        e.status = 409;
        throw e;
      }
    } else {
      const cleanName = String(input.name || "").trim();
      const cleanEmail = String(input.email || "").trim().toLowerCase();
      const cleanPhone = String(input.phone || "").trim();
      if (!cleanName || !cleanEmail || !cleanPhone) {
        const e = new Error("Tenant name, email and phone are required");
        e.status = 400;
        throw e;
      }
      if (await User.findOne({ where: { email: cleanEmail }, transaction })) {
        const e = new Error("Email already exists. Please select the existing resident instead.");
        e.status = 409;
        throw e;
      }
      const rawPassword =
        input.password && String(input.password).trim().length >= 6
          ? String(input.password).trim()
          : `Mazi@${crypto.randomBytes(4).toString("hex")}`;
      generatedPassword = rawPassword;

      user = await User.create(
        {
          name: cleanName,
          email: cleanEmail,
          phone: cleanPhone,
          password: await bcrypt.hash(rawPassword, 8),
          role: "RESIDENT",
          roles: ["RESIDENT"],
          resident_type: "TENANT",
          society_id: input.societyId,
          approval_status: "APPROVED",
          status: "ACTIVE",
          profile_picture: input.profilePhoto?.path || null,
          profile_picture_public_id: input.profilePhoto?.filename || null,
        },
        { transaction }
      );
    }

    // KYC verification / persistence (aadhar & pan mandatory)
    const existingDocs = await UserDocuments.findOne({ where: { user_id: user.id }, transaction });
    const hasExistingKyc = Boolean(existingDocs?.aadhar_url && existingDocs?.pan_url);
    const hasUploadedAadhar = Boolean(input.aadharFile?.path);
    const hasUploadedPan = Boolean(input.panFile?.path);
    let kycReused = false;

    if (hasUploadedAadhar || hasUploadedPan) {
      const nextAadharUrl = input.aadharFile?.path || existingDocs?.aadhar_url;
      const nextAadharId = input.aadharFile?.filename || existingDocs?.aadhar_public_id;
      const nextPanUrl = input.panFile?.path || existingDocs?.pan_url;
      const nextPanId = input.panFile?.filename || existingDocs?.pan_public_id;
      if (!nextAadharUrl || !nextPanUrl) {
        const e = new Error("Both Aadhaar and PAN documents are required");
        e.status = 400;
        throw e;
      }
      if (existingDocs) {
        await existingDocs.update(
          {
            aadhar_url: nextAadharUrl,
            aadhar_public_id: nextAadharId,
            pan_url: nextPanUrl,
            pan_public_id: nextPanId,
          },
          { transaction }
        );
      } else {
        await UserDocuments.create(
          {
            user_id: user.id,
            aadhar_url: nextAadharUrl,
            aadhar_public_id: nextAadharId,
            pan_url: nextPanUrl,
            pan_public_id: nextPanId,
          },
          { transaction }
        );
      }
    } else if (existing && hasExistingKyc) {
      kycReused = true;
    } else {
      const e = new Error("Both Aadhaar and PAN documents are required");
      e.status = 400;
      throw e;
    }

    const [userSociety] = await UserSociety.findOrCreate({
      where: { user_id: user.id, society_id: input.societyId },
      defaults: {
        membership_status: "ACTIVE",
        resident_type: "TENANT",
        source: "ADMIN_ASSIGNMENT",
      },
      transaction,
    });
    if (userSociety.membership_status !== "ACTIVE" || !userSociety.resident_type) {
      await userSociety.update(
        {
          membership_status: "ACTIVE",
          resident_type: userSociety.resident_type || "TENANT",
        },
        { transaction }
      );
    }

    await UserSocietyRole.findOrCreate({
      where: { user_society_id: userSociety.id, role: "RESIDENT" },
      defaults: { user_society_id: userSociety.id, role: "RESIDENT" },
      transaction,
    });

    const [membership] = await FlatMembership.findOrCreate({
      where: { flat_id: flat.id, user_id: user.id, role: "TENANT" },
      defaults: {
        society_id: input.societyId,
        is_current: true,
        is_staying: true,
        pays_maintenance: true,
        move_in_date: input.moveInDate || new Date(),
        move_out_date: input.moveOutDate || null,
      },
      transaction,
    });
    if (!membership.is_current) {
      await membership.update(
        {
          society_id: input.societyId,
          is_current: true,
          is_staying: true,
          pays_maintenance: true,
          move_in_date: input.moveInDate || new Date(),
          move_out_date: input.moveOutDate || null,
        },
        { transaction }
      );
    }

    await Flat.update(
      { resident_id: user.id, occupancy_status: "RENTED" },
      { where: { id: flat.id }, transaction }
    );

    await ResidentHistory.findOrCreate({
      where: { flat_id: flat.id, user_id: user.id, is_current: true },
      defaults: { move_in_date: input.moveInDate || new Date() },
      transaction,
    });

    const rent = await createRentConfig(transaction, {
      society_id: input.societyId,
      flat_id: flat.id,
      tenant_user_id: user.id,
      flat_membership_id: membership.id,
      monthly_rent: input.monthlyRent,
      currency: input.currency || "INR",
      effective_from: input.moveInDate || new Date(),
      created_by_user_id: input.createdByUserId,
      is_active: true,
    });

    return { user, flat, membership, rent, kycReused, generatedPassword, isNewUser: !existing };
  });
}

module.exports = { assignTenantToVacantFlat };
