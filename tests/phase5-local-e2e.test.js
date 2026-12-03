"use strict";

const fs = require("fs");
const path = require("path");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const sharp = require("sharp");

process.env.NODE_ENV = "test";
process.env.UPLOAD_ROOT = "D:/SocietyApp/Society-uploads";
process.env.JWT_SECRET = process.env.JWT_SECRET || "local-test-secret";

const app = require("../app");
const models = require("../models");
const {
  getUploadRoot,
  saveBuffer,
  removeLocalFile,
} = require("../services/localStorageService");
const { processSingleUploadedFile } = require("../middlewares/validateAndOptimizeUpload");
const { safeRemoveIfUnreferenced } = require("../utils/storageRefGuard");

const createdUrls = [];

afterAll(async () => {
  for (const u of createdUrls) {
    await removeLocalFile(u).catch(() => {});
  }
});

describe("Local Storage Integration – D:/SocietyApp/Society-uploads", () => {
  test("UPLOAD_ROOT resolves to D:\\SocietyApp\\Society-uploads", () => {
    expect(path.normalize(getUploadRoot()).toLowerCase()).toBe(
      path.normalize("D:/SocietyApp/Society-uploads").toLowerCase()
    );
  });

  test("public categories store under public/ and never expose Windows drive paths", async () => {
    const pngAlpha = await sharp({
      create: { width: 100, height: 100, channels: 4, background: { r: 20, g: 120, b: 220, alpha: 0.5 } },
    })
      .png()
      .toBuffer();

    const profileFile = { mimetype: "image/png", originalname: "avatar.png", buffer: pngAlpha, size: pngAlpha.length };
    await processSingleUploadedFile(profileFile, "profiles");
    createdUrls.push(profileFile.path);

    expect(profileFile.path).toMatch(/^\/uploads\/public\/profiles\/.+\.(png|jpg)$/);
    expect(profileFile.path).not.toMatch(/^[A-Za-z]:\\/);
    expect(fs.existsSync(profileFile.localStorage.absolutePath)).toBe(true);

    const logoFile = { mimetype: "image/png", originalname: "logo.png", buffer: pngAlpha, size: pngAlpha.length };
    await processSingleUploadedFile(logoFile, "societyLogos");
    createdUrls.push(logoFile.path);
    expect(logoFile.path).toMatch(/^\/uploads\/public\/society-logos\/.+\.(png|jpg)$/);

    const getRes = await request(app).get(profileFile.path);
    expect(getRes.status).toBe(200);
    expect(getRes.headers["x-content-type-options"]).toBe("nosniff");
  });

  test("private categories store under private/ and are blocked from public static URLs", async () => {
    const pdfBuf = Buffer.from("%PDF-1.5\n1 0 obj\n<<>>\nendobj\n%%EOF");
    const jpgBuf = await sharp({
      create: { width: 80, height: 80, channels: 3, background: { r: 200, g: 50, b: 50 } },
    })
      .jpeg()
      .toBuffer();

    const kycFile = { mimetype: "application/pdf", originalname: "aadhar.pdf", buffer: pdfBuf, size: pdfBuf.length };
    await processSingleUploadedFile(kycFile, "kycDocuments");
    createdUrls.push(kycFile.path);
    expect(kycFile.path).toMatch(/^\/api\/files\/private\/kyc-documents\/.+\.pdf$/);
    expect(fs.existsSync(kycFile.localStorage.absolutePath)).toBe(true);

    const selfieFile = { mimetype: "image/jpeg", originalname: "selfie.jpg", buffer: jpgBuf, size: jpgBuf.length };
    await processSingleUploadedFile(selfieFile, "guardSelfies");
    createdUrls.push(selfieFile.path);
    expect(selfieFile.path).toMatch(/^\/api\/files\/private\/guard-selfies\/.+\.(png|jpg)$/);

    const receiptFile = { mimetype: "application/pdf", originalname: "receipt.pdf", buffer: pdfBuf, size: pdfBuf.length };
    await processSingleUploadedFile(receiptFile, "expenseReceipts");
    createdUrls.push(receiptFile.path);
    expect(receiptFile.path).toMatch(/^\/api\/files\/private\/expense-receipts\/.+\.pdf$/);

    const noticeFile = { mimetype: "application/pdf", originalname: "notice.pdf", buffer: pdfBuf, size: pdfBuf.length };
    await processSingleUploadedFile(noticeFile, "notices");
    createdUrls.push(noticeFile.path);
    expect(noticeFile.path).toMatch(/^\/api\/files\/private\/notices\/.+\.pdf$/);

    const complaintFile = { mimetype: "image/jpeg", originalname: "leak.jpg", buffer: jpgBuf, size: jpgBuf.length };
    await processSingleUploadedFile(complaintFile, "complaints");
    createdUrls.push(complaintFile.path);
    expect(complaintFile.path).toMatch(/^\/api\/files\/private\/complaints\/.+\.(png|jpg)$/);

    // Direct /uploads/private/* must return 403
    const directRes = await request(app).get(`/uploads/private/kyc-documents/${path.basename(kycFile.path)}`);
    expect(directRes.status).toBe(403);

    // Unauthenticated /api/files/private/* must return 401
    const unauthRes = await request(app).get(kycFile.path);
    expect(unauthRes.status).toBe(401);
  });

  test("enforces JWT + society-level authorization on private KYC files and blocks cross-society access", async () => {
    const pdfBuf = Buffer.from("%PDF-1.4\n%%EOF");
    const saved = await saveBuffer(pdfBuf, "kycDocuments", ".pdf");
    createdUrls.push(saved.url);

    const findUserSpy = jest.spyOn(models.User, "findByPk").mockImplementation(async (id) => {
      if (Number(id) === 101) {
        return {
          id: 101,
          role: "RESIDENT",
          roles: ["RESIDENT"],
          society_id: 1,
          status: "ACTIVE",
          toJSON() {
            return { id: 101, role: "RESIDENT", roles: ["RESIDENT"], society_id: 1, status: "ACTIVE" };
          },
        };
      }
      if (Number(id) === 202) {
        return {
          id: 202,
          role: "SOCIETY_ADMIN",
          roles: ["SOCIETY_ADMIN"],
          society_id: 2,
          status: "ACTIVE",
          toJSON() {
            return { id: 202, role: "SOCIETY_ADMIN", roles: ["SOCIETY_ADMIN"], society_id: 2, status: "ACTIVE" };
          },
        };
      }
      return null;
    });

    const docSpy = jest.spyOn(models.UserDocuments, "findOne").mockResolvedValue({
      id: 999,
      user_id: 101,
      aadhar_url: saved.url,
    });

    const socSpy = jest.spyOn(models.UserSociety, "findOne").mockImplementation(async ({ where }) => {
      // User 101 belongs to society 1, NOT society 2
      if (Number(where.user_id) === 101 && Number(where.society_id) === 1) {
        return { id: 1, user_id: 101, society_id: 1, membership_status: "ACTIVE" };
      }
      if (Number(where.user_id) === 202 && Number(where.society_id) === 2) {
        return { id: 2, user_id: 202, society_id: 2, membership_status: "ACTIVE" };
      }
      return null;
    });
    const roleSpy = jest.spyOn(models.UserSocietyRole, "findAll").mockResolvedValue([]);

    const ownerToken = jwt.sign({ id: 101, activeRole: "RESIDENT", society_id: 1 }, process.env.JWT_SECRET);
    const crossSocAdminToken = jwt.sign(
      { id: 202, activeRole: "SOCIETY_ADMIN", society_id: 2 },
      process.env.JWT_SECRET
    );

    try {
      const okRes = await request(app)
        .get(saved.url)
        .set("Authorization", `Bearer ${ownerToken}`);
      expect(okRes.status).toBe(200);
      expect(okRes.headers["cache-control"]).toContain("no-store");

      const crossRes = await request(app)
        .get(saved.url)
        .set("Authorization", `Bearer ${crossSocAdminToken}`);
      expect(crossRes.status).toBe(403);

      const traversalRes = await request(app)
        .get("/api/files/private/kyc-documents/..%2F..%2F.env")
        .set("Authorization", `Bearer ${ownerToken}`);
      expect(traversalRes.status).toBe(403);
    } finally {
      findUserSpy.mockRestore();
      docSpy.mockRestore();
      socSpy.mockRestore();
      roleSpy.mockRestore();
    }
  });

  test("storageRefGuard prevents deleting files still referenced by another DB record", async () => {
    const saved = await saveBuffer(Buffer.from("shared-logo"), "societyLogos", ".webp");
    createdUrls.push(saved.url);

    const countSpy = jest.spyOn(models.User, "count").mockResolvedValueOnce(1);
    const blocked = await safeRemoveIfUnreferenced(saved.url);
    expect(blocked.deleted).toBe(false);
    expect(blocked.reason).toBe("referenced_by_other_records");
    expect(fs.existsSync(saved.absolutePath)).toBe(true);
    countSpy.mockRestore();
  });
});
