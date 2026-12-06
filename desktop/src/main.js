const {
  app,
  BrowserWindow,
  Menu,
  ipcMain,
  shell,
  clipboard,
  dialog,
  nativeTheme,
} = require("electron");
const fs = require("fs");
const path = require("path");

const DEFAULT_LOCAL_URL = "http://localhost:3000";
const CONFIG_FILE = () => path.join(app.getPath("userData"), "wedoc-config.json");

let mainWindow = null;
let currentServerUrl = null;
let lastLoadError = null;

function readConfig() {
  try {
    const raw = fs.readFileSync(CONFIG_FILE(), "utf8");
    const parsed = JSON.parse(raw);
    return {
      activeServer: parsed.activeServer || null,
      savedServers: Array.isArray(parsed.savedServers) ? parsed.savedServers : [],
      windowBounds: parsed.windowBounds || { width: 1280, height: 840 },
    };
  } catch {
    return {
      activeServer: null,
      savedServers: [],
      windowBounds: { width: 1280, height: 840 },
    };
  }
}

function writeConfig(config) {
  try {
    fs.mkdirSync(path.dirname(CONFIG_FILE()), { recursive: true });
    fs.writeFileSync(CONFIG_FILE(), JSON.stringify(config, null, 2), "utf8");
  } catch (err) {
    console.error("Failed to write WeDoc config:", err);
  }
}

function normalizeServerUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) {
    throw new Error("Please enter a server URL.");
  }
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : trimmed.startsWith("localhost") || trimmed.startsWith("127.0.0.1")
      ? `http://${trimmed}`
      : `https://${trimmed}`;

  const parsed = new URL(withScheme);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http:// and https:// URLs are supported.");
  }
  return parsed.origin;
}

async function checkServerReachable(rawUrl) {
  let normalized;
  try {
    normalized = normalizeServerUrl(rawUrl);
  } catch (err) {
    return { ok: false, error: err.message };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(normalized, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.status >= 500) {
      return {
        ok: false,
        url: normalized,
        error: `Server responded with HTTP ${res.status}.`,
      };
    }
    return { ok: true, url: normalized, status: res.status };
  } catch (err) {
    clearTimeout(timer);
    const reason =
      err.name === "AbortError"
        ? "Connection timed out after 6 seconds."
        : "Could not reach server. Make sure it is running and accessible.";
    return { ok: false, url: normalized, error: reason };
  }
}

function isSameServerOrigin(targetUrl) {
  if (!currentServerUrl) return false;
  try {
    return new URL(targetUrl).origin === new URL(currentServerUrl).origin;
  } catch {
    return false;
  }
}

function loadConnectScreen() {
  if (!mainWindow) return;
  mainWindow.loadFile(path.join(__dirname, "connect.html"));
}

function loadOfflineScreen(url, reason) {
  if (!mainWindow) return;
  lastLoadError = { url, reason };
  const query = new URLSearchParams({
    url: url || currentServerUrl || "",
    reason: reason || "Unable to connect to the WeDoc server.",
  });
  mainWindow.loadFile(path.join(__dirname, "offline.html"), {
    search: query.toString(),
  });
}

function loadServer(url) {
  if (!mainWindow) return;
  const normalized = normalizeServerUrl(url);
  currentServerUrl = normalized;
  mainWindow.loadURL(normalized);
}

