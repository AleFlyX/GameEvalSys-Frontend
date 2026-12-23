#!/usr/bin/env node
/**
 * Verify build metadata contained in an artifact and bind it to git HEAD.
 *
 * Usage:
 *   node scripts/ci/verify-build-meta.mjs [distDir] [--meta <path>] [--repo-dir <path>]
 *     [--expected-sha <sha>] [--expected-repo <owner/repo>] [--expected-ref <ref>]
 *     [--expected-run-id <id>] [--expected-run-attempt <n>]
 *
 * Unspecified expected values fall back to GITHUB_* environment variables.
 */
import { resolve } from "node:path";
import process from "node:process";
import { BUILD_META_FILENAME, verifyBuildMeta } from "./lib/build-meta.mjs";

function parseArgs(argv) {
  const options = { dist: "deploy/dist", meta: "", "repo-dir": ".", expected: {} };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) {
      options.dist = arg;
      continue;
    }
    const key = arg.slice(2);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`Missing value for ${arg}`);
    }
    if (key === "meta") {
      options.meta = value;
    } else if (key === "repo-dir") {
      options["repo-dir"] = value;
    } else if (key.startsWith("expected-")) {
      options.expected[key.slice("expected-".length)] = value;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
    index += 1;
  }
  return options;
}

let options;
try {
  options = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error(`error: ${error.message}`);
  process.exit(1);
}

const distDir = resolve(options.dist);
const metaPath = options.meta
  ? resolve(options.meta)
  : resolve(distDir, BUILD_META_FILENAME);
const expected = {
  sha: options.expected.sha ?? process.env.GITHUB_SHA ?? "",
  repo: options.expected.repo ?? process.env.GITHUB_REPOSITORY ?? "",
  ref: options.expected.ref ?? process.env.GITHUB_REF ?? "",
  "run-id": options.expected["run-id"] ?? process.env.GITHUB_RUN_ID ?? "",
  "run-attempt": options.expected["run-attempt"] ?? process.env.GITHUB_RUN_ATTEMPT ?? "",
};

const result = verifyBuildMeta({
  metaPath,
  distDir,
  repoDir: options["repo-dir"],
  expectedSha: expected.sha,
  expectedRepo: expected.repo,
  expectedRef: expected.ref,
  expectedRunId: expected["run-id"],
  expectedRunAttempt: expected["run-attempt"],
});

if (!result.ok) {
  console.error("Build metadata verification failed:");
  for (const error of result.errors) {
    console.error(`  - ${error}`);
  }
  process.exit(1);
}

console.log(
  `Build metadata verified: commit=${result.meta.commitSha}, ref=${result.meta.ref}, ` +
    `runId=${result.meta.runId}, runAttempt=${result.meta.runAttempt}, ` +
    `repository=${result.meta.repository}, gitHead=${result.gitHead}`
);
