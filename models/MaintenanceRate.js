const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");

const MaintenanceRate = sequelize.define(
  "MaintenanceRate",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    society_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "societies", key: "id" },
    },
    name: {
      type: DataTypes.STRING,
      allowNull: true,
    },
    maintenance_type: {
      // LUMPSUM | SQ_FEET | FLAT
      type: DataTypes.ENUM("LUMPSUM", "SQ_FEET", "FLAT"),
      allowNull: false,
    },
    // FLAT-type configs use flat_type ("1BHK", "2BHK", "3BHK", "ROW_HOUSE", "COMMERCIAL", or "ALL" for all BHKs); LUMPSUM/SQ_FEET keep it NULL.
    flat_type: {
      type: DataTypes.STRING(50),
      allowNull: true,
      defaultValue: null,
    },
    resident_type: {
      type: DataTypes.ENUM("OWNER", "TENANT"),
      allowNull: true,
      defaultValue: null,
    },
    // LUMPSUM / FLAT use amount; SQ_FEET uses rate_per_sqft.
    amount: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: true,
      defaultValue: null,
    },
    // New paired configuration fields. Legacy amount/rate_per_sqft remain supported.
    owner_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: true, defaultValue: null },
    tenant_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: true, defaultValue: null },
    rate_per_sqft: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: true,
      defaultValue: null,
    },
    owner_rate_per_sqft: { type: DataTypes.DECIMAL(10, 4), allowNull: true, defaultValue: null },
    tenant_rate_per_sqft: { type: DataTypes.DECIMAL(10, 4), allowNull: true, defaultValue: null },
    sqft_charge_mode: { type: DataTypes.ENUM("RATE", "FIXED"), allowNull: false, defaultValue: "RATE" },
    frequency: {
      type: DataTypes.STRING,
      allowNull: false,
      defaultValue: "MONTHLY",
    },
    description: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    is_active: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
    financial_account_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
      defaultValue: null,
    },
    property_group_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
      defaultValue: null,
    },
  },
  {
    tableName: "MaintenanceRates",
    timestamps: true,
    underscored: false,
    indexes: [
      {
        unique: true,
        fields: ["society_id", "maintenance_type", "property_group_id", "flat_type", "resident_type"],
        name: "uq_rate_society_scope_type",
      },
    ],
  }
);

module.exports = MaintenanceRate;
