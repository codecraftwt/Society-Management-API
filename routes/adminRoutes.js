const router = require("express").Router();
const authMiddleware = require("../middlewares/authMiddleware");
const role = require("../middlewares/roleMiddleware");
const { checkPermission } = require("../middlewares/permissionMiddleware");

const uploadDocuments = require("../middlewares/uploadUserDocuments");

const {
  approveResident,
  rejectResident,
  getTenantHistory,
  assignTenant,
} = require("../controllers/adminControllers");

// Tenant approval & history — gated dynamically
router.put("/approve-resident/:userId", authMiddleware, role("SUPER_ADMIN", "SOCIETY_ADMIN", "COMMITTEE_MEMBER", "ACCOUNTANT"), checkPermission("tenant_management", "approve"), approveResident);
router.put("/reject-resident/:userId", authMiddleware, role("SUPER_ADMIN", "SOCIETY_ADMIN", "COMMITTEE_MEMBER", "ACCOUNTANT"), checkPermission("tenant_management", "reject"), rejectResident);
router.get("/tenant-history", authMiddleware, role("SUPER_ADMIN", "SOCIETY_ADMIN", "COMMITTEE_MEMBER", "ACCOUNTANT"), checkPermission("tenant_management", "view"), getTenantHistory);

// Admin vacant-property tenant assignment — gated dynamically by resident:create
router.post(
  "/assign-tenant",
  authMiddleware,
  role("SUPER_ADMIN", "SOCIETY_ADMIN", "COMMITTEE_MEMBER", "ACCOUNTANT"),
  checkPermission("resident", "create"),
  uploadDocuments().fields([
    { name: "aadhar", maxCount: 1 },
    { name: "pan", maxCount: 1 },
    { name: "profile_photo", maxCount: 1 },
  ]),
  assignTenant
);

module.exports = router;
