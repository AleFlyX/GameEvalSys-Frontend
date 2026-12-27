// Run only against the disposable services created by deploy/rustfs/smoke.sh.
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const env = process.env;
const projectId = "9002";
const MiB = 1024 * 1024;
const chunkSize = 4 * MiB;
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
let stage = "configuration";

function check(ok) {
  if (!ok) throw new Error("Unexpected result");
}

function loopback(port) {
  check(/^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535);
  return `http://127.0.0.1:${port}`;
}

async function material(source, ext, limit) {
  check(path.isAbsolute(source) && path.extname(source).toLowerCase() === ext);
  const handle = await open(source, "r");
  try {
    const stat = await handle.stat();
    check(stat.isFile() && stat.size > 0 && stat.size <= limit);
    const bytes = Buffer.alloc(stat.size);
    const { bytesRead } = await handle.read(bytes);
    check(bytesRead === stat.size && (await handle.stat()).size === stat.size);
    return { bytes, name: path.basename(source), hash: hash(bytes) };
  } finally {
    await handle.close();
  }
}

async function request(url, token, method = "GET", body, expected = 200) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body && !(body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(body);
  }
  const response = await fetch(url, {
    headers, method, body, redirect: "error", signal: AbortSignal.timeout(60_000),
  });
  check(response.status === expected);
  return response;
}

function form(field, bytes, metadata) {
  const data = new FormData();
  data.append(field, new Blob([bytes]), metadata.fileName);
  for (const [key, value] of Object.entries(metadata)) data.append(key, value);
  return data;
}

async function upload(gateway, student, zip, pdf) {
  const post = async (route, body, status) =>
    (await request(gateway + route, student, "POST", body, status)).json();
  stage = "chunk session";
  const totalChunks = Math.ceil(zip.bytes.length / chunkSize);
  const meta = {
    fileName: zip.name, fileHash: zip.hash, fileType: "project", projectId, totalChunks,
  };
  const { uploadId } = await post("/session", {
    ...meta, fileSize: zip.bytes.length, chunkSize,
  }, 201);
  check(/^upload_\w+$/.test(uploadId));
  stage = "chunk transfer";
  for (let index = 0; index < totalChunks; index++) {
    const part = zip.bytes.subarray(index * chunkSize, (index + 1) * chunkSize);
    await post("/chunk", form("chunk", part, {
      ...meta, uploadId, index, chunkHash: hash(part),
    }));
    if (index === 0 || index === totalChunks - 1) {
      const query = new URLSearchParams({ uploadId, projectId, fileType: meta.fileType });
      const state = await (await request(`${gateway}/check?${query}`, student)).json();
      check(state.uploadId === uploadId && state.fileHash === zip.hash);
      check(state.missingChunks.length === totalChunks - index - 1
        && state.missingChunks.every((item, i) => item === index + 1 + i));
    }
  }
  stage = "chunk merge";
  const project = await post("/merge", { uploadId });
  stage = "direct upload";
  const slides = await post("/direct", form("file", pdf.bytes, {
    fileName: pdf.name, fileHash: pdf.hash, fileType: "ppt", projectId,
  }));
  const submission = { projectId };
  for (const [key, response, original] of [["file", project, zip], ["ppt", slides, pdf]]) {
    check(response.filePath.startsWith("/uploads/objects/v1/") && response.fileReceipt);
    check(response.originalFileName === original.name && response.fileHash === original.hash
      && response.size === original.bytes.length);
    submission[key + "Path"] = response.filePath;
    submission[key + "Receipt"] = response.fileReceipt;
    submission[key + "OriginalName"] = original.name;
    submission[key + "Hash"] = original.hash;
    submission[key + "Size"] = original.bytes.length;
  }
  return submission;
}

