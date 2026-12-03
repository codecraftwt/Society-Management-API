"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const request = require("supertest");
const sharp = require("sharp");

const tmpUploadRoot = path.join(os.tmpdir(), `society-phase2-test-${Date.now()}`);
process.env.UPLOAD_ROOT = tmpUploadRoot;
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-jwt-secret";

const app = require("../app");
const { saveBuffer } = require("../services/localStorageService");

afterAll(async () => {
  await fs.promises.rm(tmpUploadRoot, { recursive: true, force: true }).catch(() => {});
});

describe("Phase 2 – Express Upload & Download Integration", () => {
  test("blocks direct /uploads/private access with 403", async () => {
    const res = await request(app).get("/uploads/private/kyc-documents/secret.pdf");
    expect(res.status).toBe(403);
  });

  test("serves /uploads/public static files with nosniff header", async () => {
    const img = await sharp({
      create: { width: 20, height: 20, channels: 3, background: { r: 10, g: 100, b: 200 } },
    })
      .webp()
      .toBuffer();

    const saved = await saveBuffer(img, "profiles", ".webp");
    const res = await request(app).get(saved.url);
    expect(res.status).toBe(200);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  test("requires authentication on /api/files/private", async () => {
    const res = await request(app).get("/api/files/private/kyc-documents/doc.pdf");
    expect(res.status).toBe(401);
  });

  test("download proxy streams local public files and rejects disallowed origins", async () => {
    const pdf = Buffer.from("%PDF-1.4\n%%EOF");
    const saved = await saveBuffer(pdf, "amenityRules", ".pdf");

    const ok = await request(app).get(`/api/download?url=${encodeURIComponent(saved.url)}&name=rules.pdf&mode=inline`);
    expect(ok.status).toBe(200);
    expect(ok.headers["content-type"]).toContain("application/pdf");

    const bad = await request(app).get("/api/download?url=https://evil.example.com/file.pdf");
    expect(bad.status).toBe(403);
  });

  test("all 9 upload middlewares load cleanly without CloudinaryStorage", () => {
    expect(() => require("../middlewares/uploadProfilePicture")).not.toThrow();
    expect(() => require("../middlewares/uploadSocietyLogo")).not.toThrow();
    expect(() => require("../middlewares/uploadUserDocuments")).not.toThrow();
    expect(() => require("../middlewares/uploadComplaint")).not.toThrow();
    expect(() => require("../middlewares/uploadCommentAttachment")).not.toThrow();
    expect(() => require("../middlewares/uploadEventMedia")).not.toThrow();
    expect(() => require("../middlewares/uploadExpenseReceipt")).not.toThrow();
    expect(() => require("../middlewares/uploadGuardSelfie")).not.toThrow();
    expect(() => require("../middlewares/uploadNotice")).not.toThrow();
  });
});
