"use strict";

async function tableExists(conn, tableName) {
  const [rows] = await conn.query(
    "SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?",
    [tableName]
  );
  return rows.length > 0;
}

async function getEventMediaIdSpec(conn) {
  const [rows] = await conn.query(
    `SELECT c.COLUMN_TYPE, t.ENGINE
     FROM INFORMATION_SCHEMA.COLUMNS c
     JOIN INFORMATION_SCHEMA.TABLES t
       ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
     WHERE c.TABLE_SCHEMA = DATABASE()
       AND c.TABLE_NAME = 'event_media'
       AND c.COLUMN_NAME = 'id'
     LIMIT 1`
  );
  if (!rows || rows.length === 0) return null;
  return {
    columnType: rows[0].COLUMN_TYPE || "int",
    isInnoDB: String(rows[0].ENGINE || "").toUpperCase() === "INNODB",
  };
}

module.exports = {
  name: "20261203000001-create-video-compression-jobs.js",

  async up(conn, isDryRun) {
    console.log("  -> [Media] Creating video_compression_jobs table...");
    if (isDryRun) return;

    const exists = await tableExists(conn, "video_compression_jobs");
    if (exists) {
      console.log("  -> [Media] video_compression_jobs already exists, skipping.");
      return;
    }

    const mediaSpec = await getEventMediaIdSpec(conn);
    const fkColumnType = mediaSpec ? mediaSpec.columnType : "INT";
    const fkConstraint =
      mediaSpec && mediaSpec.isInnoDB
        ? ",\n          CONSTRAINT fk_vcj_event_media FOREIGN KEY (event_media_id) REFERENCES event_media(id) ON DELETE CASCADE"
        : "";

    await conn.query(`
      CREATE TABLE IF NOT EXISTS video_compression_jobs (
        id INT AUTO_INCREMENT PRIMARY KEY,
        event_media_id ${fkColumnType} NOT NULL,
        status ENUM('PENDING','PROCESSING','COMPLETED','FAILED','SKIPPED') NOT NULL DEFAULT 'PENDING',
        attempts INT NOT NULL DEFAULT 0,
        max_attempts INT NOT NULL DEFAULT 3,
        worker_id VARCHAR(64) NULL DEFAULT NULL,
        lease_expires_at DATETIME NULL DEFAULT NULL,
        heartbeat_at DATETIME NULL DEFAULT NULL,
        original_path VARCHAR(500) NOT NULL,
        output_tmp_path VARCHAR(500) NULL DEFAULT NULL,
        output_final_path VARCHAR(500) NULL DEFAULT NULL,
        output_checksum VARCHAR(128) NULL DEFAULT NULL,
        last_error TEXT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        KEY idx_vcj_status_lease (status, lease_expires_at),
        KEY idx_vcj_event_media (event_media_id)${fkConstraint}
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  },

  async down(conn, isDryRun) {
    console.log("  -> [Media] Dropping video_compression_jobs table...");
    if (isDryRun) return;

    await conn.query("DROP TABLE IF EXISTS video_compression_jobs");
  },
};