function buildMenu() {
  const isMac = process.platform === "darwin";

  const template = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about", label: "About WeDoc" },
              { type: "separator" },
              {
                label: "Switch Workspace Server…",
                accelerator: "CmdOrCtrl+Shift+S",
                click: () => loadConnectScreen(),
              },
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide", label: "Hide WeDoc" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit", label: "Quit WeDoc" },
            ],
          },
        ]
      : []),
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "pasteAndMatchStyle" },
        { role: "delete" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
        { type: "separator" },
        { role: "toggleDevTools" },
      ],
    },
    {
      label: "Navigate",
      submenu: [
        {
          label: "Back",
          accelerator: "CmdOrCtrl+[",
          click: () => {
            if (mainWindow?.webContents.navigationHistory.canGoBack()) {
              mainWindow.webContents.navigationHistory.goBack();
            }
          },
        },
        {
          label: "Forward",
          accelerator: "CmdOrCtrl+]",
          click: () => {
            if (mainWindow?.webContents.navigationHistory.canGoForward()) {
              mainWindow.webContents.navigationHistory.goForward();
            }
          },
        },
        {
          label: "Workspace Home",
          accelerator: "CmdOrCtrl+Shift+H",
          click: () => {
            if (currentServerUrl) {
              loadServer(currentServerUrl);
            } else {
              loadConnectScreen();
            }
          },
        },
        { type: "separator" },
        {
          label: "Copy Page Link",
          accelerator: "CmdOrCtrl+Shift+C",
          click: () => {
            const url = mainWindow?.webContents.getURL();
            if (url && /^https?:\/\//i.test(url)) {
              clipboard.writeText(url);
            }
          },
        },
        {
          label: "Open Current Page in Browser",
          click: () => {
            const url = mainWindow?.webContents.getURL();
            if (url && /^https?:\/\//i.test(url)) {
              shell.openExternal(url);
            }
          },
        },
        { type: "separator" },
        {
          label: "Switch Workspace Server…",
          accelerator: "CmdOrCtrl+Shift+S",
          click: () => loadConnectScreen(),
        },
      ],
    },
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        ...(isMac
          ? [{ type: "separator" }, { role: "front" }]
          : [{ role: "close" }]),
      ],
    },
    {
      role: "help",
      submenu: [
        {
          label: "About WeDoc Desktop",
          click: () => {
            dialog.showMessageBox(mainWindow, {
              type: "info",
              title: "WeDoc Desktop",
              message: `WeDoc Desktop v${app.getVersion()}`,
              detail:
                "Collaborative documentation and knowledge base.\nBuilt on Docmost (AGPL-3.0).",
            });
          },
        },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  const config = readConfig();
  const bounds = config.windowBounds || { width: 1280, height: 840 };

  mainWindow = new BrowserWindow({
    width: bounds.width || 1280,
    height: bounds.height || 840,
    x: bounds.x,
    y: bounds.y,
    minWidth: 860,
    minHeight: 600,
    title: "WeDoc",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#1a1b1e" : "#f6f7f9",
    titleBarStyle: process.platform === "darwin" ? "default" : "default",
    icon: path.join(__dirname, "..", "assets", "icon.png"),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
  });

  mainWindow.on("close", () => {
    if (!mainWindow) return;
    const nextConfig = readConfig();
    nextConfig.windowBounds = mainWindow.getBounds();
    writeConfig(nextConfig);
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  mainWindow.webContents.on("page-title-updated", (event, title) => {
    if (!title || title === "WeDoc") return;
    event.preventDefault();
    mainWindow.setTitle(title.includes("WeDoc") ? title : `${title} — WeDoc`);
  });

  // Open external links in default browser; keep internal WeDoc links in-app
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSameServerOrigin(url)) {
      mainWindow.loadURL(url);
      return { action: "deny" };
    }
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith("file://")) return;
    if (isSameServerOrigin(url)) return;
    if (/^https?:\/\//i.test(url)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  mainWindow.webContents.on(
    "did-fail-load",
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame) return;
      if (errorCode === -3) return; // Aborted navigation
      if (validatedURL && validatedURL.startsWith("file://")) return;
      loadOfflineScreen(validatedURL || currentServerUrl, errorDescription);
    },
  );

  // If user has a previously configured server, open it directly; otherwise show setup screen
  if (config.activeServer) {
    loadServer(config.activeServer);
  } else {
    loadConnectScreen();
  }
}

// IPC Handlers
ipcMain.handle("wedoc:get-config", () => {
  const cfg = readConfig();
  return {
    ...cfg,
    defaultLocalUrl: DEFAULT_LOCAL_URL,
    version: app.getVersion(),
    lastLoadError,
  };
});

ipcMain.handle("wedoc:test-server", async (_event, url) => {
  return checkServerReachable(url);
});

ipcMain.handle("wedoc:connect-server", async (_event, { url, name }) => {
  const check = await checkServerReachable(url);
  if (!check.ok) {
    return check;
  }

  const normalized = check.url;
  const label =
    String(name || "").trim() || new URL(normalized).host || normalized;
  const config = readConfig();
  const filtered = config.savedServers.filter((s) => s.url !== normalized);
  filtered.unshift({
    name: label,
    url: normalized,
    lastUsed: new Date().toISOString(),
  });
  config.activeServer = normalized;
  config.savedServers = filtered.slice(0, 10);
  writeConfig(config);

  loadServer(normalized);
  return { ok: true, url: normalized };
});

ipcMain.handle("wedoc:remove-server", (_event, url) => {
  const config = readConfig();
  config.savedServers = config.savedServers.filter((s) => s.url !== url);
  if (config.activeServer === url) {
    config.activeServer = null;
  }
  writeConfig(config);
  return config;
});

ipcMain.handle("wedoc:retry-connection", () => {
  const config = readConfig();
  const target = currentServerUrl || config.activeServer;
  if (target) {
    loadServer(target);
  } else {
    loadConnectScreen();
  }
  return { ok: true };
});

ipcMain.handle("wedoc:open-server-picker", () => {
  loadConnectScreen();
  return { ok: true };
});

ipcMain.handle("wedoc:open-external", (_event, url) => {
  if (/^https?:\/\//i.test(String(url || ""))) {
    shell.openExternal(url);
  }
  return { ok: true };
});

// Single-instance lock
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    app.setName("WeDoc");
    buildMenu();
    createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
}
