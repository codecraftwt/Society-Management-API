"use strict";

const request = require("supertest");
const jwt = require("jsonwebtoken");
const sequelize = require("../config/db");
const {
  User,
  UserSociety,
  UserSocietyRole,
  Flat,
  Block,
  FlatMembership,
  ResidentHistory,
  UserDocuments,
  TenancyRentConfiguration,
  HouseHoldMember,
  AccountantAssignment,
} = require("../models");
const app = require("../app");

const FAKE_PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF");

function makeToken(payload) {
  return jwt.sign(payload, process.env.JWT_SECRET || "test-secret", { expiresIn: "1h" });
}

function mockAdminAuth(role = "SOCIETY_ADMIN", societyId = 10) {
  const userObj = {
    id: 1,
    role,
    roles: [role],
    society_id: societyId,
    status: "ACTIVE",
    approval_status: "APPROVED",
    name: "Test Admin",
    email: "admin@test.local",
  };
  jest.spyOn(User, "findByPk").mockResolvedValue({
    ...userObj,
    toJSON: () => userObj,
  });
  jest.spyOn(UserSociety, "findOne").mockResolvedValue({
    id: 100,
    user_id: 1,
    society_id: societyId,
    role,
    membership_status: "ACTIVE",
    status: "ACTIVE",
    approval_status: "APPROVED",
  });
  jest.spyOn(UserSocietyRole, "findAll").mockResolvedValue([{ role }]);
  jest.spyOn(AccountantAssignment, "findOne").mockResolvedValue(null);
}

