"use strict";

const {
  sequelize,
  PropertyCategory,
  ParkingCategory,
  NoticeCategory,
  RuleCategory,
  MeetingCategory,
} = require("../models");

const DEFAULT_PROPERTY_CATEGORIES = [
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

const DEFAULT_PARKING_CATEGORIES = [
  { name: "Open Parking", description: "Uncovered surface parking slots" },
  { name: "Covered Parking", description: "Shaded or roofed parking slots" },
  { name: "Basement Parking", description: "Underground basement parking slots" },
  { name: "Stilt Parking", description: "Ground-level stilt parking slots" },
];

const DEFAULT_NOTICE_CATEGORIES = [
  { name: "General", description: "General society announcements" },
  { name: "Emergency", description: "Urgent alerts and emergency notices" },
  { name: "Maintenance", description: "Scheduled maintenance and utility updates" },
  { name: "Event", description: "Community events and celebrations" },
  { name: "Meeting", description: "AGM, SGM, and committee meeting notices" },
  { name: "Security", description: "Gate, visitor, and security advisories" },
];

const DEFAULT_RULE_CATEGORIES = [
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

const DEFAULT_MEETING_CATEGORIES = [
  { name: "Committee Meeting", description: "Regular managing committee discussions" },
  { name: "Annual General Meeting", description: "Yearly AGM with all society members" },
  { name: "Emergency Meeting", description: "Urgent unscheduled society meetings" },
  { name: "Maintenance Discussion", description: "Building repairs, vendor, and upkeep reviews" },
];

function slugifyCode(name) {
  const cleaned = String(name || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return (cleaned || "CATEGORY").slice(0, 50);
}

/**
 * Idempotently seeds default categories for a society using ON DUPLICATE KEY UPDATE.
 * Safe to run inside an existing transaction or standalone.
 */
async function seedCategoryRows(Model, societyId, rows, { transaction, createdBy = null } = {}) {
  const existing = await Model.findAll({
    where: { society_id: societyId },
    attributes: ["id", "name"],
    transaction,
  });
  if (existing.length > 0) return;

  for (const row of rows) {
    const payload = {
      society_id: societyId,
      is_active: true,
      created_by: createdBy,
      ...row,
    };
    const cols = Object.keys(payload);
    const placeholders = cols.map(() => "?").join(", ");
    const values = cols.map((c) => payload[c]);
    await sequelize.query(
      `INSERT INTO ${Model.getTableName()} (${cols.join(", ")}) VALUES (${placeholders}) ON DUPLICATE KEY UPDATE id = id`,
      { replacements: values, transaction }
    );
  }
}

async function seedSocietyMasterDefaults(societyId, { transaction, createdBy = null } = {}) {
  if (!societyId) return;
  await seedCategoryRows(PropertyCategory, societyId, DEFAULT_PROPERTY_CATEGORIES, { transaction, createdBy });
  await seedCategoryRows(ParkingCategory, societyId, DEFAULT_PARKING_CATEGORIES, { transaction, createdBy });
  await seedCategoryRows(NoticeCategory, societyId, DEFAULT_NOTICE_CATEGORIES, { transaction, createdBy });
  await seedCategoryRows(RuleCategory, societyId, DEFAULT_RULE_CATEGORIES, { transaction, createdBy });
  await seedCategoryRows(MeetingCategory, societyId, DEFAULT_MEETING_CATEGORIES, { transaction, createdBy });
}

module.exports = {
  DEFAULT_PROPERTY_CATEGORIES,
  DEFAULT_PARKING_CATEGORIES,
  DEFAULT_NOTICE_CATEGORIES,
  DEFAULT_RULE_CATEGORIES,
  DEFAULT_MEETING_CATEGORIES,
  slugifyCode,
  seedSocietyMasterDefaults,
};
