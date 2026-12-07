#!/usr/bin/env node
/**
 * Live end-to-end smoke test for EmbeddedWedocRuntime.
 * Boots real Embedded PostgreSQL + Embedded Redis + WeDoc NestJS Server
 * in an isolated temp workspace, verifies /api/health and auto-setup auth,
 * then performs a clean graceful shutdown.
 */
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { EmbeddedWedocRuntime } = require("../src/embedded-runtime");

function httpGetJson(urlStr) {
  return new Promise((resolve, reject) => {
    const req = http.get(urlStr, { timeout: 8000 }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d.toString()));
      res.on("end", () => {
        resolve({ status: res.statusCode || 0, body });
      });
    });
    req.on("timeout", () => req.destroy(new Error("Request timed out")));
    req.on("error", reject);
  });
}

async function main() {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "wedoc-smoke-"));
  const appSupportDir = path.join(tmpBase, "app-support");
  const workspaceDir = path.join(tmpBase, "workspace");

  console.log(`[smoke] Platform: ${process.platform}-${process.arch}`);
  console.log(`[smoke] Temp dir: ${tmpBase}`);

  const runtime = new EmbeddedWedocRuntime({
    appSupportDir,
    workspaceDir,
    workspaceName: "Smoke Test Workspace",
    isPackaged: false,
    httpPort: 0,
    pgPort: 0,
    redisPort: 0,
  });

  try {
    const info = await runtime.start(({ progress, message }) => {
      console.log(`[smoke] (${progress}%) ${message}`);
    });

    console.log(`[smoke] Runtime started at ${info.url} (pg=${info.pgPort}, redis=${info.redisPort})`);

    const health = await httpGetJson(`http://127.0.0.1:${info.port}/api/health`);
    if (health.status < 200 || health.status >= 300) {
      throw new Error(`Health check failed with HTTP ${health.status}: ${health.body}`);
    }
    console.log(`[smoke] /api/health OK (${health.status})`);

    const home = await httpGetJson(`http://127.0.0.1:${info.port}/`);
    if (home.status < 200 || home.status >= 400) {
      throw new Error(`Client root check failed with HTTP ${home.status}`);
    }
    console.log(`[smoke] Client bundle served OK (${home.status}, ${home.body.length} bytes)`);

    if (!info.authToken) {
      throw new Error("Expected auto-setup authToken on fresh local workspace, got null");
    }
    console.log("[smoke] Zero-login local workspace auto-setup OK");

    await runtime.stop();
    console.log("[smoke] Graceful shutdown OK");
  } catch (err) {
    console.error("[smoke] FAILED:", err);
    console.error("[smoke] Recent logs:\n" + runtime.getLogsText());
    await runtime.stop().catch(() => {});
    process.exitCode = 1;
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
}

main();
