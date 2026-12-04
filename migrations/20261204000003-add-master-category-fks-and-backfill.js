"use strict";

async function columnExists(conn, tableName, columnName) {
  const [rows] = await conn.query(
    "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?",
    [tableName, columnName]
  );
  return rows.length > 0;
}

async function indexExists(conn, tableName, indexName) {
  const [rows] = await conn.query(
    "SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?",
    [tableName, indexName]
  );
  return rows.length > 0;
}

async function constraintExists(conn, tableName, constraintName) {
  const [rows] = await conn.query(
    "SELECT CONSTRAINT_NAME FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = ?",
    [tableName, constraintName]
  );
  return rows.length > 0;
}

function slugifyCode(name) {
  const cleaned = String(name || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return (cleaned || "CUSTOM").slice(0, 50);
}

module.exports = {
  name: "20261204000003-add-master-category-fks-and-backfill.js",

  async up(conn, isDryRun) {
    console.log("  -> [Master] Adding category FKs and backfilling existing blocks, notices, and rules...");
    if (isDryRun) return;

    await conn.beginTransaction();
    try {
      // 1. Add columns
      if (!(await columnExists(conn, "blocks", "property_category_id"))) {
        await conn.query("ALTER TABLE blocks ADD COLUMN property_category_id INT NULL DEFAULT NULL");
      }
      if (!(await columnExists(conn, "parking_slots", "parking_category_id"))) {
        await conn.query("ALTER TABLE parking_slots ADD COLUMN parking_category_id INT NULL DEFAULT NULL");
      }
      if (!(await columnExists(conn, "notices", "notice_category_id"))) {
        await conn.query("ALTER TABLE notices ADD COLUMN notice_category_id INT NULL DEFAULT NULL");
      }
      if (!(await columnExists(conn, "notices", "category"))) {
        await conn.query("ALTER TABLE notices ADD COLUMN category VARCHAR(100) NULL DEFAULT NULL");
      }
      if (!(await columnExists(conn, "rules", "rule_category_id"))) {
        await conn.query("ALTER TABLE rules ADD COLUMN rule_category_id INT NULL DEFAULT NULL");
      }

      // 2. Add indexes
      if (!(await indexExists(conn, "blocks", "idx_blocks_property_category_id"))) {
        await conn.query("CREATE INDEX idx_blocks_property_category_id ON blocks (property_category_id)");
      }
      if (!(await indexExists(conn, "parking_slots", "idx_parking_slots_category_id"))) {
        await conn.query("CREATE INDEX idx_parking_slots_category_id ON parking_slots (parking_category_id)");
      }
      if (!(await indexExists(conn, "notices", "idx_notices_category_id"))) {
        await conn.query("CREATE INDEX idx_notices_category_id ON notices (notice_category_id)");
      }
      if (!(await indexExists(conn, "rules", "idx_rules_category_id"))) {
        await conn.query("CREATE INDEX idx_rules_category_id ON rules (rule_category_id)");
      }

      // 3. Add ON DELETE RESTRICT FKs
      if (!(await constraintExists(conn, "blocks", "fk_blocks_property_category"))) {
        await conn.query(
          "ALTER TABLE blocks ADD CONSTRAINT fk_blocks_property_category FOREIGN KEY (property_category_id) REFERENCES property_categories(id) ON DELETE RESTRICT ON UPDATE CASCADE"
        );
      }
      if (!(await constraintExists(conn, "parking_slots", "fk_parking_slots_category"))) {
        await conn.query(
          "ALTER TABLE parking_slots ADD CONSTRAINT fk_parking_slots_category FOREIGN KEY (parking_category_id) REFERENCES parking_categories(id) ON DELETE RESTRICT ON UPDATE CASCADE"
        );
      }
      if (!(await constraintExists(conn, "notices", "fk_notices_category"))) {
        await conn.query(
          "ALTER TABLE notices ADD CONSTRAINT fk_notices_category FOREIGN KEY (notice_category_id) REFERENCES notice_categories(id) ON DELETE RESTRICT ON UPDATE CASCADE"
        );
      }
      if (!(await constraintExists(conn, "rules", "fk_rules_category"))) {
        await conn.query(
          "ALTER TABLE rules ADD CONSTRAINT fk_rules_category FOREIGN KEY (rule_category_id) REFERENCES rule_categories(id) ON DELETE RESTRICT ON UPDATE CASCADE"
        );
      }

      // 4. Backfill blocks.property_category_id (preserving unexpected legacy strings)
      const [blocks] = await conn.query(
        "SELECT id, society_id, property_type FROM blocks WHERE property_category_id IS NULL"
      );
      for (const blk of blocks) {
        const raw = String(blk.property_type || "APARTMENT").trim();
        const norm = raw.toUpperCase().replace(/\s+/g, "_");

        let [[cat]] = await conn.query(
          "SELECT id FROM property_categories WHERE society_id = ? AND LOWER(name) = LOWER(?) LIMIT 1",
          [blk.society_id, raw]
        );
        if (!cat) {
          await conn.query(
            `INSERT INTO property_categories
              (society_id, name, layout_mode, is_active)
             VALUES (?, ?, ?, 1)
             ON DUPLICATE KEY UPDATE id = id`,
            [blk.society_id, raw.slice(0, 100) || "Apartment", norm === "ROW_HOUSE" || norm === "ROW_HOUSES" || norm === "ROWHOUSE" ? "INDIVIDUAL_UNIT" : "MULTI_FLOOR"]
          );
          [[cat]] = await conn.query(
            "SELECT id FROM property_categories WHERE society_id = ? AND LOWER(name) = LOWER(?) LIMIT 1",
            [blk.society_id, raw]
          );
        }
        if (cat) {
          await conn.query("UPDATE blocks SET property_category_id = ? WHERE id = ?", [cat.id, blk.id]);
        }
      }

      // 5. Backfill rules.rule_category_id (preserving custom "Other" text)
      const [rules] = await conn.query(
        "SELECT id, society_id, category FROM rules WHERE rule_category_id IS NULL"
      );
      for (const rule of rules) {
        const catName = String(rule.category || "General").trim() || "General";
        let [[cat]] = await conn.query(
          "SELECT id FROM rule_categories WHERE society_id = ? AND LOWER(name) = LOWER(?) LIMIT 1",
          [rule.society_id, catName]
        );
        if (!cat) {
          await conn.query(
            `INSERT INTO rule_categories (society_id, name, is_active)
             VALUES (?, ?, 1)
             ON DUPLICATE KEY UPDATE id = id`,
            [rule.society_id, catName.slice(0, 100)]
          );
          [[cat]] = await conn.query(
            "SELECT id FROM rule_categories WHERE society_id = ? AND LOWER(name) = LOWER(?) LIMIT 1",
            [rule.society_id, catName]
          );
        }
        if (cat) {
          await conn.query("UPDATE rules SET rule_category_id = ? WHERE id = ?", [cat.id, rule.id]);
        }
      }

      // 6. Backfill notices.notice_category_id (default to society's General category when null)
      const [notices] = await conn.query(
        "SELECT id, society_id, category FROM notices WHERE notice_category_id IS NULL"
      );
      for (const notice of notices) {
        const targetName = String(notice.category || "General").trim() || "General";
        let [[cat]] = await conn.query(
          "SELECT id, name FROM notice_categories WHERE society_id = ? AND LOWER(name) = LOWER(?) LIMIT 1",
          [notice.society_id, targetName]
        );
        if (!cat) {
          [[cat]] = await conn.query(
            "SELECT id, name FROM notice_categories WHERE society_id = ? AND LOWER(name) = 'general' LIMIT 1",
            [notice.society_id]
          );
        }
        if (cat) {
          await conn.query("UPDATE notices SET notice_category_id = ?, category = ? WHERE id = ?", [
            cat.id,
            cat.name,
            notice.id,
          ]);
        }
      }

      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    }
  },

  async down(conn, isDryRun) {
    console.log("  -> [Master] Removing master category FKs and columns...");
    if (isDryRun) return;

    for (const [table, fk] of [
      ["rules", "fk_rules_category"],
      ["notices", "fk_notices_category"],
      ["parking_slots", "fk_parking_slots_category"],
      ["blocks", "fk_blocks_property_category"],
    ]) {
      if (await constraintExists(conn, table, fk)) {
        await conn.query(`ALTER TABLE ${table} DROP FOREIGN KEY ${fk}`);
      }
    }

    for (const [table, idx] of [
      ["rules", "idx_rules_category_id"],
      ["notices", "idx_notices_category_id"],
      ["parking_slots", "idx_parking_slots_category_id"],
      ["blocks", "idx_blocks_property_category_id"],
    ]) {
      if (await indexExists(conn, table, idx)) {
        await conn.query(`DROP INDEX ${idx} ON ${table}`);
      }
    }

    for (const [table, col] of [
      ["rules", "rule_category_id"],
      ["notices", "category"],
      ["notices", "notice_category_id"],
      ["parking_slots", "parking_category_id"],
      ["blocks", "property_category_id"],
    ]) {
      if (await columnExists(conn, table, col)) {
        await conn.query(`ALTER TABLE ${table} DROP COLUMN ${col}`);
      }
    }
  },
};
