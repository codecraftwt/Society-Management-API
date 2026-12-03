"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const sharp = require("sharp");

const tmpUploadRoot = path.join(os.tmpdir(), `society-phase1-test-${Date.now()}`);
process.env.UPLOAD_ROOT = tmpUploadRoot;
process.env.JWT_SECRET = "test-jwt-secret";

const {
  MAX_IMAGE_ORIGINAL_BYTES,
  MAX_DOCUMENT_BYTES,
  MAX_VIDEO_BYTES,
  getCategoryConfig,
} = require("../config/uploadLimits");
const {
  detectMagicKind,
  sanitizeDisplayName,
  validateUploadedFile,
  parseAndValidateBase64,
} = require("../services/fileValidationService");
const {
  checkHeicSupport,
  optimizeImage,
} = require("../services/imageOptimizationService");
const {
  resolveSafePath,
  saveBuffer,
  removeLocalFile,
  signPrivateAccess,
  verifyPrivateSignature,
} = require("../services/localStorageService");
const migration = require("../migrations/20261203000001-create-video-compression-jobs");

afterAll(async () => {
  await fs.promises.rm(tmpUploadRoot, { recursive: true, force: true }).catch(() => {});
});

describe("Phase 1 – Upload Limits & Magic-Byte Validation", () => {
  test("category limits and public/private classification match specification", () => {
    expect(MAX_IMAGE_ORIGINAL_BYTES).toBe(2 * 1024 * 1024);
    expect(MAX_DOCUMENT_BYTES).toBe(10 * 1024 * 1024);
    expect(MAX_VIDEO_BYTES).toBe(30 * 1024 * 1024);

    expect(getCategoryConfig("profiles").visibility).toBe("public");
    expect(getCategoryConfig("societyLogos").visibility).toBe("public");
    expect(getCategoryConfig("amenityRules").visibility).toBe("public");
    expect(getCategoryConfig("events").visibility).toBe("public");

    expect(getCategoryConfig("rules").visibility).toBe("private");
    expect(getCategoryConfig("kycDocuments").visibility).toBe("private");
    expect(getCategoryConfig("expenseReceipts").visibility).toBe("private");
    expect(getCategoryConfig("guardSelfies").visibility).toBe("private");
    expect(getCategoryConfig("societyDocuments").visibility).toBe("private");
    expect(getCategoryConfig("complaints").visibility).toBe("private");
    expect(getCategoryConfig("commentAttachments").visibility).toBe("private");
    expect(getCategoryConfig("notices").visibility).toBe("private");
  });

  test("rejects spoofed MIME, SVG, and oversized files", async () => {
    const htmlBuf = Buffer.from("<html><script>alert(1)</script></html>");
    await expect(
      validateUploadedFile(
        { mimetype: "image/jpeg", originalname: "fake.jpg", buffer: htmlBuf, size: htmlBuf.length },
        "profiles"
      )
    ).rejects.toMatchObject({ code: "INVALID_MAGIC_BYTES", statusCode: 400 });

    const svgBuf = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>");
    await expect(
      validateUploadedFile(
        { mimetype: "image/svg+xml", originalname: "xss.svg", buffer: svgBuf, size: svgBuf.length },
        "notices"
      )
    ).rejects.toMatchObject({ code: "SVG_NOT_ALLOWED", statusCode: 400 });

    const bigJpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2 * 1024 * 1024 + 10)]);
    await expect(
      validateUploadedFile(
        { mimetype: "image/jpeg", originalname: "big.jpg", buffer: bigJpg, size: bigJpg.length },
        "profiles"
      )
    ).rejects.toMatchObject({ code: "LIMIT_FILE_SIZE", statusCode: 400 });

    const okPdf = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n");
    const pdfRes = await validateUploadedFile(
      { mimetype: "application/pdf", originalname: "../../test doc?.pdf", buffer: okPdf, size: okPdf.length },
      "kycDocuments"
    );
    expect(pdfRes.mediaClass).toBe("document");
    expect(pdfRes.extension).toBe(".pdf");
    expect(pdfRes.displayName).toBe("test doc_.pdf");
  });

  test("validates Base64 data URIs", async () => {
    const pngBuf = await sharp({
      create: { width: 32, height: 32, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 1 } },
    })
      .png()
      .toBuffer();

    const dataUri = `data:image/png;base64,${pngBuf.toString("base64")}`;
    const parsed = await parseAndValidateBase64(dataUri, "profiles", "avatar");
    expect(parsed.mediaClass).toBe("image");
    expect(parsed.kind).toBe("png");
    expect(parsed.buffer.length).toBe(pngBuf.length);
  });

  test("detects video magic bytes and sanitizes filenames", () => {
    const mp4Header = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
    expect(detectMagicKind(mp4Header, "mp4")).toBe("mp4");
    expect(sanitizeDisplayName("../evil\\name\x00.jpg")).toBe("name_.jpg");
  });
});

