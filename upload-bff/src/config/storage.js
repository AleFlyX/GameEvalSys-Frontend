function required(env, name) {
  const value = env[name];
  if (!value || value.trim() !== value) throw new Error(`Invalid ${name}`);
  return value;
}

export function readStorageConfig(env) {
  const mode = env.SUBMISSION_STORAGE ?? "local";
  if (mode === "local") return { mode };
  if (mode !== "s3") throw new Error("Invalid SUBMISSION_STORAGE");

  // Java rejects receipts larger than 5 GiB. Check before accepting any upload session.
  if (env.MAX_FILE_SIZE !== undefined && (!/^[1-9]\d*$/.test(env.MAX_FILE_SIZE)
      || Number(env.MAX_FILE_SIZE) > 5 * 1024 ** 3)) {
    throw new Error("Invalid MAX_FILE_SIZE for S3");
  }
  const endpoint = required(env, "SUBMISSION_S3_ENDPOINT");
  // Validate the raw origin first. URL normalization can hide a path such as /a/..
  if (!/^https?:\/\/[^\s\\/?#@]+\/?$/.test(endpoint)
      || !URL.canParse(endpoint) || new URL(endpoint).port === "0") {
    throw new Error("Invalid SUBMISSION_S3_ENDPOINT");
  }
  const bucket = required(env, "SUBMISSION_S3_BUCKET");
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)
      || bucket.includes("..") || /^\d+\.\d+\.\d+\.\d+$/.test(bucket)) {
    throw new Error("Invalid SUBMISSION_S3_BUCKET");
  }
  const region = env.SUBMISSION_S3_REGION ?? "us-east-1";
  if (!/^[a-z0-9][a-z0-9-]*$/.test(region)) throw new Error("Invalid SUBMISSION_S3_REGION");
  return {
    mode,
    bucket,
    endpoint,
    region,
    credentials: {
      accessKeyId: required(env, "SUBMISSION_S3_ACCESS_KEY"),
      secretAccessKey: required(env, "SUBMISSION_S3_SECRET_KEY"),
    },
  };
}
