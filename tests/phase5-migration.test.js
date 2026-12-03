"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const tmpDir = path.join(os.tmpdir(), `society-phase5-test-${Date.now()}`);
process.env.UPLOAD_ROOT = tmpDir;

const { rollbackMigration } = require("../scripts/migrateCloudinaryToLocal");

afterAll(async () => {
  await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
});

describe("Phase 5 – Migration Manifest & Safe Conditional Rollback", () => {
  test("rollback restores oldUrl only when current DB value still matches newUrl", async () => {
    await fs.promises.mkdir(tmpDir, { recursive: true });
    const manifestPath = path.join(tmpDir, "manifest.json");
    fs.writeFileSync(
      manifestPath,
      JSON.stringify([
        {
          modelName: "Notice",
          id: 10,
          urlColumn: "file_url",
          publicIdColumn: null,
          oldUrl: "https://res.cloudinary.com/demo/raw/upload/v1/old.pdf",
          oldPublicId: null,
          newUrl: "/api/files/private/notices/uuid1.pdf",
          newPublicId: "private/notices/uuid1.pdf",
          sha256: "abc",
        },
        {
          modelName: "Notice",
          id: 11,
          urlColumn: "file_url",
          publicIdColumn: null,
          oldUrl: "https://res.cloudinary.com/demo/raw/upload/v1/old2.pdf",
          oldPublicId: null,
          newUrl: "/api/files/private/notices/uuid2.pdf",
          newPublicId: "private/notices/uuid2.pdf",
          sha256: "def",
        },
      ])
    );

    const models = require("../models");
    const spy = jest.spyOn(models.Notice, "update").mockImplementation(async (values, opts) => {
      // Simulate id=10 still matching newUrl, id=11 already updated post-migration
      return opts.where.id === 10 ? [1] : [0];
    });

    const result = await rollbackMigration({ manifestPath, dryRun: false });
    expect(result.total).toBe(2);
    expect(result.restored).toBe(1);
    expect(result.skippedChanged).toBe(1);
    spy.mockRestore();
  });
});
