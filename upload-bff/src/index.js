import { createApp } from "./app.js";
import { config } from "./config/index.js";

/**
 * 启动 Express 应用
 */
const app = createApp();

const server = app.listen(config.port, () => {
  console.log(`[upload-bff] listening on port ${config.port}`);
});

/**
 * 关闭服务器
 * @param {string} signal
 */
const shutdown = (signal) => {
  console.log(`[upload-bff] received ${signal}, shutting down`);
  /**
   * 关闭服务器并处理可能的错误
   * @param {Error} error - 关闭服务器时可能发生的错误
   */
  server.close((error) => {
    if (error) {
      console.error("[upload-bff] shutdown failed", error);
      process.exitCode = 1;
      return;
    }

    console.log("[upload-bff] shutdown complete");
  });
};
/**
 * 监听进程信号以触发服务器关闭
 */
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
