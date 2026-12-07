"use strict";

module.exports = {
  up: async (conn, dryRun = false) => {
    console.log("  -> [TenancyRent] Creating tenancy_rent_configurations table...");
    if (dryRun) return;

    await conn.query(`
      CREATE TABLE IF NOT EXISTS tenancy_rent_configurations (
        id INT AUTO_INCREMENT PRIMARY KEY,
        society_id INT NOT NULL,
        flat_id INT NOT NULL,
        tenant_user_id INT NOT NULL,
        flat_membership_id INT NOT NULL,
        monthly_rent DECIMAL(12, 2) NOT NULL,
        currency VARCHAR(3) NOT NULL DEFAULT 'INR',
        effective_from DATE NOT NULL,
        effective_to DATE NULL,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        active_flag INT NULL,
        created_by_user_id INT NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uq_tenancy_rent_active_flat (flat_id, active_flag),
        INDEX idx_tenancy_rent_society (society_id),
        INDEX idx_tenancy_rent_tenant (tenant_user_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
  },

  down: async (conn, dryRun = false) => {
    console.log("  -> [TenancyRent] Dropping tenancy_rent_configurations table...");
    if (dryRun) return;
    await conn.query("DROP TABLE IF EXISTS tenancy_rent_configurations;");
  },
};
