#!/usr/bin/env node
/**
 * Stage desktop/runtime/ with compiled WeDoc server + client + packages and
 * hoisted production node_modules cleanly on macOS, Windows, and Linux.
 */
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const desktopRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(desktopRoot, "..");
const runtimeDir = path.join(desktopRoot, "runtime");

function copyIfExists(src, dst) {
  if (!fs.existsSync(src)) {
    throw new Error(`prepare-runtime: required source missing: ${src}`);
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true, force: true });
}

console.log("[prepare-runtime] Cleaning desktop/runtime...");
fs.rmSync(runtimeDir, { recursive: true, force: true });
fs.mkdirSync(runtimeDir, { recursive: true });

// 1. Workspace manifests & hoisted .npmrc (guarantees symlink-free flat node_modules for Windows MSIX)
for (const file of ["package.json", "pnpm-workspace.yaml", "pnpm-lock.yaml"]) {
  copyIfExists(path.join(repoRoot, file), path.join(runtimeDir, file));
}
if (fs.existsSync(path.join(repoRoot, "patches"))) {
  copyIfExists(path.join(repoRoot, "patches"), path.join(runtimeDir, "patches"));
}
fs.writeFileSync(path.join(runtimeDir, ".npmrc"), "node-linker=hoisted\n", "utf8");

// 2. Compiled apps & workspace packages
const entries = [
  ["apps/server/package.json", "apps/server/package.json"],
  ["apps/server/dist", "apps/server/dist"],
  ["apps/client/package.json", "apps/client/package.json"],
  ["apps/client/dist", "apps/client/dist"],
  ["packages/editor-ext/package.json", "packages/editor-ext/package.json"],
  ["packages/editor-ext/dist", "packages/editor-ext/dist"],
  ["packages/base-formula/package.json", "packages/base-formula/package.json"],
  ["packages/base-formula/dist", "packages/base-formula/dist"],
];

for (const [relSrc, relDst] of entries) {
  copyIfExists(path.join(repoRoot, relSrc), path.join(runtimeDir, relDst));
}

// 3. Install production-only dependencies into desktop/runtime
console.log("[prepare-runtime] Installing hoisted production dependencies...");
execSync("pnpm install --prod --frozen-lockfile", {
  cwd: runtimeDir,
  stdio: "inherit",
});

console.log("[prepare-runtime] desktop/runtime staged successfully.");
