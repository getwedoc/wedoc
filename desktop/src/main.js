const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  dialog,
  ipcMain,
  nativeImage,
  shell,
} = require("electron");
const fs = require("fs");
const http = require("http");
const https = require("https");
const os = require("os");
const path = require("path");
const { EmbeddedWedocRuntime } = require("./embedded-runtime");

const CONFIG_PATH = path.join(app.getPath("userData"), "config.json");
const DEFAULT_WORKSPACE_DIR = path.join(os.homedir(), "Documents", "WeDoc");
const APP_VERSION = app.getVersion();

let mainWindow = null;
let tray = null;
let isQuitting = false;
let lastTargetUrl = null;

function readInitialWorkspaceDir() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
      if (parsed.workspaceDir) return parsed.workspaceDir;
    }
  } catch {}
  return DEFAULT_WORKSPACE_DIR;
}

const runtime = new EmbeddedWedocRuntime({
  appSupportDir: app.getPath("userData"),
  workspaceDir: readInitialWorkspaceDir(),
  resourcesPath: process.resourcesPath,
  isPackaged: app.isPackaged,
});

function readConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
      // Upgrade legacy v1.x configs that pointed at localhost:3000 Docker to built-in local mode
      const isLegacyLocalDocker =
        !parsed.configVersion &&
        parsed.activeServer &&
        /^http:\/\/(localhost|127\.0\.0\.1):3000\/?$/i.test(parsed.activeServer);
      const mode = isLegacyLocalDocker
        ? "local"
        : parsed.mode === "remote"
          ? "remote"
          : "local";
      const cfg = {
        configVersion: 2,
        mode,
        activeServer: isLegacyLocalDocker ? null : parsed.activeServer || null,
        workspaceDir: parsed.workspaceDir || DEFAULT_WORKSPACE_DIR,
        savedServers: Array.isArray(parsed.savedServers) ? parsed.savedServers : [],
        windowBounds: parsed.windowBounds || null,
      };
      if (isLegacyLocalDocker) {
        writeConfig(cfg);
      }
      return cfg;
    }
  } catch {}
  return {
    configVersion: 2,
    mode: "local",
    activeServer: null,
    workspaceDir: DEFAULT_WORKSPACE_DIR,
    savedServers: [],
    windowBounds: null,
  };
}

function writeConfig(next) {
  try {
    fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2));
  } catch {}
}

function normalizeUrl(raw) {
  let trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = `http://${trimmed}`;
  }
  try {
    const u = new URL(trimmed);
    return u.origin + u.pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

function testServerReachable(urlStr, timeoutMs = 6000) {
  return new Promise((resolve) => {
    const clean = normalizeUrl(urlStr);
    if (!clean) {
      resolve({ ok: false, error: "Enter a valid http:// or https:// URL." });
      return;
    }
    const target = `${clean}/api/health`;
    const lib = target.startsWith("https://") ? https : http;
    const req = lib.get(target, { timeout: timeoutMs }, (res) => {
      res.resume();
      if (res.statusCode && res.statusCode >= 200 && res.statusCode < 500) {
        resolve({ ok: true, url: clean });
      } else {
        resolve({ ok: false, error: `Server returned HTTP ${res.statusCode}` });
      }
    });
    req.on("timeout", () => {
      req.destroy();
      resolve({ ok: false, error: "Connection timed out." });
    });
    req.on("error", (err) => {
      resolve({ ok: false, error: err.message || "Could not reach server." });
    });
  });
}

function sendBootStatus(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("wedoc:boot-status", payload);
  }
}

function dispatchInPageEvent(eventName) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.show();
  mainWindow.focus();
  mainWindow.webContents
    .executeJavaScript(`window.dispatchEvent(new Event(${JSON.stringify(eventName)}));`)
    .catch(() => {});
}

