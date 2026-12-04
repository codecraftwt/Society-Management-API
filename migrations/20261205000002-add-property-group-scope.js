"use strict";

async function addColumn(conn, table, column) {
  const [rows] = await conn.query("SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?", [table, column]);
  if (!rows.length) await conn.query(`ALTER TABLE ${table} ADD COLUMN ${column} INT NULL DEFAULT NULL`);
}

module.exports = {
  async up(conn, isDryRun) {
    if (isDryRun) return;
    await addColumn(conn, "flats", "property_group_id");
    await addColumn(conn, "MaintenanceRates", "property_group_id");
    await conn.query("CREATE INDEX idx_flats_property_group ON flats (property_group_id)").catch((e) => { if (e.code !== "ER_DUP_KEYNAME") throw e; });
    await conn.query("CREATE INDEX idx_rates_property_group ON MaintenanceRates (property_group_id)").catch((e) => { if (e.code !== "ER_DUP_KEYNAME") throw e; });
    await conn.query("ALTER TABLE MaintenanceRates DROP INDEX uq_rate_society_type").catch((e) => { if (e.code !== "ER_CANT_DROP_FIELD_OR_KEY") throw e; });
    await conn.query("ALTER TABLE MaintenanceRates ADD UNIQUE KEY uq_rate_society_scope_type (society_id, maintenance_type, property_group_id, flat_type, resident_type)").catch((e) => { if (e.code !== "ER_DUP_KEYNAME") throw e; });
  },
  async down(conn, isDryRun) {
    if (isDryRun) return;
    await conn.query("ALTER TABLE flats DROP COLUMN property_group_id").catch((e) => { if (e.code !== "ER_CANT_DROP_FIELD_OR_KEY") throw e; });
    await conn.query("ALTER TABLE MaintenanceRates DROP COLUMN property_group_id").catch((e) => { if (e.code !== "ER_CANT_DROP_FIELD_OR_KEY") throw e; });
  },
};
