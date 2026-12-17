const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");

module.exports = sequelize.define("Vendor", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  society_id: { type: DataTypes.INTEGER, allowNull: false },
  vendor_type: { type: DataTypes.ENUM("INDIVIDUAL", "COMPANY"), allowNull: false },
  name: { type: DataTypes.STRING(255), allowNull: false },
  contact_person: { type: DataTypes.STRING(255), allowNull: true },
  mobile: { type: DataTypes.STRING(30), allowNull: false },
  alternate_mobile: { type: DataTypes.STRING(30), allowNull: true },
  email: { type: DataTypes.STRING(255), allowNull: true },
  address: { type: DataTypes.TEXT, allowNull: true },
  city: { type: DataTypes.STRING(100), allowNull: true },
  state: { type: DataTypes.STRING(100), allowNull: true },
  pin_code: { type: DataTypes.STRING(20), allowNull: true },
  business_type: { type: DataTypes.STRING(100), allowNull: true },
  pan_number: { type: DataTypes.STRING(30), allowNull: true },
  gst_number: { type: DataTypes.STRING(40), allowNull: true },
  description: { type: DataTypes.TEXT, allowNull: true },
  status: { type: DataTypes.ENUM("ACTIVE", "INACTIVE", "ARCHIVED"), allowNull: false, defaultValue: "ACTIVE" },
  created_by: { type: DataTypes.INTEGER, allowNull: true },
  updated_by: { type: DataTypes.INTEGER, allowNull: true },
}, { tableName: "vendors", timestamps: true, createdAt: "created_at", updatedAt: "updated_at", indexes: [{ fields: ["society_id", "status"] }, { fields: ["society_id", "name"] }] });
