const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");

module.exports = sequelize.define("TenancyRentConfiguration", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  society_id: { type: DataTypes.INTEGER, allowNull: false },
  flat_id: { type: DataTypes.INTEGER, allowNull: false },
  tenant_user_id: { type: DataTypes.INTEGER, allowNull: false },
  flat_membership_id: { type: DataTypes.INTEGER, allowNull: false },
  monthly_rent: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
  currency: { type: DataTypes.STRING(3), allowNull: false, defaultValue: "INR" },
  effective_from: { type: DataTypes.DATEONLY, allowNull: false },
  effective_to: { type: DataTypes.DATEONLY, allowNull: true },
  is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  created_by_user_id: { type: DataTypes.INTEGER, allowNull: false },
}, { tableName: "tenancy_rent_configurations", timestamps: true, underscored: true });
