const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");

const PropertyCategory = sequelize.define(
  "PropertyCategory",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    society_id: { type: DataTypes.INTEGER, allowNull: false },
    name: { type: DataTypes.STRING(100), allowNull: false },
    layout_mode: {
      type: DataTypes.ENUM("MULTI_FLOOR", "INDIVIDUAL_UNIT"),
      allowNull: false,
      defaultValue: "MULTI_FLOOR",
    },
    is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    created_by: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    tableName: "property_categories",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
    indexes: [
      { unique: true, name: "uq_property_cat_society_name", fields: ["society_id", "name"] },
      { fields: ["society_id", "is_active"] },
    ],
  }
);

module.exports = PropertyCategory;
