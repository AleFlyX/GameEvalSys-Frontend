import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import jwt from "jsonwebtoken";
import { hashBuffer } from "../src/utils/hash.js";

// This synthetic ZIP contains only readme.txt with the text GAMEEVAL_S3_SMOKE.
const file = Buffer.from(
  "UEsDBBQAAAAAAAAAIQBpQEdNEQAAABEAAAAKAAAAcmVhZG1lLnR4dEdBTUVFVkFMX1MzX1NNT0tFUEsBAhQDFAAAAAAAAAAhAGlAR00RAAAAEQAAAAoAAAAAAAAAAAAAAIABAAAAAHJlYWRtZS50eHRQSwUGAAAAAAEAAQA4AAAAOQAAAAAA",
  "base64",
);
const meta = {
  projectId: "9002",
  fileType: "project",
  fileName: "game.zip",
  fileHash: hashBuffer(file),
};

const manifest = process.env.SUBMISSION_MANIFEST;
const isolated = {
  SUBMISSION_STORAGE: "s3",
  SUBMISSION_S3_ENDPOINT: "http://127.0.0.1:1",
  SUBMISSION_S3_BUCKET: "upload-bff-test",
  SUBMISSION_S3_ACCESS_KEY: randomUUID(),
  SUBMISSION_S3_SECRET_KEY: randomUUID(),
  SUBMISSION_S3_REGION: "us-east-1",
};

test("storage configuration rejects invalid S3 settings without silently switching to local", async () => {
  const { readStorageConfig } = await import("../src/config/storage.js");
  assert.equal(readStorageConfig({}).mode, "local");
  assert.equal(readStorageConfig(isolated).mode, "s3");
  assert.equal(readStorageConfig({ ...isolated, MAX_FILE_SIZE: "5368709120" }).mode, "s3");
  assert.throws(() => readStorageConfig({ ...isolated, MAX_FILE_SIZE: "5368709121" }), /MAX_FILE_SIZE/);
  for (const field of Object.keys(isolated)) {
    assert.throws(() => readStorageConfig({ ...isolated, [field]: "" }), /SUBMISSION_/);
  }
  for (const endpoint of [
    "ftp://localhost", "http://user@localhost", "http://localhost/path", "http://localhost:0",
    "https://localhost/path/..", "https://localhost?x", "https://localhost#x",
  ]) {
    assert.throws(() => readStorageConfig({ ...isolated, SUBMISSION_S3_ENDPOINT: endpoint }),
      /SUBMISSION_S3_ENDPOINT/);
  }
  assert.throws(() => readStorageConfig({ SUBMISSION_STORAGE: "s33" }), /SUBMISSION_STORAGE/);
  assert.throws(() => readStorageConfig({ ...isolated, SUBMISSION_S3_BUCKET: "../abc" }),
    /SUBMISSION_S3_BUCKET/);
});

const scenario = manifest
  ? "real S3 stores direct and merged objects before signing"
  : "unavailable S3 yields no receipt, local fallback or lost chunks";
