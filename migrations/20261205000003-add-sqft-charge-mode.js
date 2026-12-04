"use strict";

module.exports = {
  async up(connection, isDryRun) {
    if (isDryRun) return;
    const [columns] = await connection.query("SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'MaintenanceRates' AND COLUMN_NAME = 'sqft_charge_mode'");
    if (!columns.length) await connection.query("ALTER TABLE MaintenanceRates ADD COLUMN sqft_charge_mode ENUM('RATE','FIXED') NOT NULL DEFAULT 'RATE'");
  },
  async down(connection, isDryRun) {
    if (isDryRun) return;
    await connection.query("ALTER TABLE MaintenanceRates DROP COLUMN sqft_charge_mode").catch((error) => {
      if (error.code !== "ER_CANT_DROP_FIELD_OR_KEY") throw error;
    });
  },
};
