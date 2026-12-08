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
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const https = require("https");
const os = require("os");
const path = require("path");
const { EmbeddedWedocRuntime, getDefaultAppSupportDir } = require("./embedded-runtime");

// Pin app name and per-OS app data directory consistently to "WeDoc"
app.setName("WeDoc");
if (process.platform === "win32") {
  app.setAppUserModelId("LugalSiya.dev.WeDocWorkspace");
}
const APP_SUPPORT_DIR = getDefaultAppSupportDir();
fs.mkdirSync(APP_SUPPORT_DIR, { recursive: true });
const REVEAL_FOLDER_LABEL =
  process.platform === "darwin"
    ? "Reveal Active Folder in Finder"
    : process.platform === "win32"
      ? "Show Active Folder in Explorer"
      : "Open Active Folder";

const CONFIG_PATH = path.join(APP_SUPPORT_DIR, "config.json");
const DEFAULT_WORKSPACES_BASE = path.join(os.homedir(), "Documents", "WeDoc Workspaces");
const DEFAULT_WORKSPACE_DIR = path.join(DEFAULT_WORKSPACES_BASE, "My WeDoc");
const APP_VERSION = app.getVersion();

let mainWindow = null;
let tray = null;
let isQuitting = false;
let lastTargetUrl = null;

function sanitizeFolderName(raw) {
  const clean = String(raw || "")
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 72);
  return clean || "My WeDoc";
}

function writeConfig(next) {
  try {
    fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2));
  } catch {}
}

function readConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
      const isLegacyLocalDocker =
        !parsed.configVersion &&
        parsed.activeServer &&
        /^http:\/\/(localhost|127\.0\.0\.1):3000\/?$/i.test(parsed.activeServer);
      const mode = isLegacyLocalDocker
        ? "local"
        : parsed.mode === "remote"
          ? "remote"
          : "local";
      const workspaceDir = parsed.workspaceDir || DEFAULT_WORKSPACE_DIR;
      const workspaceName =
        parsed.workspaceName || path.basename(workspaceDir) || "My WeDoc";
      const workspacesBaseDir = parsed.workspacesBaseDir || DEFAULT_WORKSPACES_BASE;
      let localWorkspaces = Array.isArray(parsed.localWorkspaces)
        ? parsed.localWorkspaces.filter((w) => w && w.folder)
        : [];
      if (!localWorkspaces.some((w) => w.folder === workspaceDir)) {
        localWorkspaces = [
          {
            id: crypto.randomUUID(),
            name: workspaceName,
            folder: workspaceDir,
            lastOpened: new Date().toISOString(),
          },
          ...localWorkspaces,
        ];
      }
      const cfg = {
        configVersion: 3,
        mode,
        activeServer: isLegacyLocalDocker ? null : parsed.activeServer || null,
        workspaceDir,
        workspaceName,
        workspacesBaseDir,
        localWorkspaces,
        savedServers: Array.isArray(parsed.savedServers) ? parsed.savedServers : [],
        windowBounds: parsed.windowBounds || null,
      };
      if (isLegacyLocalDocker || (parsed.configVersion || 0) < 3) {
        writeConfig(cfg);
      }
      return cfg;
    }
  } catch {}

  const initial = {
    configVersion: 3,
    mode: "local",
    activeServer: null,
    workspaceDir: DEFAULT_WORKSPACE_DIR,
    workspaceName: "My WeDoc",
    workspacesBaseDir: DEFAULT_WORKSPACES_BASE,
    localWorkspaces: [
      {
        id: crypto.randomUUID(),
        name: "My WeDoc",
        folder: DEFAULT_WORKSPACE_DIR,
        lastOpened: new Date().toISOString(),
      },
    ],
    savedServers: [],
    windowBounds: null,
  };
  writeConfig(initial);
  return initial;
}

const initialCfg = readConfig();
const runtime = new EmbeddedWedocRuntime({
  appSupportDir: APP_SUPPORT_DIR,
  workspaceDir: initialCfg.workspaceDir,
  workspaceName: initialCfg.workspaceName,
  resourcesPath: process.resourcesPath,
  isPackaged: app.isPackaged,
});

