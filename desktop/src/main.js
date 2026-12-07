const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  globalShortcut,
  ipcMain,
  shell,
  clipboard,
  dialog,
  nativeTheme,
  nativeImage,
} = require("electron");
const fs = require("fs");
const path = require("path");
const QRCode = require("qrcode");
const { LocalVaultStore, htmlToMarkdown } = require("./local-store");
const { LanCollabServer } = require("./lan-collab");
const { DEFAULT_AI_CONFIG, listOllamaModels, runWorkspaceAi } = require("./ai-service");

const DEFAULT_LOCAL_URL = "http://localhost:3000";
const CONFIG_FILE = () => path.join(app.getPath("userData"), "wedoc-config.json");
const DEFAULT_VAULT_DIR = () => path.join(app.getPath("documents"), "WeDoc");

let mainWindow = null;
let quickCaptureWindow = null;
let tray = null;
let currentServerUrl = null;
let lastLoadError = null;
let vaultStore = null;
let lanServer = null;

function getVault() {
  if (!vaultStore) {
    vaultStore = new LocalVaultStore(DEFAULT_VAULT_DIR());
  }
  return vaultStore;
}

function getLanServer() {
  if (!lanServer) {
    lanServer = new LanCollabServer(getVault(), {
      onStatusChange: async (status) => {
        const enriched = await enrichLanStatus(status);
        mainWindow?.webContents.send("wedoc:lan-status", enriched);
      },
      onRemoteEdit: ({ pageId, peerName, state }) => {
        mainWindow?.webContents.send("wedoc:vault-updated", {
          reason: "lan-edit",
          pageId,
          peerName,
          state,
        });
      },
    });
  }
  return lanServer;
}

async function enrichLanStatus(status) {
  let qrDataUrl = null;
  if (status.running && status.joinUrl) {
    try {
      qrDataUrl = await QRCode.toDataURL(status.joinUrl, {
        width: 220,
        margin: 1,
        color: { dark: "#0f172a", light: "#ffffff" },
      });
    } catch {}
  }
  return { ...status, qrDataUrl };
}

function installMcpBridgeFiles() {
  const vault = getVault();
  const mcpDir = path.join(vault.metaDir, "mcp");
  fs.mkdirSync(mcpDir, { recursive: true });
  const mcpDest = path.join(mcpDir, "mcp-server.js");
  const storeDest = path.join(mcpDir, "local-store.js");
  fs.copyFileSync(path.join(__dirname, "mcp-server.js"), mcpDest);
  fs.copyFileSync(path.join(__dirname, "local-store.js"), storeDest);
  try {
    fs.chmodSync(mcpDest, 0o755);
  } catch {}
  return { mcpPath: mcpDest, vaultDir: vault.vaultDir };
}

