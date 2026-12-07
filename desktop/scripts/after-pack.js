const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

function copyNodeModulesDir(src, dst, platformName) {
  fs.rmSync(dst, { recursive: true, force: true });
  if (platformName === "win32" || process.platform === "win32") {
    // Windows MSIX/NSIS: dereference symlinks so makeappx & NTFS never fail on symlinked pnpm entries
    fs.cpSync(src, dst, { recursive: true, dereference: true });
  } else {
    execFileSync("cp", ["-a", src, dst], { stdio: "inherit" });
  }
}

function ensureExecutableRecursive(targetPath) {
  if (!fs.existsSync(targetPath)) return;
  try {
    const stat = fs.statSync(targetPath);
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(targetPath)) {
        ensureExecutableRecursive(path.join(targetPath, entry));
      }
    } else if (stat.isFile()) {
      fs.chmodSync(targetPath, 0o755);
    }
  } catch {}
}

/**
 * electron-builder filters out node_modules directories inside extraResources by default.
 * Copy the staged production node_modules directly into the packaged Resources/runtime directory
 * across macOS, Windows (MSIX/NSIS), and Linux (AppImage/deb) before final compression.
 */
exports.default = async function afterPack(context) {
  const projectDir = context.packager.projectDir;
  const platformName = context.electronPlatformName || process.platform;
  const resourcesDir =
    platformName === "darwin"
      ? path.join(
          context.appOutDir,
          `${context.packager.appInfo.productFilename}.app`,
          "Contents",
          "Resources",
        )
      : path.join(context.appOutDir, "resources");

  const srcRootNm = path.join(projectDir, "runtime", "node_modules");
  const dstRootNm = path.join(resourcesDir, "runtime", "node_modules");

  const srcServerNm = path.join(projectDir, "runtime", "apps", "server", "node_modules");
  const dstServerNm = path.join(resourcesDir, "runtime", "apps", "server", "node_modules");

  if (!fs.existsSync(srcRootNm)) {
    throw new Error(`afterPack: missing ${srcRootNm}`);
  }

  copyNodeModulesDir(srcRootNm, dstRootNm, platformName);

  if (fs.existsSync(srcServerNm)) {
    copyNodeModulesDir(srcServerNm, dstServerNm, platformName);
  }

  // Also ensure workspace packages node_modules exist if present
  for (const pkg of ["editor-ext", "base-formula"]) {
    const srcPkgNm = path.join(projectDir, "runtime", "packages", pkg, "node_modules");
    const dstPkgNm = path.join(resourcesDir, "runtime", "packages", pkg, "node_modules");
    if (fs.existsSync(srcPkgNm)) {
      copyNodeModulesDir(srcPkgNm, dstPkgNm, platformName);
    }
  }

  // Ensure embedded Postgres & Redis binaries are executable on macOS and Linux
  if (platformName !== "win32") {
    ensureExecutableRecursive(path.join(resourcesDir, "runtime-bins", "redis-server"));
    ensureExecutableRecursive(path.join(resourcesDir, "runtime-bins", "postgres", "bin"));
  }

  console.log(`  • afterPack (${platformName}): copied runtime node_modules into ${resourcesDir}`);
};
