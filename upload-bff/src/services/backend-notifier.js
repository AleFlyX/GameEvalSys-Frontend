import { config } from "../config/index.js";
import { createHttpError } from "../utils/http-error.js";

// java后端回调URL生成
function callbackUrl() {
  return new URL("/api/v1/submissions/callback", config.javaBackendUrl).toString();
}

/**
 * 通知后端上传完成
 * @param {*} payload
 * @param {*} param1
 * @returns
 */
export async function notifyBackendUpload(payload, { authorization = "", requestId = "" } = {}) {
  if (!config.javaBackendUrl) {
    throw createHttpError(502, "Java backend callback URL is not configured", [
      { code: "JAVA_BACKEND_URL_MISSING", field: "JAVA_BACKEND_URL" },
    ]);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.callbackTimeoutMs);

  try {
    const headers = {
      "Content-Type": "application/json",
    };

    if (authorization) {
      headers.Authorization = authorization;
    }

    if (requestId) {
      headers["X-Request-Id"] = requestId;
    }

    const response = await fetch(callbackUrl(), {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw createHttpError(502, "Java backend callback failed", [
        {
          code: "JAVA_CALLBACK_FAILED",
          status: response.status,
          statusText: response.statusText,
        },
      ]);
    }

    const contentType = response.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      return response.json();
    }

    return null;
  } catch (error) {
    if (error?.statusCode) {
      throw error;
    }

    throw createHttpError(502, "Java backend callback failed", [
      {
        code: error?.name === "AbortError" ? "JAVA_CALLBACK_TIMEOUT" : "JAVA_CALLBACK_ERROR",
        message: error?.message || "Unknown callback error",
      },
    ]);
  } finally {
    clearTimeout(timer);
  }
}
