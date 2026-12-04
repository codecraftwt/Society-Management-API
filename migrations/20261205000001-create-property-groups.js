"use strict";

async function tableExists(conn, table) {
  const [rows] = await conn.query("SELECT 1 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?", [table]);
  return rows.length > 0;
}

module.exports = {
  async up(conn, isDryRun) {
    if (isDryRun || await tableExists(conn, "property_groups")) return;
    await conn.query(`CREATE TABLE property_groups (
      id INT AUTO_INCREMENT PRIMARY KEY,
      society_id INT NOT NULL,
      group_type ENUM('ROW','WING') NOT NULL,
      name VARCHAR(100) NOT NULL,
      code VARCHAR(50) NOT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_property_group_society_type_code (society_id, group_type, code),
      KEY idx_property_group_society_active (society_id, is_active),
      CONSTRAINT fk_property_group_society FOREIGN KEY (society_id) REFERENCES societies(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  },
  async down(conn, isDryRun) { if (!isDryRun && await tableExists(conn, "property_groups")) await conn.query("DROP TABLE property_groups"); },
};
