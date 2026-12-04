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

module.exports = {
  name: "20261204000004-remove-property-category-unused-fields.js",

  async up(conn, isDryRun) {
    console.log("  -> [Master] Removing unused property category code, capability, and description fields...");
    if (isDryRun) return;
    if (await indexExists(conn, "property_categories", "uq_property_cat_society_code")) {
      await conn.query("ALTER TABLE property_categories DROP INDEX uq_property_cat_society_code");
    }
    for (const column of ["code", "supports_floors", "supports_bhk", "supports_area", "supports_individual_units", "description"]) {
      if (await columnExists(conn, "property_categories", column)) {
        await conn.query(`ALTER TABLE property_categories DROP COLUMN ${column}`);
      }
    }
  },

  async down() {
    console.log("  -> [Master] Property category unused fields are intentionally not restored automatically.");
  },
};
