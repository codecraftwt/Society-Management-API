const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");
module.exports = sequelize.define("VendorAdvanceRecognition", {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  society_id: { type: DataTypes.INTEGER, allowNull: false },
  vendor_payment_id: { type: DataTypes.INTEGER, allowNull: false },
  allocation_id: { type: DataTypes.INTEGER, allowNull: false, unique: true },
  expense_id: { type: DataTypes.INTEGER, allowNull: false, unique: true },
  amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
  recognized_by: { type: DataTypes.INTEGER, allowNull: false },
  recognized_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
}, { tableName: "vendor_advance_recognitions", timestamps: false });