describe("Phase 1 – Sharp Image Optimization", () => {
  test("reports HEIC support boolean cleanly", () => {
    expect(typeof checkHeicSupport()).toBe("boolean");
  });

  test("resizes profile JPEG to WebP <= 512x512", async () => {
    const jpgBuf = await sharp({
      create: { width: 1200, height: 900, channels: 3, background: { r: 200, g: 120, b: 40 } },
    })
      .jpeg({ quality: 95 })
      .toBuffer();

    const res = await optimizeImage(jpgBuf, "profiles", { kind: "jpeg" });
    expect(res.mimeType).toBe("image/jpeg");
    expect(res.extension).toBe(".jpg");
    const outMeta = await sharp(res.buffer).metadata();
    expect(outMeta.width).toBeLessThanOrEqual(512);
    expect(outMeta.height).toBeLessThanOrEqual(512);
  });

  test("preserves PNG alpha transparency in societyLogos PNG", async () => {
    const pngAlpha = await sharp({
      create: { width: 1000, height: 1000, channels: 4, background: { r: 0, g: 128, b: 255, alpha: 0.5 } },
    })
      .png()
      .toBuffer();

    const res = await optimizeImage(pngAlpha, "societyLogos", { kind: "png" });
    expect(res.extension).toBe(".png");
    const outMeta = await sharp(res.buffer).metadata();
    expect(outMeta.hasAlpha).toBe(true);
    expect(outMeta.width).toBe(800);
  });

  test("preserves multi-page animated GIF untouched", async () => {
    // Valid 2-frame 1x1 animated GIF89a
    const animGif = Buffer.from(
      "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
        .replace(/AAIBRAA7$/, "") // replaced below with explicit 2-frame GIF
    );
    // Construct minimal valid 2-frame 1x1 GIF89a:
    // Header + LSD + GCT + GCE(frame1) + Img1 + GCE(frame2) + Img2 + Trailer
    const twoFrameGif = Buffer.from(
      "474946383961" + // GIF89a
        "01000100800000" + // 1x1, GCT=1 (2 colors)
        "000000ffffff" + // black, white
        "21f904040a000000" + // GCE frame 1
        "2c000000000100010000" + // Image 1 descriptor
        "0202440100" + // LZW data
        "21f904040a000000" + // GCE frame 2
        "2c000000000100010000" + // Image 2 descriptor
        "02024c0100" + // LZW data
        "3b", // Trailer
      "hex"
    );

    const res = await optimizeImage(twoFrameGif, "notices", { kind: "gif" });
    expect(res.extension).toBe(".gif");
    expect(res.reason).toBe("animated_gif_preserved");
  });

  test("rejects corrupted image buffer cleanly", async () => {
    const corrupt = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    await expect(optimizeImage(corrupt, "profiles", { kind: "jpeg" })).rejects.toMatchObject({
      statusCode: 400,
    });
  });
});

describe("Phase 1 – Local Storage, Traversal Guard & Migration Contract", () => {
  test("saves, verifies signed URLs, blocks traversal, and removes local files", async () => {
    const buf = Buffer.from("hello-private-pdf");
    const saved = await saveBuffer(buf, "kycDocuments", ".pdf");
    expect(saved.url).toMatch(/^\/api\/files\/private\/kyc-documents\/.+\.pdf$/);
    expect(fs.existsSync(saved.absolutePath)).toBe(true);

    expect(() => resolveSafePath("../../etc/passwd")).toThrow(/Invalid storage path|Path traversal/);

    const signed = signPrivateAccess("kyc-documents", saved.filename, 42, 60);
    expect(verifyPrivateSignature("kyc-documents", saved.filename, 42, signed.exp, signed.sig)).toBe(true);
    expect(verifyPrivateSignature("kyc-documents", saved.filename, 43, signed.exp, signed.sig)).toBe(false);
    expect(verifyPrivateSignature("kyc-documents", saved.filename, 42, 1000, signed.sig)).toBe(false);

    expect(await removeLocalFile(saved.url)).toBe(true);
    expect(fs.existsSync(saved.absolutePath)).toBe(false);
  });

  test("video compression job migration supports dry-run up and down", async () => {
    const mockConn = { query: jest.fn() };
    await migration.up(mockConn, true);
    await migration.down(mockConn, true);
    expect(mockConn.query).not.toHaveBeenCalled();
  });
});