function readConfig() {
  try {
    const raw = fs.readFileSync(CONFIG_FILE(), "utf8");
    const parsed = JSON.parse(raw);
    return {
      mode: parsed.mode === "server" ? "server" : "local",
      activeServer: parsed.activeServer || null,
      savedServers: Array.isArray(parsed.savedServers) ? parsed.savedServers : [],
      windowBounds: parsed.windowBounds || { width: 1360, height: 880 },
      aiConfig: { ...DEFAULT_AI_CONFIG, ...(parsed.aiConfig || {}) },
    };
  } catch {
    return {
      mode: "local",
      activeServer: null,
      savedServers: [],
      windowBounds: { width: 1360, height: 880 },
      aiConfig: { ...DEFAULT_AI_CONFIG },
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
  if (!trimmed) throw new Error("Please enter a server URL.");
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
      return { ok: false, url: normalized, error: `Server responded with HTTP ${res.status}.` };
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

function openQuickCaptureWindow() {
  if (quickCaptureWindow && !quickCaptureWindow.isDestroyed()) {
    quickCaptureWindow.show();
    quickCaptureWindow.focus();
    return;
  }

  quickCaptureWindow = new BrowserWindow({
    width: 480,
    height: 240,
    frame: false,
    transparent: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: "#0f1422",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  quickCaptureWindow.loadFile(path.join(__dirname, "quick-capture.html"));
  quickCaptureWindow.on("blur", () => {
    if (quickCaptureWindow && !quickCaptureWindow.isDestroyed()) {
      quickCaptureWindow.hide();
    }
  });
}

function setupTray() {
  try {
    const iconPath = path.join(__dirname, "..", "assets", "icon.png");
    const img = nativeImage.createFromPath(iconPath).resize({ width: 18, height: 18 });
    tray = new Tray(img);
    tray.setToolTip("WeDoc — Quick Capture (⌘⇧Space)");

    const contextMenu = Menu.buildFromTemplate([
      {
        label: "⚡ Quick Capture (⌘⇧Space)",
        click: () => openQuickCaptureWindow(),
      },
      {
        label: "📅 Open Today's Daily Note",
        click: () => {
          if (!mainWindow) createWindow();
          mainWindow.show();
          sendMenuAction("daily-note");
        },
      },
      { type: "separator" },
      {
        label: "Open WeDoc",
        click: () => {
          if (!mainWindow) createWindow();
          mainWindow.show();
          mainWindow.focus();
        },
      },
      {
        label: "📡 LAN Wi-Fi Share…",
        click: () => {
          if (!mainWindow) createWindow();
          mainWindow.show();
          sendMenuAction("open-lan");
        },
      },
      { type: "separator" },
      { role: "quit", label: "Quit WeDoc" },
    ]);

    tray.setContextMenu(contextMenu);
    tray.on("click", () => openQuickCaptureWindow());
  } catch (err) {
    console.error("Tray initialization skipped:", err);
  }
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
        { label: "New Page", accelerator: "CmdOrCtrl+N", click: () => sendMenuAction("new-page") },
        { label: "New from Template…", accelerator: "CmdOrCtrl+Shift+T", click: () => sendMenuAction("open-templates") },
        { label: "Today's Daily Note", accelerator: "CmdOrCtrl+D", click: () => sendMenuAction("daily-note") },
        { label: "Quick Capture…", accelerator: "CmdOrCtrl+Shift+Space", click: () => openQuickCaptureWindow() },
        { type: "separator" },
        { label: "Quick Search…", accelerator: "CmdOrCtrl+K", click: () => sendMenuAction("open-search") },
        { type: "separator" },
        { label: "Export Styled PDF…", accelerator: "CmdOrCtrl+Shift+P", click: () => sendMenuAction("export-pdf") },
        { label: "Export Standalone HTML…", click: () => sendMenuAction("export-html") },
        { label: "Export Markdown (.md)…", accelerator: "CmdOrCtrl+Shift+E", click: () => sendMenuAction("export-md") },
        { label: "Export Space Folder…", click: () => sendMenuAction("export-space") },
        { type: "separator" },
        { label: "Reveal Local Vault in Finder", click: () => shell.openPath(getVault().vaultDir) },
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
        { label: "Toggle Knowledge Graph", accelerator: "CmdOrCtrl+G", click: () => sendMenuAction("toggle-graph") },
        { label: "Toggle Side-by-Side Split View", accelerator: "CmdOrCtrl+\\", click: () => sendMenuAction("toggle-split") },
        { label: "Toggle Zen Focus Mode", accelerator: "CmdOrCtrl+Shift+F", click: () => sendMenuAction("toggle-zen") },
        { label: "Toggle AI Assistant & MCP", accelerator: "CmdOrCtrl+J", click: () => sendMenuAction("toggle-ai") },
        { label: "LAN Wi-Fi Collaboration…", click: () => sendMenuAction("open-lan") },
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
        { label: "Local Workspace (Offline)", accelerator: "CmdOrCtrl+Shift+L", click: () => loadLocalWorkspace() },
        { label: "Connect Team Server…", accelerator: "CmdOrCtrl+Shift+S", click: () => loadConnectScreen() },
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
            if (url && /^https?:\/\//i.test(url)) clipboard.writeText(url);
          },
        },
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
    {
      role: "help",
      submenu: [
        { label: "WeDoc Website", click: () => shell.openExternal("https://getwedoc.github.io/") },
        {
          label: "About WeDoc Desktop",
          click: () => {
            dialog.showMessageBox(mainWindow, {
              type: "info",
              title: "WeDoc Desktop",
              message: `WeDoc Desktop v${app.getVersion()}`,
              detail:
                "Offline-first wiki, visual knowledge graph, private AI + MCP server, and local LAN Wi-Fi live collaboration.\nOpen Source (AGPL-3.0, based on Docmost).",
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
  const bounds = config.windowBounds || { width: 1360, height: 880 };

  mainWindow = new BrowserWindow({
    width: bounds.width || 1360,
    height: bounds.height || 880,
    x: bounds.x,
    y: bounds.y,
    minWidth: 920,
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

  mainWindow.once("ready-to-show", () => mainWindow.show());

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
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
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
      if (!isMainFrame || errorCode === -3) return;
      if (validatedURL && validatedURL.startsWith("file://")) return;
      loadOfflineScreen(validatedURL || currentServerUrl, errorDescription);
    },
  );

  if (config.mode === "server" && config.activeServer) {
    loadServer(config.activeServer);
  } else {
    loadLocalWorkspace();
  }
}

// --- Server & Mode IPC ---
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

ipcMain.handle("wedoc:test-server", async (_e, url) => checkServerReachable(url));

ipcMain.handle("wedoc:connect-server", async (_e, { url, name }) => {
  const check = await checkServerReachable(url);
  if (!check.ok) return check;
  const normalized = check.url;
  const label = String(name || "").trim() || new URL(normalized).host || normalized;
  const config = readConfig();
  const filtered = config.savedServers.filter((s) => s.url !== normalized);
  filtered.unshift({ name: label, url: normalized, lastUsed: new Date().toISOString() });
  config.mode = "server";
  config.activeServer = normalized;
  config.savedServers = filtered.slice(0, 10);
  writeConfig(config);
  loadServer(normalized);
  return { ok: true, url: normalized };
});

ipcMain.handle("wedoc:remove-server", (_e, url) => {
  const config = readConfig();
  config.savedServers = config.savedServers.filter((s) => s.url !== url);
  if (config.activeServer === url) config.activeServer = null;
  writeConfig(config);
  return config;
});

ipcMain.handle("wedoc:retry-connection", () => {
  const config = readConfig();
  const target = currentServerUrl || config.activeServer;
  if (target) loadServer(target);
  else loadLocalWorkspace();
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

ipcMain.handle("wedoc:open-external", (_e, url) => {
  if (/^https?:\/\//i.test(String(url || ""))) shell.openExternal(url);
  return { ok: true };
});

// --- Local Vault IPC ---
ipcMain.handle("wedoc:vault:get-state", () => getVault().getState());
ipcMain.handle("wedoc:vault:create-space", (_e, payload) => getVault().createSpace(payload));
ipcMain.handle("wedoc:vault:delete-space", (_e, spaceId) => getVault().deleteSpace(spaceId));
ipcMain.handle("wedoc:vault:create-page", (_e, payload) => {
  const res = getVault().createPage(payload);
  getLanServer().broadcastHostUpdate(res.state, res.page.id);
  return res;
});
ipcMain.handle("wedoc:vault:update-page", (_e, payload) => {
  const res = getVault().updatePage(payload);
  getLanServer().broadcastHostUpdate(res.state, res.page.id);
  return res;
});
ipcMain.handle("wedoc:vault:delete-page", (_e, pageId) => {
  const state = getVault().deletePage(pageId);
  getLanServer().broadcastHostUpdate(state, null);
  return state;
});
ipcMain.handle("wedoc:vault:set-last-page", (_e, pageId) => getVault().setLastPage(pageId));
ipcMain.handle("wedoc:vault:link-mention", (_e, payload) => {
  const state = getVault().linkUnlinkedMention(payload);
  getLanServer().broadcastHostUpdate(state, payload.sourcePageId);
  return state;
});
ipcMain.handle("wedoc:vault:daily-note", () => getVault().getOrCreateDailyNote());
ipcMain.handle("wedoc:vault:save-media", (_e, payload) => getVault().saveMediaAsset(payload));
ipcMain.handle("wedoc:vault:reveal-folder", async () => {
  await shell.openPath(getVault().vaultDir);
  return { ok: true };
});

// Exports: Markdown, Standalone HTML, Styled PDF, Space Folder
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

ipcMain.handle("wedoc:vault:export-html", async (_e, pageId) => {
  const { filename, html } = getVault().exportPageHtml(pageId);
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: "Export Standalone Shareable HTML",
    defaultPath: path.join(app.getPath("documents"), filename),
    filters: [{ name: "HTML Document", extensions: ["html"] }],
  });
  if (canceled || !filePath) return { ok: false, canceled: true };
  fs.writeFileSync(filePath, html, "utf8");
  return { ok: true, filePath };
});

ipcMain.handle("wedoc:vault:export-pdf", async (_e, pageId) => {
  const { filename, html } = getVault().exportPageHtml(pageId);
  const pdfName = filename.replace(/\.html$/i, ".pdf");
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: "Export Styled PDF",
    defaultPath: path.join(app.getPath("documents"), pdfName),
    filters: [{ name: "PDF Document", extensions: ["pdf"] }],
  });
  if (canceled || !filePath) return { ok: false, canceled: true };

  const pdfWin = new BrowserWindow({ show: false, width: 900, height: 1100 });
  try {
    await pdfWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    const pdfBuffer = await pdfWin.webContents.printToPDF({
      printBackground: true,
      pageSize: "A4",
    });
    fs.writeFileSync(filePath, pdfBuffer);
    return { ok: true, filePath };
  } finally {
    pdfWin.destroy();
  }
});

ipcMain.handle("wedoc:vault:export-space", async (_e, spaceId) => {
  const state = getVault().getState();
  const space = state.spaces.find((s) => s.id === spaceId) || state.spaces[0];
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: `Choose Folder to Export "${space.name}"`,
    properties: ["openDirectory", "createDirectory"],
  });
  if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };

  const targetDir = path.join(filePaths[0], `${space.name.replace(/[^a-z0-9]+/gi, "-")}-export`);
  fs.mkdirSync(targetDir, { recursive: true });
  const pages = state.pages.filter((p) => p.spaceId === space.id);
  for (const p of pages) {
    const safe = p.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "page";
    fs.writeFileSync(path.join(targetDir, `${safe}.md`), htmlToMarkdown(p.title, p.content), "utf8");
  }
  shell.openPath(targetDir);
  return { ok: true, count: pages.length, targetDir };
});

// --- Quick Capture IPC ---
ipcMain.handle("wedoc:quick-capture:submit", (_e, payload) => {
  const res = getVault().appendQuickCapture(payload);
  getLanServer().broadcastHostUpdate(res.state, res.page.id);
  mainWindow?.webContents.send("wedoc:vault-updated", {
    reason: "quick-capture",
    pageId: res.page.id,
    state: res.state,
  });
  if (quickCaptureWindow && !quickCaptureWindow.isDestroyed()) {
    quickCaptureWindow.hide();
  }
  return { ok: true, pageId: res.page.id };
});

ipcMain.handle("wedoc:quick-capture:close", () => {
  if (quickCaptureWindow && !quickCaptureWindow.isDestroyed()) {
    quickCaptureWindow.hide();
  }
  return { ok: true };
});

// --- LAN Wi-Fi Collaboration IPC ---
ipcMain.handle("wedoc:lan:status", async () => enrichLanStatus(getLanServer().getStatus()));
ipcMain.handle("wedoc:lan:start", async (_e, opts) =>
  enrichLanStatus(await getLanServer().start(opts || {})),
);
ipcMain.handle("wedoc:lan:stop", async () => enrichLanStatus(await getLanServer().stop()));
ipcMain.handle("wedoc:lan:set-readonly", async (_e, readOnly) =>
  enrichLanStatus(getLanServer().setReadOnly(readOnly)),
);

// --- Private AI & MCP Server IPC ---
ipcMain.handle("wedoc:ai:get-config", () => readConfig().aiConfig);
ipcMain.handle("wedoc:ai:save-config", (_e, aiCfg) => {
  const cfg = readConfig();
  cfg.aiConfig = { ...DEFAULT_AI_CONFIG, ...cfg.aiConfig, ...(aiCfg || {}) };
  writeConfig(cfg);
  return cfg.aiConfig;
});
ipcMain.handle("wedoc:ai:list-ollama", (_e, url) => listOllamaModels(url));
ipcMain.handle("wedoc:ai:chat", async (_e, payload) => {
  try {
    const cfg = readConfig().aiConfig;
    return await runWorkspaceAi({
      vaultStore: getVault(),
      aiConfig: cfg,
      activePageId: payload.activePageId,
      prompt: payload.prompt,
      history: payload.history || [],
      useWorkspaceRag: payload.useWorkspaceRag !== false,
    });
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle("wedoc:mcp:get-setup", () => {
  const { mcpPath, vaultDir } = installMcpBridgeFiles();
  const mcpServerEntry = {
    command: "node",
    args: [mcpPath],
    env: { WEDOC_VAULT_DIR: vaultDir },
  };
  return {
    mcpPath,
    vaultDir,
    claudeCodeCmd: `claude mcp add wedoc -e WEDOC_VAULT_DIR="${vaultDir}" -- node "${mcpPath}"`,
    jsonConfig: JSON.stringify({ mcpServers: { wedoc: mcpServerEntry } }, null, 2),
  };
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
    getVault();
    installMcpBridgeFiles();
    buildMenu();
    setupTray();
    createWindow();

    try {
      globalShortcut.register("CommandOrControl+Shift+Space", () => {
        openQuickCaptureWindow();
      });
    } catch (err) {
      console.error("Global shortcut registration failed:", err);
    }

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("will-quit", async () => {
    globalShortcut.unregisterAll();
    if (lanServer?.running) {
      await lanServer.stop().catch(() => {});
    }
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
