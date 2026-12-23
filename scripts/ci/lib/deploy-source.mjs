/**
 * Resolve and validate which CI run / commit CD is allowed to deploy.
 *
 * Used by `.github/workflows/cd.yml` through actions/github-script so the same
 * logic can be exercised locally with mocked GitHub API responses.
 */
import { isSha, normalizeSha } from "./build-meta.mjs";

export const TRUSTED_REPOSITORY = "AleFlyX/GameEvalSys-Frontend";
export const TRUSTED_BRANCH = "main";
export const CI_WORKFLOW_FILE = "ci.yml";
export const CI_WORKFLOW_PATH = ".github/workflows/ci.yml";
export const CI_WORKFLOW_NAME = "CI";

/**
 * Verify a workflow run object returned by the GitHub Actions API is a
 * successful `push` run of the trusted CI workflow on the trusted repository.
 */
export function validateCiRun(
  run,
  { trustedRepo = TRUSTED_REPOSITORY, trustedBranch = TRUSTED_BRANCH } = {}
) {
  if (!run || typeof run !== "object") {
    return { ok: false, errors: ["CI run payload is missing"] };
  }
  const errors = [];
  const repository = run.repository?.full_name ?? "";
  const headRepository = run.head_repository?.full_name ?? "";
  if (repository !== trustedRepo) {
    errors.push(
      `CI run repository "${repository}" is not the trusted repository "${trustedRepo}"`
    );
  }
  if (headRepository !== trustedRepo) {
    errors.push(
      `CI run head repository "${headRepository}" is not the trusted repository "${trustedRepo}"`
    );
  }
  if (run.event !== "push") {
    errors.push(`CI run event "${run.event}" is not "push"`);
  }
  if (run.head_branch !== trustedBranch) {
    errors.push(`CI run branch "${run.head_branch}" is not "${trustedBranch}"`);
  }
  if (run.status !== "completed") {
    errors.push(`CI run status "${run.status}" is not "completed"`);
  }
  if (run.conclusion !== "success") {
    errors.push(`CI run conclusion "${run.conclusion}" is not "success"`);
  }
  if (run.path !== CI_WORKFLOW_PATH) {
    errors.push(`CI run workflow path "${run.path}" is not "${CI_WORKFLOW_PATH}"`);
  }
  if (run.name && run.name !== CI_WORKFLOW_NAME) {
    errors.push(`CI run workflow name "${run.name}" is not "${CI_WORKFLOW_NAME}"`);
  }
  if (!isSha(run.head_sha)) {
    errors.push(`CI run head_sha "${run.head_sha}" is not a 40-char hex SHA`);
  }
  return { ok: errors.length === 0, errors };
}

/**
 * Resolve the CI run to deploy for either `workflow_run` (automatic) or
 * `workflow_dispatch` (manual deploy / rollback).
 *
 * Manual dispatch without `run_id` selects the latest successful push run of
 * CI on `main`; with `run_id` it targets that exact run (rollback). An optional
 * `commit_sha` input acts as an extra assertion that the run built that commit.
 */
export async function resolveDeploySource({
  github,
  repoOwner = "",
  repoName = "",
  triggerEvent = "",
  inputRunId = "",
  inputCommitSha = "",
  payloadRunId = "",
  payloadHeadSha = "",
  trustedRepo = TRUSTED_REPOSITORY,
  trustedBranch = TRUSTED_BRANCH,
} = {}) {
  const currentRepository = `${repoOwner}/${repoName}`;
  if (currentRepository !== trustedRepo) {
    return {
      ok: false,
      errors: [
        `workflow repository "${currentRepository}" is not the trusted repository "${trustedRepo}"`,
      ],
    };
  }

  const requestedRunId = String(inputRunId ?? "").trim();
  const requestedSha = normalizeSha(inputCommitSha);
  if (requestedSha && !isSha(requestedSha)) {
    return {
      ok: false,
      errors: [`commit_sha input "${inputCommitSha}" is not a 40-char hex SHA`],
    };
  }

  let runId = "";
  if (triggerEvent === "workflow_run") {
    runId = String(payloadRunId ?? "").trim();
    if (!/^\d+$/.test(runId)) {
      return {
        ok: false,
        errors: [`workflow_run payload run id "${payloadRunId}" is invalid`],
      };
    }
    if (!isSha(payloadHeadSha)) {
      return {
        ok: false,
        errors: [`workflow_run payload head_sha "${payloadHeadSha}" is invalid`],
      };
    }
  } else if (triggerEvent === "workflow_dispatch") {
    if (requestedRunId) {
      if (!/^\d+$/.test(requestedRunId)) {
        return {
          ok: false,
          errors: [`run_id input "${requestedRunId}" is not a numeric run id`],
        };
      }
      runId = requestedRunId;
    } else {
      let runsResponse;
      try {
        runsResponse = await github.rest.actions.listWorkflowRuns({
          owner: repoOwner,
          repo: repoName,
          workflow_id: CI_WORKFLOW_FILE,
          branch: trustedBranch,
          event: "push",
          status: "completed",
          per_page: 30,
        });
      } catch (error) {
        return {
          ok: false,
          errors: [`failed to list CI runs: ${error.message ?? error}`],
        };
      }
      const runs = runsResponse?.data?.workflow_runs ?? [];
      const eligible = runs.filter(
        (run) => validateCiRun(run, { trustedRepo, trustedBranch }).ok
      );
      if (eligible.length === 0) {
        return {
          ok: false,
          errors: [
            `no successful push run of ${CI_WORKFLOW_FILE} on "${trustedBranch}" from "${trustedRepo}" was found`,
          ],
        };
      }
      runId = String(eligible[0].id);
    }
  } else {
    return {
      ok: false,
      errors: [`unsupported deploy trigger event "${triggerEvent}"`],
    };
  }

  let run;
  try {
    const response = await github.rest.actions.getWorkflowRun({
      owner: repoOwner,
      repo: repoName,
      run_id: Number(runId),
    });
    run = response?.data;
  } catch (error) {
    return {
      ok: false,
      errors: [`failed to load CI run ${runId}: ${error.message ?? error}`],
    };
  }
  if (!run || typeof run !== "object") {
    return { ok: false, errors: [`CI run ${runId} was not found`] };
  }

  const validation = validateCiRun(run, { trustedRepo, trustedBranch });
  if (!validation.ok) {
    return { ok: false, errors: validation.errors };
  }

  const errors = [];
  if (String(run.id) !== runId) {
    errors.push(`resolved CI run id ${run.id} does not match requested run id ${runId}`);
  }
  const runSha = normalizeSha(run.head_sha);
  if (triggerEvent === "workflow_run" && runSha !== normalizeSha(payloadHeadSha)) {
    errors.push(
      `CI run head_sha ${runSha} does not match workflow_run payload head_sha ${normalizeSha(payloadHeadSha)}`
    );
  }
  if (requestedSha && requestedSha !== runSha) {
    errors.push(`CI run head_sha ${runSha} does not match commit_sha input ${requestedSha}`);
  }
  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    errors: [],
    outputs: {
      run_id: String(run.id),
      run_attempt: String(run.run_attempt ?? 1),
      head_sha: runSha,
      head_branch: run.head_branch,
      event: run.event,
    },
  };
}
