const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const SKIP_DIRS = new Set([".bin", ".pnpm"]);

/**
 * Recursively copy a directory into plain real directories and files with ZERO
 * symlinks or Windows NTFS junctions (required by Microsoft MakeAppx / MSIX).
 */
function copyDirResolved(src, dst, activeRealPaths = new Set()) {
  let realSrc;
  try {
    realSrc = fs.realpathSync(src);
  } catch {
    return; // Skip dangling symlink
  }
  if (activeRealPaths.has(realSrc)) {
    return; // Prevent symlink cycles
  }
  const stat = fs.statSync(realSrc);
  if (!stat.isDirectory()) {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(realSrc, dst);
    return;
  }

  activeRealPaths.add(realSrc);
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(realSrc)) {
    if (SKIP_DIRS.has(entry)) continue;
    const childSrc = path.join(realSrc, entry);
    const childDst = path.join(dst, entry);
    let childLstat;
    try {
      childLstat = fs.lstatSync(childSrc);
    } catch {
      continue;
    }
    if (childLstat.isSymbolicLink()) {
      let targetReal;
      try {
        targetReal = fs.realpathSync(childSrc);
      } catch {
        continue;
      }
      // Never copy workspace app self-links (e.g. node_modules/server -> ../apps/server)
      const norm = targetReal.replace(/\\/g, "/");
      if (norm.endsWith("/apps/server") || norm.endsWith("/apps/client")) {
        continue;
      }
      const targetStat = fs.statSync(targetReal);
      if (targetStat.isDirectory()) {
        copyDirResolved(targetReal, childDst, activeRealPaths);
      } else if (targetStat.isFile()) {
        fs.copyFileSync(targetReal, childDst);
      }
    } else if (childLstat.isDirectory()) {
      copyDirResolved(childSrc, childDst, activeRealPaths);
    } else if (childLstat.isFile()) {
      fs.copyFileSync(childSrc, childDst);
    }
  }
  activeRealPaths.delete(realSrc);
}

/**
 * Strip any remaining symlinks/junctions inside a packaged Windows resources tree
 * by materializing them into real files/directories so MakeAppx never fails.
 */
function materializeAllSymlinksInPlace(rootDir) {
  if (!fs.existsSync(rootDir)) return;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir)) {
      const full = path.join(dir, entry);
      let lstat;
      try {
        lstat = fs.lstatSync(full);
      } catch {
        continue;
      }
      if (lstat.isSymbolicLink()) {
        let targetReal = null;
        try {
          targetReal = fs.realpathSync(full);
        } catch {}
        fs.rmSync(full, { recursive: true, force: true });
        if (targetReal && fs.existsSync(targetReal)) {
          const norm = targetReal.replace(/\\/g, "/");
          if (!norm.endsWith("/apps/server") && !norm.endsWith("/apps/client")) {
            copyDirResolved(targetReal, full);
          }
        }
      } else if (lstat.isDirectory()) {
        walk(full);
      }
    }
  };
  walk(rootDir);
}

function copyNodeModulesDir(src, dst, platformName) {
  fs.rmSync(dst, { recursive: true, force: true });
  if (platformName === "win32" || process.platform === "win32") {
    copyDirResolved(src, dst);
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

  for (const pkg of ["editor-ext", "base-formula"]) {
    const srcPkgNm = path.join(projectDir, "runtime", "packages", pkg, "node_modules");
    const dstPkgNm = path.join(resourcesDir, "runtime", "packages", pkg, "node_modules");
    if (fs.existsSync(srcPkgNm)) {
      copyNodeModulesDir(srcPkgNm, dstPkgNm, platformName);
    }
  }

  if (platformName === "win32") {
    materializeAllSymlinksInPlace(resourcesDir);
  } else {
    ensureExecutableRecursive(path.join(resourcesDir, "runtime-bins", "redis-server"));
    ensureExecutableRecursive(path.join(resourcesDir, "runtime-bins", "postgres", "bin"));
  }

  console.log(`  • afterPack (${platformName}): copied runtime node_modules into ${resourcesDir}`);
};