async function openBuiltInLocalWorkspace() {
  const cfg = readConfig();
  cfg.mode = "local";
  writeConfig(cfg);

  if (!mainWindow || mainWindow.isDestroyed()) return;

  if (runtime.running && runtime.httpUrl) {
    lastTargetUrl = runtime.httpUrl;
    if (runtime.authToken) {
      await mainWindow.webContents.session.cookies
        .set({
          url: runtime.httpUrl,
          name: "authToken",
          value: runtime.authToken,
          path: "/",
          httpOnly: true,
          sameSite: "lax",
        })
        .catch(() => {});
    }
    await mainWindow.loadURL(`${runtime.httpUrl}/home`);
    return;
  }

  await mainWindow.loadFile(path.join(__dirname, "boot.html"));
  sendBootStatus({ progress: 10, message: "Starting built-in WeDoc workspace..." });

  try {
    const info = await runtime.start((status) => sendBootStatus(status));
    lastTargetUrl = info.url;
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (info.authToken) {
        await mainWindow.webContents.session.cookies
          .set({
            url: info.url,
            name: "authToken",
            value: info.authToken,
            path: "/",
            httpOnly: true,
            sameSite: "lax",
          })
          .catch(() => {});
      }
      await mainWindow.loadURL(info.authToken ? `${info.url}/home` : info.url);
    }
  } catch (err) {
    sendBootStatus({
      progress: 100,
      message: "Local WeDoc failed to start.",
      error: err?.message || String(err),
    });
  }
}

async function openRemoteServer(url) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  lastTargetUrl = url;
  try {
    await mainWindow.loadURL(url);
  } catch (err) {
    const qs = new URLSearchParams({
      url,
      reason: err?.message || "Could not load remote WeDoc server.",
    });
    await mainWindow.loadFile(path.join(__dirname, "offline.html"), {
      search: qs.toString(),
    });
  }
}

async function chooseWorkspaceFolderFlow() {
  if (!mainWindow || mainWindow.isDestroyed()) return { ok: false };
  const cfg = readConfig();
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Choose Local WeDoc Workspace Folder",
    defaultPath: cfg.workspaceDir || DEFAULT_WORKSPACE_DIR,
    properties: ["openDirectory", "createDirectory"],
    buttonLabel: "Use This Folder",
  });
  if (result.canceled || !result.filePaths?.[0]) {
    return { ok: false, canceled: true };
  }
  const chosenDir = result.filePaths[0];
  if (chosenDir === cfg.workspaceDir) {
    return { ok: true, workspaceDir: chosenDir };
  }

  const prevDataDir = path.join(cfg.workspaceDir || DEFAULT_WORKSPACE_DIR, ".wedoc-data");
  const nextDataDir = path.join(chosenDir, ".wedoc-data");

  let shouldCopyExisting = false;
  if (fs.existsSync(path.join(prevDataDir, "pgdata")) && !fs.existsSync(path.join(nextDataDir, "pgdata"))) {
    const choice = await dialog.showMessageBox(mainWindow, {
      type: "question",
      buttons: ["Copy Current Workspace Here", "Start Fresh Workspace", "Cancel"],
      defaultId: 0,
      cancelId: 2,
      title: "Switch Local Workspace Folder",
      message: `Switch local WeDoc storage to:\n${chosenDir}`,
      detail: "Choose whether to copy your existing local pages into this folder or open it as a fresh workspace.",
    });
    if (choice.response === 2) return { ok: false, canceled: true };
    shouldCopyExisting = choice.response === 0;
  }

  await mainWindow.loadFile(path.join(__dirname, "boot.html"));
  sendBootStatus({ progress: 15, message: "Stopping current workspace cleanly..." });
  await runtime.stop().catch(() => {});

  if (shouldCopyExisting && fs.existsSync(prevDataDir)) {
    sendBootStatus({ progress: 35, message: "Copying workspace files to chosen folder..." });
    fs.mkdirSync(chosenDir, { recursive: true });
    fs.cpSync(prevDataDir, nextDataDir, { recursive: true });
  }

  cfg.workspaceDir = chosenDir;
  cfg.mode = "local";
  writeConfig(cfg);
  runtime.setWorkspaceDir(chosenDir);

  await openBuiltInLocalWorkspace();
  return { ok: true, workspaceDir: chosenDir };
}