test(scenario, async (t) => {
  if (manifest) {
    assert.ok(process.env.SUBMISSION_SMOKE_RECEIPT_SECRET?.length >= 32,
      "Set SUBMISSION_SMOKE_RECEIPT_SECRET to a disposable signing secret");
    assert.equal(process.env.SUBMISSION_STORAGE, "s3");
    assert.equal(new URL(process.env.SUBMISSION_S3_ENDPOINT).hostname, "127.0.0.1");
  } else {
    Object.assign(process.env, isolated);
  }
  const root = await mkdtemp(path.join(tmpdir(), "bff-storage-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  Object.assign(process.env, {
    AUTH_MODE: "required",
    JWT_SECRET: randomUUID(),
    FILE_RECEIPT_SECRET: manifest ? process.env.SUBMISSION_SMOKE_RECEIPT_SECRET : randomUUID(),
    UPLOAD_DIR: path.join(root, "no-local-copy"),
    TEMP_DIR: path.join(root, "tmp"),
  });
  const { createApp } = await import("../src/app.js");
  const server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const token = jwt.sign({}, process.env.JWT_SECRET, { subject: "4" });
  const post = async (route, data, status) => {
    const headers = { Authorization: `Bearer ${token}` };
    const form = data instanceof FormData;
    if (!form) headers["Content-Type"] = "application/json";
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/upload/${route}`, {
      method: "POST",
      headers,
      body: form ? data : JSON.stringify(data),
    });
    assert.equal(res.status, status, route);
    return res.json();
  };
  const upload = (field, bytes, fields) => {
    const form = new FormData();
    form.append(field, new Blob([bytes]), meta.fileName);
    for (const [key, value] of Object.entries({ ...meta, ...fields })) form.append(key, value);
    return form;
  };

  const ready = await fetch(`http://127.0.0.1:${server.address().port}/readyz`);
  assert.equal(ready.status, 200);
  assert.deepEqual((await ready.json()).details.map(({ field }) => field), [
    "TEMP_DIR", "FILE_RECEIPT_SECRET",
  ]);

  const invalidHash = "0".repeat(64);
  const invalid = await post("session", {
    ...meta, fileHash: invalidHash, fileSize: file.length, chunkSize: file.length, totalChunks: 1,
  }, 201);
  await post("chunk", upload("chunk", file, {
    index: 0, totalChunks: 1, uploadId: invalid.uploadId, chunkHash: meta.fileHash, fileHash: invalidHash,
  }), 200);
  const failed = await post("merge", { uploadId: invalid.uploadId }, 400);
  assert.equal(failed.details[0].code, "MERGED_FILE_INTEGRITY_MISMATCH");

  const { config } = await import("../src/config/index.js");
  config.fileReceiptSecret = "";
  const unavailable = await post("direct", upload("file", file), 503);
  assert.equal(unavailable.details[0].code, "FILE_RECEIPT_SECRET_INVALID");
  config.fileReceiptSecret = process.env.FILE_RECEIPT_SECRET;

  const direct = await post("direct", upload("file", file), manifest ? 200 : 503);
  const { uploadId } = await post("session", {
    ...meta, fileSize: file.length, chunkSize: 70, totalChunks: 2,
  }, 201);
  for (const index of [0, 1]) {
    const bytes = file.subarray(index * 70, (index + 1) * 70);
    await post("chunk", upload("chunk", bytes, {
      index, totalChunks: 2, uploadId, chunkHash: hashBuffer(bytes),
    }), 200);
  }
  config.fileReceiptSecret = "";
  const unsigned = await post("merge", { uploadId }, 503);
  assert.equal(unsigned.details[0].code, "FILE_RECEIPT_SECRET_INVALID");
  config.fileReceiptSecret = process.env.FILE_RECEIPT_SECRET;
  const [merged, concurrent] = await Promise.all([
    post("merge", { uploadId }, manifest ? 200 : 503),
    post("merge", { uploadId }, manifest ? 200 : 503),
  ]);
  if (manifest) assert.ok(isDeepStrictEqual(merged, concurrent), "overlapping merges must share a receipt");
  const chunks = await readdir(path.join(process.env.TEMP_DIR, "chunks", uploadId));
  assert.deepEqual(chunks.sort(), manifest ? [] : ["chunk-00000.part", "chunk-00001.part"]);
  assert.deepEqual(await readdir(root), ["tmp"]);
  const files = await readdir(process.env.TEMP_DIR, { recursive: true });
  assert.ok(!files.some((name) => name.endsWith(".zip")));
  if (!manifest) {
    for (const result of [direct, merged, concurrent]) {
      assert.equal(result.details[0].code, "SUBMISSION_STORAGE_UNAVAILABLE");
      assert.ok(!Object.hasOwn(result, "fileReceipt"));
      assert.ok(!JSON.stringify(result).includes("127.0.0.1"));
    }
    await post("receipt", { uploadId }, 400);
    await post("merge", { uploadId }, 503);
    return;
  }

  assert.notEqual(merged.filePath, direct.filePath);
  assert.ok(isDeepStrictEqual(await post("merge", { uploadId }, 200), merged));
  const inventory = [direct, merged].map(({ filePath, fileHash, size, fileReceipt }) => {
    assert.match(filePath, /^\/uploads\/objects\/v1\/\d{4}\/\d{2}\/\d{2}\/upload_\d{8}_[0-9a-f]{32}\.zip$/);
    const receipt = jwt.verify(fileReceipt, process.env.FILE_RECEIPT_SECRET);
    assert.equal(receipt.userId, "4");
    assert.equal(receipt.projectId, "9002");
    assert.equal(receipt.filePath, filePath);
    assert.equal(receipt.fileHash, meta.fileHash);
    assert.equal(fileHash, meta.fileHash);
    assert.equal(size, file.length);
    return { filePath, fileHash, size, fileReceipt };
  });
  await writeFile(manifest, JSON.stringify(inventory), { flag: "wx", mode: 0o600 });
});
