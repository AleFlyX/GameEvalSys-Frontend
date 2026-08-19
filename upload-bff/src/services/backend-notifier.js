import { config } from "../config/index.js";
import { enqueueFailedCallback } from "./callback-queue.js";
import { createHttpError } from "../utils/http-error.js";

/**
 * Legacy compatibility client. The synchronous upload flow returns a signed
 * file receipt to the browser and does not call this module.
 *
 * @deprecated Keep only while existing callback consumers are being audited.
 */

// java后端回调URL生成
function callbackUrl() {
  return new URL(config.javaCallbackPath, config.javaBackendUrl).toString();
}

async function recordCallbackFailure({ payload, requestId, error, url = null }) {
  try {
    await enqueueFailedCallback({
      payload,
      callbackUrl: url,
      requestId,
      error,
    });
  } catch (queueError) {
    console.error("[upload-bff] failed to enqueue backend callback failure", queueError);
  }
}

/**
 * 通知后端上传完成
 * @param {Object} payload
 * @param {Object} param1
 * @param {string} param1.authorization
 * @param {string} param1.requestId
 * @returns
 */
export async function notifyBackendUpload(payload, { authorization = "", requestId = "" } = {}) {
  if (!config.javaBackendUrl) {
    const error = createHttpError(502, "Java backend callback URL is not configured", [
      { code: "JAVA_BACKEND_URL_MISSING", field: "JAVA_BACKEND_URL" },
    ]);
    await recordCallbackFailure({ payload, requestId, error });
    throw error;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.callbackTimeoutMs);
  const url = callbackUrl();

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

    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!response.ok) {
      const error = createHttpError(502, "Java backend callback failed", [
        {
          code: "JAVA_CALLBACK_FAILED",
          status: response.status,
          statusText: response.statusText,
        },
      ]);
      await recordCallbackFailure({ payload, requestId, error, url });
      throw error;
    }

    const contentType = response.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const body = await response.json();
      if (body && body.code !== undefined && body.code !== 200) {
        const error = createHttpError(502, "Java backend callback rejected upload", [
          {
            code: "JAVA_CALLBACK_BUSINESS_FAILED",
            backendCode: body.code,
            backendMessage: body.message,
          },
        ]);
        await recordCallbackFailure({ payload, requestId, error, url });
        throw error;
      }
      return body;
    }

    return null;
  } catch (error) {
    if (error?.statusCode) {
      throw error;
    }

    const callbackError = createHttpError(502, "Java backend callback failed", [
      {
        code: error?.name === "AbortError" ? "JAVA_CALLBACK_TIMEOUT" : "JAVA_CALLBACK_ERROR",
        message: error?.message || "Unknown callback error",
      },
    ]);
    await recordCallbackFailure({ payload, requestId, error: callbackError, url });
    throw callbackError;
  } finally {
    clearTimeout(timer);
  }
}
