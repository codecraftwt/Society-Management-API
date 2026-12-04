"use strict";

const { Op } = require("sequelize");
const {
  sequelize,
  PropertyCategory,
  ParkingCategory,
  NoticeCategory,
  RuleCategory,
  Block,
  ParkingSlot,
  Notice,
  Rule,
} = require("../models");
const { seedSocietyMasterDefaults, slugifyCode } = require("../services/masterSeedService");

const CATEGORY_CONFIGS = {
  property: {
    Model: PropertyCategory,
    DependentModel: Block,
    dependentFk: "property_category_id",
    label: "Property type",
    hasLayoutConfig: true,
    syncLegacyColumn: null,
  },
  parking: {
    Model: ParkingCategory,
    DependentModel: ParkingSlot,
    dependentFk: "parking_category_id",
    label: "Parking type",
    hasLayoutConfig: false,
    syncLegacyColumn: null,
  },
  notice: {
    Model: NoticeCategory,
    DependentModel: Notice,
    dependentFk: "notice_category_id",
    label: "Notice category",
    hasLayoutConfig: false,
    syncLegacyColumn: "category",
  },
  rule: {
    Model: RuleCategory,
    DependentModel: Rule,
    dependentFk: "rule_category_id",
    label: "Rule category",
    hasLayoutConfig: false,
    syncLegacyColumn: "category",
  },
};