describe("Admin Tenant Assignment (Completely Vacant Properties Only)", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test("unauthenticated requests are rejected with 401", async () => {
    const res1 = await request(app).get("/api/flats/tenant-assignable");
    expect(res1.status).toBe(401);

    const res2 = await request(app).post("/api/admin/assign-tenant").send({});
    expect(res2.status).toBe(401);
  });

  test("RESIDENT and GUARD roles are rejected with 403", async () => {
    for (const role of ["RESIDENT", "GUARD"]) {
      jest.restoreAllMocks();
      mockAdminAuth(role);
      const token = makeToken({ id: 1, role, society_id: 10 });

      const res1 = await request(app)
        .get("/api/flats/tenant-assignable")
        .set("Authorization", `Bearer ${token}`);
      expect(res1.status).toBe(403);

      const res2 = await request(app)
        .post("/api/admin/assign-tenant")
        .set("Authorization", `Bearer ${token}`)
        .field("flat_id", "55")
        .field("mode", "new")
        .field("monthly_rent", "12000");
      expect(res2.status).toBe(403);
    }
  });

  test("rejects monthly_rent <= 0 with 400", async () => {
    mockAdminAuth("SOCIETY_ADMIN");
    const token = makeToken({ id: 1, role: "SOCIETY_ADMIN", society_id: 10 });

    const res = await request(app)
      .post("/api/admin/assign-tenant")
      .set("Authorization", `Bearer ${token}`)
      .field("flat_id", "55")
      .field("mode", "new")
      .field("name", "Tenant A")
      .field("email", "tenanta@test.local")
      .field("phone", "9876543210")
      .field("monthly_rent", "0");

    expect(res.status).toBe(400);
  });

  test("rejects non-vacant flat with 409", async () => {
    mockAdminAuth("SOCIETY_ADMIN", 10);
    const token = makeToken({ id: 1, role: "SOCIETY_ADMIN", society_id: 10 });

    jest.spyOn(sequelize, "transaction").mockImplementation(async (fn) => {
      const tx = { LOCK: { UPDATE: "UPDATE" } };
      return fn(tx);
    });
    jest.spyOn(Flat, "findOne").mockResolvedValue({
      id: 55,
      flat_number: "A-101",
      resident_id: 99,
      occupancy_status: "OCCUPIED",
      Block: { id: 5, society_id: 10, name: "A" },
    });
    jest.spyOn(FlatMembership, "findOne").mockResolvedValue(null);
    jest.spyOn(ResidentHistory, "findOne").mockResolvedValue(null);

    const res = await request(app)
      .post("/api/admin/assign-tenant")
      .set("Authorization", `Bearer ${token}`)
      .field("flat_id", "55")
      .field("mode", "new")
      .field("name", "Tenant A")
      .field("email", "tenanta@test.local")
      .field("phone", "9876543210")
      .field("monthly_rent", "15000")
      .attach("aadhar", FAKE_PDF, "aadhar.pdf")
      .attach("pan", FAKE_PDF, "pan.pdf");

    expect(res.status).toBe(409);
  });

  test("rejects converting an existing OWNER user with 409", async () => {
    mockAdminAuth("SOCIETY_ADMIN", 10);
    const token = makeToken({ id: 1, role: "SOCIETY_ADMIN", society_id: 10 });

    jest.spyOn(sequelize, "transaction").mockImplementation(async (fn) => {
      const tx = { LOCK: { UPDATE: "UPDATE" } };
      return fn(tx);
    });
    jest.spyOn(Flat, "findOne").mockResolvedValue({
      id: 56,
      flat_number: "A-102",
      resident_id: null,
      occupancy_status: "VACANT",
      Block: { id: 5, society_id: 10, name: "A" },
    });
    jest.spyOn(FlatMembership, "findOne").mockResolvedValue(null);
    jest.spyOn(ResidentHistory, "findOne").mockResolvedValue(null);
    const adminObj = {
      id: 1,
      role: "SOCIETY_ADMIN",
      roles: ["SOCIETY_ADMIN"],
      society_id: 10,
      status: "ACTIVE",
      approval_status: "APPROVED",
    };
    jest.spyOn(User, "findByPk")
      .mockResolvedValueOnce({ ...adminObj, toJSON: () => adminObj })
      .mockResolvedValueOnce({
        id: 77,
        role: "RESIDENT",
        resident_type: "OWNER",
        status: "ACTIVE",
        approval_status: "APPROVED",
      });
    jest.spyOn(UserSociety, "findOne").mockResolvedValue({
      id: 200,
      user_id: 77,
      society_id: 10,
      membership_status: "ACTIVE",
      status: "ACTIVE",
      approval_status: "APPROVED",
    });

    const res = await request(app)
      .post("/api/admin/assign-tenant")
      .set("Authorization", `Bearer ${token}`)
      .field("flat_id", "56")
      .field("mode", "existing")
      .field("existing_user_id", "77")
      .field("monthly_rent", "14000");

    expect(res.status).toBe(409);
  });

  test("succeeds (201) for vacant property + new tenant + KYC and does NOT create HouseHoldMember", async () => {
    mockAdminAuth("SOCIETY_ADMIN", 10);
    const token = makeToken({ id: 1, role: "SOCIETY_ADMIN", society_id: 10 });

    const flatInstance = {
      id: 57,
      flat_number: "B-201",
      resident_id: null,
      occupancy_status: "VACANT",
      Block: { id: 6, society_id: 10, name: "B" },
      update: jest.fn().mockResolvedValue(true),
    };

    jest.spyOn(sequelize, "transaction").mockImplementation(async (fn) => {
      const tx = { LOCK: { UPDATE: "UPDATE" } };
      return fn(tx);
    });
    jest.spyOn(Flat, "findOne").mockResolvedValue(flatInstance);
    jest.spyOn(FlatMembership, "findOne").mockResolvedValue(null);
    jest.spyOn(ResidentHistory, "findOne").mockResolvedValue(null);
    jest.spyOn(User, "findOne").mockResolvedValue(null);
    jest.spyOn(User, "create").mockResolvedValue({
      id: 301,
      name: "New Tenant",
      email: "newtenant@test.local",
      phone: "9876500001",
      role: "RESIDENT",
      resident_type: "TENANT",
      society_id: 10,
    });
    jest.spyOn(UserSociety, "findOrCreate").mockResolvedValue([
      { id: 401, membership_status: "ACTIVE", resident_type: "TENANT" },
      true,
    ]);
    jest.spyOn(UserSocietyRole, "findOrCreate").mockResolvedValue([{ id: 501 }, true]);
    jest.spyOn(UserDocuments, "findOne").mockResolvedValue(null);
    jest.spyOn(UserDocuments, "create").mockResolvedValue({ id: 601 });
    jest.spyOn(FlatMembership, "findOrCreate").mockResolvedValue([
      { id: 701, is_current: true },
      true,
    ]);
    jest.spyOn(Flat, "update").mockResolvedValue([1]);
    jest.spyOn(ResidentHistory, "findOrCreate").mockResolvedValue([{ id: 801 }, true]);
    jest.spyOn(TenancyRentConfiguration, "update").mockResolvedValue([0]);
    const rentSpy = jest
      .spyOn(TenancyRentConfiguration, "create")
      .mockResolvedValue({ id: 901, monthly_rent: 18500 });
    const householdSpy = jest.spyOn(HouseHoldMember, "create");

    const res = await request(app)
      .post("/api/admin/assign-tenant")
      .set("Authorization", `Bearer ${token}`)
      .field("flat_id", "57")
      .field("mode", "new")
      .field("name", "New Tenant")
      .field("email", "newtenant@test.local")
      .field("phone", "9876500001")
      .field("monthly_rent", "18500")
      .attach("aadhar", FAKE_PDF, "aadhar.pdf")
      .attach("pan", FAKE_PDF, "pan.pdf");

    expect(res.status).toBe(201);
    expect(rentSpy).toHaveBeenCalledTimes(1);
    expect(householdSpy).not.toHaveBeenCalled();
  });
});
