#!/usr/bin/env node
/**
 * Write build metadata into the build output directory.
 *
 * Usage:
 *   node scripts/ci/write-build-meta.mjs [outPath] [--sha <sha>] [--repo <owner/repo>]
 *     [--ref <ref>] [--ref-name <name>] [--run-id <id>] [--run-attempt <n>]
 *     [--event <name>] [--workflow <name>]
 *
 * CI supplies the GITHUB_* environment variables; local runs fall back to the
 * current git checkout and mark the run as "local".
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import process from "node:process";
import {
  BUILD_META_FILENAME,
  createBuildMeta,
  validateBuildMeta,
} from "./lib/build-meta.mjs";

function parseArgs(argv) {
  const options = { out: `deploy/dist/${BUILD_META_FILENAME}` };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) {
      options.out = arg;
      continue;
    }
    const key = arg.slice(2);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`Missing value for ${arg}`);
    }
    options[key] = value;
    index += 1;
  }
  return options;
}

function tryGit(args) {
  try {
    return execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

function guessRepositoryFromRemote() {
  const remote = tryGit(["remote", "get-url", "origin"]);
  const match = remote.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/);
  return match ? match[1] : "";
}

let options;
try {
  options = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error(`error: ${error.message}`);
  process.exit(1);
}

const meta = createBuildMeta({
  sha: options.sha ?? process.env.GITHUB_SHA ?? tryGit(["rev-parse", "HEAD"]),
  repository:
    options.repo ?? process.env.GITHUB_REPOSITORY ?? guessRepositoryFromRemote() ?? "",
  ref: options.ref ?? process.env.GITHUB_REF ?? tryGit(["symbolic-ref", "-q", "HEAD"]),
  refName: options["ref-name"] ?? process.env.GITHUB_REF_NAME ?? "",
  event: options.event ?? process.env.GITHUB_EVENT_NAME ?? "local",
  runId: options["run-id"] ?? process.env.GITHUB_RUN_ID ?? "local",
  runAttempt: options["run-attempt"] ?? process.env.GITHUB_RUN_ATTEMPT ?? "local",
  workflow: options.workflow ?? process.env.GITHUB_WORKFLOW ?? "local",
});

const errors = validateBuildMeta(meta);
if (errors.length > 0) {
  console.error("error: refusing to write invalid build metadata:");
  for (const error of errors) {
    console.error(`  - ${error}`);
  }
  process.exit(1);
}

const outPath = resolve(options.out);
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(meta, null, 2)}\n`, "utf8");
console.log(
  `Wrote build metadata to ${outPath} (commit=${meta.commitSha}, ref=${meta.ref}, runId=${meta.runId})`
);
