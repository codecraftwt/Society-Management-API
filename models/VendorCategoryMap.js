const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");
module.exports = sequelize.define("VendorCategoryMap", { id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true }, society_id: { type: DataTypes.INTEGER, allowNull: false }, vendor_id: { type: DataTypes.INTEGER, allowNull: false }, category_id: { type: DataTypes.INTEGER, allowNull: false } }, { tableName: "vendor_category_maps", timestamps: false, indexes: [{ unique: true, fields: ["society_id", "vendor_id", "category_id"] }] });
