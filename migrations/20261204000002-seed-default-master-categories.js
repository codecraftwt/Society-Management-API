"use strict";

const DEFAULT_PROPERTY = [
  {
    name: "Apartment",
    layout_mode: "MULTI_FLOOR",
  },
  {
    name: "Row Houses",
    layout_mode: "INDIVIDUAL_UNIT",
  },
  {
    name: "Commercial",
    layout_mode: "MULTI_FLOOR",
  },
];

const DEFAULT_PARKING = [
  { name: "Open Parking", description: "Uncovered surface parking slots" },
  { name: "Covered Parking", description: "Shaded or roofed parking slots" },
  { name: "Basement Parking", description: "Underground basement parking slots" },
  { name: "Stilt Parking", description: "Ground-level stilt parking slots" },
];

const DEFAULT_NOTICE = [
  { name: "General", description: "General society announcements" },
  { name: "Emergency", description: "Urgent alerts and emergency notices" },
  { name: "Maintenance", description: "Scheduled maintenance and utility updates" },
  { name: "Event", description: "Community events and celebrations" },
  { name: "Meeting", description: "AGM, SGM, and committee meeting notices" },
  { name: "Security", description: "Gate, visitor, and security advisories" },
];

const DEFAULT_RULE = [
  { name: "General", description: "General society guidelines" },
  { name: "Security & Gate", description: "Gate entry, visitor, and security rules" },
  { name: "Parking & Vehicles", description: "Parking allocation and vehicle rules" },
  { name: "Amenities & Clubhouse", description: "Clubhouse, gym, and amenity usage" },
  { name: "Waste Management", description: "Garbage segregation and disposal rules" },
  { name: "Pets Policy", description: "Pet ownership and common-area guidelines" },
  { name: "Noise & Peaceful Living", description: "Quiet hours and community conduct" },
  { name: "Renovation & Moving", description: "Interior work, shifting, and lift usage" },
  { name: "Maintenance & Dues", description: "Billing, dues, and payment policies" },
  { name: "Other", description: "Miscellaneous rules and policies" },
];

module.exports = {
  name: "20261204000002-seed-default-master-categories.js",

  async up(conn, isDryRun) {
    console.log("  -> [Master] Seeding default property, parking, notice, and rule categories for all societies...");
    if (isDryRun) return;

    const [societies] = await conn.query("SELECT id FROM societies ORDER BY id ASC");
    for (const { id: societyId } of societies) {
      for (const row of DEFAULT_PROPERTY) {
        await conn.query(
          `INSERT INTO property_categories
            (society_id, name, layout_mode, is_active)
           VALUES (?, ?, ?, 1)
           ON DUPLICATE KEY UPDATE id = id`,
          [
            societyId,
            row.name,
            row.layout_mode,
          ]
        );
      }

      for (const row of DEFAULT_PARKING) {
        await conn.query(
          `INSERT INTO parking_categories (society_id, name, description, is_active)
           VALUES (?, ?, ?, 1)
           ON DUPLICATE KEY UPDATE id = id`,
          [societyId, row.name, row.description]
        );
      }

      for (const row of DEFAULT_NOTICE) {
        await conn.query(
          `INSERT INTO notice_categories (society_id, name, description, is_active)
           VALUES (?, ?, ?, 1)
           ON DUPLICATE KEY UPDATE id = id`,
          [societyId, row.name, row.description]
        );
      }

      for (const row of DEFAULT_RULE) {
        await conn.query(
          `INSERT INTO rule_categories (society_id, name, description, is_active)
           VALUES (?, ?, ?, 1)
           ON DUPLICATE KEY UPDATE id = id`,
          [societyId, row.name, row.description]
        );
      }
    }
  },

  async down(conn, isDryRun) {
    console.log("  -> [Master] Removing unreferenced seeded default master categories...");
    if (isDryRun) return;
    // Intentionally a safe no-op if FK columns exist or custom categories are referenced;
    // removes only unreferenced seeded defaults when FKs are not present.
    const [fkCols] = await conn.query(
      `SELECT TABLE_NAME, COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND ((TABLE_NAME='blocks' AND COLUMN_NAME='property_category_id')
           OR (TABLE_NAME='parking_slots' AND COLUMN_NAME='parking_category_id')
           OR (TABLE_NAME='notices' AND COLUMN_NAME='notice_category_id')
           OR (TABLE_NAME='rules' AND COLUMN_NAME='rule_category_id'))`
    );
    if (fkCols.length > 0) {
      console.log("     Skipping seeded-row cleanup because FK columns are still attached.");
      return;
    }

    await conn.query(`DELETE FROM property_categories WHERE name IN ('Apartment', 'Row Houses', 'Commercial')`);
    await conn.query(`DELETE FROM parking_categories WHERE name IN ('Open Parking', 'Covered Parking', 'Basement Parking', 'Stilt Parking')`);
    await conn.query(`DELETE FROM notice_categories WHERE name IN ('General', 'Emergency', 'Maintenance', 'Event', 'Meeting', 'Security')`);
    await conn.query(
      `DELETE FROM rule_categories WHERE name IN ('General','Security & Gate','Parking & Vehicles','Amenities & Clubhouse','Waste Management','Pets Policy','Noise & Peaceful Living','Renovation & Moving','Maintenance & Dues','Other')`
    );
  },
};
