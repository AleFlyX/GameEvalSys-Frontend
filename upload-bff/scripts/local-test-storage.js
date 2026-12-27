import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after } from "node:test";

// Never target the operator's bucket or upload directories when running the local suite.
const root = mkdtempSync(path.join(tmpdir(), "bff-local-"));
process.env.SUBMISSION_STORAGE = "local";
process.env.TEMP_DIR = path.join(root, "temp");
process.env.UPLOAD_DIR = path.join(root, "uploads");
after(() => rmSync(root, { recursive: true, force: true }));
