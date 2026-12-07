const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");

function findFreePort(preferredPort, host = "127.0.0.1") {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", () => {
      const fallback = net.createServer();
      fallback.unref();
      fallback.on("error", reject);
      fallback.listen(0, host, () => {
        const { port } = fallback.address();
        fallback.close(() => resolve(port));
      });
    });
    server.listen(preferredPort, host, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function waitForTcp(host, port, timeoutMs = 20000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = net.connect({ host, port });
      socket.once("connect", () => {
        socket.end();
        resolve(true);
      });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timed out waiting for ${host}:${port}`));
        } else {
          setTimeout(attempt, 200);
        }
      });
    };
    attempt();
  });
}

function waitForHealth(port, timeoutMs = 90000, getLogs = () => "") {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get(`http://127.0.0.1:${port}/api/health`, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 400) {
          resolve(true);
        } else if (Date.now() - start > timeoutMs) {
          reject(new Error(`WeDoc server health returned HTTP ${res.statusCode}.\n${getLogs()}`));
        } else {
          setTimeout(attempt, 450);
        }
      });
      req.setTimeout(2500, () => req.destroy());
      req.on("error", () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timed out waiting for WeDoc server on port ${port}.\n${getLogs()}`));
        } else {
          setTimeout(attempt, 450);
        }
      });
    };
    attempt();
  });
}

function getDefaultAppSupportDir() {
  if (process.env.WEDOC_DATA_DIR) {
    return process.env.WEDOC_DATA_DIR;
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "WeDoc");
  }
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    return path.join(appData, "WeDoc");
  }
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(xdgConfig, "WeDoc");
}

function getPlatformBinKeys() {
  const arch = process.arch;
  if (process.platform === "darwin") {
    return {
      binFolderKeys: [`mac-${arch}`, `darwin-${arch}`],
      pgPkgName: `@embedded-postgres/darwin-${arch}`,
    };
  }
  if (process.platform === "win32") {
    return {
      binFolderKeys: [`win-${arch}`, `windows-${arch}`],
      pgPkgName: `@embedded-postgres/windows-${arch}`,
    };
  }
  return {
    binFolderKeys: [`linux-${arch}`],
    pgPkgName: `@embedded-postgres/linux-${arch}`,
  };
}

function runCommandSyncStyle(bin, args, options = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      ...options,
    });
    let stdout = "";
    let stderr = "";
    proc.stdout?.on("data", (d) => (stdout += d.toString()));
    proc.stderr?.on("data", (d) => (stderr += d.toString()));
    proc.on("error", reject);
    const doneEvent = options.stdio === "ignore" ? "exit" : "close";
    proc.on(doneEvent, (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${path.basename(bin)} exited with ${code}: ${stderr || stdout}`));
    });
  });
}

