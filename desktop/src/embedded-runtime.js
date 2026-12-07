const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");

function findFreePort(preferredPort) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", () => {
      const fallback = net.createServer();
      fallback.unref();
      fallback.on("error", reject);
      fallback.listen(0, "127.0.0.1", () => {
        const { port } = fallback.address();
        fallback.close(() => resolve(port));
      });
    });
    server.listen(preferredPort, "127.0.0.1", () => {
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

function runCommandSyncStyle(bin, args, options = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, {
      stdio: ["ignore", "pipe", "pipe"],
      ...options,
    });
    let stdout = "";
    let stderr = "";
    proc.stdout?.on("data", (d) => (stdout += d.toString()));
    proc.stderr?.on("data", (d) => (stderr += d.toString()));
    proc.on("error", reject);
    proc.on("close", (code) => {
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
    this.userDataDir =
      options.userDataDir ||
      path.join(os.homedir(), "Library", "Application Support", "WeDoc");
    this.resourcesPath = options.resourcesPath || process.resourcesPath || "";
    this.isPackaged = Boolean(options.isPackaged);
    this.preferredHttpPort = options.httpPort || 4747;
    this.preferredPgPort = options.pgPort || 54329;
    this.preferredRedisPort = options.redisPort || 63799;

    this.pgProc = null;
    this.redisProc = null;
    this.serverProc = null;
    this.running = false;
    this.startingPromise = null;
    this.httpUrl = null;
    this.databaseUrl = null;
    this.recentLogs = [];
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
    const archKey = `darwin-${process.arch}`;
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
      this.resourcesPath ? path.join(this.resourcesPath, "runtime-bins", "redis-server") : "",
      path.join(devDesktopRoot, "runtime-bins", archKey, "redis-server"),
      path.join(devDesktopRoot, "runtime-bins", "redis-server"),
    ].filter(Boolean);

    let redisBin = redisCandidates.find((p) => fs.existsSync(p));
    if (!redisBin) {
      throw new Error(`Embedded Redis binary not found for ${archKey}.`);
    }

    // 3. Embedded Postgres native directory (contains bin/, lib/, share/)
    const pgNativeCandidates = [
      this.resourcesPath ? path.join(this.resourcesPath, "runtime-bins", "postgres") : "",
      path.join(devDesktopRoot, "runtime-bins", archKey, "postgres"),
      path.join(devDesktopRoot, "node_modules", `@embedded-postgres/${archKey}`, "native"),
    ].filter(Boolean);

    let pgNativeDir = pgNativeCandidates.find((p) =>
      fs.existsSync(path.join(p, "bin", "postgres")),
    );
    if (!pgNativeDir) {
      try {
        const pkgPath = require.resolve(`@embedded-postgres/${archKey}/package.json`);
        const resolved = path.join(path.dirname(pkgPath), "native");
        if (fs.existsSync(path.join(resolved, "bin", "postgres"))) {
          pgNativeDir = resolved;
        }
      } catch {}
    }
    if (!pgNativeDir) {
      throw new Error(`Embedded PostgreSQL binaries not found for ${archKey}.`);
    }

    return {
      runtimeRoot,
      serverDir: path.join(runtimeRoot, "apps", "server"),
      serverMain: path.join(runtimeRoot, "apps", "server", "dist", "main.js"),
      redisBin,
      pgNativeDir,
      pgBinDir: path.join(pgNativeDir, "bin"),
      pgLibDir: path.join(pgNativeDir, "lib"),
    };
  }

  loadOrCreateRuntimeConfig() {
    fs.mkdirSync(this.userDataDir, { recursive: true });
    const cfgPath = path.join(this.userDataDir, "wedoc-runtime.json");
    let cfg = {};
    try {
      if (fs.existsSync(cfgPath)) {
        cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
      }
    } catch {}
    if (!cfg.appSecret || cfg.appSecret.length < 32) {
      cfg.appSecret = crypto.randomBytes(32).toString("hex");
    }
    return { cfgPath, cfg };
  }

  installMcpBridgeScript() {
    try {
      const src = path.join(__dirname, "mcp-server.js");
      const dest = path.join(this.userDataDir, "mcp-server.js");
      if (fs.existsSync(src)) {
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

    const pgDataDir = path.join(this.userDataDir, "pgdata");
    const redisDataDir = path.join(this.userDataDir, "redisdata");
    const storageDir = path.join(this.userDataDir, "storage");
    const pgSocketDir = path.join(os.tmpdir(), "wedoc-pg-sock");

    fs.mkdirSync(pgDataDir, { recursive: true });
    fs.mkdirSync(redisDataDir, { recursive: true });
    fs.mkdirSync(storageDir, { recursive: true });
    fs.mkdirSync(pgSocketDir, { recursive: true });

    this.installMcpBridgeScript();

    const pgPort = await findFreePort(this.preferredPgPort);
    const redisPort = await findFreePort(this.preferredRedisPort);
    const httpPort = await findFreePort(this.preferredHttpPort);

    const pgEnv = {
      ...process.env,
      DYLD_LIBRARY_PATH: `${paths.pgLibDir}${process.env.DYLD_LIBRARY_PATH ? `:${process.env.DYLD_LIBRARY_PATH}` : ""}`,
      LC_ALL: "C",
    };

    // 1. Initialize PostgreSQL data directory if first boot
    const pgVersionFile = path.join(pgDataDir, "PG_VERSION");
    if (!fs.existsSync(pgVersionFile)) {
      onProgress({ progress: 24, message: "Initializing local PostgreSQL database..." });
      await runCommandSyncStyle(
        path.join(paths.pgBinDir, "initdb"),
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
    this.pgProc = spawn(
      path.join(paths.pgBinDir, "postgres"),
      [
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
      ],
      {
        env: pgEnv,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    this.pgProc.stdout?.on("data", (d) => this._pushLog("pg", d));
    this.pgProc.stderr?.on("data", (d) => this._pushLog("pg", d));
    this.pgProc.on("exit", (code) => {
      this._pushLog("pg", `exited with code ${code}`);
    });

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
    this.redisProc = spawn(
      paths.redisBin,
      [
        "--bind",
        "127.0.0.1",
        "--port",
        String(redisPort),
        "--dir",
        redisDataDir,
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
        stdio: ["ignore", "pipe", "pipe"],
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

    // Persist runtime info so external MCP tools can discover the running local WeDoc DB/URL
    const nextCfg = {
      ...cfg,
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
      DISABLE_TELEMETRY: "true",
      FILE_UPLOAD_SIZE_LIMIT: "50mb",
      FILE_IMPORT_SIZE_LIMIT: "200mb",
    };

    this.serverProc = spawn(process.execPath, [paths.serverMain], {
      cwd: paths.serverDir,
      env: serverEnv,
      stdio: ["ignore", "pipe", "pipe"],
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

    onProgress({ progress: 100, message: "WeDoc is ready." });
    this.running = true;
    this.httpUrl = httpUrl;
    this.databaseUrl = databaseUrl;

    return {
      url: httpUrl,
      port: httpPort,
      databaseUrl,
      pgPort,
      redisPort,
    };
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
    this.running = false;
    await this._terminateProc(this.serverProc, "SIGTERM", 5000);
    this.serverProc = null;
    await this._terminateProc(this.redisProc, "SIGTERM", 3500);
    this.redisProc = null;
    // SIGINT performs PostgreSQL fast shutdown cleanly
    await this._terminateProc(this.pgProc, "SIGINT", 5000);
    this.pgProc = null;
  }
}

module.exports = { EmbeddedWedocRuntime };