function upsertLocalWorkspace(cfg, name, folder) {
  const cleanName = String(name || path.basename(folder) || "My WeDoc").trim();
  const now = new Date().toISOString();
  const existing = (cfg.localWorkspaces || []).find((w) => w.folder === folder);
  const entry = {
    id: existing?.id || crypto.randomUUID(),
    name: cleanName,
    folder,
    lastOpened: now,
  };
  const rest = (cfg.localWorkspaces || []).filter((w) => w.folder !== folder);
  cfg.localWorkspaces = [entry, ...rest].slice(0, 30);
  cfg.workspaceDir = folder;
  cfg.workspaceName = cleanName;
  cfg.mode = "local";
  writeConfig(cfg);
  return entry;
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

async function openBuiltInLocalWorkspace(forceRestart = false) {
  const cfg = readConfig();
  cfg.mode = "local";
  writeConfig(cfg);

  if (!mainWindow || mainWindow.isDestroyed()) return;

  if (!forceRestart && runtime.running && runtime.httpUrl && runtime.workspaceDir === cfg.workspaceDir) {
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
  if (runtime.running) {
    sendBootStatus({ progress: 8, message: "Saving and closing previous workspace..." });
    await runtime.stop().catch(() => {});
  }
  runtime.setWorkspaceDir(cfg.workspaceDir, cfg.workspaceName);
  sendBootStatus({
    progress: 12,
    message: `Opening "${cfg.workspaceName}"...`,
  });

  try {
    const info = await runtime.start((status) => sendBootStatus(status));
    lastTargetUrl = info.url;
    if (mainWindow && !mainWindow.isDestroyed()) {
      // Clear any stale session cookie from a previous workspace before injecting the new one
      await mainWindow.webContents.session.cookies
        .remove(info.url, "authToken")
        .catch(() => {});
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

async function createNewLocalWorkspace({ name, parentDir }) {
  const cleanName = String(name || "").trim();
  if (!cleanName) {
    return { ok: false, error: "Please enter a workspace name." };
  }

  const cfg = readConfig();
  const baseDir = parentDir ? path.resolve(parentDir) : cfg.workspacesBaseDir || DEFAULT_WORKSPACES_BASE;
  fs.mkdirSync(baseDir, { recursive: true });

  const folderBase = sanitizeFolderName(cleanName);
  let targetFolder = path.join(baseDir, folderBase);
  let suffix = 2;
  while (
    fs.existsSync(path.join(targetFolder, ".wedoc-data", "pgdata")) ||
    (cfg.localWorkspaces || []).some((w) => w.folder === targetFolder)
  ) {
    targetFolder = path.join(baseDir, `${folderBase} ${suffix}`);
    suffix += 1;
  }

  fs.mkdirSync(targetFolder, { recursive: true });
  cfg.workspacesBaseDir = baseDir;
  const entry = upsertLocalWorkspace(cfg, cleanName, targetFolder);

  await openBuiltInLocalWorkspace(true);
  return { ok: true, workspace: entry };
}

async function switchToLocalWorkspace(folder) {
  const resolved = path.resolve(String(folder || ""));
  if (!resolved) return { ok: false, error: "Invalid workspace folder." };
  const cfg = readConfig();
  const existing = (cfg.localWorkspaces || []).find((w) => w.folder === resolved);
  let name = existing?.name || path.basename(resolved) || "My WeDoc";
  try {
    const rtCfgPath = path.join(resolved, ".wedoc-data", "wedoc-runtime.json");
    if (fs.existsSync(rtCfgPath)) {
      const rtCfg = JSON.parse(fs.readFileSync(rtCfgPath, "utf8"));
      if (rtCfg.workspaceName) name = rtCfg.workspaceName;
    }
  } catch {}
  fs.mkdirSync(resolved, { recursive: true });
  const entry = upsertLocalWorkspace(cfg, name, resolved);
  await openBuiltInLocalWorkspace(true);
  return { ok: true, workspace: entry };
}

async function openExistingWorkspaceFolderFlow() {
  if (!mainWindow || mainWindow.isDestroyed()) return { ok: false };
  const cfg = readConfig();
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Open Local WeDoc Workspace Folder",
    defaultPath: cfg.workspacesBaseDir || DEFAULT_WORKSPACES_BASE,
    properties: ["openDirectory", "createDirectory"],
    buttonLabel: "Open Workspace",
  });
  if (result.canceled || !result.filePaths?.[0]) {
    return { ok: false, canceled: true };
  }
  return await switchToLocalWorkspace(result.filePaths[0]);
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
      buttons: ["Copy Current Workspace Here", "Open as New Empty Workspace", "Cancel"],
      defaultId: 0,
      cancelId: 2,
      title: "Switch Local Workspace Folder",
      message: `Switch local WeDoc storage to:\n${chosenDir}`,
      detail: "Copy your current workspace pages into this folder, or open this folder as a completely fresh workspace.",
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

  const nextName = shouldCopyExisting ? cfg.workspaceName : path.basename(chosenDir) || "My WeDoc";
  upsertLocalWorkspace(cfg, nextName, chosenDir);
  await openBuiltInLocalWorkspace(true);
  return { ok: true, workspaceDir: chosenDir };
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

async function openServerPicker() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  await mainWindow.loadFile(path.join(__dirname, "connect.html"));
}

function createWindow() {
  const cfg = readConfig();
  const bounds = cfg.windowBounds || { width: 1360, height: 860 };

  const windowIconPath = path.join(__dirname, "..", "assets", "icon.png");
  mainWindow = new BrowserWindow({
    width: bounds.width || 1360,
    height: bounds.height || 860,
    x: bounds.x,
    y: bounds.y,
    minWidth: 960,
    minHeight: 640,
    title: "WeDoc",
    icon: fs.existsSync(windowIconPath) ? windowIconPath : undefined,
    backgroundColor: "#000000",
    titleBarStyle: "default",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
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

  // Configure embedded WeDoc Edge Browser (<webview>) so links, popups, and Clip-to-Page context menu work smoothly
  app.on("web-contents-created", (_event, contents) => {
    if (contents.getType() === "webview") {
      contents.setWindowOpenHandler(({ url }) => {
        if (/^https?:\/\//i.test(url)) {
          contents.loadURL(url).catch(() => {});
        }
        return { action: "deny" };
      });
      contents.on("context-menu", (_ctxEvent, params) => {
        const pageUrl = contents.getURL() || "";
        const pageTitle = contents.getTitle() || pageUrl;
        const selectionText = String(params.selectionText || "").trim();
        const linkURL = String(params.linkURL || "").trim();
        const srcURL = String(params.srcURL || "").trim();
        const isImage = params.mediaType === "image" && /^https?:\/\//i.test(srcURL);

        const dispatchClip = (detail) => {
          if (!mainWindow || mainWindow.isDestroyed()) return;
          mainWindow.webContents
            .executeJavaScript(
              `window.dispatchEvent(new CustomEvent("wedoc:browser-clip", { detail: ${JSON.stringify(detail)} }));`,
            )
            .catch(() => {});
        };

        const menuItems = [];
        if (selectionText) {
          menuItems.push(
            {
              label: "Send Selection to Active WeDoc Page",
              click: () =>
                dispatchClip({
                  action: "clip-selection",
                  text: selectionText,
                  url: pageUrl,
                  title: pageTitle,
                }),
            },
            {
              label: "Ask WeDoc AI About Selection",
              click: () =>
                dispatchClip({
                  action: "ask-selection",
                  text: selectionText,
                  url: pageUrl,
                  title: pageTitle,
                }),
            },
            { type: "separator" },
          );
        }
        if (isImage) {
          menuItems.push(
            {
              label: "Send Image to Active WeDoc Page",
              click: () =>
                dispatchClip({
                  action: "clip-image",
                  imageUrl: srcURL,
                  url: pageUrl,
                  title: pageTitle,
                }),
            },
            {
              label: "Ask WeDoc AI About Image",
              click: () =>
                dispatchClip({
                  action: "ask-image",
                  imageUrl: srcURL,
                  url: pageUrl,
                  title: pageTitle,
                }),
            },
            { type: "separator" },
          );
        }
        if (/^https?:\/\//i.test(linkURL)) {
          menuItems.push({
            label: "Open Link in New Edge Tab",
            click: () =>
              dispatchClip({
                action: "open-new-tab",
                url: linkURL,
                title: linkURL,
              }),
          });
        }
        menuItems.push(
          {
            label: "Clip Entire Page to WeDoc",
            click: () =>
              dispatchClip({
                action: "clip-page",
                url: pageUrl,
                title: pageTitle,
              }),
          },
          { type: "separator" },
          { role: "copy", enabled: Boolean(selectionText) },
          {
            label: "Back",
            enabled: contents.navigationHistory?.canGoBack?.() ?? contents.canGoBack(),
            click: () => contents.goBack(),
          },
          {
            label: "Reload",
            click: () => contents.reload(),
          },
        );
        const ctxMenu = Menu.buildFromTemplate(menuItems);
        ctxMenu.popup({ window: mainWindow || undefined });
      });
    }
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
          label: "New Local Workspace...",
          accelerator: "CmdOrCtrl+Shift+N",
          click: () => dispatchInPageEvent("wedoc:open-new-workspace"),
        },
        {
          label: "Manage Workspaces & Servers...",
          accelerator: "CmdOrCtrl+Shift+S",
          click: () => dispatchInPageEvent("wedoc:open-workspaces"),
        },
        {
          label: "Built-In Local WeDoc",
          accelerator: "CmdOrCtrl+Shift+L",
          click: () => openBuiltInLocalWorkspace(),
        },
        { type: "separator" },
        {
          label: "Open Existing Workspace Folder...",
          click: () => openExistingWorkspaceFolderFlow(),
        },
        {
          label: REVEAL_FOLDER_LABEL,
          click: () => {
            const cfg = readConfig();
            const dir = cfg.workspaceDir || DEFAULT_WORKSPACE_DIR;
            fs.mkdirSync(dir, { recursive: true });
            shell.openPath(dir);
          },
        },
        { type: "separator" },
        {
          label: "Import Files...",
          accelerator: "CmdOrCtrl+Shift+I",
          click: () => dispatchInPageEvent("wedoc:open-import"),
        },
        {
          label: "Export Page / Space...",
          accelerator: "CmdOrCtrl+Shift+E",
          click: () => dispatchInPageEvent("wedoc:open-export"),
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
        {
          label: "Toggle Edge Browser",
          accelerator: "CmdOrCtrl+Shift+B",
          click: () => dispatchInPageEvent("wedoc:toggle-browser"),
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
        label: "New Local Workspace...",
        click: () => dispatchInPageEvent("wedoc:open-new-workspace"),
      },
      {
        label: "Manage Workspaces & Servers...",
        click: () => dispatchInPageEvent("wedoc:open-workspaces"),
      },
      {
        label: REVEAL_FOLDER_LABEL,
        click: () => {
          const cfg = readConfig();
          const dir = cfg.workspaceDir || DEFAULT_WORKSPACE_DIR;
          fs.mkdirSync(dir, { recursive: true });
          shell.openPath(dir);
        },
      },
      { type: "separator" },
      {
        label: "Import Files...",
        click: () => dispatchInPageEvent("wedoc:open-import"),
      },
      {
        label: "Export Page / Space...",
        click: () => dispatchInPageEvent("wedoc:open-export"),
      },
      { type: "separator" },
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

// Lightweight GitHub Releases update checker (cached 6h, 100% silent when offline)
let cachedUpdateResult = null;
let cachedUpdateAt = 0;

function compareSemver(a, b) {
  const pa = String(a || "0").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b || "0").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
  }
  return 0;
}

function pickDownloadUrlForPlatform(assets, fallbackUrl) {
  const list = Array.isArray(assets) ? assets : [];
  const findAsset = (re) => list.find((a) => re.test(String(a?.name || "")))?.browser_download_url;
  if (process.platform === "darwin") {
    return (
      (process.arch === "arm64" ? findAsset(/arm64\.dmg$/i) : findAsset(/(?<!arm64)\.dmg$/i)) ||
      fallbackUrl
    );
  }
  if (process.platform === "win32") {
    return findAsset(/x64\.exe$/i) || findAsset(/\.appx$/i) || fallbackUrl;
  }
  return findAsset(/\.AppImage$/i) || findAsset(/\.deb$/i) || fallbackUrl;
}

function fetchLatestGithubRelease() {
  return new Promise((resolve) => {
    const req = https.get(
      "https://api.github.com/repos/getwedoc/wedoc/releases/latest",
      {
        headers: {
          "User-Agent": `WeDoc-Desktop/${APP_VERSION}`,
          Accept: "application/vnd.github+json",
        },
        timeout: 6000,
      },
      (res) => {
        let raw = "";
        res.on("data", (d) => (raw += d.toString()));
        res.on("end", () => {
          try {
            if (res.statusCode !== 200) {
              resolve({ ok: false, updateAvailable: false, currentVersion: APP_VERSION });
              return;
            }
            const parsed = JSON.parse(raw);
            const latestTag = String(parsed.tag_name || "").trim();
            const latestVersion = latestTag.replace(/^v/i, "");
            const updateAvailable = Boolean(latestVersion && compareSemver(latestVersion, APP_VERSION) > 0);
            const releaseUrl = parsed.html_url || "https://github.com/getwedoc/wedoc/releases/latest";
            resolve({
              ok: true,
              currentVersion: APP_VERSION,
              latestVersion: latestVersion || APP_VERSION,
              tagName: latestTag || `v${APP_VERSION}`,
              updateAvailable,
              releaseUrl,
              downloadUrl: pickDownloadUrlForPlatform(parsed.assets, releaseUrl),
              publishedAt: parsed.published_at || null,
            });
          } catch {
            resolve({ ok: false, updateAvailable: false, currentVersion: APP_VERSION });
          }
        });
      },
    );
    req.on("timeout", () => {
      req.destroy();
      resolve({ ok: false, updateAvailable: false, currentVersion: APP_VERSION });
    });
    req.on("error", () => {
      resolve({ ok: false, updateAvailable: false, currentVersion: APP_VERSION });
    });
  });
}

// IPC Handlers
ipcMain.handle("wedoc:get-config", () => {
  const cfg = readConfig();
  return {
    version: APP_VERSION,
    platform: process.platform,
    arch: process.arch,
    appSupportDir: APP_SUPPORT_DIR,
    mcpServerPath: path.join(APP_SUPPORT_DIR, "mcp-server.js"),
    mode: cfg.mode,
    activeServer: cfg.activeServer,
    workspaceDir: cfg.workspaceDir,
    workspaceName: cfg.workspaceName,
    workspacesBaseDir: cfg.workspacesBaseDir,
    localWorkspaces: cfg.localWorkspaces,
    savedServers: cfg.savedServers,
    localUrl: runtime.httpUrl,
    capabilities: {
      multiWorkspace: true,
      localFolders: true,
      embeddedBrowser: true,
      updateChecker: true,
      syncFolderPicker: true,
    },
  };
});

ipcMain.handle("wedoc:check-updates", async (_event, force = false) => {
  const now = Date.now();
  if (!force && cachedUpdateResult && now - cachedUpdateAt < 6 * 60 * 60 * 1000) {
    return cachedUpdateResult;
  }
  const res = await fetchLatestGithubRelease();
  if (res.ok) {
    cachedUpdateResult = res;
    cachedUpdateAt = now;
  }
  return res;
});

ipcMain.handle("wedoc:choose-sync-folder", async (_event, defaultPath) => {
  if (!mainWindow || mainWindow.isDestroyed()) return { ok: false };
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Choose Sync Folder (iCloud Drive, OneDrive, Dropbox, or Local Folder)",
    defaultPath: defaultPath || os.homedir(),
    properties: ["openDirectory", "createDirectory"],
    buttonLabel: "Select Sync Folder",
  });
  if (result.canceled || !result.filePaths?.[0]) {
    return { ok: false, canceled: true };
  }
  return { ok: true, folder: result.filePaths[0] };
});

ipcMain.handle("wedoc:open-local", async () => {
  await openBuiltInLocalWorkspace();
  return { ok: true };
});

ipcMain.handle("wedoc:open-external", async (_event, url) => {
  if (typeof url === "string" && /^https?:\/\//i.test(url)) {
    await shell.openExternal(url);
    return { ok: true };
  }
  return { ok: false };
});

ipcMain.handle("wedoc:create-workspace", async (_event, payload) => {
  return await createNewLocalWorkspace(payload || {});
});

ipcMain.handle("wedoc:switch-workspace", async (_event, folder) => {
  return await switchToLocalWorkspace(folder);
});

ipcMain.handle("wedoc:open-existing-workspace", async () => {
  return await openExistingWorkspaceFolderFlow();
});

ipcMain.handle("wedoc:choose-parent-folder", async () => {
  if (!mainWindow || mainWindow.isDestroyed()) return { ok: false };
  const cfg = readConfig();
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Choose Parent Folder for New WeDoc Workspaces",
    defaultPath: cfg.workspacesBaseDir || DEFAULT_WORKSPACES_BASE,
    properties: ["openDirectory", "createDirectory"],
    buttonLabel: "Select Folder",
  });
  if (result.canceled || !result.filePaths?.[0]) {
    return { ok: false, canceled: true };
  }
  cfg.workspacesBaseDir = result.filePaths[0];
  writeConfig(cfg);
  return { ok: true, parentDir: result.filePaths[0] };
});

ipcMain.handle("wedoc:remove-local-workspace", (_event, folder) => {
  const cfg = readConfig();
  cfg.localWorkspaces = (cfg.localWorkspaces || []).filter((w) => w.folder !== folder);
  writeConfig(cfg);
  return { ok: true, localWorkspaces: cfg.localWorkspaces };
});

ipcMain.handle("wedoc:choose-workspace-folder", async () => {
  return await chooseWorkspaceFolderFlow();
});

ipcMain.handle("wedoc:reveal-workspace-folder", (_event, folder) => {
  const cfg = readConfig();
  const dir = folder || cfg.workspaceDir || DEFAULT_WORKSPACE_DIR;
  fs.mkdirSync(dir, { recursive: true });
  shell.openPath(dir);
  return { ok: true, workspaceDir: dir };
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
