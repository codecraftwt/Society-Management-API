const express = require("express");
const path = require("path");
const cors = require("cors");
require("dotenv").config();
const { getUploadRoot } = require("./services/localStorageService");
const privateFileRoutes = require("./routes/privateFileRoutes");
const { startVideoWorker } = require("./services/videoQueueService");

const authRoutes           = require("./routes/authRoutes.js");
const societyRoutes        = require("./routes/societyRoutes.js");
const userRoutes           = require("./routes/userRoutes.js");
const blockRoutes          = require("./routes/blockRoutes.js");
const flatRoutes           = require("./routes/flatRoutes.js");
const noticeRoutes         = require("./routes/noticeRoutes.js");
const complaintRoutes      = require("./routes/complaintRoutes.js");
const committeeRoutes      = require("./routes/committeeRoutes.js");
const billingRuleRoutes    = require("./routes/billingRuleRoutes.js");
const infoRoutes           = require("./routes/infoRoutes.js");
const billRoutes           = require("./routes/billRoutes.js");
const paymentRoutes        = require("./routes/paymentRoutes.js");
const visitorRoutes        = require("./routes/visitorRoutes.js");
const householdRoutes      = require("./routes/householdRoutes.js");
const emergencyRoutes      = require("./routes/emergencyRoutes");
const preApprovalRoutes    = require("./routes/preApprovalRoutes");
const guardShiftRoutes     = require("./routes/guardShiftRoutes");
const guardRoutes          = require("./routes/guardRoutes");
const publicRoutes         = require("./routes/publicRoutes");
const notificationRoutes   = require("./routes/notificationRoutes");
const adminRoutes          = require("./routes/adminRoutes");
const vehicleRoutes        = require("./routes/vehicleRoutes");
const reportRoutes         = require("./routes/reportRoutes");
const residentReportRoutes = require("./routes/residentReportRoutes");
const accountantRoutes     = require("./routes/accountantRoutes");
const parkingRoutes        = require("./routes/parkingRoutes");
const parkingSlotRoutes    = require("./routes/parkingSlotRoutes");
const amenityRoutes        = require("./routes/amenityRoutes");
const adminAmenityRoutes   = require("./routes/adminAmenityRoutes");
const settingRoutes        = require("./routes/settingRoutes.js");
const documentRoutes       = require("./routes/documentRoutes");
const guardLogRoutes       = require("./routes/guardLogRoutes.js");
const flatHistoryRoutes    = require("./routes/flatHistoryRoutes");
const floorRoutes          = require("./routes/floorRoutes.js");
const userDocumentRoutes   = require("./routes/uploadDocumentRoutes");
const maintenanceRoutes    = require("./routes/maintenanceRoutes");
const membershipRoutes     = require("./routes/memberShipRoutes");
const downloadRoute        = require("./routes/downloadRoute");
const permissionRoutes      = require("./routes/permissionRoutes");
const accountingRoutes      = require("./routes/accountingRoutes");
const expenseRoutes         = require("./routes/expenseRoutes");
const financialAccountRoutes = require("./routes/financialAccountRoutes");
const expenseCategoryRoutes  = require("./routes/expenseCategoryRoutes");
const fixedDepositRoutes     = require("./routes/fixedDepositRoutes");
const cleaningStaffRoutes   = require("./routes/cleaningStaffRoutes");
const guardAttendanceRoutes  = require("./routes/guardAttendanceRoutes");
const eventRoutes            = require("./routes/eventRoutes");
const ruleRoutes             = require("./routes/ruleRoutes");
const meetingMinutesRoutes   = require("./routes/meetingMinutesRoutes");
const propertyCategoryRoutes = require("./routes/propertyCategoryRoutes");
const parkingCategoryRoutes  = require("./routes/parkingCategoryRoutes");
const noticeCategoryRoutes   = require("./routes/noticeCategoryRoutes");
const ruleCategoryRoutes     = require("./routes/ruleCategoryRoutes");
const vendorRoutes           = require("./routes/vendorRoutes");
const app = express();
const { dbManager } = require("./services/dbManager");
const { requireDbReady, dbErrorHandler } = require("./middlewares/dbReadiness");

app.use(cors());
// Registration can include three compressed, base64-encoded images (profile,
// Aadhaar and PAN). The default 100kb parser limit rejects valid registrations
// before authControllers.registerResident can store them in local uploads.
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

app.get("/health/live", (req, res) => {
  res.status(200).json({
    status: "alive",
    uptime: Math.floor(process.uptime()),
  });
});

