import path from "node:path";
import { randomUUID } from "node:crypto";
import { readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { config } from "../config/index.js";
import { createHttpError } from "../utils/http-error.js";
import { createUploadId } from "../utils/hash.js";
import { ensureDir } from "../utils/fs.js";

const MANIFEST_FILE_PATTERN = /^(upload_[a-zA-Z0-9_]+)\.json$/;
const manifestDir = () => path.join(config.tempDir, "manifests");
const manifestPath = (uploadId) => path.join(manifestDir(), `${uploadId}.json`);

let mutationQueue = Promise.resolve();

function withManifestLock(action) {
  const result = mutationQueue.then(action, action);
  mutationQueue = result.catch(() => undefined);
  return result;
}

function requireUploadId(uploadId) {
  const value = String(uploadId || "").trim();
  if (!MANIFEST_FILE_PATTERN.test(`${value}.json`)) {
    throw createHttpError(404, "Upload session not found", [
      { code: "UPLOAD_SESSION_NOT_FOUND" },
    ]);
  }
  return value;
}

async function readManifest(uploadId) {
  const id = requireUploadId(uploadId);
  try {
    return JSON.parse(await readFile(manifestPath(id), "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") {
      throw createHttpError(404, "Upload session not found", [
        { code: "UPLOAD_SESSION_NOT_FOUND", uploadId: id },
      ]);
    }
    throw error;
  }
}

async function writeManifestAtomic(manifest) {
  const dir = await ensureDir(manifestDir());
  const target = manifestPath(manifest.uploadId);
  const temporary = path.join(
    dir,
    `.${manifest.uploadId}.${process.pid}.${randomUUID()}.tmp`,
  );

  await writeFile(temporary, `${JSON.stringify(manifest, null, 2)}\n`, {
    encoding: "utf8",
    flag: "wx",
  });

  try {
    await rename(temporary, target);
  } catch (error) {
    try {
      await unlink(temporary);
    } catch (cleanupError) {
      if (cleanupError?.code !== "ENOENT") {
        error.cleanupError = cleanupError;
      }
    }
    throw error;
  }

  return manifest;
}

async function listManifests() {
  const dir = await ensureDir(manifestDir());
  const entries = await readdir(dir, { withFileTypes: true });
  const manifests = [];

  for (const entry of entries) {
    const match = entry.isFile() && entry.name.match(MANIFEST_FILE_PATTERN);
    if (match) {
      manifests.push(await readManifest(match[1]));
    }
  }

  return manifests;
}

function isReusable(manifest, identity) {
  return manifest.ownerKey === identity.ownerKey
    && String(manifest.projectId) === String(identity.projectId)
    && manifest.fileType === identity.fileType
    && manifest.fileHash === identity.fileHash
    && manifest.fileName === identity.fileName
    && manifest.fileSize === identity.fileSize
    && manifest.chunkSize === identity.chunkSize
    && manifest.totalChunks === identity.totalChunks
    && ["created", "uploading"].includes(manifest.state);
}

export async function createOrGetManifest(identity) {
  return withManifestLock(async () => {
    const manifests = await listManifests();
    const existing = manifests.find((manifest) => isReusable(manifest, identity));
    if (existing) {
      return existing;
    }

    const now = new Date().toISOString();
    return writeManifestAtomic({
      uploadId: createUploadId(),
      ownerKey: identity.ownerKey,
      userId: identity.userId ?? null,
      projectId: String(identity.projectId),
      fileType: identity.fileType,
      fileName: identity.fileName,
      fileHash: identity.fileHash,
      fileSize: identity.fileSize,
      chunkSize: identity.chunkSize,
      totalChunks: identity.totalChunks,
      state: "created",
      createdAt: now,
      updatedAt: now,
      mergedFile: null,
    });
  });
}

export async function getManifestForOwner(uploadId, ownerKey) {
  const manifest = await readManifest(uploadId);
  if (!ownerKey || manifest.ownerKey !== ownerKey) {
    throw createHttpError(404, "Upload session not found", [
      { code: "UPLOAD_SESSION_NOT_FOUND", uploadId: manifest.uploadId },
    ]);
  }
  return manifest;
}

export async function updateManifest(uploadId, ownerKey, updates) {
  return withManifestLock(async () => {
    const current = await getManifestForOwner(uploadId, ownerKey);
    const next = {
      ...current,
      ...updates,
      uploadId: current.uploadId,
      ownerKey: current.ownerKey,
      updatedAt: new Date().toISOString(),
    };
    return writeManifestAtomic(next);
  });
}

export async function deleteManifest(uploadId) {
  const id = requireUploadId(uploadId);
  try {
    await unlink(manifestPath(id));
  } catch (error) {
    if (error?.code !== "ENOENT") {
      throw error;
    }
  }
}