async function exercise(api, gateway, zip, pdf) {
  const java = async (token, route, method, body) => {
    const response = await (await request(api + route, token, method, body)).json();
    check(response.code === 200);
    return response.data;
  };
  const login = async (username) => {
    const { token } = await java(null, "/auth/login", "POST", {
      username, password: env.TEMPLATE_PASSWORD,
    });
    check(typeof token === "string" && token.length > 0);
    return token;
  };
  stage = "fixture login";
  const student = await login("test_normal");
  const other = await login("test_normal2");
  const teacher = await login("test_scorer2");
  const admin = await login("test_admin");
  stage = "project setup";
  await java(admin, `/projects/${projectId}`, "PUT", {
    allowSubmission: true, enableResubmit: true, submissionPptMode: "REQUIRED",
  });

  async function submit(previous) {
    const payload = await upload(gateway, student, zip, pdf);
    stage = previous ? "resubmission" : "submission";
    const current = await java(student, "/submissions", "POST", payload);
    check(typeof current.id === "string" && /^[1-9]\d*$/.test(current.id));
    check(current.status === "pending" && current.projectId === projectId);
    check(current.filePath === payload.filePath && current.pptPath === payload.pptPath);
    check(current.submitCount === (previous ? previous.submitCount + 1 : 1));
    if (previous) {
      check(current.id === previous.id && current.filePath !== previous.filePath
        && current.pptPath !== previous.pptPath);
    }
    stage = "download verification";
    for (const [type, file] of [["project", zip], ["ppt", pdf]]) {
      const url = `${api}/submissions/${current.id}/files/${type}`;
      for (const token of [student, teacher]) {
        const response = await request(url, token);
        check(Number(response.headers.get("content-length")) === file.bytes.length);
        check(hash(Buffer.from(await response.arrayBuffer())) === file.hash);
      }
      const denied = await request(url, other, "GET", undefined, 404);
      check((await denied.json()).code === 404);
    }
    return current;
  }

  const first = await submit();
  const detail = `/submissions/${first.id}`;
  stage = "return";
  const returned = await java(teacher, detail + "/return", "POST", { comment: "请重交" });
  check(returned.status === "returned");
  const mine = await java(student, `/submissions/my?projectId=${projectId}`);
  check(mine.status === "returned" && mine.id === first.id);
  const second = await submit(first);

  stage = "grading list and detail";
  const page = await java(teacher, `/submissions/grading-list?projectId=${projectId}`);
  check(page.list.some((item) => item.id === second.id && item.submitCount === second.submitCount));
  const record = await java(teacher, detail);
  check(record.id === second.id && record.filePath === second.filePath && record.pptPath === second.pptPath);
  const scoreUrl = `/submissions/my/score?submissionId=${second.id}`;
  stage = "draft visibility";
  const draft = await java(teacher, detail + "/score", "POST", { totalScore: 80, comment: "草稿" });
  check(draft.status === "scoring" && draft.isFinal === false && draft.totalScore === 80);
  check((await java(student, scoreUrl)) == null);
  stage = "final score visibility";
  const final = await java(teacher, detail + "/score/finalize", "PUT", {
    totalScore: 90, comment: "已确认",
  });
  check(final.isFinal === true && final.status === "scored" && final.totalScore === 90);
  const visible = await java(student, scoreUrl);
  check(visible.submissionId === second.id && visible.status === "scored"
    && visible.totalScore === final.totalScore && visible.reviewComment === "已确认");
}

async function main() {
  const api = loopback(env.TEMPLATE_API_PORT);
  const endpoint = /^https?:\/\/127\.0\.0\.1:(\d+)\/?$/.exec(env.SUBMISSION_S3_ENDPOINT);
  check(env.SUBMISSION_STORAGE === "s3" && endpoint);
  loopback(endpoint[1]);
  check(env.TEMPLATE_PASSWORD && env.JWT_SECRET && env.FILE_RECEIPT_SECRET?.length >= 32);
  check(env.SUBMISSION_S3_BUCKET && env.SUBMISSION_S3_ACCESS_KEY && env.SUBMISSION_S3_SECRET_KEY);
  stage = "input files";
  const zip = await material(env.TEMPLATE_ZIP, ".zip", 64 * MiB);
  check(zip.bytes.length > chunkSize);
  const pdf = await material(env.TEMPLATE_PDF, ".pdf", 10 * MiB);

  stage = "gateway startup";
  const root = await mkdtemp(path.join(tmpdir(), "gameeval-template-"));
  let server;
  const report = console.error;
  try {
    // Do not expose framework stack traces, paths or response payloads in the smoke log.
    console.error = () => report("Gateway error during template flow");
    Object.assign(env, {
      DOTENV_CONFIG_QUIET: "true", AUTH_MODE: "required",
      TEMP_DIR: path.join(root, "temp"), UPLOAD_DIR: path.join(root, "uploads"),
      CALLBACK_QUEUE_FILE: path.join(root, "queue.jsonl"), JAVA_BACKEND_URL: api,
    });
    const { config } = await import("../src/config/index.js");
    config.logFormat = ":method :status";
    const { createApp } = await import("../src/app.js");
    server = createApp().listen(0, "127.0.0.1");
    await once(server, "listening");
    await exercise(api, loopback(server.address().port) + "/api/upload", zip, pdf);
  } finally {
    console.error = report;
    if (server?.listening) await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
}

main().then(() => console.log("Template flow PASS")).catch(() => {
  console.error(`Template flow FAILED during ${stage}`);
  process.exitCode = 1;
});