function isPidAlive(pid) {
  if (!pid || Number.isNaN(pid)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

class EmbeddedWedocRuntime {
  constructor(options = {}) {
    this.appSupportDir = options.appSupportDir || getDefaultAppSupportDir();
    this.workspaceDir =
      options.workspaceDir ||
      options.userDataDir ||
      path.join(os.homedir(), "Documents", "WeDoc Workspaces", "My WeDoc");
    this.workspaceName =
      options.workspaceName || path.basename(this.workspaceDir) || "My WeDoc";
    this.dataRootDir = options.userDataDir
      ? options.userDataDir
      : path.join(this.workspaceDir, ".wedoc-data");
    this.resourcesPath = options.resourcesPath || process.resourcesPath || "";
    this.isPackaged = Boolean(options.isPackaged);
    this.preferredHttpPort = options.httpPort ?? 4747;
    this.preferredPgPort = options.pgPort ?? 54329;
    this.preferredRedisPort = options.redisPort ?? 63799;

    this.pgProc = null;
    this.redisProc = null;
    this.serverProc = null;
    this.running = false;
    this.startingPromise = null;
    this.httpUrl = null;
    this.databaseUrl = null;
    this.authToken = null;
    this.mirrorTimer = null;
    this.mirrorCache = new Map();
    this.recentLogs = [];
  }

  setWorkspaceDir(nextDir, nextName) {
    if (!nextDir) return;
    this.workspaceDir = nextDir;
    this.workspaceName = nextName || path.basename(nextDir) || "My WeDoc";
    this.dataRootDir = path.join(nextDir, ".wedoc-data");
    this.mirrorCache.clear();
  }

  _pushLog(tag, chunk) {
    const text = String(chunk || "").trim();
    if (!text) return;
    for (const line of text.split(/\r?\n/)) {
      this.recentLogs.push(`[${tag}] ${line}`);
      if (this.recentLogs.length > 80) this.recentLogs.shift();
    }
  }

  getLogsText() {
    return this.recentLogs.slice(-25).join("\n");
  }

  resolveRuntimePaths() {
    const { binFolderKeys, pgPkgName } = getPlatformBinKeys();
    const exe = process.platform === "win32" ? ".exe" : "";
    const devDesktopRoot = path.resolve(__dirname, "..");
    const devRepoRoot = path.resolve(__dirname, "..", "..");

    // 1. Server + Client runtime root
    const runtimeCandidates = [
      this.resourcesPath ? path.join(this.resourcesPath, "runtime") : "",
      path.join(devDesktopRoot, "runtime"),
      devRepoRoot,
    ].filter(Boolean);

    let runtimeRoot = null;
    for (const candidate of runtimeCandidates) {
      if (fs.existsSync(path.join(candidate, "apps", "server", "dist", "main.js"))) {
        runtimeRoot = candidate;
        break;
      }
    }
    if (!runtimeRoot) {
      throw new Error(
        "WeDoc server bundle (apps/server/dist/main.js) was not found. Run build before launching.",
      );
    }

    // 2. Redis binary
    const redisCandidates = [
      this.resourcesPath ? path.join(this.resourcesPath, "runtime-bins", `redis-server${exe}`) : "",
      this.resourcesPath ? path.join(this.resourcesPath, "runtime-bins", "redis", `redis-server${exe}`) : "",
      ...binFolderKeys.flatMap((key) => [
        path.join(devDesktopRoot, "runtime-bins", key, `redis-server${exe}`),
        path.join(devDesktopRoot, "runtime-bins", key, "redis", `redis-server${exe}`),
      ]),
      path.join(devDesktopRoot, "runtime-bins", `redis-server${exe}`),
    ].filter(Boolean);

    let redisBin = redisCandidates.find((p) => fs.existsSync(p));
    if (!redisBin) {
      throw new Error(`Embedded Redis binary not found for ${process.platform}-${process.arch}.`);
    }

    // 3. Embedded Postgres native directory (contains bin/, lib/, share/)
    const pgExeName = `postgres${exe}`;
    const pgNativeCandidates = [
      this.resourcesPath ? path.join(this.resourcesPath, "runtime-bins", "postgres") : "",
      ...binFolderKeys.map((key) => path.join(devDesktopRoot, "runtime-bins", key, "postgres")),
      path.join(devDesktopRoot, "node_modules", pgPkgName, "native"),
    ].filter(Boolean);

    let pgNativeDir = pgNativeCandidates.find((p) =>
      fs.existsSync(path.join(p, "bin", pgExeName)),
    );
    if (!pgNativeDir) {
      try {
        const pkgPath = require.resolve(`${pgPkgName}/package.json`);
        const resolved = path.join(path.dirname(pkgPath), "native");
        if (fs.existsSync(path.join(resolved, "bin", pgExeName))) {
          pgNativeDir = resolved;
        }
      } catch {}
    }
    if (!pgNativeDir) {
      throw new Error(`Embedded PostgreSQL binaries not found for ${process.platform}-${process.arch}.`);
    }

    return {
      runtimeRoot,
      serverDir: path.join(runtimeRoot, "apps", "server"),
      serverMain: path.join(runtimeRoot, "apps", "server", "dist", "main.js"),
      redisBin,
      redisDir: path.dirname(redisBin),
      pgNativeDir,
      pgBinDir: path.join(pgNativeDir, "bin"),
      pgLibDir: path.join(pgNativeDir, "lib"),
      exe,
    };
  }

  loadOrCreateRuntimeConfig() {
    fs.mkdirSync(this.dataRootDir, { recursive: true });
    fs.mkdirSync(this.appSupportDir, { recursive: true });
    const cfgPath = path.join(this.dataRootDir, "wedoc-runtime.json");
    let cfg = {};
    try {
      if (fs.existsSync(cfgPath)) {
        cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
      }
    } catch {}
    if (!cfg.appSecret || cfg.appSecret.length < 32) {
      cfg.appSecret = crypto.randomBytes(32).toString("hex");
    }
    if (!cfg.localEmail) {
      cfg.localEmail = "local@wedoc.app";
    }
    if (!cfg.localPassword || cfg.localPassword.length < 16) {
      cfg.localPassword = `Wd!${crypto.randomBytes(12).toString("hex")}9`;
    }
    return { cfgPath, cfg };
  }

  installMcpBridgeScript() {
    try {
      const src = path.join(__dirname, "mcp-server.js");
      const dest = path.join(this.appSupportDir, "mcp-server.js");
      if (fs.existsSync(src)) {
        fs.mkdirSync(this.appSupportDir, { recursive: true });
        fs.copyFileSync(src, dest);
        fs.chmodSync(dest, 0o755);
      }
    } catch {}
  }

  async start(onProgress = () => {}) {
    if (this.running && this.httpUrl) {
      return { url: this.httpUrl, databaseUrl: this.databaseUrl };
    }
    if (this.startingPromise) return this.startingPromise;

    this.startingPromise = this._startInternal(onProgress).catch(async (err) => {
      await this.stop().catch(() => {});
      this.startingPromise = null;
      throw err;
    });

    const result = await this.startingPromise;
    this.startingPromise = null;
    return result;
  }

  async _startInternal(onProgress) {
    this.recentLogs = [];
    onProgress({ progress: 12, message: "Locating built-in WeDoc runtime..." });

    const paths = this.resolveRuntimePaths();
    const { cfgPath, cfg } = this.loadOrCreateRuntimeConfig();

    const pgDataDir = path.join(this.dataRootDir, "pgdata");
    const redisDataDir = path.join(this.dataRootDir, "redisdata");
    const storageDir = path.join(this.dataRootDir, "storage");
    const pgSocketDir = path.join(os.tmpdir(), "wedoc-pg-sock");

    fs.mkdirSync(this.workspaceDir, { recursive: true });
    fs.mkdirSync(pgDataDir, { recursive: true });
    fs.mkdirSync(redisDataDir, { recursive: true });
    fs.mkdirSync(storageDir, { recursive: true });
    fs.mkdirSync(pgSocketDir, { recursive: true });

    this.installMcpBridgeScript();

    const pgPort = await findFreePort(this.preferredPgPort, "127.0.0.1");
    const redisPort = await findFreePort(this.preferredRedisPort, "127.0.0.1");
    const httpPort = await findFreePort(this.preferredHttpPort, "0.0.0.0");

    const pgEnv = { ...process.env };
    if (process.platform === "darwin") {
      pgEnv.DYLD_LIBRARY_PATH = `${paths.pgLibDir}${process.env.DYLD_LIBRARY_PATH ? `:${process.env.DYLD_LIBRARY_PATH}` : ""}`;
      pgEnv.LC_ALL = "C";
    } else if (process.platform === "linux") {
      pgEnv.LD_LIBRARY_PATH = `${paths.pgLibDir}${process.env.LD_LIBRARY_PATH ? `:${process.env.LD_LIBRARY_PATH}` : ""}`;
      pgEnv.LC_ALL = "C";
    } else if (process.platform === "win32") {
      pgEnv.PATH = `${paths.pgBinDir};${paths.pgLibDir};${process.env.PATH || ""}`;
    }

    // Save paths for clean shutdown on Windows (pg_ctl.exe)
    this._pgDataDir = pgDataDir;
    this._pgBinDir = paths.pgBinDir;
    this._pgEnv = pgEnv;
    this._exe = paths.exe;

    // 1. Initialize PostgreSQL data directory if first boot
    const pgVersionFile = path.join(pgDataDir, "PG_VERSION");
    if (!fs.existsSync(pgVersionFile)) {
      onProgress({ progress: 24, message: "Initializing local PostgreSQL database..." });
      await runCommandSyncStyle(
        path.join(paths.pgBinDir, `initdb${paths.exe}`),
        [
          "-D",
          pgDataDir,
          "-U",
          "wedoc",
          "--encoding=UTF8",
          "--locale=C",
          "-A",
          "trust",
        ],
        { env: pgEnv },
      );
    } else {
      // Clear stale postmaster.pid if left from an unclean shutdown
      const pidFile = path.join(pgDataDir, "postmaster.pid");
      if (fs.existsSync(pidFile)) {
        try {
          const firstLine = fs.readFileSync(pidFile, "utf8").split("\n")[0];
          const oldPid = Number(firstLine.trim());
          if (!isPidAlive(oldPid)) {
            fs.unlinkSync(pidFile);
          }
        } catch {}
      }
    }

    // 2. Start PostgreSQL
    onProgress({ progress: 38, message: "Starting local PostgreSQL database..." });
    this._pgRunningViaCtl = false;
    if (process.platform === "win32") {
      // On Windows, pg_ctl.exe automatically drops elevated Administrator privileges via
      // CreateRestrictedToken and works identically for both standard MSIX users and Admin users.
      const pgLogFile = path.join(this.dataRootDir, "postgres.log");
      const pgCtlBin = path.join(paths.pgBinDir, `pg_ctl${paths.exe}`);
      try {
        await runCommandSyncStyle(
          pgCtlBin,
          [
            "-D",
            pgDataDir,
            "-l",
            pgLogFile,
            "-w",
            "-t",
            "25",
            "-o",
            `-h 127.0.0.1 -p ${pgPort} -c max_connections=60 -c shared_buffers=64MB`,
            "start",
          ],
          { env: pgEnv, stdio: "ignore" },
        );
        this._pgRunningViaCtl = true;
      } catch (err) {
        let logTail = "";
        try {
          if (fs.existsSync(pgLogFile)) {
            logTail = fs.readFileSync(pgLogFile, "utf8").slice(-2000);
          }
        } catch {}
        throw new Error(`${err.message}${logTail ? `\n${logTail}` : ""}`);
      }
    } else {
      const pgArgs = [
        "-D",
        pgDataDir,
        "-h",
        "127.0.0.1",
        "-p",
        String(pgPort),
        "-k",
        pgSocketDir,
        "-c",
        "max_connections=60",
        "-c",
        "shared_buffers=64MB",
      ];
      this.pgProc = spawn(
        path.join(paths.pgBinDir, `postgres${paths.exe}`),
        pgArgs,
        {
          env: pgEnv,
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        },
      );
      this.pgProc.stdout?.on("data", (d) => this._pushLog("pg", d));
      this.pgProc.stderr?.on("data", (d) => this._pushLog("pg", d));
      this.pgProc.on("exit", (code) => {
        this._pushLog("pg", `exited with code ${code}`);
      });
    }

    await waitForTcp("127.0.0.1", pgPort, 25000);

    // Ensure "wedoc" database exists using bundled postgres.js driver (no createdb/psql CLI needed)
    const { createRequire } = require("module");
    const serverRequire = createRequire(path.join(paths.serverDir, "package.json"));
    const postgresClient = serverRequire("postgres");
    const adminSql = postgresClient(`postgresql://wedoc@127.0.0.1:${pgPort}/postgres`, {
      max: 1,
      connect_timeout: 10,
      onnotice: () => {},
    });
    try {
      const existing = await adminSql`SELECT 1 FROM pg_database WHERE datname = 'wedoc'`;
      if (existing.length === 0) {
        await adminSql.unsafe('CREATE DATABASE "wedoc"');
      }
    } finally {
      await adminSql.end({ timeout: 2 });
    }

    // 3. Start Embedded Redis
    onProgress({ progress: 54, message: "Starting local Redis collaboration cache..." });
    const redisEnv = { ...process.env };
    if (process.platform === "win32") {
      redisEnv.PATH = `${paths.redisDir};${process.env.PATH || ""}`;
    }
    const redisDirArg =
      process.platform === "win32"
        ? redisDataDir.replace(/\\/g, "/")
        : redisDataDir;
    this.redisProc = spawn(
      paths.redisBin,
      [
        "--bind",
        "127.0.0.1",
        "--port",
        String(redisPort),
        "--dir",
        redisDirArg,
        "--save",
        "60",
        "1",
        "--appendonly",
        "no",
        "--maxmemory",
        "128mb",
        "--maxmemory-policy",
        "noeviction",
        "--loglevel",
        "warning",
      ],
      {
        cwd: paths.redisDir,
        env: redisEnv,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      },
    );
    this.redisProc.stdout?.on("data", (d) => this._pushLog("redis", d));
    this.redisProc.stderr?.on("data", (d) => this._pushLog("redis", d));
    this.redisProc.on("exit", (code) => {
      this._pushLog("redis", `exited with code ${code}`);
    });

    await waitForTcp("127.0.0.1", redisPort, 15000);

    // 4. Start Real Docmost (WeDoc) Server
    onProgress({
      progress: 72,
      message: "Starting WeDoc workspace server (applying database migrations)...",
    });

    const databaseUrl = `postgresql://wedoc@127.0.0.1:${pgPort}/wedoc`;
    const redisUrl = `redis://127.0.0.1:${redisPort}`;
    const httpUrl = `http://localhost:${httpPort}`;

    // Persist runtime info in both workspace .wedoc-data and Application Support (so MCP always finds active DB)
    const nextCfg = {
      ...cfg,
      workspaceName: this.workspaceName,
      workspaceDir: this.workspaceDir,
      httpPort,
      httpUrl,
      pgPort,
      redisPort,
      databaseUrl,
      storageDir,
      serverPkgPath: path.join(paths.serverDir, "package.json"),
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(cfgPath, JSON.stringify(nextCfg, null, 2));
    const appSupportCfgPath = path.join(this.appSupportDir, "wedoc-runtime.json");
    if (appSupportCfgPath !== cfgPath) {
      fs.writeFileSync(appSupportCfgPath, JSON.stringify(nextCfg, null, 2));
    }

    const serverEnv = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      NODE_ENV: "production",
      HOST: "0.0.0.0",
      PORT: String(httpPort),
      APP_URL: httpUrl,
      APP_SECRET: nextCfg.appSecret,
      DATABASE_URL: databaseUrl,
      REDIS_URL: redisUrl,
      STORAGE_DRIVER: "local",
      WEDOC_STORAGE_PATH: storageDir,
      WEDOC_APP_SUPPORT_DIR: this.appSupportDir,
      WEDOC_WORKSPACE_DIR: this.workspaceDir,
      DISABLE_TELEMETRY: "true",
      FILE_UPLOAD_SIZE_LIMIT: "unlimited",
      FILE_IMPORT_SIZE_LIMIT: "unlimited",
    };

    this.serverProc = spawn(process.execPath, [paths.serverMain], {
      cwd: paths.serverDir,
      env: serverEnv,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    this.serverProc.stdout?.on("data", (d) => this._pushLog("server", d));
    this.serverProc.stderr?.on("data", (d) => this._pushLog("server", d));

    let serverEarlyExit = null;
    this.serverProc.on("exit", (code, signal) => {
      serverEarlyExit = `WeDoc server exited unexpectedly (code=${code}, signal=${signal})`;
      this._pushLog("server", serverEarlyExit);
    });

    await waitForHealth(httpPort, 120000, () =>
      serverEarlyExit
        ? `${serverEarlyExit}\n${this.getLogsText()}`
        : this.getLogsText(),
    );

    onProgress({ progress: 92, message: "Opening your local WeDoc workspace..." });
    const authToken = await this._ensureLocalAuthToken(httpPort, nextCfg).catch(() => null);

    onProgress({ progress: 100, message: "WeDoc is ready." });
    this.running = true;
    this.httpUrl = httpUrl;
    this.databaseUrl = databaseUrl;
    this.authToken = authToken;
    this._startMarkdownMirrorLoop(paths.serverDir, databaseUrl);

    return {
      url: httpUrl,
      port: httpPort,
      databaseUrl,
      pgPort,
      redisPort,
      authToken,
      workspaceDir: this.workspaceDir,
    };
  }

  _sanitizeName(name, fallback) {
    const clean = String(name || "")
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);
    return clean || fallback;
  }

  async syncMarkdownMirrors(serverDir, databaseUrl) {
    if (!this.workspaceDir || !databaseUrl) return;
    try {
      const { createRequire } = require("module");
      const serverRequire = createRequire(path.join(serverDir, "package.json"));
      const postgresClient = serverRequire("postgres");
      const sql = postgresClient(databaseUrl, { max: 1, connect_timeout: 5, onnotice: () => {} });
      try {
        const rows = await sql`
          SELECT p.id, p.title, p.slug_id, p.text_content, p.updated_at, s.name AS space_name
          FROM pages p
          JOIN spaces s ON s.id = p.space_id
          WHERE p.deleted_at IS NULL AND s.deleted_at IS NULL
          ORDER BY s.name ASC, p.updated_at DESC
          LIMIT 500
        `;
        const pagesRoot = path.join(this.workspaceDir, "Pages");
        fs.mkdirSync(pagesRoot, { recursive: true });
        for (const r of rows) {
          const spaceFolder = this._sanitizeName(r.space_name, "General");
          const pageFile = `${this._sanitizeName(r.title, "Untitled")}-${r.slug_id}.md`;
          const targetDir = path.join(pagesRoot, spaceFolder);
          const targetFile = path.join(targetDir, pageFile);
          const content = `# ${r.title || "Untitled"}\n\n${r.text_content || ""}\n`;
          if (this.mirrorCache.get(targetFile) === content) continue;
          fs.mkdirSync(targetDir, { recursive: true });
          fs.writeFileSync(targetFile, content, "utf8");
          this.mirrorCache.set(targetFile, content);
        }
      } finally {
        await sql.end({ timeout: 2 }).catch(() => {});
      }
    } catch {}
  }

  _startMarkdownMirrorLoop(serverDir, databaseUrl) {
    if (this.mirrorTimer) clearInterval(this.mirrorTimer);
    this._lastServerDir = serverDir;
    this.syncMarkdownMirrors(serverDir, databaseUrl);
    this.mirrorTimer = setInterval(() => {
      if (this.running) {
        this.syncMarkdownMirrors(serverDir, databaseUrl);
      }
    }, 15000);
    this.mirrorTimer.unref?.();
  }

  _postJson(port, urlPath, payload) {
    return new Promise((resolve, reject) => {
      const body = JSON.stringify(payload);
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port,
          path: urlPath,
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(body),
          },
          timeout: 8000,
        },
        (res) => {
          let raw = "";
          res.on("data", (c) => (raw += c.toString()));
          res.on("end", () =>
            resolve({ status: res.statusCode || 0, headers: res.headers, body: raw }),
          );
        },
      );
      req.on("timeout", () => {
        req.destroy(new Error("HTTP request timed out"));
      });
      req.on("error", reject);
      req.write(body);
      req.end();
    });
  }

  _extractAuthToken(headers) {
    const cookies = headers?.["set-cookie"] || [];
    for (const c of cookies) {
      const match = String(c).match(/(?:^|;\s*)authToken=([^;]+)/);
      if (match) return match[1];
    }
    return null;
  }

  async _ensureLocalAuthToken(port, cfg) {
    const rawUser = (() => {
      try {
        return os.userInfo().username || "Local User";
      } catch {
        return "Local User";
      }
    })();
    const displayName = rawUser.charAt(0).toUpperCase() + rawUser.slice(1);

    // 1. Try initial workspace setup (succeeds automatically on first launch)
    const setupRes = await this._postJson(port, "/api/auth/setup", {
      workspaceName: this.workspaceName || "My WeDoc",
      name: displayName,
      email: cfg.localEmail,
      password: cfg.localPassword,
    });
    if (setupRes.status >= 200 && setupRes.status < 300) {
      const tok = this._extractAuthToken(setupRes.headers);
      if (tok) return tok;
    }

    // 2. Existing local workspace: auto-login with stored local desktop credentials
    const loginRes = await this._postJson(port, "/api/auth/login", {
      email: cfg.localEmail,
      password: cfg.localPassword,
    });
    if (loginRes.status >= 200 && loginRes.status < 300) {
      return this._extractAuthToken(loginRes.headers);
    }

    return null;
  }

  async _terminateProc(proc, signal = "SIGTERM", timeoutMs = 4500) {
    if (!proc || proc.exitCode !== null || proc.killed) return;
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      const timer = setTimeout(() => {
        try {
          proc.kill("SIGKILL");
        } catch {}
        finish();
      }, timeoutMs);
      proc.once("exit", () => {
        clearTimeout(timer);
        finish();
      });
      try {
        proc.kill(signal);
      } catch {
        clearTimeout(timer);
        finish();
      }
    });
  }

  async stop() {
    if (this.mirrorTimer) {
      clearInterval(this.mirrorTimer);
      this.mirrorTimer = null;
    }
    if (this.running && this._lastServerDir && this.databaseUrl) {
      await this.syncMarkdownMirrors(this._lastServerDir, this.databaseUrl).catch(() => {});
    }
    this.running = false;
    await this._terminateProc(this.serverProc, "SIGTERM", 5000);
    this.serverProc = null;
    await this._terminateProc(this.redisProc, "SIGTERM", 3500);
    this.redisProc = null;
    // Clean PostgreSQL fast shutdown: use pg_ctl on Windows (where SIGINT hard-kills) and SIGINT on POSIX
    if (
      process.platform === "win32" &&
      (this._pgRunningViaCtl || this.pgProc) &&
      this._pgBinDir &&
      this._pgDataDir
    ) {
      const pgCtl = path.join(this._pgBinDir, `pg_ctl${this._exe || ".exe"}`);
      if (fs.existsSync(pgCtl)) {
        await runCommandSyncStyle(
          pgCtl,
          ["-D", this._pgDataDir, "-m", "fast", "stop"],
          { env: this._pgEnv, stdio: "ignore" },
        ).catch(() => {});
      }
      this._pgRunningViaCtl = false;
    }
    await this._terminateProc(this.pgProc, "SIGINT", 5000);
    this.pgProc = null;
  }
}

module.exports = { EmbeddedWedocRuntime, getDefaultAppSupportDir };
