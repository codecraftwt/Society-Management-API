const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");

const PropertyGroup = sequelize.define("PropertyGroup", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  society_id: { type: DataTypes.INTEGER, allowNull: false },
  group_type: { type: DataTypes.ENUM("ROW", "WING"), allowNull: false },
  name: { type: DataTypes.STRING(100), allowNull: false },
  code: { type: DataTypes.STRING(50), allowNull: false },
  is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
}, {
  tableName: "property_groups",
  timestamps: true,
  underscored: true,
  indexes: [{ unique: true, fields: ["society_id", "group_type", "code"], name: "uq_property_group_society_type_code" }],
});

module.exports = PropertyGroup;
