import jwt from "jsonwebtoken";
import { config } from "../config/index.js";
import { createHttpError } from "../utils/http-error.js";

function requireReceiptConfiguration() {
  if (!config.fileReceiptSecret || config.fileReceiptSecret.length < 32) {
    throw createHttpError(503, "File receipt signing is not configured", [
      { code: "FILE_RECEIPT_SECRET_INVALID" },
    ]);
  }
}

export function requireReceiptSigner(manifest) {
  requireReceiptConfiguration();
  if (manifest.userId === null || manifest.userId === undefined) {
    throw createHttpError(503, "Upload session has no verified user", [
      { code: "FILE_RECEIPT_USER_UNAVAILABLE", uploadId: manifest.uploadId },
    ]);
  }
}

export function issueFileReceipt(manifest, file) {
  requireReceiptSigner(manifest);
  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + config.fileReceiptTtlSeconds * 1000);
  const fileReceipt = jwt.sign(
    {
      uploadId: manifest.uploadId,
      userId: String(manifest.userId),
      projectId: String(manifest.projectId),
      fileType: manifest.fileType,
      filePath: file.filePath,
      fileHash: file.fileHash,
      size: file.size,
      originalFileName: file.originalFileName,
      issuedAt: issuedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
    },
    config.fileReceiptSecret,
    {
      algorithm: "HS256",
      issuer: config.fileReceiptIssuer,
      audience: config.fileReceiptAudience,
      expiresIn: config.fileReceiptTtlSeconds,
    },
  );

  return {
    ...file,
    fileReceipt,
    receiptExpiresAt: expiresAt.toISOString(),
  };
}

export function hasUsableFileReceipt(file, now = Date.now()) {
  const expiresAt = Date.parse(file?.receiptExpiresAt || "");
  return Boolean(file?.fileReceipt) && Number.isFinite(expiresAt) && expiresAt > now;
}
