const User = require("../models/User");
const Society = require("../models/Society");
const Flat = require("../models/Flat");
const FlatMembership = require("../models/FlatMembership");
const { assignTenantToVacantFlat } = require("../services/tenantAssignmentService");
const ResidentHistory = require("../models/ResidentHistory");
const Block = require("../models/Block");
const Floor = require("../models/Floor");
const ParkingSlot = require("../models/ParkingSlot");
const UserSociety = require("../models/UserSociety");
const UserSocietyRole = require("../models/UserSocietyRole");
const { Op } = require("sequelize");
const sequelize = require("../config/db");
const transporter = require("../utils/mailer");
const { resolveSocietyAdminContact } = require("../utils/approvalGuard");
const notificationService = require("../services/notificationService");
const { sendCredentialsEmail } = require("../utils/emailService");
const { removeLocalFile } = require("../services/localStorageService");

/* =====
    EMAIL HELPERS
    ===== */
const escapeEmailHtml = (value) => String(value ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#039;");

async function sendApprovalEmail(toEmail, userName, society, residentType, flats = []) {
  if (!transporter) return;
  const appName = process.env.APP_NAME || "SocietyApp";

  await transporter.sendMail({
    from: `"${appName}" <${process.env.MAIL_USER}>`,
    to: toEmail,
    subject: `🎉 Welcome to ${society?.name || "your society"} — Registration Approved!`,
    html: `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:0;background:#f4f6fb;font-family:'Inter',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 16px;">
    <tr><td align="center">
      <table width="100%" style="max-width:480px;background:#ffffff;border-radius:20px;overflow:hidden;box-shadow:0 4px 24px rgba(15,23,42,0.08);">
        
        <!-- Top gradient bar -->
        <tr><td style="height:4px;background:linear-gradient(90deg,#16a34a,#22c55e,#4ade80);"></td></tr>
        
        <tr><td style="padding:36px 36px 28px;">
          
          <!-- Icon -->
          <div style="text-align:center;margin-bottom:24px;">
            <div style="display:inline-block;width:72px;height:72px;border-radius:50%;background:linear-gradient(135deg,#dcfce7,#bbf7d0);border:1.5px solid rgba(34,197,94,0.35);line-height:72px;font-size:32px;text-align:center;">
              ✅
            </div>
          </div>

          <!-- Heading -->
          <h2 style="margin:0 0 8px;text-align:center;font-size:22px;font-weight:700;color:#0f172a;letter-spacing:-0.02em;">
            You're In! Registration Approved
          </h2>
          <p style="margin:0 0 24px;text-align:center;color:#64748b;font-size:14px;line-height:1.6;">
            Hi <strong>${userName}</strong>, great news — your registration request
            for <strong>${escapeEmailHtml(society?.name || "your society")}</strong> has been <strong style="color:#16a34a;">approved</strong>!
          </p>

          <!-- Green info box -->
          <div style="background:linear-gradient(135deg,#f0fdf4,#dcfce7);border:1.5px solid rgba(34,197,94,0.3);border-radius:16px;padding:24px;text-align:center;margin-bottom:24px;">
            <p style="margin:0 0 6px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.12em;color:#15803d;">
              Society
            </p>
            <p style="margin:0;font-size:20px;font-weight:800;color:#14532d;letter-spacing:-0.01em;">
              ${escapeEmailHtml(society?.name || "your society")}
            </p>
          </div>

          <div style="background:#151c35;border-radius:14px;padding:18px 20px;margin-bottom:24px;color:#fff;text-align:left;">
            <p style="margin:0 0 12px;color:#aeb8d8;font-size:11px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;">Panel access</p>
            <p style="margin:0;color:#dbe2ff;font-size:12px;">Role</p>
            <p style="margin:4px 0 12px;font-size:16px;font-weight:700;">${escapeEmailHtml(residentType || "RESIDENT")}</p>
            <p style="margin:0;color:#dbe2ff;font-size:12px;">Registered email</p>
            <p style="margin:4px 0 0;font-size:14px;font-weight:700;word-break:break-word;">${escapeEmailHtml(toEmail)}</p>
            <p style="margin:12px 0 0;color:#f1d58a;font-size:12px;line-height:1.5;">Use the password created during registration. For security, passwords are never included in approval emails.</p>
          </div>

          <div style="background:#f8f7ff;border:1px solid #e4e1fb;border-radius:14px;padding:18px 12px;margin-bottom:24px;text-align:left;">
            <p style="margin:0 8px 12px;font-size:16px;font-weight:800;color:#20263a;">Flat &amp; parking details</p>
            <table width="100%" cellpadding="0" cellspacing="0" style="font-size:12px;"><thead><tr style="color:#778198;text-transform:uppercase;font-size:10px;text-align:left;"><th style="padding:7px 8px;">Wing / Block</th><th style="padding:7px 8px;">Floor</th><th style="padding:7px 8px;">Flat</th><th style="padding:7px 8px;">Parking</th></tr></thead><tbody>${flats.length ? flats.map((flat) => `<tr><td style="padding:9px 8px;border-top:1px solid #e8e6f5;">${escapeEmailHtml(flat.block_name || "—")}</td><td style="padding:9px 8px;border-top:1px solid #e8e6f5;">${escapeEmailHtml(flat.floor_number || "—")}</td><td style="padding:9px 8px;border-top:1px solid #e8e6f5;font-weight:700;">${escapeEmailHtml(flat.flat_number || "—")}</td><td style="padding:9px 8px;border-top:1px solid #e8e6f5;">${escapeEmailHtml(flat.parking || "Not assigned")}</td></tr>`).join("") : `<tr><td colspan="4" style="padding:10px 8px;color:#64748b;">No flat details available.</td></tr>`}</tbody></table>
          </div>

          <!-- Steps -->
          <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:18px 20px;margin-bottom:20px;">
            <p style="margin:0 0 12px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#475569;">
              Next Steps
            </p>
            <table width="100%" cellpadding="0" cellspacing="0">
              <tr>
                <td style="padding:5px 0;font-size:13px;color:#334155;">
                  <span style="color:#22c55e;font-weight:700;margin-right:8px;">1.</span>
                  Open the <strong>${appName}</strong> app
                </td>
              </tr>
              <tr>
                <td style="padding:5px 0;font-size:13px;color:#334155;">
                  <span style="color:#22c55e;font-weight:700;margin-right:8px;">2.</span>
                  Login with your registered email &amp; password
                </td>
              </tr>
              <tr>
                <td style="padding:5px 0;font-size:13px;color:#334155;">
                  <span style="color:#22c55e;font-weight:700;margin-right:8px;">3.</span>
                  Verify the OTP sent to your email
                </td>
              </tr>
              <tr>
                <td style="padding:5px 0;font-size:13px;color:#334155;">
                  <span style="color:#22c55e;font-weight:700;margin-right:8px;">4.</span>
                  Access your resident dashboard 🎉
                </td>
              </tr>
            </table>
          </div>

          <p style="margin:0;font-size:12px;color:#94a3b8;text-align:center;line-height:1.6;">
            Welcome to the community! If you have any questions, please contact your society admin.
          </p>

        </td></tr>

        <!-- Footer -->
        <tr><td style="padding:16px 36px;border-top:1px solid #f1f5f9;text-align:center;">
          <p style="margin:0;font-size:11px;color:#cbd5e1;">
            &copy; ${new Date().getFullYear()} ${appName}. All rights reserved.
          </p>
        </td></tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`,
  });
}

async function sendRejectionEmail(toEmail, userName, societyName, reason, adminContact) {
  if (!transporter) return;
  const appName = process.env.APP_NAME || "SocietyApp";

  await transporter.sendMail({
    from: `"${appName}" <${process.env.MAIL_USER}>`,
    to: toEmail,
    subject: `Registration Update — ${societyName}`,
    html: `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:0;background:#f4f6fb;font-family:'Inter',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 16px;">
    <tr><td align="center">
      <table width="100%" style="max-width:480px;background:#ffffff;border-radius:20px;overflow:hidden;box-shadow:0 4px 24px rgba(15,23,42,0.08);">

        <!-- Top gradient bar -->
        <tr><td style="height:4px;background:linear-gradient(90deg,#dc2626,#ef4444,#f87171);"></td></tr>

        <tr><td style="padding:36px 36px 28px;">

          <!-- Icon -->
          <div style="text-align:center;margin-bottom:24px;">
            <div style="display:inline-block;width:72px;height:72px;border-radius:50%;background:linear-gradient(135deg,#fef2f2,#fee2e2);border:1.5px solid rgba(239,68,68,0.35);line-height:72px;font-size:32px;text-align:center;">
              ❌
            </div>
          </div>

          <!-- Heading -->
          <h2 style="margin:0 0 8px;text-align:center;font-size:22px;font-weight:700;color:#0f172a;letter-spacing:-0.02em;">
            Registration Not Approved
          </h2>
          <p style="margin:0 0 24px;text-align:center;color:#64748b;font-size:14px;line-height:1.6;">
            Hi <strong>${userName}</strong>, unfortunately your registration request
            for <strong>${societyName}</strong> has been <strong style="color:#dc2626;">rejected</strong>
            by the society admin.
          </p>

          <!-- Reason box -->
          <div style="background:linear-gradient(135deg,#fef2f2,#fee2e2);border:1.5px solid rgba(239,68,68,0.28);border-radius:16px;padding:24px;margin-bottom:24px;">
            <p style="margin:0 0 8px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.12em;color:#b91c1c;">
              Reason for Rejection
            </p>
            <p style="margin:0;font-size:15px;font-weight:600;color:#7f1d1d;line-height:1.5;">
              ${reason}
            </p>
          </div>

          <!-- What to do box -->
          <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:18px 20px;margin-bottom:20px;">
            <p style="margin:0 0 12px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#475569;">
              What can you do?
            </p>
            <table width="100%" cellpadding="0" cellspacing="0">
              <tr>
                <td style="padding:5px 0;font-size:13px;color:#334155;">
                  <span style="color:#ef4444;font-weight:700;margin-right:8px;">•</span>
                  Contact your society admin for clarification
                </td>
              </tr>
              <tr>
                <td style="padding:5px 0;font-size:13px;color:#334155;">
                  <span style="color:#ef4444;font-weight:700;margin-right:8px;">•</span>
                  Verify your flat number and personal details
                </td>
              </tr>
              <tr>
                <td style="padding:5px 0;font-size:13px;color:#334155;">
                  <span style="color:#ef4444;font-weight:700;margin-right:8px;">•</span>
                  Re-register once the issue is resolved
                </td>
              </tr>
            </table>
          </div>

          <p style="margin:0;font-size:12px;color:#94a3b8;text-align:center;line-height:1.6;">
            If you believe this is a mistake, please reach out to your society admin directly.
          </p>

          ${adminContact && (adminContact.email || adminContact.phone)
        ? `
          <!-- Admin contact -->
          <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:18px 20px;margin:0 0 16px;">
            <p style="margin:0 0 10px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#475569;">
              Contact for Assistance
            </p>
            <p style="margin:0;font-size:14px;color:#334155;line-height:1.7;">
              ${adminContact.name || "Society Admin"}
              ${adminContact.email ? `<br/>Email: <a href="mailto:${adminContact.email}" style="color:#2563eb;">${adminContact.email}</a>` : ""}
              ${adminContact.phone ? `<br/>Phone: <a href="tel:${adminContact.phone}" style="color:#2563eb;">${adminContact.phone}</a>` : ""}
            </p>
          </div>`
        : ""
      }

        </td></tr>

        <!-- Footer -->
        <tr><td style="padding:16px 36px;border-top:1px solid #f1f5f9;text-align:center;">
          <p style="margin:0;font-size:11px;color:#cbd5e1;">
            &copy; ${new Date().getFullYear()} ${appName}. All rights reserved.
          </p>
        </td></tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`,
  });
}

exports.approveResident = async (req, res) => {
  // Start a database transaction for data consistency
  const transaction = await sequelize.transaction();

  try {
    const { userId } = req.params;

    if (!userId) return res.status(400).json({ message: "User ID missing" });
    const callerRole = req.user.activeRole || req.user.role;
    if (!["SOCIETY_ADMIN", "SUPER_ADMIN", "COMMITTEE_MEMBER"].includes(callerRole)) {
      return res.status(403).json({ message: "Access denied. Admin or Committee Member required." });
    }
    const isSuperAdmin = req.user.activeRole === "SUPER_ADMIN" || req.user.role === "SUPER_ADMIN" ||
      (Array.isArray(req.user.roles) && req.user.roles.includes("SUPER_ADMIN"));

    const resident = await User.findByPk(userId, { transaction });
    if (!resident) {
      await transaction.rollback();
      return res.status(404).json({ message: "Resident not found" });
    }

    // Target society being approved (defaults to caller's society or resident's society)
    const targetSocietyId = Number(req.body?.society_id || req.query?.society_id || req.user.society_id || resident.society_id);

    // Check if resident has a membership in target society
    const userSocTarget = await UserSociety.findOne({
      where: { user_id: resident.id, society_id: targetSocietyId },
      transaction,
    });

    if (!isSuperAdmin && Number(req.user.society_id) !== targetSocietyId) {
      await transaction.rollback();
      return res.status(403).json({ message: "Invalid society access" });
    }

    if (!isSuperAdmin && !userSocTarget && Number(resident.society_id) !== targetSocietyId) {
      await transaction.rollback();
      return res.status(403).json({ message: "Resident is not registered in your society" });
    }

    // 1. Activate Account with Approval Audit
    const isSocietyAdmin =
      resident.role === "SOCIETY_ADMIN" ||
      (Array.isArray(resident.roles) && resident.roles.includes("SOCIETY_ADMIN"));

    resident.approval_status = "APPROVED";
    resident.status = "ACTIVE";
    if (!isSocietyAdmin) {
      resident.role = "RESIDENT";
    }
    if (!resident.resident_type) {
      resident.resident_type = userSocTarget?.resident_type || "OWNER";
    }
    resident.rejection_reason = null;
    resident.approved_by_user_id = req.user.id;
    resident.approved_by_name = req.user.name || (callerRole === "COMMITTEE_MEMBER" ? "Committee Member" : "Society Admin");
    resident.approved_by_role = callerRole;
    resident.approved_at = new Date();
    await resident.save({ transaction });

    // 1b. Ensure Multi-Society membership is active for targetSocietyId
    if (userSocTarget) {
      const updateData = { membership_status: "ACTIVE" };
      if (!userSocTarget.resident_type) {
        updateData.resident_type = resident.resident_type || "OWNER";
      }
      await userSocTarget.update(updateData, { transaction });
      await UserSocietyRole.findOrCreate({
        where: { user_society_id: userSocTarget.id, role: "RESIDENT" },
        defaults: { user_society_id: userSocTarget.id, role: "RESIDENT" },
        transaction,
      });
    } else {
      const [newSoc] = await UserSociety.findOrCreate({
        where: { user_id: resident.id, society_id: targetSocietyId },
        defaults: {
          user_id: resident.id,
          society_id: targetSocietyId,
          membership_status: "ACTIVE",
          resident_type: resident.resident_type || "OWNER",
          is_default: true,
        },
        transaction,
      });
      await UserSocietyRole.findOrCreate({
        where: { user_society_id: newSoc.id, role: "RESIDENT" },
        defaults: { user_society_id: newSoc.id, role: "RESIDENT" },
        transaction,
      });
    }

    // 2. Sync Flat & Membership Data for this specific society
    const isTenant = resident.resident_type === "TENANT";

    // Find flats in target society where resident_id is resident.id
    const targetFlats = await Flat.findAll({
      where: { resident_id: resident.id },
      include: [{
        model: Block,
        where: { society_id: targetSocietyId },
        required: true,
      }],
      transaction,
    });

    for (const flat of targetFlats) {
      await Flat.update({
        occupancy_status: isTenant ? "RENTED" : "OWNER_OCCUPIED",
      }, { where: { id: flat.id }, transaction });

      await FlatMembership.findOrCreate({
        where: { flat_id: flat.id, user_id: resident.id, is_current: true },
        defaults: {
          flat_id: flat.id,
          user_id: resident.id,
          role: resident.resident_type || "OWNER",
          is_current: true,
          is_staying: true,
        },
        transaction,
      });

      await ResidentHistory.findOrCreate({
        where: { flat_id: flat.id, user_id: resident.id, is_current: true },
        defaults: {
          flat_id: flat.id,
          user_id: resident.id,
          move_in_date: new Date(),
          is_current: true,
        },
        transaction,
      });
    }

    const pendingMembership = await FlatMembership.findOne({
      where: { user_id: resident.id, is_current: true },
      include: [{
        model: Flat,
        include: [{ model: Block, where: { society_id: targetSocietyId }, required: true }],
        required: true,
      }],
      transaction,
    });

    if (pendingMembership) {
      const flatId = pendingMembership.flat_id;
      if (isTenant) {
        await FlatMembership.update(
          { is_staying: false },
          { where: { flat_id: flatId, role: "OWNER", is_current: true }, transaction }
        );
      }
      await Flat.update({
        resident_id: resident.id,
        occupancy_status: isTenant ? "RENTED" : "OWNER_OCCUPIED",
      }, { where: { id: flatId }, transaction });

      await ResidentHistory.findOrCreate({
        where: { flat_id: flatId, user_id: resident.id, is_current: true },
        defaults: {
          flat_id: flatId,
          user_id: resident.id,
          move_in_date: new Date(),
          is_current: true,
        },
        transaction,
      });
    }

    let ownerUserIdToNotify = null;
    let flatNumberForOwner = null;
    if (pendingMembership && resident.resident_type === "TENANT") {
      const ownerMembership = await FlatMembership.findOne({
        where: { flat_id: pendingMembership.flat_id, role: "OWNER", is_current: true },
        transaction,
      });
      if (ownerMembership) {
        const flat = await Flat.findByPk(pendingMembership.flat_id, { attributes: ["flat_number"], transaction });
        ownerUserIdToNotify = ownerMembership.user_id;
        flatNumberForOwner = flat?.flat_number || pendingMembership.flat_id;
      }
    }

    // Commit the transaction
    await transaction.commit();

    // Send Notifications (outside transaction)
    await notificationService.sendNotification({
      societyId: resident.society_id,
      receiverUserId: resident.id,
      senderUserId: resident.id,
      receiverRole: "RESIDENT",
      title: "Registration Approved ✅",
      message: "Your registration has been approved. You can now login.",
      type: "GENERAL",
      sourceEventId: `RESIDENT_APPROVED:${resident.id}`,
    });

    if (ownerUserIdToNotify) {
      await notificationService.sendNotification({
        societyId: resident.society_id,
        receiverUserId: ownerUserIdToNotify,
        senderUserId: ownerUserIdToNotify,
        receiverRole: "RESIDENT",
        title: "Tenant Approved ✅",
        message: `Your tenant ${resident.name} for Flat ${flatNumberForOwner} has been approved by the admin.`,
        type: "SYSTEM",
        sourceEventId: `TENANT_APPROVED:${resident.id}:${ownerUserIdToNotify}`,
      });
    }

    if (global.io) {
      global.io.to(`user_${resident.id}`).emit("approval_status_update", {
        approval_status: "APPROVED",
        rejection_reason: null,
        message: "Your registration has been approved. You can now login.",
      });
    }

    const society = await Society.findByPk(resident.society_id, {
      attributes: ["id", "name", "logo_url"],
    });
    const approvedFlats = await Flat.findAll({
      where: { resident_id: resident.id },
      include: [{ model: Floor, attributes: ["floor_number"], include: [{ model: Block, attributes: ["name"], where: { society_id: resident.society_id }, required: true }] }],
      attributes: ["id", "flat_number"],
    });
    const approvedParking = approvedFlats.length
      ? await ParkingSlot.findAll({
        where: { flat_id: { [Op.in]: approvedFlats.map((flat) => flat.id) }, resident_id: resident.id, status: "ASSIGNED" },
        attributes: ["flat_id", "slot_number"],
      })
      : [];
    const approvedFlatDetails = approvedFlats.map((flat) => ({
      flat_number: flat.flat_number,
      floor_number: flat.Floor?.floor_number,
      block_name: flat.Floor?.Block?.name,
      parking: approvedParking.filter((slot) => Number(slot.flat_id) === Number(flat.id)).map((slot) => slot.slot_number).filter(Boolean).join(", "),
    }));
    res.json({ message: "Resident Approved Successfully" });

    // Fire-and-forget email (Outside transaction)
    sendApprovalEmail(resident.email, resident.name, society, resident.resident_type, approvedFlatDetails)
      .catch((err) => console.error("[Email] Approve email error:", err.message));

  } catch (error) {
    await transaction.rollback();
    console.error("[approveResident]", error);
    res.status(500).json({ message: error.message });
  }
};

const assignTenant = async (req, res) => {
  const uploadedFiles = [
    ...(req.files?.aadhar || []),
    ...(req.files?.pan || []),
    ...(req.files?.profile_photo || []),
  ];
  try {
    const body = req.body || {};
    const isSuperAdmin =
      req.user.activeRole === "SUPER_ADMIN" ||
      req.user.role === "SUPER_ADMIN" ||
      (Array.isArray(req.user.roles) && req.user.roles.includes("SUPER_ADMIN"));
    const targetSocietyId = Number(
      isSuperAdmin ? (body.society_id || req.headers["x-society-id"] || req.user.society_id) : req.user.society_id
    );
    if (!body.flat_id || !targetSocietyId) {
      await Promise.allSettled(uploadedFiles.map((f) => removeLocalFile(f.path)));
      return res.status(400).json({ success: false, message: "flat_id and society_id are required" });
    }
    if (!isSuperAdmin && body.society_id && String(body.society_id) !== String(req.user.society_id)) {
      await Promise.allSettled(uploadedFiles.map((f) => removeLocalFile(f.path)));
      return res.status(403).json({ success: false, message: "Society scope violation" });
    }

    const monthlyRent = Number(body.monthly_rent);
    if (!Number.isFinite(monthlyRent) || monthlyRent <= 0) {
      await Promise.allSettled(uploadedFiles.map((f) => removeLocalFile(f.path)));
      return res.status(400).json({ success: false, message: "monthly_rent must be greater than zero" });
    }

    const tenant = typeof body.tenant === "string" ? JSON.parse(body.tenant) : (body.tenant || {});
    const mode = String(body.mode || (body.existing_user_id ? "existing" : "new")).toLowerCase();

    const result = await assignTenantToVacantFlat({
      flatId: Number(body.flat_id),
      societyId: targetSocietyId,
      mode,
      existingUserId: body.existing_user_id ? Number(body.existing_user_id) : null,
      name: body.name ?? tenant.name,
      email: body.email ?? tenant.email,
      phone: body.phone ?? tenant.phone,
      password: body.password ?? tenant.password,
      moveInDate: body.move_in_date || tenant.move_in_date || null,
      moveOutDate: body.move_out_date || tenant.move_out_date || null,
      monthlyRent,
      currency: body.currency || "INR",
      createdByUserId: req.user.id,
      aadharFile: req.files?.aadhar?.[0] || null,
      panFile: req.files?.pan?.[0] || null,
      profilePhoto: req.files?.profile_photo?.[0] || null,
    });

    // Post-commit non-blocking notifications & welcome credentials email
    Promise.resolve().then(async () => {
      try {
        if (result.isNewUser && result.generatedPassword && result.user?.email) {
          await sendCredentialsEmail(result.user.email, result.user.name, result.generatedPassword).catch(() => { });
        }
        await notificationService.sendNotification({
          userId: result.user.id,
          societyId: targetSocietyId,
          title: "Unit Assigned",
          message: `You have been assigned to unit ${result.flat.flat_number} as a tenant.`,
          type: "RESIDENT_REQUEST",
          sourceEventId: `admin_assign_tenant_${result.flat.id}_${result.membership.id}`,
        });
      } catch (notifyErr) {
        console.warn("[assignTenant] Post-commit notification warning:", notifyErr?.message);
      }
    });

    return res.status(201).json({
      success: true,
      message: "Tenant assigned successfully",
      tenant: {
        id: result.user.id,
        name: result.user.name,
        email: result.user.email,
        phone: result.user.phone,
        resident_type: "TENANT",
      },
      flat: {
        id: result.flat.id,
        flat_number: result.flat.flat_number,
        occupancy_status: "RENTED",
      },
      membership_id: result.membership.id,
      rent: result.rent,
      kyc_reused: result.kycReused,
    });
  } catch (error) {
    await Promise.allSettled(uploadedFiles.map((f) => removeLocalFile(f.path)));
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
};

module.exports.assignTenant = assignTenant;




exports.rejectResident = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { userId } = req.params;
    const callerRole = req.user.activeRole || req.user.role;
    if (!["SOCIETY_ADMIN", "SUPER_ADMIN", "COMMITTEE_MEMBER"].includes(callerRole)) {
      await transaction.rollback();
      return res.status(403).json({ message: "Access denied. Admin or Committee Member required." });
    }
    const isSuperAdmin = req.user.activeRole === "SUPER_ADMIN" || req.user.role === "SUPER_ADMIN" ||
      (Array.isArray(req.user.roles) && req.user.roles.includes("SUPER_ADMIN"));

    // A rejection without a reason produces an empty "Reason for Rejection" box
    // in the email and a blank reason on the app/web rejection screens, so the
    // reason is mandatory.
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    if (!reason) {
      await transaction.rollback();
      return res.status(400).json({
        code: "REJECTION_REASON_REQUIRED",
        message: "Rejection reason is required. Please tell the resident why their registration was rejected.",
      });
    }

    const user = await User.findByPk(userId, { transaction });
    if (!user) {
      await transaction.rollback();
      return res.status(404).json({ message: "User not found" });
    }

    // Target society being rejected (defaults to req.body.society_id || req.user.society_id || user.society_id)
    const targetSocietyId = Number(req.body?.society_id || req.query?.society_id || req.user.society_id || user.society_id);

    // Check if resident has a membership in target society
    const userSocTarget = await UserSociety.findOne({
      where: { user_id: user.id, society_id: targetSocietyId },
      transaction,
    });

    if (!isSuperAdmin && Number(req.user.society_id) !== targetSocietyId) {
      await transaction.rollback();
      return res.status(403).json({ message: "Invalid society access" });
    }

    if (!isSuperAdmin && !userSocTarget && Number(user.society_id) !== targetSocietyId) {
      await transaction.rollback();
      return res.status(403).json({ message: "Resident is not registered in your society" });
    }

    // Check if user has other active societies
    const otherActiveSocieties = await UserSociety.findAll({
      where: {
        user_id: user.id,
        society_id: { [Op.ne]: targetSocietyId },
        membership_status: "ACTIVE",
      },
      transaction,
    });

    // 1. Update UserSociety for targetSocietyId
    if (userSocTarget) {
      await userSocTarget.update({ membership_status: "REJECTED" }, { transaction });
    }

    // If user has NO other active societies, mark global user as REJECTED & INACTIVE
    if (otherActiveSocieties.length === 0) {
      await user.update({
        approval_status: "REJECTED",
        status: "INACTIVE",
        rejection_reason: reason,
        approved_by_user_id: req.user.id,
        approved_by_name: req.user.name || (callerRole === "COMMITTEE_MEMBER" ? "Committee Member" : "Society Admin"),
        approved_by_role: callerRole,
        approved_at: new Date(),
      }, { transaction });
    }

    // 2. Free up any flat / membership in targetSocietyId
    const targetFlats = await Flat.findAll({
      where: { resident_id: user.id },
      include: [{
        model: Block,
        where: { society_id: targetSocietyId },
        required: true,
      }],
      transaction,
    });

    let ownerId = null;
    let flatNumber = null;

    for (const flat of targetFlats) {
      flatNumber = flat.flat_number;
      // Preserve the rejected tenant's relationship for owner-visible history.
      // Closing the records (instead of deleting them) keeps the audit trail
      // while still removing the tenant from the active occupancy.
      await FlatMembership.update(
        { is_current: false, is_staying: false, move_out_date: new Date() },
        { where: { user_id: user.id, flat_id: flat.id }, transaction }
      );
      await ResidentHistory.update(
        { is_current: false, move_out_date: new Date() },
        { where: { user_id: user.id, flat_id: flat.id }, transaction }
      );

      const ownerMembership = await FlatMembership.findOne({
        where: { flat_id: flat.id, role: "OWNER", is_current: true },
        transaction,
      });

      if (ownerMembership) {
        ownerId = ownerMembership.user_id;
        await ownerMembership.update({ is_staying: true }, { transaction });
        await Flat.update(
          { resident_id: ownerMembership.user_id, occupancy_status: "OWNER_OCCUPIED" },
          { where: { id: flat.id }, transaction }
        );
      } else {
        await Flat.update(
          { resident_id: null, occupancy_status: "VACANT" },
          { where: { id: flat.id }, transaction }
        );
      }
    }

    const targetMemberships = await FlatMembership.findAll({
      where: { user_id: user.id },
      include: [{
        model: Flat,
        include: [{ model: Block, where: { society_id: targetSocietyId }, required: true }],
        required: true,
      }],
      transaction,
    });

    for (const fm of targetMemberships) {
      await FlatMembership.update(
        { is_current: false, is_staying: false, move_out_date: new Date() },
        { where: { id: fm.id }, transaction }
      );
      await ResidentHistory.update(
        { is_current: false, move_out_date: new Date() },
        { where: { user_id: user.id, flat_id: fm.flat_id }, transaction }
      );
      if (!flatNumber && fm.Flat?.flat_number) flatNumber = fm.Flat.flat_number;

      const ownerMembership = await FlatMembership.findOne({
        where: { flat_id: fm.flat_id, role: "OWNER", is_current: true },
        transaction,
      });

      if (ownerMembership) {
        ownerId = ownerMembership.user_id;
        await ownerMembership.update({ is_staying: true }, { transaction });
        await Flat.update(
          { resident_id: ownerMembership.user_id, occupancy_status: "OWNER_OCCUPIED" },
          { where: { id: fm.flat_id }, transaction }
        );
      } else {
        await Flat.update(
          { resident_id: null, occupancy_status: "VACANT" },
          { where: { id: fm.flat_id }, transaction }
        );
      }
    }

    // Commit transaction
    await transaction.commit();

    // 3. Notify the OWNER that their tenant was rejected (if applicable)
    if (ownerId && user.resident_type === "TENANT") {
      try {
        await notificationService.sendNotification({
          societyId: targetSocietyId,
          receiverUserId: ownerId,
          senderUserId: ownerId,
          receiverRole: "RESIDENT",
          title: "Tenant Rejected ❌",
          message: `Your tenant ${user.name} for Flat ${flatNumber || ""} has been rejected by the admin.`,
          type: "SYSTEM",
          sourceEventId: `TENANT_REJECTED:${user.id}:${ownerId}`,
        });
      } catch (err) {
        console.error("[rejectResident] notify owner failed:", err.message);
      }
    }

    // 4. Send email
    let emailSent = false;
    if (user.email) {
      try {
        const society = await Society.findByPk(targetSocietyId, { attributes: ["name"] });
        const contact = await resolveSocietyAdminContact(targetSocietyId);
        await sendRejectionEmail(
          user.email,
          user.name,
          society?.name || "your society",
          reason,
          contact
        );
        emailSent = true;
      } catch (mailErr) {
        console.error("[rejectResident] rejection email failed:", mailErr.message);
      }
    }

    res.status(200).json({
      message: "Registration rejected and removed from the flat history.",
      rejection_reason: reason,
      emailSent,
      ...(emailSent ? {} : {
        emailError: "The resident was rejected, but the rejection email could not be sent. Ask them to check with the admin.",
      }),
    });
  } catch (error) {
    await transaction.rollback();
    console.error("Error in rejectResident:", error);
    res.status(500).json({ message: error.message || "Internal Server Error while rejecting resident." });
  }
};


