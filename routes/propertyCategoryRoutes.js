const express = require("express");
const router = express.Router();
const auth = require("../middlewares/authMiddleware");
const role = require("../middlewares/roleMiddleware");
const { checkPermission } = require("../middlewares/permissionMiddleware");
const { createMasterController } = require("../controllers/masterCategoryController");

const ctrl = createMasterController("property");
const READ_ROLES = ["SUPER_ADMIN", "SOCIETY_ADMIN", "COMMITTEE_MEMBER", "ACCOUNTANT", "GUARD", "RESIDENT", "FAMILY_MEMBER"];
const WRITE_ROLES = ["SUPER_ADMIN", "SOCIETY_ADMIN", "COMMITTEE_MEMBER", "ACCOUNTANT"];

router.get("/", auth, role(...READ_ROLES), ctrl.list);
router.get("/:id", auth, role(...READ_ROLES), ctrl.getById);
router.post("/", auth, role(...WRITE_ROLES), checkPermission("property", "create"), ctrl.create);
router.put("/:id", auth, role(...WRITE_ROLES), checkPermission("property", "edit"), ctrl.update);
router.delete("/:id", auth, role(...WRITE_ROLES), checkPermission("property", "delete"), ctrl.remove);

module.exports = router;
