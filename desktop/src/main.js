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
const { LocalVaultStore } = require("./local-store");

const DEFAULT_LOCAL_URL = "http://localhost:3000";
const CONFIG_FILE = () => path.join(app.getPath("userData"), "wedoc-config.json");
const DEFAULT_VAULT_DIR = () => path.join(app.getPath("documents"), "WeDoc");

let mainWindow = null;
let currentServerUrl = null;
let lastLoadError = null;
let vaultStore = null;

function getVault() {
  if (!vaultStore) {
    vaultStore = new LocalVaultStore(DEFAULT_VAULT_DIR());
  }
  return vaultStore;
}

function readConfig() {
  try {
    const raw = fs.readFileSync(CONFIG_FILE(), "utf8");
    const parsed = JSON.parse(raw);
    return {
      mode: parsed.mode === "server" ? "server" : "local",
      activeServer: parsed.activeServer || null,
      savedServers: Array.isArray(parsed.savedServers) ? parsed.savedServers : [],
      windowBounds: parsed.windowBounds || { width: 1320, height: 860 },
    };
  } catch {
    return {
      mode: "local",
      activeServer: null,
      savedServers: [],
      windowBounds: { width: 1320, height: 860 },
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

function sendMenuAction(action) {
  if (!mainWindow) return;
  mainWindow.webContents.send("wedoc:menu-action", action);
}

function loadLocalWorkspace() {
  if (!mainWindow) return;
  currentServerUrl = null;
  const cfg = readConfig();
  cfg.mode = "local";
  writeConfig(cfg);
  mainWindow.setTitle("WeDoc — Local Workspace");
  mainWindow.loadFile(path.join(__dirname, "local.html"));
}

function loadConnectScreen() {
  if (!mainWindow) return;
  mainWindow.setTitle("Connect Team Server — WeDoc");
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
  const cfg = readConfig();
  cfg.mode = "server";
  cfg.activeServer = normalized;
  writeConfig(cfg);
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
                label: "Local Workspace (Offline)",
                accelerator: "CmdOrCtrl+Shift+L",
                click: () => loadLocalWorkspace(),
              },
              {
                label: "Connect Team Server…",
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
      label: "File",
      submenu: [
        {
          label: "New Page",
          accelerator: "CmdOrCtrl+N",
          click: () => sendMenuAction("new-page"),
        },
        {
          label: "Quick Search…",
          accelerator: "CmdOrCtrl+K",
          click: () => sendMenuAction("open-search"),
        },
        {
          label: "Toggle Knowledge Graph",
          accelerator: "CmdOrCtrl+G",
          click: () => sendMenuAction("toggle-graph"),
        },
        { type: "separator" },
        {
          label: "Export Page as Markdown…",
          accelerator: "CmdOrCtrl+Shift+E",
          click: () => sendMenuAction("export-md"),
        },
        {
          label: "Reveal Local Vault in Finder",
          click: () => shell.openPath(getVault().vaultDir),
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
        { role: "pasteAndMatchStyle" },
        { role: "delete" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        {
          label: "Toggle Knowledge Graph",
          accelerator: "CmdOrCtrl+G",
          click: () => sendMenuAction("toggle-graph"),
        },
        { type: "separator" },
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
      label: "Workspace",
      submenu: [
        {
          label: "Local Workspace (Offline)",
          accelerator: "CmdOrCtrl+Shift+L",
          click: () => loadLocalWorkspace(),
        },
        {
          label: "Connect Team Server…",
          accelerator: "CmdOrCtrl+Shift+S",
          click: () => loadConnectScreen(),
        },
        { type: "separator" },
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
          label: "Copy Page Link",
          accelerator: "CmdOrCtrl+Shift+C",
          click: () => {
            const url = mainWindow?.webContents.getURL();
            if (url && /^https?:\/\//i.test(url)) {
              clipboard.writeText(url);
            }
          },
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
          label: "WeDoc Website",
          click: () => shell.openExternal("https://getwedoc.github.io/"),
        },
        {
          label: "About WeDoc Desktop",
          click: () => {
            dialog.showMessageBox(mainWindow, {
              type: "info",
              title: "WeDoc Desktop",
              message: `WeDoc Desktop v${app.getVersion()}`,
              detail:
                "Offline-first collaborative wiki & visual knowledge graph.\nHybrid Local Workspace + Team Server support.\nOpen Source (AGPL-3.0, based on Docmost).",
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
  const bounds = config.windowBounds || { width: 1320, height: 860 };

  mainWindow = new BrowserWindow({
    width: bounds.width || 1320,
    height: bounds.height || 860,
    x: bounds.x,
    y: bounds.y,
    minWidth: 900,
    minHeight: 620,
    title: "WeDoc",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0b0f19" : "#f8fafc",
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
      if (errorCode === -3) return;
      if (validatedURL && validatedURL.startsWith("file://")) return;
      loadOfflineScreen(validatedURL || currentServerUrl, errorDescription);
    },
  );

  // Default to instant Local Workspace (zero Docker/setup!).
  // Only auto-open a remote server if user explicitly left WeDoc in server mode.
  if (config.mode === "server" && config.activeServer) {
    loadServer(config.activeServer);
  } else {
    loadLocalWorkspace();
  }
}

// --- Server / Mode IPC ---
ipcMain.handle("wedoc:get-config", () => {
  const cfg = readConfig();
  return {
    ...cfg,
    defaultLocalUrl: DEFAULT_LOCAL_URL,
    vaultDir: getVault().vaultDir,
    version: app.getVersion(),
    lastLoadError,
  };
});

ipcMain.handle("wedoc:test-server", async (_event, url) => {
  return checkServerReachable(url);
});

ipcMain.handle("wedoc:connect-server", async (_event, { url, name }) => {
  const check = await checkServerReachable(url);
  if (!check.ok) return check;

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
  config.mode = "server";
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
    loadLocalWorkspace();
  }
  return { ok: true };
});

ipcMain.handle("wedoc:open-server-picker", () => {
  loadConnectScreen();
  return { ok: true };
});

ipcMain.handle("wedoc:open-local-workspace", () => {
  loadLocalWorkspace();
  return { ok: true };
});

ipcMain.handle("wedoc:open-external", (_event, url) => {
  if (/^https?:\/\//i.test(String(url || ""))) {
    shell.openExternal(url);
  }
  return { ok: true };
});

// --- Local Vault IPC ---
ipcMain.handle("wedoc:vault:get-state", () => getVault().getState());
ipcMain.handle("wedoc:vault:create-space", (_e, payload) =>
  getVault().createSpace(payload),
);
ipcMain.handle("wedoc:vault:delete-space", (_e, spaceId) =>
  getVault().deleteSpace(spaceId),
);
ipcMain.handle("wedoc:vault:create-page", (_e, payload) =>
  getVault().createPage(payload),
);
ipcMain.handle("wedoc:vault:update-page", (_e, payload) =>
  getVault().updatePage(payload),
);
ipcMain.handle("wedoc:vault:delete-page", (_e, pageId) =>
  getVault().deletePage(pageId),
);
ipcMain.handle("wedoc:vault:set-last-page", (_e, pageId) =>
  getVault().setLastPage(pageId),
);
ipcMain.handle("wedoc:vault:reveal-folder", async () => {
  await shell.openPath(getVault().vaultDir);
  return { ok: true };
});
ipcMain.handle("wedoc:vault:export-md", async (_e, pageId) => {
  const { filename, markdown } = getVault().exportPageMarkdown(pageId);
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: "Export Page as Markdown",
    defaultPath: path.join(app.getPath("documents"), filename),
    filters: [{ name: "Markdown", extensions: ["md"] }],
  });
  if (canceled || !filePath) return { ok: false, canceled: true };
  fs.writeFileSync(filePath, markdown, "utf8");
  return { ok: true, filePath };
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
    getVault(); // Ensure ~/Documents/WeDoc exists on startup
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
