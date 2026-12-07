const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

/**
 * electron-builder filters out node_modules directories inside extraResources by default.
 * Copy the staged production node_modules (preserving pnpm relative symlinks) directly into
 * WeDoc.app/Contents/Resources/runtime before DMG/ZIP compression.
 */
exports.default = async function afterPack(context) {
  const projectDir = context.packager.projectDir;
  const resourcesDir = path.join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
    "Contents",
    "Resources",
  );

  const srcRootNm = path.join(projectDir, "runtime", "node_modules");
  const dstRootNm = path.join(resourcesDir, "runtime", "node_modules");

  const srcServerNm = path.join(projectDir, "runtime", "apps", "server", "node_modules");
  const dstServerNm = path.join(resourcesDir, "runtime", "apps", "server", "node_modules");

  if (!fs.existsSync(srcRootNm)) {
    throw new Error(`afterPack: missing ${srcRootNm}`);
  }

  fs.rmSync(dstRootNm, { recursive: true, force: true });
  execFileSync("cp", ["-a", srcRootNm, dstRootNm], { stdio: "inherit" });

  if (fs.existsSync(srcServerNm)) {
    fs.rmSync(dstServerNm, { recursive: true, force: true });
    execFileSync("cp", ["-a", srcServerNm, dstServerNm], { stdio: "inherit" });
  }

  // Also ensure workspace packages node_modules symlinks exist if present
  for (const pkg of ["editor-ext", "base-formula"]) {
    const srcPkgNm = path.join(projectDir, "runtime", "packages", pkg, "node_modules");
    const dstPkgNm = path.join(resourcesDir, "runtime", "packages", pkg, "node_modules");
    if (fs.existsSync(srcPkgNm)) {
      fs.rmSync(dstPkgNm, { recursive: true, force: true });
      execFileSync("cp", ["-a", srcPkgNm, dstPkgNm], { stdio: "inherit" });
    }
  }

  console.log(`  • afterPack: copied runtime node_modules into ${resourcesDir}`);
};
