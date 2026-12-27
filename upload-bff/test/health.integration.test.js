import "../scripts/local-test-storage.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createApp } from "../src/app.js";
import { config } from "../src/config/index.js";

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

test("health endpoint reports the upload service as alive", async () => {
  const baseUrl = await startApp();
  const response = await fetch(`${baseUrl}/health`);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.status, "ok");
  assert.equal(body.service, "upload-bff");
});

test("readiness depends on writable storage, not the legacy Java callback URL", async () => {
  const originalJavaBackendUrl = config.javaBackendUrl;
  const originalFileReceiptSecret = config.fileReceiptSecret;
  config.javaBackendUrl = "";
  config.fileReceiptSecret = "ready-test-secret-with-at-least-32-characters";

  try {
    const baseUrl = await startApp();
    const response = await fetch(`${baseUrl}/readyz`);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.status, "ok");
    assert.deepEqual(
      body.details.map((detail) => detail.field),
      ["UPLOAD_DIR", "TEMP_DIR", "FILE_RECEIPT_SECRET"],
    );
  } finally {
    config.javaBackendUrl = originalJavaBackendUrl;
    config.fileReceiptSecret = originalFileReceiptSecret;
  }
});
