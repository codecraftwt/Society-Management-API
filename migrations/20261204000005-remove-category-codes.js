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
  name: "20261204000005-remove-category-codes.js",

  async up(conn, isDryRun) {
    console.log("  -> [Master] Removing unused parking, notice, and rule category codes...");
    if (isDryRun) return;
    for (const table of ["parking_categories", "notice_categories", "rule_categories"]) {
      const prefix = table.replace("_categories", "");
      const indexName = `uq_${prefix}_cat_society_code`;
      if (await indexExists(conn, table, indexName)) {
        await conn.query(`ALTER TABLE ${table} DROP INDEX ${indexName}`);
      }
      if (await columnExists(conn, table, "code")) {
        await conn.query(`ALTER TABLE ${table} DROP COLUMN code`);
      }
    }
  },

  async down() {
    console.log("  -> [Master] Category code columns are intentionally not restored automatically.");
  },
};