app.get("/health/ready", async (req, res) => {
  if (!dbManager.isReady()) {
    return res.status(503).json({
      status: "degraded",
      db: "disconnected",
      state: dbManager.getState(),
    });
  }
  try {
    await dbManager.verifyConnection();
    return res.status(200).json({
      status: "ready",
      db: "connected",
      lastHealthyAt: dbManager.getStatusSnapshot().lastHealthyAt,
    });
  } catch (err) {
    dbManager.markDegraded(err);
    return res.status(503).json({
      status: "degraded",
      db: "disconnected",
      state: dbManager.getState(),
    });
  }
});

if (process.env.NODE_ENV !== "test") {
  app.use("/api", requireDbReady);
}

app.use("/api/auth",           authRoutes);
app.use("/api/societies",      societyRoutes);
app.use("/api/users",          userRoutes);
app.use("/api/blocks",         blockRoutes);
app.use("/api/flats",          flatRoutes);
app.use("/api/notices",        noticeRoutes);
app.use("/api/complaints",     complaintRoutes);
app.use("/api/committee",      committeeRoutes);
app.use("/api/billing-rules",  billingRuleRoutes);
app.use("/api/dashboard",      infoRoutes);
app.use("/api/bills",          billRoutes);
app.use("/api/payments",       paymentRoutes);
app.use("/api/visitors",       visitorRoutes);
app.use("/api/household",      householdRoutes);
app.use("/api/emergency",      emergencyRoutes);
app.use("/api/preapproval",    preApprovalRoutes);
app.use("/api/public",         publicRoutes);
app.use("/api/guards",         guardRoutes);
app.use("/api/guard-shift",    guardShiftRoutes);
app.use("/api/notifications",  notificationRoutes);
app.use("/api/vehicles",       vehicleRoutes);
app.use("/api/admin",          adminRoutes);
app.use("/api/reports",        reportRoutes);
app.use("/api/resident",       residentReportRoutes);
app.use("/api/accountant",     accountantRoutes);
app.use("/api/parking",        parkingRoutes);
app.use("/api/parcels",        require("./routes/parcelRoutes"));
app.use("/api/parking-slots",  parkingSlotRoutes);
app.use("/api/settings",       settingRoutes);
app.use("/api/guard-logs",     guardLogRoutes);
app.use("/api/amenities",      amenityRoutes);
app.use("/api/admin/amenities", adminAmenityRoutes);
app.use("/api/documents",      documentRoutes);
app.use("/api/contacts",       require("./routes/contactRoutes"));
app.use("/api/floors",         floorRoutes);
app.use("/api",                membershipRoutes);
app.use("/api/flat-history",   flatHistoryRoutes);
app.use("/api/download",       downloadRoute);
app.use("/api/user-documents", userDocumentRoutes);
app.use("/api/maintenance",   maintenanceRoutes);
app.use("/api/permissions",   permissionRoutes);
app.use("/api/account",       accountingRoutes);
app.use("/api/expenses",      expenseRoutes);
app.use("/api/financial-accounts", financialAccountRoutes);
app.use("/api/expense-categories", expenseCategoryRoutes);
app.use("/api/fixed-deposits",     fixedDepositRoutes);
app.use("/api/cleaning-staff", cleaningStaffRoutes);
app.use("/api/guard-attendance", guardAttendanceRoutes);
app.use("/api/events",            eventRoutes);
app.use("/api/rules",             ruleRoutes);
app.use("/api/meeting-minutes",   meetingMinutesRoutes);
app.use("/api/property-categories", propertyCategoryRoutes);
app.use("/api/parking-categories",  parkingCategoryRoutes);
app.use("/api/notice-categories",   noticeCategoryRoutes);
app.use("/api/rule-categories",     ruleCategoryRoutes);
app.use("/api/vendors",             vendorRoutes);
app.use("/uploads/private",       (req, res) => res.status(403).json({ message: "Forbidden" }));
app.use("/uploads/public",        express.static(path.join(getUploadRoot(), "public"), {
  setHeaders: (res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "public, max-age=2592000");
  },
}));
app.use("/api/files/private",     privateFileRoutes);
// Legacy `/uploads/<folder>/<file>` paths must resolve against UPLOAD_ROOT, not the
// process working directory. The explicit `/uploads/private` 403 above is matched first.
app.use("/uploads",               express.static(getUploadRoot(), {
  setHeaders: (res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "public, max-age=2592000");
  },
}));

if (process.env.NODE_ENV !== "test") {
  startVideoWorker();
}

app.get("/", (req, res) => {
  res.send("API is running..");
});

app.use(dbErrorHandler);

module.exports = app;