function resolveSocietyId(req) {
  const roleUpper = String(req.user?.activeRole || req.user?.role || "").toUpperCase();
  const roles = Array.isArray(req.user?.roles) ? req.user.roles.map((r) => String(r).toUpperCase()) : [];
  const isSuperAdmin = roleUpper === "SUPER_ADMIN" || roles.includes("SUPER_ADMIN");

  if (isSuperAdmin) {
    const raw = req.headers["x-society-id"] || req.query?.society_id || req.body?.society_id || req.user?.society_id;
    const id = Number(raw);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }

  const id = Number(req.user?.society_id);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function buildUsageMap(rows, fk) {
  const map = new Map();
  for (const r of rows) {
    const key = r[fk];
    if (key != null) map.set(Number(key), Number(r.cnt || 0));
  }
  return map;
}

function createMasterController(typeKey) {
  const cfg = CATEGORY_CONFIGS[typeKey];
  if (!cfg) throw new Error(`Unknown master category type: ${typeKey}`);
  const { Model, DependentModel, dependentFk, label, hasLayoutConfig, syncLegacyColumn } = cfg;
  const hasCodeField = !["property", "parking", "notice", "rule"].includes(typeKey);

  const list = async (req, res) => {
    try {
      const societyId = resolveSocietyId(req);
      if (!societyId) {
        return res.status(400).json({ message: "society_id is required." });
      }

      const existingCount = await Model.count({ where: { society_id: societyId } });
      if (existingCount === 0) {
        await seedSocietyMasterDefaults(societyId, { createdBy: req.user?.id || null });
      }

      const where = { society_id: societyId };
      if (String(req.query?.active_only) === "true") {
        where.is_active = true;
      } else if (req.query?.is_active !== undefined && req.query?.is_active !== "") {
        where.is_active = String(req.query.is_active) === "true";
      }

      if (req.query?.search && String(req.query.search).trim()) {
        const term = `%${String(req.query.search).trim()}%`;
        where[Op.or] = [
          { name: { [Op.like]: term } },
          ...(hasCodeField ? [{ code: { [Op.like]: term } }] : []),
          { description: { [Op.like]: term } },
        ];
      }

      const [rows, usageRows] = await Promise.all([
        Model.findAll({ where, order: [["id", "ASC"]] }),
        DependentModel.findAll({
          where: { society_id: societyId, [dependentFk]: { [Op.ne]: null } },
          attributes: [dependentFk, [sequelize.fn("COUNT", sequelize.col("id")), "cnt"]],
          group: [dependentFk],
          raw: true,
        }),
      ]);

      const usageMap = buildUsageMap(usageRows, dependentFk);
      const enriched = rows.map((r) => ({
        ...r.toJSON(),
        usage_count: usageMap.get(r.id) || 0,
      }));

      return res.json({ success: true, data: enriched, categories: enriched });
    } catch (err) {
      return res.status(500).json({ message: err.message });
    }
  };

  const getById = async (req, res) => {
    try {
      const societyId = resolveSocietyId(req);
      if (!societyId) {
        return res.status(400).json({ message: "society_id is required." });
      }

      const item = await Model.findByPk(req.params.id);
      if (!item || Number(item.society_id) !== societyId) {
        return res.status(404).json({ message: `${label} not found.` });
      }

      const usage_count = await DependentModel.count({
        where: { society_id: societyId, [dependentFk]: item.id },
      });

      return res.json({ success: true, data: { ...item.toJSON(), usage_count } });
    } catch (err) {
      return res.status(500).json({ message: err.message });
    }
  };

  const create = async (req, res) => {
    try {
      const societyId = resolveSocietyId(req);
      if (!societyId) {
        return res.status(400).json({ message: "society_id is required." });
      }

      const name = String(req.body?.name || "").trim();
      if (!name) {
        return res.status(400).json({ message: `${label} name is required.` });
      }
      if (name.length > 100) {
        return res.status(400).json({ message: `${label} name must be 100 characters or less.` });
      }

      const code = hasCodeField ? slugifyCode(req.body?.code || name) : null;
      const description =
        (req.body?.description != null ? String(req.body.description).trim().slice(0, 255) || null : null);

      const duplicate = await Model.findOne({
        where: {
          society_id: societyId,
          [Op.or]: [
            sequelize.where(sequelize.fn("LOWER", sequelize.col("name")), name.toLowerCase()),
          ],
        },
      });
      if (duplicate) {
        return res.status(409).json({ message: `${label} with this name or code already exists.` });
      }

      const payload = {
        society_id: societyId,
        name,
        ...(hasCodeField ? { code } : {}),
        description,
        is_active: req.body?.is_active !== undefined ? Boolean(req.body.is_active) : true,
        created_by: req.user?.id || null,
      };

      if (hasLayoutConfig) {
        const layoutMode = String(req.body?.layout_mode || "MULTI_FLOOR").toUpperCase();
        if (!["MULTI_FLOOR", "INDIVIDUAL_UNIT"].includes(layoutMode)) {
          return res.status(400).json({ message: "layout_mode must be MULTI_FLOOR or INDIVIDUAL_UNIT." });
        }
        payload.layout_mode = layoutMode;
      }

      const created = await Model.create(payload);
      return res.status(201).json({
        success: true,
        data: { ...created.toJSON(), usage_count: 0 },
        message: `${label} created.`,
      });
    } catch (err) {
      if (err.name === "SequelizeUniqueConstraintError") {
        return res.status(409).json({ message: `${label} with this name or code already exists.` });
      }
      return res.status(500).json({ message: err.message });
    }
  };

  const update = async (req, res) => {
    const t = await sequelize.transaction();
    try {
      const societyId = resolveSocietyId(req);
      if (!societyId) {
        await t.rollback();
        return res.status(400).json({ message: "society_id is required." });
      }

      const item = await Model.findByPk(req.params.id, { transaction: t });
      if (!item || Number(item.society_id) !== societyId) {
        await t.rollback();
        return res.status(404).json({ message: `${label} not found.` });
      }

      const usageCount = await DependentModel.count({
        where: { society_id: societyId, [dependentFk]: item.id },
        transaction: t,
      });

      const updates = {};
      if (req.body?.name !== undefined) {
        const name = String(req.body.name || "").trim();
        if (!name) {
          await t.rollback();
          return res.status(400).json({ message: `${label} name cannot be empty.` });
        }
        if (name.length > 100) {
          await t.rollback();
          return res.status(400).json({ message: `${label} name must be 100 characters or less.` });
        }
        const dupName = await Model.findOne({
          where: {
            society_id: societyId,
            id: { [Op.ne]: item.id },
            [Op.and]: [sequelize.where(sequelize.fn("LOWER", sequelize.col("name")), name.toLowerCase())],
          },
          transaction: t,
        });
        if (dupName) {
          await t.rollback();
          return res.status(409).json({ message: `${label} with this name already exists.` });
        }
        updates.name = name;
      }

      if (hasCodeField && req.body?.code !== undefined) {
        const nextCode = slugifyCode(req.body.code);
        if (usageCount > 0 && nextCode !== item.code) {
          await t.rollback();
          return res.status(400).json({
            message: `Cannot change code of a ${label.toLowerCase()} already in use by ${usageCount} record(s).`,
          });
        }
        const dupCode = await Model.findOne({
          where: { society_id: societyId, code: nextCode, id: { [Op.ne]: item.id } },
          transaction: t,
        });
        if (dupCode) {
          await t.rollback();
          return res.status(409).json({ message: `${label} with this code already exists.` });
        }
        updates.code = nextCode;
      }

      if (req.body?.description !== undefined) {
        updates.description =
          req.body.description != null ? String(req.body.description).trim().slice(0, 255) || null : null;
      }

      if (req.body?.is_active !== undefined) {
        updates.is_active = Boolean(req.body.is_active);
      }

      if (hasLayoutConfig) {
        if (req.body?.layout_mode !== undefined) {
          const nextMode = String(req.body.layout_mode).toUpperCase();
          if (!["MULTI_FLOOR", "INDIVIDUAL_UNIT"].includes(nextMode)) {
            await t.rollback();
            return res.status(400).json({ message: "layout_mode must be MULTI_FLOOR or INDIVIDUAL_UNIT." });
          }
          if (usageCount > 0 && nextMode !== item.layout_mode) {
            await t.rollback();
            return res.status(400).json({
              message: `Cannot change layout_mode while ${usageCount} block(s) use this property type.`,
            });
          }
          updates.layout_mode = nextMode;
        }
      }

      await item.update(updates, { transaction: t });

      if (syncLegacyColumn && updates.name) {
        await DependentModel.update(
          { [syncLegacyColumn]: updates.name },
          { where: { society_id: societyId, [dependentFk]: item.id }, transaction: t }
        );
      }

      await t.commit();
      return res.json({
        success: true,
        data: { ...item.toJSON(), usage_count: usageCount },
        message: `${label} updated.`,
      });
    } catch (err) {
      await t.rollback();
      if (err.name === "SequelizeUniqueConstraintError") {
        return res.status(409).json({ message: `${label} with this name or code already exists.` });
      }
      return res.status(500).json({ message: err.message });
    }
  };

  const remove = async (req, res) => {
    const t = await sequelize.transaction();
    try {
      const societyId = resolveSocietyId(req);
      if (!societyId) {
        await t.rollback();
        return res.status(400).json({ message: "society_id is required." });
      }

      const item = await Model.findByPk(req.params.id, { transaction: t });
      if (!item || Number(item.society_id) !== societyId) {
        await t.rollback();
        return res.status(404).json({ message: `${label} not found.` });
      }

      const usageCount = await DependentModel.count({
        where: { society_id: societyId, [dependentFk]: item.id },
        transaction: t,
      });

      if (usageCount > 0) {
        await item.update({ is_active: false }, { transaction: t });
        await t.commit();
        return res.json({
          success: true,
          softDeleted: true,
          data: { ...item.toJSON(), usage_count: usageCount },
          message: `${label} is used by ${usageCount} record(s), so it was deactivated instead.`,
        });
      }

      await item.destroy({ transaction: t });
      await t.commit();
      return res.json({ success: true, softDeleted: false, message: `${label} deleted.` });
    } catch (err) {
      await t.rollback();
      return res.status(500).json({ message: err.message });
    }
  };

  return { list, getById, create, update, remove };
}

module.exports = {
  createMasterController,
  resolveSocietyId,
};