async function openServerPicker() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  await mainWindow.loadFile(path.join(__dirname, "connect.html"));
}

function createWindow() {
  const cfg = readConfig();
  const bounds = cfg.windowBounds || { width: 1360, height: 860 };

  mainWindow = new BrowserWindow({
    width: bounds.width || 1360,
    height: bounds.height || 860,
    x: bounds.x,
    y: bounds.y,
    minWidth: 960,
    minHeight: 640,
    title: "WeDoc",
    backgroundColor: "#000000",
    titleBarStyle: "default",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.on("close", (event) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const current = readConfig();
    current.windowBounds = mainWindow.getBounds();
    writeConfig(current);

    if (process.platform === "darwin" && !isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    if (validatedURL && validatedURL.startsWith("http")) {
      const qs = new URLSearchParams({
        url: validatedURL,
        reason: errorDescription || "Server unreachable",
      });
      mainWindow.loadFile(path.join(__dirname, "offline.html"), {
        search: qs.toString(),
      });
    }
  });

  if (cfg.mode === "remote" && cfg.activeServer) {
    openRemoteServer(cfg.activeServer);
  } else {
    openBuiltInLocalWorkspace();
  }
}

function buildAppMenu() {
  const isMac = process.platform === "darwin";
  const template = [
    ...(isMac
      ? [
          {
            label: "WeDoc",
            submenu: [
              { role: "about" },
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          },
        ]
      : []),
    {
      label: "Workspace",
      submenu: [
        {
          label: "Built-In Local WeDoc",
          accelerator: "CmdOrCtrl+Shift+L",
          click: () => openBuiltInLocalWorkspace(),
        },
        {
          label: "Choose Local Storage Folder...",
          click: () => chooseWorkspaceFolderFlow(),
        },
        {
          label: "Reveal Storage Folder in Finder",
          click: () => {
            const cfg = readConfig();
            const dir = cfg.workspaceDir || DEFAULT_WORKSPACE_DIR;
            fs.mkdirSync(dir, { recursive: true });
            shell.openPath(dir);
          },
        },
        {
          label: "Switch / Connect Server...",
          accelerator: "CmdOrCtrl+Shift+S",
          click: () => openServerPicker(),
        },
        { type: "separator" },
        {
          label: "Knowledge Graph",
          accelerator: "CmdOrCtrl+Shift+G",
          click: () => dispatchInPageEvent("wedoc:open-graph"),
        },
        {
          label: "Wi-Fi Share",
          accelerator: "CmdOrCtrl+Shift+W",
          click: () => dispatchInPageEvent("wedoc:open-lan-share"),
        },
        {
          label: "AI & MCP Assistant",
          accelerator: "CmdOrCtrl+Shift+A",
          click: () => dispatchInPageEvent("wedoc:open-ai-drawer"),
        },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        ...(isMac ? [{ type: "separator" }, { role: "front" }] : [{ role: "close" }]),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createTray() {
  try {
    const iconPath = path.join(__dirname, "..", "assets", "icon.png");
    let img = nativeImage.createFromPath(iconPath);
    if (!img.isEmpty()) {
      img = img.resize({ width: 18, height: 18 });
    }
    tray = new Tray(img);
    tray.setToolTip("WeDoc");
    const menu = Menu.buildFromTemplate([
      {
        label: "Open WeDoc",
        click: () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.show();
            mainWindow.focus();
          }
        },
      },
      { type: "separator" },
      {
        label: "Built-In Local WeDoc",
        click: () => openBuiltInLocalWorkspace(),
      },
      {
        label: "Choose Local Storage Folder...",
        click: () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.show();
            mainWindow.focus();
          }
          chooseWorkspaceFolderFlow();
        },
      },
      {
        label: "Reveal Storage Folder in Finder",
        click: () => {
          const cfg = readConfig();
          const dir = cfg.workspaceDir || DEFAULT_WORKSPACE_DIR;
          fs.mkdirSync(dir, { recursive: true });
          shell.openPath(dir);
        },
      },
      {
        label: "Knowledge Graph",
        click: () => dispatchInPageEvent("wedoc:open-graph"),
      },
      {
        label: "Wi-Fi Share",
        click: () => dispatchInPageEvent("wedoc:open-lan-share"),
      },
      {
        label: "AI & MCP Assistant",
        click: () => dispatchInPageEvent("wedoc:open-ai-drawer"),
      },
      {
        label: "Switch / Connect Server...",
        click: () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.show();
            mainWindow.focus();
          }
          openServerPicker();
        },
      },
      { type: "separator" },
      {
        label: "Quit WeDoc",
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(menu);
  } catch {}
}

// IPC Handlers
ipcMain.handle("wedoc:get-config", () => {
  const cfg = readConfig();
  return {
    version: APP_VERSION,
    mode: cfg.mode,
    activeServer: cfg.activeServer,
    workspaceDir: cfg.workspaceDir || DEFAULT_WORKSPACE_DIR,
    savedServers: cfg.savedServers,
    localUrl: runtime.httpUrl,
  };
});

ipcMain.handle("wedoc:choose-workspace-folder", async () => {
  return await chooseWorkspaceFolderFlow();
});

ipcMain.handle("wedoc:reveal-workspace-folder", () => {
  const cfg = readConfig();
  const dir = cfg.workspaceDir || DEFAULT_WORKSPACE_DIR;
  fs.mkdirSync(dir, { recursive: true });
  shell.openPath(dir);
  return { ok: true, workspaceDir: dir };
});

ipcMain.handle("wedoc:open-local", async () => {
  await openBuiltInLocalWorkspace();
  return { ok: true };
});

ipcMain.handle("wedoc:switch-server", async () => {
  await openServerPicker();
  return { ok: true };
});

ipcMain.handle("wedoc:connect-server", async (_event, { url, name }) => {
  const check = await testServerReachable(url);
  if (!check.ok) return check;

  const cfg = readConfig();
  cfg.mode = "remote";
  cfg.activeServer = check.url;
  const label = String(name || "").trim() || new URL(check.url).host;
  const filtered = cfg.savedServers.filter((s) => s.url !== check.url);
  cfg.savedServers = [{ url: check.url, name: label }, ...filtered].slice(0, 10);
  writeConfig(cfg);

  await openRemoteServer(check.url);
  return { ok: true, url: check.url };
});

ipcMain.handle("wedoc:remove-server", (_event, url) => {
  const cfg = readConfig();
  cfg.savedServers = cfg.savedServers.filter((s) => s.url !== url);
  if (cfg.activeServer === url) {
    cfg.activeServer = null;
  }
  writeConfig(cfg);
  return { ok: true, savedServers: cfg.savedServers };
});

ipcMain.handle("wedoc:retry-connection", async () => {
  const cfg = readConfig();
  if (cfg.mode === "remote" && (lastTargetUrl || cfg.activeServer)) {
    await openRemoteServer(lastTargetUrl || cfg.activeServer);
  } else {
    await openBuiltInLocalWorkspace();
  }
  return { ok: true };
});

// Single instance lock
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    buildAppMenu();
    createTray();
    createWindow();

    app.on("activate", () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        mainWindow.focus();
      } else {
        createWindow();
      }
    });
  });

  app.on("before-quit", async (event) => {
    if (isQuitting && !runtime.running && !runtime.pgProc && !runtime.redisProc && !runtime.serverProc) {
      return;
    }
    event.preventDefault();
    isQuitting = true;
    await runtime.stop().catch(() => {});
    app.exit(0);
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
}
