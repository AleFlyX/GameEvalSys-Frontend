/**
 * Build metadata helpers shared by CI (write) and CD (verify).
 *
 * The metadata file travels inside the uploaded build artifact and binds the
 * artifact to the exact commit/CI run that produced it. CD refuses to deploy
 * when the checked-out commit, the triggering CI run and the artifact disagree.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export const BUILD_META_SCHEMA_VERSION = 1;
export const BUILD_META_FILENAME = "build-meta.json";

export function normalizeSha(value) {
  return String(value ?? "").trim().toLowerCase();
}

export function isSha(value) {
  return /^[0-9a-f]{40}$/.test(normalizeSha(value));
}

export function createBuildMeta(input = {}) {
  const commitSha = normalizeSha(input.sha || input.gitHead);
  const ref = String(input.ref || input.gitRef || "").trim();
  const refName = String(input.refName || ref.replace(/^refs\/heads\//, "") || "").trim();
  return {
    schemaVersion: BUILD_META_SCHEMA_VERSION,
    repository: String(input.repository || "").trim(),
    commitSha,
    ref,
    refName,
    event: String(input.event || "local").trim(),
    runId: String(input.runId || "local").trim(),
    runAttempt: String(input.runAttempt || "local").trim(),
    workflow: String(input.workflow || "local").trim(),
    builtAt: new Date(input.now ?? Date.now()).toISOString(),
  };
}

export function validateBuildMeta(meta) {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) {
    return ["build metadata is not a JSON object"];
  }
  const errors = [];
  if (meta.schemaVersion !== BUILD_META_SCHEMA_VERSION) {
    errors.push(`unsupported schemaVersion: ${JSON.stringify(meta.schemaVersion)}`);
  }
  if (!isSha(meta.commitSha)) {
    errors.push(`commitSha is not a 40-char hex SHA: ${JSON.stringify(meta.commitSha)}`);
  }
  if (typeof meta.repository !== "string" || !meta.repository.trim()) {
    errors.push("repository is empty");
  }
  if (typeof meta.ref !== "string" || !meta.ref.startsWith("refs/")) {
    errors.push(`ref must start with "refs/": ${JSON.stringify(meta.ref)}`);
  }
  if (typeof meta.refName !== "string" || !meta.refName.trim()) {
    errors.push("refName is empty");
  }
  if (typeof meta.event !== "string" || !meta.event.trim()) {
    errors.push("event is empty");
  }
  if (!String(meta.runId ?? "").trim()) {
    errors.push("runId is empty");
  }
  if (!String(meta.runAttempt ?? "").trim()) {
    errors.push("runAttempt is empty");
  }
  if (typeof meta.workflow !== "string" || !meta.workflow.trim()) {
    errors.push("workflow is empty");
  }
  if (Number.isNaN(Date.parse(meta.builtAt))) {
    errors.push(`builtAt is not a valid timestamp: ${JSON.stringify(meta.builtAt)}`);
  }
  return errors;
}

export function verifyBuildMeta({
  metaPath,
  distDir,
  repoDir,
  expectedSha = "",
  expectedRepo = "",
  expectedRef = "",
  expectedRunId = "",
  expectedRunAttempt = "",
} = {}) {
  if (!metaPath) {
    return { ok: false, errors: ["metaPath is required"], meta: null, gitHead: "" };
  }
  const resolvedMetaPath = resolve(metaPath);
  const resolvedDistDir = distDir ? resolve(distDir) : dirname(resolvedMetaPath);
  if (!existsSync(resolvedMetaPath)) {
    return {
      ok: false,
      errors: [`build metadata not found: ${resolvedMetaPath}`],
      meta: null,
      gitHead: "",
    };
  }
  let meta;
  try {
    meta = JSON.parse(readFileSync(resolvedMetaPath, "utf8"));
  } catch (error) {
    return {
      ok: false,
      errors: [`build metadata is not valid JSON: ${error.message}`],
      meta: null,
      gitHead: "",
    };
  }

  const errors = validateBuildMeta(meta);
  if (!existsSync(join(resolvedDistDir, "index.html"))) {
    errors.push(`dist index.html not found: ${join(resolvedDistDir, "index.html")}`);
  }
  if (!existsSync(join(resolvedDistDir, "assets"))) {
    errors.push(`dist assets directory not found: ${join(resolvedDistDir, "assets")}`);
  }

  let gitHead = "";
  if (!repoDir) {
    errors.push("repoDir is required to verify git HEAD against build metadata");
  } else {
    try {
      gitHead = execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: resolve(repoDir),
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      })
        .trim()
        .toLowerCase();
    } catch (error) {
      errors.push(`unable to resolve git HEAD in ${resolve(repoDir)}: ${error.message}`);
    }
  }

  const metaSha = normalizeSha(meta?.commitSha);
  if (gitHead && metaSha && gitHead !== metaSha) {
    errors.push(`git HEAD ${gitHead} does not match build metadata commitSha ${metaSha}`);
  }

  const normalizedExpectedSha = normalizeSha(expectedSha);
  if (normalizedExpectedSha) {
    if (!isSha(normalizedExpectedSha)) {
      errors.push(`expected SHA is not a 40-char hex SHA: ${expectedSha}`);
    } else {
      if (metaSha !== normalizedExpectedSha) {
        errors.push(
          `build metadata commitSha ${metaSha} does not match expected SHA ${normalizedExpectedSha}`
        );
      }
      if (gitHead && gitHead !== normalizedExpectedSha) {
        errors.push(`git HEAD ${gitHead} does not match expected SHA ${normalizedExpectedSha}`);
      }
    }
  }
  if (expectedRepo && String(meta?.repository ?? "").trim() !== expectedRepo) {
    errors.push(
      `build metadata repository ${JSON.stringify(meta?.repository)} does not match expected repository ${expectedRepo}`
    );
  }
  if (expectedRef && String(meta?.ref ?? "").trim() !== expectedRef) {
    errors.push(
      `build metadata ref ${JSON.stringify(meta?.ref)} does not match expected ref ${expectedRef}`
    );
  }
  if (expectedRunId && String(meta?.runId ?? "").trim() !== String(expectedRunId).trim()) {
    errors.push(
      `build metadata runId ${JSON.stringify(meta?.runId)} does not match expected run id ${expectedRunId}`
    );
  }
  if (
    expectedRunAttempt &&
    String(meta?.runAttempt ?? "").trim() !== String(expectedRunAttempt).trim()
  ) {
    errors.push(
      `build metadata runAttempt ${JSON.stringify(meta?.runAttempt)} does not match expected run attempt ${expectedRunAttempt}`
    );
  }

  return { ok: errors.length === 0, errors, meta, gitHead };
}
