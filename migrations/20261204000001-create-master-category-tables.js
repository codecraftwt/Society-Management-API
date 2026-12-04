"use strict";

async function tableExists(conn, tableName) {
  const [rows] = await conn.query(
    "SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?",
    [tableName]
  );
  return rows.length > 0;
}

async function columnExists(conn, tableName, columnName) {
  const [rows] = await conn.query(
    "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?",
    [tableName, columnName]
  );
  return rows.length > 0;
}

module.exports = {
  name: "20261204000001-create-master-category-tables.js",

  async up(conn, isDryRun) {
    console.log("  -> [Master] Creating property_categories, parking_categories, notice_categories, rule_categories tables...");
    if (isDryRun) return;

    if (!(await tableExists(conn, "property_categories"))) {
      await conn.query(`
        CREATE TABLE property_categories (
          id INT AUTO_INCREMENT PRIMARY KEY,
          society_id INT NOT NULL,
          name VARCHAR(100) NOT NULL,
          layout_mode ENUM('MULTI_FLOOR', 'INDIVIDUAL_UNIT') NOT NULL DEFAULT 'MULTI_FLOOR',
          is_active TINYINT(1) NOT NULL DEFAULT 1,
          created_by INT NULL DEFAULT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uq_property_cat_society_name (society_id, name),
          KEY idx_property_cat_society_active (society_id, is_active),
          CONSTRAINT fk_property_cat_society FOREIGN KEY (society_id) REFERENCES societies(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
    }

    if (!(await tableExists(conn, "parking_categories"))) {
      await conn.query(`
        CREATE TABLE parking_categories (
          id INT AUTO_INCREMENT PRIMARY KEY,
          society_id INT NOT NULL,
          name VARCHAR(100) NOT NULL,
          description VARCHAR(255) NULL DEFAULT NULL,
          is_active TINYINT(1) NOT NULL DEFAULT 1,
          created_by INT NULL DEFAULT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uq_parking_cat_society_name (society_id, name),
          KEY idx_parking_cat_society_active (society_id, is_active),
          CONSTRAINT fk_parking_cat_society FOREIGN KEY (society_id) REFERENCES societies(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
    }

    if (!(await tableExists(conn, "notice_categories"))) {
      await conn.query(`
        CREATE TABLE notice_categories (
          id INT AUTO_INCREMENT PRIMARY KEY,
          society_id INT NOT NULL,
          name VARCHAR(100) NOT NULL,
          description VARCHAR(255) NULL DEFAULT NULL,
          is_active TINYINT(1) NOT NULL DEFAULT 1,
          created_by INT NULL DEFAULT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uq_notice_cat_society_name (society_id, name),
          KEY idx_notice_cat_society_active (society_id, is_active),
          CONSTRAINT fk_notice_cat_society FOREIGN KEY (society_id) REFERENCES societies(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
    }

    if (!(await tableExists(conn, "rule_categories"))) {
      await conn.query(`
        CREATE TABLE rule_categories (
          id INT AUTO_INCREMENT PRIMARY KEY,
          society_id INT NOT NULL,
          name VARCHAR(100) NOT NULL,
          description VARCHAR(255) NULL DEFAULT NULL,
          is_active TINYINT(1) NOT NULL DEFAULT 1,
          created_by INT NULL DEFAULT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uq_rule_cat_society_name (society_id, name),
          KEY idx_rule_cat_society_active (society_id, is_active),
          CONSTRAINT fk_rule_cat_society FOREIGN KEY (society_id) REFERENCES societies(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
    }
  },

  async down(conn, isDryRun) {
    console.log("  -> [Master] Dropping master category tables...");
    if (isDryRun) return;

    const hasDependentCols =
      (await columnExists(conn, "blocks", "property_category_id")) ||
      (await columnExists(conn, "parking_slots", "parking_category_id")) ||
      (await columnExists(conn, "notices", "notice_category_id")) ||
      (await columnExists(conn, "rules", "rule_category_id"));

    if (hasDependentCols) {
      throw new Error(
        "Rollback blocked: dependent FK columns still exist. Roll back 20261204000003-add-master-category-fks-and-backfill.js first."
      );
    }

    for (const tbl of ["rule_categories", "notice_categories", "parking_categories", "property_categories"]) {
      if (await tableExists(conn, tbl)) {
        await conn.query(`DROP TABLE ${tbl}`);
      }
    }
  },
};
