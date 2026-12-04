"use strict";

const request = require("supertest");
const jwt = require("jsonwebtoken");
const { User, UserSociety } = require("../models");
const app = require("../app");

const mig1 = require("../migrations/20261204000001-create-master-category-tables");
const mig2 = require("../migrations/20261204000002-seed-default-master-categories");
const mig3 = require("../migrations/20261204000003-add-master-category-fks-and-backfill");

const {
  DEFAULT_PROPERTY_CATEGORIES,
  DEFAULT_PARKING_CATEGORIES,
  DEFAULT_NOTICE_CATEGORIES,
  DEFAULT_RULE_CATEGORIES,
  DEFAULT_MEETING_CATEGORIES,
  slugifyCode,
} = require("../services/masterSeedService");

function makeToken(payload) {
  return jwt.sign(payload, process.env.JWT_SECRET || "test-secret", { expiresIn: "1h" });
}

describe("Master Management Module — Migrations, Defaults & RBAC", () => {
  test("default seed lists contain all required initial categories", () => {
    expect(DEFAULT_PROPERTY_CATEGORIES.map((c) => c.name)).toEqual(["Apartment", "Row Houses", "Commercial"]);
    expect(DEFAULT_PROPERTY_CATEGORIES.find((c) => c.name === "Row Houses").layout_mode).toBe("INDIVIDUAL_UNIT");
    expect(DEFAULT_PARKING_CATEGORIES.map((c) => c.name)).toEqual(["Open Parking", "Covered Parking", "Basement Parking", "Stilt Parking"]);
    expect(DEFAULT_NOTICE_CATEGORIES.map((c) => c.name)).toEqual([
      "General",
      "Emergency",
      "Maintenance",
      "Event",
      "Meeting",
      "Security",
    ]);
    expect(DEFAULT_RULE_CATEGORIES).toHaveLength(10);
    expect(DEFAULT_MEETING_CATEGORIES).toHaveLength(4);
    expect(slugifyCode("Security & Gate")).toBe("SECURITY_GATE");
  });

  test("master migrations support dry-run up and down without DB writes", async () => {
    const fakeConn = { query: jest.fn() };
    await expect(mig1.up(fakeConn, true)).resolves.toBeUndefined();
    await expect(mig1.down(fakeConn, true)).resolves.toBeUndefined();
    await expect(mig2.up(fakeConn, true)).resolves.toBeUndefined();
    await expect(mig2.down(fakeConn, true)).resolves.toBeUndefined();
    await expect(mig3.up(fakeConn, true)).resolves.toBeUndefined();
    await expect(mig3.down(fakeConn, true)).resolves.toBeUndefined();
    expect(fakeConn.query).not.toHaveBeenCalled();
  });

  test("unauthenticated requests to master category endpoints are rejected with 401", async () => {
    for (const base of [
      "/api/property-categories",
      "/api/parking-categories",
      "/api/notice-categories",
      "/api/rule-categories",
    ]) {
      const res = await request(app).get(base);
      expect(res.status).toBe(401);
    }
  });

  test("RESIDENT and GUARD roles are blocked from writing to master category endpoints (403)", async () => {
    const spyUser = jest.spyOn(User, "findByPk").mockImplementation(async (id) => {
      const obj = {
        id,
        name: id === 999 ? "Resident Test" : "Guard Test",
        role: id === 999 ? "RESIDENT" : "GUARD",
        roles: [id === 999 ? "RESIDENT" : "GUARD"],
        status: "ACTIVE",
        society_id: 1,
      };
      return { ...obj, toJSON: () => obj };
    });
    const spySoc = jest.spyOn(UserSociety, "findOne").mockResolvedValue(null);

    try {
      const residentToken = makeToken({ id: 999, role: "RESIDENT", activeRole: "RESIDENT", society_id: 1 });
      const guardToken = makeToken({ id: 998, role: "GUARD", activeRole: "GUARD", society_id: 1 });

      for (const base of [
        "/api/property-categories",
        "/api/parking-categories",
        "/api/notice-categories",
        "/api/rule-categories",
      ]) {
        const rPost = await request(app)
          .post(base)
          .set("Authorization", `Bearer ${residentToken}`)
          .send({ name: "Unauthorized Cat" });
        expect(rPost.status).toBe(403);

        const gPost = await request(app)
          .post(base)
          .set("Authorization", `Bearer ${guardToken}`)
          .send({ name: "Unauthorized Cat" });
        expect(gPost.status).toBe(403);
      }
    } finally {
      spyUser.mockRestore();
      spySoc.mockRestore();
    }
  });
});
