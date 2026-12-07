#!/usr/bin/env node
/**
 * Stage desktop/runtime/ with compiled WeDoc server + client + packages and
 * flat hoisted production node_modules (zero .pnpm virtual store bloat) cleanly
 * across macOS, Windows (MSIX/NSIS), and Linux (AppImage/DEB).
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

function pruneNonRuntimeFiles(rootDir) {
  if (!fs.existsSync(rootDir)) return 0;
  let removed = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir)) {
      const full = path.join(dir, entry);
      let lstat;
      try {
        lstat = fs.lstatSync(full);
      } catch {
        continue;
      }
      if (lstat.isSymbolicLink()) continue;
      if (lstat.isDirectory()) {
        if (entry === ".bin" || entry === "__tests__" || entry === "test" || entry === "tests") {
          fs.rmSync(full, { recursive: true, force: true });
          removed += 1;
          continue;
        }
        // Strip TypeScript-only source trees inside large browser-sim libs
        if (entry === "src" && path.basename(dir) === "happy-dom") {
          fs.rmSync(full, { recursive: true, force: true });
          removed += 1;
          continue;
        }
        walk(full);
      } else if (lstat.isFile()) {
        if (
          entry.endsWith(".d.ts") ||
          entry.endsWith(".d.mts") ||
          entry.endsWith(".d.cts") ||
          entry.endsWith(".js.map") ||
          entry.endsWith(".mjs.map") ||
          entry.endsWith(".cjs.map")
        ) {
          fs.rmSync(full, { force: true });
          removed += 1;
        }
      }
    }
  };
  walk(rootDir);
  return removed;
}

console.log("[prepare-runtime] Cleaning desktop/runtime...");
fs.rmSync(runtimeDir, { recursive: true, force: true });
fs.mkdirSync(runtimeDir, { recursive: true });

// 1. Workspace manifests & pnpm v12 hoisted config (flat node_modules, zero .pnpm store)
for (const file of ["package.json", "pnpm-lock.yaml"]) {
  copyIfExists(path.join(repoRoot, file), path.join(runtimeDir, file));
}
const wsYamlSrc = fs.readFileSync(path.join(repoRoot, "pnpm-workspace.yaml"), "utf8");
const wsYamlStaged = wsYamlSrc.includes("nodeLinker:")
  ? wsYamlSrc
  : `${wsYamlSrc.trimEnd()}\nnodeLinker: hoisted\n`;
fs.writeFileSync(path.join(runtimeDir, "pnpm-workspace.yaml"), wsYamlStaged, "utf8");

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

// 3. Install flat hoisted production-only dependencies into desktop/runtime
console.log("[prepare-runtime] Installing flat hoisted production dependencies...");
execSync("pnpm install --prod --no-frozen-lockfile --prefer-offline --config.node-linker=hoisted", {
  cwd: runtimeDir,
  stdio: "inherit",
});

// 4. Prune TypeScript declarations, sourcemaps, and unused test folders to keep MSIX/AppImage fast & lean
const pruned = pruneNonRuntimeFiles(path.join(runtimeDir, "node_modules"));
const hasDotPnpm = fs.existsSync(path.join(runtimeDir, "node_modules", ".pnpm"));
console.log(`[prepare-runtime] Pruned ${pruned} non-runtime files/folders (has .pnpm: ${hasDotPnpm}).`);
console.log("[prepare-runtime] desktop/runtime staged successfully.");
