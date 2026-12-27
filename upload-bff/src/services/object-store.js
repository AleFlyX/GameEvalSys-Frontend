import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { config } from "../config/index.js";
import { createHttpError } from "../utils/http-error.js";

const { storage } = config;
const client = storage.mode === "s3" && new S3Client({
  endpoint: storage.endpoint,
  region: storage.region,
  credentials: storage.credentials,
  forcePathStyle: true,
  // The body may be a one-shot stream. Retry via the existing upload session.
  maxAttempts: 1,
});

export async function putSubmission(relativePath, body, size, fileHash) {
  const key = `objects/v1/${relativePath}`;
  try {
    await client.send(new PutObjectCommand({
      Bucket: storage.bucket,
      Key: key,
      Body: body,
      ContentLength: size,
      ChecksumSHA256: Buffer.from(fileHash, "hex").toString("base64"),
    }), { abortSignal: AbortSignal.timeout(120_000) });
    return `/uploads/${key}`;
  } catch {
    throw createHttpError(503, "Submission storage unavailable", [
      { code: "SUBMISSION_STORAGE_UNAVAILABLE" },
    ]);
  } finally {
    if (!Buffer.isBuffer(body)) body.destroy();
  }
}
