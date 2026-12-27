import "../scripts/local-test-storage.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";
import { unlink } from "node:fs/promises";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app.js";
import { config } from "../src/config/index.js";
import { deleteManifest } from "../src/services/upload-manifest.js";
import { hashBuffer } from "../src/utils/hash.js";

const servers = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  })));
});

async function startApp() {
  const server = createApp().listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise((resolve) => server.once("listening", resolve));
  const address = server.address();
  return `http://127.0.0.1:${address.port}`;
}

test("upload session creates an isolated manifest and reports missing chunks", async () => {
  const originalAuthMode = config.authMode;
  const fileHash = randomUUID().replace(/-/g, "").padEnd(64, "0");
  config.authMode = "off";

  try {
    const baseUrl = await startApp();
    const response = await fetch(`${baseUrl}/api/upload/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fileHash,
        fileName: "game.zip",
        fileType: "project",
        projectId: 1,
        fileSize: 11 * 1024 * 1024,
        chunkSize: 4 * 1024 * 1024,
        totalChunks: 3,
      }),
    });
    const body = await response.json();

    assert.equal(response.status, 201);
    assert.match(body.uploadId, /^upload_/);
    assert.deepEqual(body.uploadedChunks, []);
    assert.deepEqual(body.missingChunks, [0, 1, 2]);
    assert.equal(body.totalChunks, 3);

    await deleteManifest(body.uploadId);
  } finally {
    config.authMode = originalAuthMode;
  }
});

test("chunk upload is scoped by upload session and merge is idempotent", async () => {
  const originalAuthMode = config.authMode;
  const originalJwtSecret = config.jwtSecret;
  const originalReceiptSecret = config.fileReceiptSecret;
  const file = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
  const fileHash = hashBuffer(file);
  let uploadId;
  let finalFile;
  config.authMode = "required";
  config.jwtSecret = "chunk-access-secret-with-at-least-32-characters";
  config.fileReceiptSecret = "chunk-receipt-secret-with-at-least-32-characters";

  try {
    const baseUrl = await startApp();
    const ownerToken = jwt.sign({}, config.jwtSecret, { subject: "42" });
    const anotherToken = jwt.sign({}, config.jwtSecret, { subject: "43" });
    const sessionResponse = await fetch(`${baseUrl}/api/upload/session`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        fileHash,
        fileName: "game.zip",
        fileType: "project",
        projectId: 7,
        fileSize: file.length,
        chunkSize: file.length,
        totalChunks: 1,
      }),
    });
    const session = await sessionResponse.json();
    uploadId = session.uploadId;

    const forbiddenCheck = await fetch(
      `${baseUrl}/api/upload/check?uploadId=${uploadId}&projectId=7&fileType=project`,
      { headers: { Authorization: `Bearer ${anotherToken}` } },
    );
    assert.equal(forbiddenCheck.status, 404);

    const formData = new FormData();
    formData.append("chunk", new Blob([file]), "game.zip");
    formData.append("uploadId", uploadId);
    formData.append("chunkHash", fileHash);
    formData.append("index", "0");
    formData.append("totalChunks", "1");
    formData.append("fileHash", fileHash);
    formData.append("fileName", "game.zip");
    formData.append("fileType", "project");
    formData.append("projectId", "7");
    const chunkResponse = await fetch(`${baseUrl}/api/upload/chunk`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: formData,
    });
    assert.equal(chunkResponse.status, 200);

    const checkResponse = await fetch(
      `${baseUrl}/api/upload/check?uploadId=${uploadId}&projectId=7&fileType=project`,
      { headers: { Authorization: `Bearer ${ownerToken}` } },
    );
    assert.deepEqual(await checkResponse.json(), {
      uploadId,
      fileHash,
      uploadedChunks: [0],
      missingChunks: [],
      totalChunks: 1,
      state: "uploading",
    });

    const mergeRequest = (token = ownerToken) => fetch(`${baseUrl}/api/upload/merge`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ uploadId }),
    });
    const [firstMerge, overlap, forbidden] = await Promise.all([
      mergeRequest(), mergeRequest(), mergeRequest(anotherToken),
    ]);
    const firstResult = await firstMerge.json();
    assert.equal(forbidden.status, 404);
    assert.equal(overlap.status, 200);
    assert.ok(isDeepStrictEqual(await overlap.json(), firstResult));
    const secondMerge = await mergeRequest();
    const secondResult = await secondMerge.json();

    assert.equal(firstMerge.status, 200);
    assert.equal(secondMerge.status, 200);
    assert.deepEqual(secondResult, firstResult);
    assert.equal(firstResult.fileHash, fileHash);
    const receipt = jwt.verify(firstResult.fileReceipt, config.fileReceiptSecret, {
      issuer: config.fileReceiptIssuer,
      audience: config.fileReceiptAudience,
    });
    assert.equal(receipt.userId, "42");
    assert.equal(receipt.projectId, "7");
    assert.equal(receipt.fileType, "project");

    const receiptResponse = await fetch(`${baseUrl}/api/upload/receipt`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ uploadId }),
    });
    assert.deepEqual(await receiptResponse.json(), firstResult);
    finalFile = path.join(config.uploadDir, firstResult.filePath.replace(/^\/uploads\//, ""));
  } finally {
    config.authMode = originalAuthMode;
    config.jwtSecret = originalJwtSecret;
    config.fileReceiptSecret = originalReceiptSecret;
    if (uploadId) {
      await deleteManifest(uploadId);
      try {
        await unlink(path.join(config.tempDir, "chunks", uploadId, "chunk-00000.part"));
      } catch (error) {
        assert.equal(error?.code, "ENOENT", error?.message);
      }
    }
    if (finalFile) {
      try {
        await unlink(finalFile);
      } catch (error) {
        assert.equal(error?.code, "ENOENT", error?.message);
      }
    }
  }
});

test("direct upload recalculates the file hash and creates a merged manifest", async () => {
  const originalAuthMode = config.authMode;
  const originalJwtSecret = config.jwtSecret;
  const originalReceiptSecret = config.fileReceiptSecret;
  const file = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
  const fileHash = hashBuffer(file);
  let uploadId;
  let finalFile;
  config.authMode = "required";
  config.jwtSecret = "direct-access-secret-with-at-least-32-characters";
  config.fileReceiptSecret = "direct-receipt-secret-with-at-least-32-characters";

  try {
    const baseUrl = await startApp();
    const ownerToken = jwt.sign({}, config.jwtSecret, { subject: "84" });
    const upload = async (claimedHash) => {
      const formData = new FormData();
      formData.append("file", new Blob([file]), "direct.zip");
      formData.append("fileHash", claimedHash);
      formData.append("fileName", "direct.zip");
      formData.append("fileType", "project");
      formData.append("projectId", "9");
      return fetch(`${baseUrl}/api/upload/direct`, {
        method: "POST",
        headers: { Authorization: `Bearer ${ownerToken}` },
        body: formData,
      });
    };

    const rejected = await upload("0".repeat(64));
    assert.equal(rejected.status, 400);

    const accepted = await upload(fileHash);
    const result = await accepted.json();
    assert.equal(accepted.status, 200);
    assert.match(result.uploadId, /^upload_/);
    assert.equal(result.fileHash, fileHash);
    const receipt = jwt.verify(result.fileReceipt, config.fileReceiptSecret, {
      issuer: config.fileReceiptIssuer,
      audience: config.fileReceiptAudience,
    });
    assert.equal(receipt.userId, "84");
    uploadId = result.uploadId;
    finalFile = path.join(config.uploadDir, result.filePath.replace(/^\/uploads\//, ""));
  } finally {
    config.authMode = originalAuthMode;
    config.jwtSecret = originalJwtSecret;
    config.fileReceiptSecret = originalReceiptSecret;
    if (uploadId) {
      await deleteManifest(uploadId);
    }
    if (finalFile) {
      try {
        await unlink(finalFile);
      } catch (error) {
        assert.equal(error?.code, "ENOENT", error?.message);
      }
    }
  }
});