/* =====
    TENANT HISTORY — Full list of tenants (current + past + pending) for society
    GET /admin/tenant-history?status=living|removed|expired|pending|rejected|all
    GET /admin/tenant-history?society_id=3   (SUPER_ADMIN only — society-wise filter)
    ===== */
exports.getTenantHistory = async (req, res) => {
  try {
    const { Op } = require("sequelize");
    const UserDocuments = require("../models/UserDocuments");
    const status = req.query.status || "all"; // all, living, removed, expired, pending, approved, rejected

    const isSuperAdmin =
      req.user?.activeRole === "SUPER_ADMIN" ||
      req.user?.role === "SUPER_ADMIN" ||
      (Array.isArray(req.user?.roles) && req.user.roles.includes("SUPER_ADMIN"));

    // Only a Super Admin may target another society (x-society-id header / ?society_id).
    // For everyone else the society is pinned to their own. A Super Admin with no
    // explicit target ("ALL" / absent) gets the global cross-society view.
    const rawSocietyId = isSuperAdmin
      ? (req.headers["x-society-id"] || req.query.society_id)
      : req.user.society_id;
    const societyId = rawSocietyId && rawSocietyId !== "ALL" ? parseInt(rawSocietyId, 10) || null : null;

    if (!societyId && !isSuperAdmin) {
      return res.status(400).json({ message: "Society could not be resolved." });
    }

    const societyScope = societyId ? { society_id: societyId } : {};

    // Society names (so the UI can label rows when viewing globally)
    const societyRows = await Society.findAll({ attributes: ["id", "name"] });
    const societyMap = {};
    for (const s of societyRows) societyMap[s.id] = s.name;

    // 1. Fetch ALL tenant FlatMemberships for this society
    const memberships = await FlatMembership.findAll({
      where: {
        [Op.or]: [
          { role: "TENANT" },
          { role: "tenant" },
        ],
      },
      include: [
        {
          model: User,
          attributes: [
            "id", "name", "email", "phone", "approval_status", "status", "resident_type", "society_id",
            "role", "roles",
            "approved_by_user_id", "approved_by_name", "approved_by_role", "approved_at"
          ],
          include: [{ model: UserDocuments, required: false }],
        },
        {
          model: Flat,
          attributes: ["id", "flat_number", "flat_type", "occupancy_status"],
          include: [
            {
              model: Floor, attributes: ["id", "floor_number"], required: false,
              include: [{ model: Block, attributes: ["id", "name", "society_id"], required: false }]
            },
            { model: Block, attributes: ["id", "name", "society_id"], required: false },
          ],
        },
      ],
      order: [["createdAt", "DESC"]],
    });

    // 2. Fetch owner info for each flat
    const flatIds = [...new Set(memberships.map(m => m.flat_id).filter(Boolean))];
    const ownerMemberships = flatIds.length > 0
      ? await FlatMembership.findAll({
        where: { flat_id: { [Op.in]: flatIds }, role: "OWNER", is_current: true },
        include: [{ model: User, attributes: ["id", "name", "email"] }],
      })
      : [];

    const ownerMap = {};
    for (const om of ownerMemberships) {
      if (!ownerMap[om.flat_id] && om.User) {
        ownerMap[om.flat_id] = { id: om.User.id, name: om.User.name, email: om.User.email };
      }
    }

    // 3. Build the initial tenant list from memberships
    let results = [];

    for (const m of memberships) {
      const user = m.User;
      if (!user) continue;

      // Strict role filtering: Guards and Super Admins are never tenants
      const userRoles = Array.isArray(user.roles)
        ? user.roles
        : (typeof user.roles === "string" ? JSON.parse(user.roles || "[]") : [user.role]);
      if (userRoles.includes("GUARD") || userRoles.includes("SUPER_ADMIN")) continue;
      if (user.role === "GUARD" || user.role === "SUPER_ADMIN") continue;
      if (user.role === "SOCIETY_ADMIN" && !userRoles.includes("RESIDENT")) continue;

      const flat = m.Flat;
      const flatSocId = flat?.Block?.society_id || flat?.Floor?.Block?.society_id || m.society_id || user.society_id;
      if (societyId && Number(flatSocId) !== Number(societyId) && Number(user.society_id) !== Number(societyId)) {
        continue;
      }

      const bName = flat?.Block?.name || flat?.Floor?.Block?.name || "";
      const fNum = flat?.flat_number || "";
      const flatLabel = bName ? `${fNum} - ${bName}` : fNum;

      const appStatus = (user.approval_status || "").toUpperCase();
      let statusLabel = "UNKNOWN";
      if (appStatus === "PENDING") statusLabel = "PENDING";
      else if (appStatus === "REJECTED") statusLabel = "REJECTED";
      else if (m.is_current && (!m.move_out_date || new Date(m.move_out_date) > new Date())) statusLabel = "LIVING";
      else if (m.is_current && m.move_out_date && new Date(m.move_out_date) <= new Date()) statusLabel = "EXPIRED";
      else if (!m.is_current) statusLabel = "REMOVED";
      else statusLabel = "APPROVED";

      const owner = ownerMap[flat?.id] || null;
      const userDocs = user.UserDocument || user.UserDocuments || null;

      results.push({
        id: user.id,
        tenant_id: user.id,
        membership_id: m.id,
        tenant_name: user.name,
        tenant_email: user.email,
        tenant_phone: user.phone,
        approval_status: user.approval_status,
        user_status: user.status,
        resident_type: user.resident_type || "TENANT",
        society_id: flatSocId || user.society_id || null,
        society_name: societyMap[flatSocId || user.society_id] || null,
        approved_by_user_id: user.approved_by_user_id,
        approved_by_name: user.approved_by_name,
        approved_by_role: user.approved_by_role,
        approved_at: user.approved_at,
        flat_id: flat?.id,
        flat_number: fNum,
        flat_label: flatLabel,
        flat_type: flat?.flat_type || null,
        block_name: bName,
        floor_number: flat?.Floor?.floor_number !== undefined ? flat.Floor.floor_number : null,
        occupancy_status: flat?.occupancy_status,
        membership_role: m.role,
        is_staying: m.is_staying,
        is_current: m.is_current,
        move_in_date: m.move_in_date,
        move_out_date: m.move_out_date,
        membership_created: m.createdAt || m.created_at,
        status_label: statusLabel,
        owner_name: owner?.name || null,
        owner_email: owner?.email || null,
        UserDocuments: userDocs,
        documents: userDocs,
        aadhar_url: userDocs?.aadhar_url || null,
        pan_url: userDocs?.pan_url || null,
      });
    }

    // 4. Also fetch pending or unassigned TENANTS (strictly genuine tenants, not guards, admins, or owners)
    let tenantUserIds = [];
    if (societyId) {
      const userSocieties = await UserSociety.findAll({
        where: {
          society_id: societyId,
          resident_type: "TENANT",
        },
        attributes: ["user_id"],
      });
      tenantUserIds = userSocieties.map((us) => us.user_id);
    } else {
      const userSocieties = await UserSociety.findAll({
        where: {
          resident_type: "TENANT",
        },
        attributes: ["user_id"],
      });
      tenantUserIds = userSocieties.map((us) => us.user_id);
    }

    const tenantConditions = [
      // Exclude guards, super admins, and society admins
      {
        role: { [Op.notIn]: ["GUARD", "SUPER_ADMIN", "SOCIETY_ADMIN"] },
      },
      // Must be a tenant either directly or via UserSociety
      {
        [Op.or]: [
          { resident_type: "TENANT" },
          ...(tenantUserIds.length > 0 ? [{ id: { [Op.in]: tenantUserIds } }] : []),
        ],
      },
    ];

    if (societyId) {
      tenantConditions.push({
        [Op.or]: [
          { society_id: societyId },
          ...(tenantUserIds.length > 0 ? [{ id: { [Op.in]: tenantUserIds } }] : []),
        ],
      });
    }

    const additionalUsers = await User.findAll({
      where: {
        [Op.and]: tenantConditions,
      },
      include: [
        { model: UserDocuments, required: false },
        {
          model: Flat,
          required: false,
          include: [
            {
              model: Floor, attributes: ["id", "floor_number"], required: false,
              include: [{ model: Block, attributes: ["id", "name", "society_id"], required: false }]
            },
            { model: Block, attributes: ["id", "name", "society_id"], required: false },
          ],
        },
      ],
      attributes: [
        "id", "name", "email", "phone", "approval_status", "status", "resident_type", "society_id",
        "role", "roles",
        "approved_by_user_id", "approved_by_name", "approved_by_role", "approved_at"
      ],
    });

    for (const u of additionalUsers) {
      if (results.some(r => r.tenant_id === u.id)) continue;

      const uRoles = Array.isArray(u.roles)
        ? u.roles
        : (typeof u.roles === "string" ? JSON.parse(u.roles || "[]") : [u.role]);

      // Guards and Admins are never tenants
      if (
        uRoles.includes("GUARD") ||
        uRoles.includes("SUPER_ADMIN") ||
        uRoles.includes("SOCIETY_ADMIN") ||
        u.role === "GUARD" ||
        u.role === "SUPER_ADMIN" ||
        u.role === "SOCIETY_ADMIN"
      ) {
        continue;
      }

      // Must be a tenant
      const isTenant = u.resident_type === "TENANT" || tenantUserIds.includes(u.id);
      if (!isTenant) continue;

      const flat = u.Flat;
      const userDocs = u.UserDocument || u.UserDocuments || null;
      const bName = flat?.Block?.name || flat?.Floor?.Block?.name || "";
      const fNum = flat?.flat_number || "";
      const flatLabel = bName ? `${fNum} - ${bName}` : fNum;

      const appStatus = (u.approval_status || "").toUpperCase();
      let statusLabel = "PENDING";
      if (appStatus === "REJECTED") statusLabel = "REJECTED";
      else if (appStatus === "APPROVED") statusLabel = "LIVING";
      else statusLabel = "PENDING";

      results.push({
        id: u.id,
        tenant_id: u.id,
        membership_id: null,
        tenant_name: u.name,
        tenant_email: u.email,
        tenant_phone: u.phone,
        approval_status: u.approval_status || "PENDING",
        user_status: u.status,
        resident_type: "TENANT",
        society_id: u.society_id || null,
        society_name: societyMap[u.society_id] || null,
        approved_by_user_id: u.approved_by_user_id,
        approved_by_name: u.approved_by_name,
        approved_by_role: u.approved_by_role,
        approved_at: u.approved_at,
        flat_id: flat?.id || null,
        flat_number: fNum || null,
        flat_label: flatLabel || null,
        flat_type: flat?.flat_type || null,
        block_name: bName || null,
        floor_number: flat?.Floor?.floor_number !== undefined ? flat.Floor.floor_number : null,
        occupancy_status: flat?.occupancy_status || null,
        is_staying: true,
        is_current: true,
        move_in_date: null,
        move_out_date: null,
        membership_created: u.created_at || null,
        status_label: statusLabel,
        owner_name: null,
        owner_email: null,
        UserDocuments: userDocs,
        documents: userDocs,
        aadhar_url: userDocs?.aadhar_url || null,
        pan_url: userDocs?.pan_url || null,
      });
    }

    // 5. Apply status filter if requested
    if (status !== "all") {
      const statusUpper = status.toUpperCase();
      results = results.filter(r => r.status_label === statusUpper);
    }

    res.json({ data: results, total: results.length });
  } catch (error) {
    console.error("[getTenantHistory]", error);
    res.status(500).json({ message: error.message });
  }
};
