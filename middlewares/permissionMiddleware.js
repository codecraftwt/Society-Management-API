const { RolePermission } = require("../models");
const { DEFAULT_PERMISSIONS, ALL_MODULE_ACTIONS, MANAGED_ROLES } = require("../controllers/permissionController");

/**
 * Dynamic Permission Enforcement Middleware
 * Usage: router.post("/bills", checkPermission("manage_bills", "create"), createBill);
 * @param {string} module - Module identifier (e.g. 'manage_bills', 'amenities', 'resident', 'notice')
 * @param {string} action - Action identifier (e.g. 'view', 'create', 'edit', 'delete', 'approve', 'generate')
 */
const checkPermission = (module, action) => {
  return async (req, res, next) => {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: "Not authenticated" });
      }

      const rawActiveRole = (req.user.activeRole || req.user.role || "").toUpperCase();
      const activeRole = rawActiveRole === "COMMITTEE" ? "COMMITTEE_MEMBER" : rawActiveRole;
      const userRoles = new Set((req.user.roles || []).map((r) => {
        const upper = String(r).toUpperCase();
        return upper === "COMMITTEE" ? "COMMITTEE_MEMBER" : upper;
      }));
      if (req.user.role) {
        const upperRole = String(req.user.role).toUpperCase();
        userRoles.add(upperRole === "COMMITTEE" ? "COMMITTEE_MEMBER" : upperRole);
      }
      if (activeRole) userRoles.add(activeRole);
      if (req.user.is_committee_member || req.user.is_committee) {
        userRoles.add("COMMITTEE_MEMBER");
      }

      // 1. SUPER ADMIN / SOCIETY ADMIN / ADMIN FULL ACCESS
      // Only bypass when the active role is an admin role (or no active role is set and user holds one).
      const isAdminActive =
        activeRole === "SUPER_ADMIN" ||
        activeRole === "SOCIETY_ADMIN" ||
        activeRole === "ADMIN" ||
        (!activeRole && (userRoles.has("SUPER_ADMIN") || userRoles.has("SOCIETY_ADMIN") || userRoles.has("ADMIN")));

      if (isAdminActive) {
        return next();
      }

      // 2. GUARD OPERATIONAL VIEW ACCESS (for gate management such as parking slots & visitor logs)
      if ((activeRole === "GUARD" || (!activeRole && userRoles.has("GUARD"))) && (action === "view" || !action)) {
        return next();
      }

      // 3. DYNAMIC PERMISSION CHECK FOR MANAGED ROLES (COMMITTEE_MEMBER, ACCOUNTANT, etc.)
      let checkRole = null;
      if (activeRole && MANAGED_ROLES.includes(activeRole)) {
        checkRole = activeRole;
      } else if (!activeRole) {
        checkRole = MANAGED_ROLES.find((r) => userRoles.has(r)) || null;
      }

      if (checkRole) {
        const societyId = req.user.society_id;

        // Fetch DB override if available
        let grantedActions = null;

        if (societyId) {
          // Use the latest active override for this module.  Permission management
          // reads the effective value from all active rows, while findOne could
          // select an older/stale duplicate and reject an otherwise granted user.
          const dbPermissions = await RolePermission.findAll({
            where: {
              society_id: societyId,
              role: checkRole,
              module,
              is_active: true,
            },
            order: [["updated_at", "DESC"], ["id", "DESC"]],
            limit: 1,
          });
          const dbPermission = dbPermissions[0];

          if (dbPermission) {
            let rawActions = dbPermission.actions;
            if (typeof rawActions === "string") {
              try {
                rawActions = JSON.parse(rawActions);
              } catch (_) {
                rawActions = [];
              }
            }
            if (Array.isArray(rawActions)) {
              grantedActions = rawActions;
            } else if (typeof rawActions === "boolean") {
              grantedActions = rawActions ? (ALL_MODULE_ACTIONS[module] || []) : [];
            }
          }
        }

        // Fallback to default matrix
        if (grantedActions === null) {
          const roleDefaults = DEFAULT_PERMISSIONS[checkRole] || {};
          grantedActions = roleDefaults[module] || [];
        }

        const effectiveActions = Array.isArray(grantedActions) ? grantedActions : [];

        // Check action permission with sub-action compatibility (e.g. edit_shift under edit)
        const hasActionPermission =
          !action ||
          effectiveActions.includes(action) ||
          (action === "view" && effectiveActions.length > 0) ||
          (action === "edit_shift" && (effectiveActions.includes("edit") || effectiveActions.includes("edit_shift"))) ||
          (action === "create_slot" && (effectiveActions.includes("create") || effectiveActions.includes("create_slot"))) ||
          (action === "edit_slot" && (effectiveActions.includes("edit") || effectiveActions.includes("edit_slot"))) ||
          (action === "delete_slot" && (effectiveActions.includes("delete") || effectiveActions.includes("delete_slot"))) ||
          (action === "allocate" && (effectiveActions.includes("edit") || effectiveActions.includes("allocate"))) ||
          (action === "release" && (effectiveActions.includes("edit") || effectiveActions.includes("release")));

        if (hasActionPermission) {
          return next();
        }

        return res.status(403).json({
          success: false,
          code: "PERMISSION_DENIED",
          message: `Access denied. You don't have permission for ${action || "access"} on module '${module}'.`,
          required: { module, action },
        });
      }

      // 4. Default: Role not authorized for this admin-level module
      return res.status(403).json({
        success: false,
        code: "PERMISSION_DENIED",
        message: `You don't have permission to perform this action: ${action} on ${module}`,
      });
    } catch (error) {
      console.error("checkPermission middleware error:", error);
      return res.status(500).json({
        success: false,
        message: "Permission check failed",
        error: error.message,
      });
    }
  };
};

module.exports = {
  checkPermission,
};
