"use strict";

const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");

const VideoCompressionJob = sequelize.define(
  "VideoCompressionJob",
  {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true,
    },
    event_media_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    status: {
      type: DataTypes.ENUM("PENDING", "PROCESSING", "COMPLETED", "FAILED", "SKIPPED"),
      allowNull: false,
      defaultValue: "PENDING",
    },
    attempts: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    max_attempts: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 3,
    },
    worker_id: {
      type: DataTypes.STRING(64),
      allowNull: true,
    },
    lease_expires_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    heartbeat_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    original_path: {
      type: DataTypes.STRING(500),
      allowNull: false,
    },
    output_tmp_path: {
      type: DataTypes.STRING(500),
      allowNull: true,
    },
    output_final_path: {
      type: DataTypes.STRING(500),
      allowNull: true,
    },
    output_checksum: {
      type: DataTypes.STRING(128),
      allowNull: true,
    },
    last_error: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
  },
  {
    tableName: "video_compression_jobs",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
  }
);

module.exports = VideoCompressionJob;
