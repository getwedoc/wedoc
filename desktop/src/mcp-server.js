#!/usr/bin/env node
/**
 * WeDoc MCP Server (Model Context Protocol over stdio JSON-RPC 2.0)
 *
 * Clean, Blender-MCP-style full-power integration for WeDoc Desktop.
 * Server ID: wedoc (WeDoc v2.6.4)
 *
 * Works with Claude Code, Gemini CLI, Antigravity, Cursor, Windsurf, and Claude Desktop.
 */

const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const { createRequire } = require("module");
const os = require("os");
const path = require("path");
const readline = require("readline");

const APP_NAME = "WeDoc";
const APP_VERSION = "2.7.0";

function getDefaultUserDataDir() {
  if (process.env.WEDOC_DATA_DIR) return process.env.WEDOC_DATA_DIR;
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "WeDoc");
  }
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "WeDoc");
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "WeDoc");
}

const USER_DATA_DIR = getDefaultUserDataDir();
const DESKTOP_CONFIG_PATH = path.join(USER_DATA_DIR, "config.json");
const DEFAULT_WORKSPACES_BASE = path.join(os.homedir(), "Documents", "WeDoc Workspaces");

function loadRuntimeConfig() {
  try {
    const p = path.join(USER_DATA_DIR, "wedoc-runtime.json");
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, "utf8"));
    }
  } catch {}
  return {};
}

function loadDesktopConfig() {
  try {
    if (fs.existsSync(DESKTOP_CONFIG_PATH)) {
      return JSON.parse(fs.readFileSync(DESKTOP_CONFIG_PATH, "utf8"));
    }
  } catch {}
  return {
    configVersion: 3,
    mode: "local",
    workspacesBaseDir: DEFAULT_WORKSPACES_BASE,
    localWorkspaces: [],
  };
}

function saveDesktopConfig(cfg) {
  fs.mkdirSync(path.dirname(DESKTOP_CONFIG_PATH), { recursive: true });
  fs.writeFileSync(DESKTOP_CONFIG_PATH, JSON.stringify(cfg, null, 2), "utf8");
}

function sanitizeFolderName(raw) {
  return (
    String(raw || "")
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 72) || "New Workspace"
  );
}

function getDatabaseUrl() {
  const raw =
    process.env.WEDOC_DATABASE_URL ||
    process.env.DATABASE_URL ||
    loadRuntimeConfig().databaseUrl ||
    "";
  if (!raw) return "";
  try {
    const u = new URL(raw);
    u.searchParams.delete("schema");
    return u.toString();
  } catch {
    return raw;
  }
}

function loadPostgresDriver() {
  const cfg = loadRuntimeConfig();
  const candidates = [
    cfg.serverPkgPath || "",
    "/Applications/WeDoc.app/Contents/Resources/runtime/apps/server/package.json",
    path.join(
      os.homedir(),
      "Applications",
      "WeDoc.app",
      "Contents",
      "Resources",
      "runtime",
      "apps",
      "server",
      "package.json",
    ),
    path.resolve(__dirname, "..", "runtime", "apps", "server", "package.json"),
    path.resolve(__dirname, "..", "..", "apps", "server", "package.json"),
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, "Programs", "WeDoc", "resources", "runtime", "apps", "server", "package.json")
      : "",
    "/opt/WeDoc/resources/runtime/apps/server/package.json",
  ].filter(Boolean);

  for (const pkgPath of candidates) {
    if (fs.existsSync(pkgPath)) {
      try {
        const req = createRequire(pkgPath);
        return req("postgres");
      } catch {}
    }
  }
  return require("postgres");
}

let sqlInstance = null;
function getSql() {
  const dbUrl = getDatabaseUrl();
  if (!dbUrl) {
    throw new Error(
      "WeDoc local workspace is not running yet. Open WeDoc.app first or set WEDOC_DATABASE_URL.",
    );
  }
  if (!sqlInstance) {
    const postgres = loadPostgresDriver();
    sqlInstance = postgres(dbUrl, {
      max: 2,
      idle_timeout: 15,
      connect_timeout: 8,
      onnotice: () => {},
    });
  }
  return sqlInstance;
}

function httpPostJson(baseUrl, urlPath, payload, cookie = "") {
  return new Promise((resolve, reject) => {
    const u = new URL(urlPath, baseUrl);
    const body = JSON.stringify(payload || {});
    const headers = {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(body),
    };
    if (cookie) headers.Cookie = cookie;
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port || 80,
        path: u.pathname + u.search,
        method: "POST",
        headers,
        timeout: 18000,
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c.toString()));
        res.on("end", () =>
          resolve({ status: res.statusCode || 0, headers: res.headers, body: raw }),
        );
      },
    );
    req.on("timeout", () => req.destroy(new Error("WeDoc API request timed out")));
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

async function getLocalApiCookie() {
  const cfg = loadRuntimeConfig();
  const baseUrl = process.env.WEDOC_API_URL || cfg.httpUrl;
  if (!baseUrl) {
    throw new Error("WeDoc desktop server is not running. Open WeDoc.app first.");
  }
  if (!cfg.localEmail || !cfg.localPassword) {
    throw new Error("Local WeDoc desktop credentials not found. Open WeDoc.app first.");
  }
  const login = await httpPostJson(baseUrl, "/api/auth/login", {
    email: cfg.localEmail,
    password: cfg.localPassword,
  });
  if (login.status < 200 || login.status >= 300) {
    throw new Error(`Could not authenticate with local WeDoc API (HTTP ${login.status}).`);
  }
  const cookies = (login.headers["set-cookie"] || [])
    .map((c) => c.split(";")[0])
    .join("; ");
  return { baseUrl, cookie: cookies };
}

async function resolveSpaceRow(sql, spaceIdOrSlug) {
  if (!spaceIdOrSlug) {
    const rows = await sql`SELECT id, name, slug FROM spaces WHERE deleted_at IS NULL ORDER BY created_at ASC LIMIT 1`;
    return rows[0] || null;
  }
  const key = String(spaceIdOrSlug).trim();
  const rows = await sql`
    SELECT id, name, slug FROM spaces
    WHERE deleted_at IS NULL
      AND (id::text = ${key} OR LOWER(slug) = LOWER(${key}) OR LOWER(name) = LOWER(${key}))
    LIMIT 1
  `;
  return rows[0] || null;
}

async function resolvePageRow(sql, pageIdOrSlug) {
  const key = String(pageIdOrSlug || "").trim();
  if (!key) return null;
  const rows = await sql`
    SELECT p.id, p.title, p.slug_id, p.space_id, s.slug AS space_slug, s.name AS space_name
    FROM pages p
    JOIN spaces s ON s.id = p.space_id
    WHERE p.deleted_at IS NULL
      AND (p.id::text = ${key} OR p.slug_id = ${key} OR LOWER(p.title) = LOWER(${key}))
    LIMIT 1
  `;
  return rows[0] || null;
}

const TOOLS = [
  {
    name: "get_workspace_info",
    description:
      "Get WeDoc app version, active workspace name, local save folder, live URL, and space/page counts.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "list_workspaces",
    description: "List all local WeDoc workspaces saved on this computer and their folder paths.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "create_workspace",
    description:
      "Create a brand-new isolated local WeDoc workspace saved in a local folder with the chosen name.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Workspace name (used for its local folder)." },
        parentDir: {
          type: "string",
          description: "Optional parent folder path (defaults to ~/Documents/WeDoc Workspaces).",
        },
      },
      required: ["name"],
    },
  },
  {
    name: "list_spaces",
    description: "List all spaces (folders) in the active WeDoc workspace.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "create_space",
    description: "Create a new Space (folder) inside the live WeDoc desktop app.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Display name for the new folder/space." },
        slug: { type: "string", description: "Optional short slug (letters/numbers)." },
        description: { type: "string", description: "Optional short description." },
      },
      required: ["name"],
    },
  },
  {
    name: "update_space",
    description: "Rename or update description of an existing Space.",
    inputSchema: {
      type: "object",
      properties: {
        spaceIdOrSlug: { type: "string", description: "Space UUID, slug, or name." },
        name: { type: "string", description: "New display name." },
        description: { type: "string", description: "New description." },
      },
      required: ["spaceIdOrSlug"],
    },
  },
  {
    name: "delete_space",
    description:
      "Move an existing Space to Trash ONLY with explicit user permission (confirmDelete: true).",
    inputSchema: {
      type: "object",
      properties: {
        spaceIdOrSlug: { type: "string", description: "Space UUID, slug, or name." },
        confirmDelete: { type: "boolean", description: "Must be true ONLY when user explicitly asked to delete." },
      },
      required: ["spaceIdOrSlug"],
    },
  },
  {
    name: "list_pages",
    description: "List pages in WeDoc, optionally filtered by space slug.",
    inputSchema: {
      type: "object",
      properties: {
        spaceSlug: { type: "string", description: "Optional space slug filter." },
        limit: { type: "number", description: "Max pages to return (default 50)." },
      },
    },
  },
  {
    name: "search_pages",
    description: "Full-text search across WeDoc page titles and document bodies.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search keywords." },
      },
      required: ["query"],
    },
  },
  {
    name: "read_page",
    description: "Read the full title, text content, space, and backlinks of a WeDoc page.",
    inputSchema: {
      type: "object",
      properties: {
        slugOrId: { type: "string", description: "Page slug_id, UUID, or exact title." },
      },
      required: ["slugOrId"],
    },
  },
  {
    name: "create_page",
    description:
      "Create a new rich-formatted document page inside a WeDoc Space in real time using Markdown.",
    inputSchema: {
      type: "object",
      properties: {
        spaceSlug: {
          type: "string",
          description: "Target space slug or name (defaults to first available space if omitted).",
        },
        title: { type: "string", description: "Page title." },
        contentMarkdown: {
          type: "string",
          description: "Optional rich Markdown body content (headings, tables, lists, code, links).",
        },
        parentPageId: { type: "string", description: "Optional parent page UUID." },
      },
      required: ["title"],
    },
  },
  {
    name: "update_page",
    description:
      "Safely edit an existing WeDoc page in real time. Defaults to operation='append' so existing work is preserved. Destructive 'replace' on non-empty pages requires confirmOverwrite: true.",
    inputSchema: {
      type: "object",
      properties: {
        slugOrId: { type: "string", description: "Page slug_id, UUID, or exact title." },
        title: { type: "string", description: "Optional new title." },
        contentMarkdown: { type: "string", description: "Optional Markdown content to append or write." },
        operation: {
          type: "string",
          description: "How to apply contentMarkdown: append (default, safe), prepend, or replace (requires confirmOverwrite: true).",
        },
        confirmOverwrite: {
          type: "boolean",
          description: "Set true ONLY if the user explicitly asked to clear/overwrite existing page content.",
        },
      },
      required: ["slugOrId"],
    },
  },
  {
    name: "move_page",
    description: "Move an existing page into a different Space.",
    inputSchema: {
      type: "object",
      properties: {
        slugOrId: { type: "string", description: "Page slug_id, UUID, or exact title." },
        targetSpaceSlug: { type: "string", description: "Destination space slug, name, or UUID." },
      },
      required: ["slugOrId", "targetSpaceSlug"],
    },
  },
  {
    name: "delete_page",
    description: "Soft-delete a page to Trash ONLY with explicit user permission (confirmDelete: true).",
    inputSchema: {
      type: "object",
      properties: {
        slugOrId: { type: "string", description: "Page slug_id, UUID, or exact title." },
        confirmDelete: { type: "boolean", description: "Must be true ONLY when user explicitly asked to delete." },
      },
      required: ["slugOrId"],
    },
  },
  {
    name: "get_knowledge_graph",
    description: "Inspect the WeDoc workspace Knowledge Graph (nodes, backlinks, and parent links).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "deep_web_research",
    description:
      "Run the embedded browser-use autonomous Chromium research agent (works with local Ollama or BYOK models) to browse multiple websites and return a full cited research report.",
    inputSchema: {
      type: "object",
      properties: {
        task: { type: "string", description: "Detailed deep research prompt." },
        startUrl: { type: "string", description: "Optional starting URL." },
        maxSteps: { type: "number", description: "Max browser steps (default 12)." },
      },
      required: ["task"],
    },
  },
  {
    name: "web_search",
    description: "Search the live web for up-to-date information, documentation, and research sources.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query." },
        maxResults: { type: "number", description: "Max results (default 6)." },
      },
      required: ["query"],
    },
  },
  {
    name: "browser_navigate",
    description:
      "Open ANY live website URL inside WeDoc's embedded Chromium browser (renders JavaScript/SPAs) and return numbered interactive elements [1..65] + visible page text.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Full http:// or https:// URL." },
      },
      required: ["url"],
    },
  },
  {
    name: "browser_click",
    description: "Click an indexed element [1..65] on the live webpage in WeDoc Browser like a human.",
    inputSchema: {
      type: "object",
      properties: {
        index: { type: "number", description: "Element index from the latest browser snapshot." },
      },
      required: ["index"],
    },
  },
  {
    name: "browser_type",
    description: "Type text into an indexed input/search field on the live webpage, optionally pressing Enter.",
    inputSchema: {
      type: "object",
      properties: {
        index: { type: "number", description: "Input element index from the latest browser snapshot." },
        text: { type: "string", description: "Text to type." },
        pressEnter: { type: "boolean", description: "Press Enter to submit (default false)." },
      },
      required: ["index", "text"],
    },
  },
  {
    name: "browser_scroll",
    description: "Scroll the live webpage down or up in WeDoc Browser.",
    inputSchema: {
      type: "object",
      properties: {
        direction: { type: "string", description: "down or up" },
        pages: { type: "number", description: "Viewport heights to scroll (default 0.85)." },
      },
      required: ["direction"],
    },
  },
  {
    name: "browser_press_key",
    description: "Press a keyboard key (Enter, Escape, Tab, ArrowDown) in the live browser.",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", description: "Key name." },
      },
      required: ["key"],
    },
  },
  {
    name: "browser_back",
    description: "Navigate back in WeDoc's live browser history.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "browser_inspect",
    description: "Inspect the currently open live browser page (numbered interactive elements + visible text).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "browser_extract",
    description: "Extract complete live JS-rendered readable text, headings, and links from the active browser page.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "take_web_screenshot",
    description: "Take a PNG screenshot of any live webpage URL and save it into the workspace Screenshots folder.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Full https:// URL to capture." },
        caption: { type: "string", description: "Optional descriptive filename/caption." },
      },
      required: ["url"],
    },
  },
  {
    name: "download_web_file",
    description: "Download any file from the internet (PDF, image, CSV, video, zip, etc.) straight into the active WeDoc workspace Downloads folder.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Direct URL to download." },
        fileName: { type: "string", description: "Optional filename." },
      },
      required: ["url"],
    },
  },
  {
    name: "extract_page_media",
    description: "Extract viewable images (with alt captions and source URLs) and downloadable files from any webpage.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Webpage URL." },
      },
      required: ["url"],
    },
  },
  {
    name: "browse_url",
    description: "Fetch and extract clean readable text, title, and links from any live webpage URL.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Full http:// or https:// URL." },
      },
      required: ["url"],
    },
  },
  {
    name: "list_skills",
    description: "List all active and imported WeDoc AI skills configured in WeDoc Settings.",
    inputSchema: { type: "object", properties: {} },
  },
];

async function handleToolCall(name, args = {}) {
  if (name === "list_workspaces") {
    const dcfg = loadDesktopConfig();
    return {
      activeWorkspaceName: dcfg.workspaceName || "My WeDoc",
      activeWorkspaceDir: dcfg.workspaceDir || null,
      workspacesBaseDir: dcfg.workspacesBaseDir || DEFAULT_WORKSPACES_BASE,
      workspaces: dcfg.localWorkspaces || [],
    };
  }

  if (name === "create_workspace") {
    const cleanName = sanitizeFolderName(args.name);
    const dcfg = loadDesktopConfig();
    const baseDir = String(args.parentDir || dcfg.workspacesBaseDir || DEFAULT_WORKSPACES_BASE);
    const targetDir = path.join(baseDir, cleanName);
    fs.mkdirSync(path.join(targetDir, "Pages"), { recursive: true });
    const now = new Date().toISOString();
    const list = Array.isArray(dcfg.localWorkspaces) ? dcfg.localWorkspaces : [];
    const existing = list.find((w) => w.folder === targetDir);
    const entry = existing || {
      id: crypto.randomUUID(),
      name: cleanName,
      folder: targetDir,
      lastOpened: now,
    };
    if (!existing) {
      dcfg.localWorkspaces = [entry, ...list].slice(0, 30);
      saveDesktopConfig(dcfg);
    }
    return {
      ok: true,
      created: !existing,
      workspace: entry,
      note: "Workspace registered in WeDoc. Open the Workspaces switcher in WeDoc.app to switch into it anytime.",
    };
  }

  if (name === "deep_web_research") {
    const { baseUrl, cookie } = await getLocalApiCookie();
    const res = await httpPostJson(
      baseUrl,
      "/api/wedoc/browser-use/run",
      {
        task: args.task,
        startUrl: args.startUrl,
        maxSteps: args.maxSteps || 12,
      },
      cookie,
    );
    const parsed = JSON.parse(res.body);
    return parsed?.data ?? parsed;
  }

  if (name === "web_search") {
    const { baseUrl, cookie } = await getLocalApiCookie();
    const res = await httpPostJson(
      baseUrl,
      "/api/wedoc/browser/search",
      { query: args.query, maxResults: args.maxResults || 6 },
      cookie,
    );
    const parsed = JSON.parse(res.body);
    return parsed?.data ?? parsed;
  }

  const browserCmdMap = {
    browser_navigate: "navigate",
    browser_click: "click",
    browser_type: "type",
    browser_scroll: "scroll",
    browser_press_key: "press_key",
    browser_back: "back",
    browser_inspect: "inspect",
    browser_extract: "extract",
  };

  if (browserCmdMap[name]) {
    const { baseUrl, cookie } = await getLocalApiCookie();
    const res = await httpPostJson(
      baseUrl,
      "/api/wedoc/browser/command",
      { action: browserCmdMap[name], args: args || {} },
      cookie,
    );
    const parsed = JSON.parse(res.body);
    return parsed?.data ?? parsed;
  }

  if (name === "take_web_screenshot") {
    const { baseUrl, cookie } = await getLocalApiCookie();
    const res = await httpPostJson(
      baseUrl,
      "/api/wedoc/browser/screenshot",
      { url: args.url, caption: args.caption },
      cookie,
    );
    const parsed = JSON.parse(res.body);
    return parsed?.data ?? parsed;
  }

  if (name === "download_web_file") {
    const { baseUrl, cookie } = await getLocalApiCookie();
    const res = await httpPostJson(
      baseUrl,
      "/api/wedoc/browser/download",
      { url: args.url, fileName: args.fileName },
      cookie,
    );
    const parsed = JSON.parse(res.body);
    return parsed?.data ?? parsed;
  }

  if (name === "extract_page_media") {
    const { baseUrl, cookie } = await getLocalApiCookie();
    const res = await httpPostJson(
      baseUrl,
      "/api/wedoc/browser/media",
      { url: args.url },
      cookie,
    );
    const parsed = JSON.parse(res.body);
    return parsed?.data ?? parsed;
  }

  if (name === "browse_url") {
    const { baseUrl, cookie } = await getLocalApiCookie();
    const res = await httpPostJson(
      baseUrl,
      "/api/wedoc/browser/fetch",
      { url: args.url },
      cookie,
    );
    const parsed = JSON.parse(res.body);
    return parsed?.data ?? parsed;
  }

  if (name === "list_skills") {
    const { baseUrl, cookie } = await getLocalApiCookie();
    const res = await httpPostJson(baseUrl, "/api/wedoc/skills/list", {}, cookie);
    const parsed = JSON.parse(res.body);
    return parsed?.data ?? parsed;
  }

  const sql = getSql();

  if (name === "get_workspace_info") {
    const cfg = loadRuntimeConfig();
    const workspaces = await sql`SELECT id, name, description, created_at FROM workspaces LIMIT 1`;
    const spaceCount = await sql`SELECT COUNT(*)::int AS count FROM spaces WHERE deleted_at IS NULL`;
    const pageCount = await sql`SELECT COUNT(*)::int AS count FROM pages WHERE deleted_at IS NULL`;
    return {
      app: APP_NAME,
      version: APP_VERSION,
      server: "wedoc",
      workspace: workspaces[0] || null,
      workspaceDir: cfg.workspaceDir || null,
      httpUrl: cfg.httpUrl || null,
      spaceCount: spaceCount[0]?.count ?? 0,
      pageCount: pageCount[0]?.count ?? 0,
    };
  }

  if (name === "list_spaces") {
    return await sql`
      SELECT id, name, slug, description, created_at
      FROM spaces
      WHERE deleted_at IS NULL
      ORDER BY name ASC
      LIMIT 100
    `;
  }

  if (name === "list_pages") {
    const limit = Math.max(1, Math.min(200, Number(args.limit) || 50));
    if (args.spaceSlug) {
      return await sql`
        SELECT p.id, p.title, p.slug_id, s.name AS space_name, s.slug AS space_slug, p.updated_at
        FROM pages p
        JOIN spaces s ON s.id = p.space_id
        WHERE p.deleted_at IS NULL AND s.deleted_at IS NULL AND LOWER(s.slug) = LOWER(${String(args.spaceSlug)})
        ORDER BY p.updated_at DESC
        LIMIT ${limit}
      `;
    }
    return await sql`
      SELECT p.id, p.title, p.slug_id, s.name AS space_name, s.slug AS space_slug, p.updated_at
      FROM pages p
      JOIN spaces s ON s.id = p.space_id
      WHERE p.deleted_at IS NULL AND s.deleted_at IS NULL
      ORDER BY p.updated_at DESC
      LIMIT ${limit}
    `;
  }

  if (name === "search_pages") {
    const pattern = `%${String(args.query || "").trim()}%`;
    return await sql`
      SELECT p.id, p.title, p.slug_id, s.slug AS space_slug, LEFT(COALESCE(p.text_content, ''), 300) AS snippet
      FROM pages p
      JOIN spaces s ON s.id = p.space_id
      WHERE p.deleted_at IS NULL AND s.deleted_at IS NULL
        AND (p.title ILIKE ${pattern} OR p.text_content ILIKE ${pattern})
      ORDER BY p.updated_at DESC
      LIMIT 25
    `;
  }

  if (name === "read_page") {
    const pageRow = await resolvePageRow(sql, args.slugOrId);
    if (!pageRow) {
      throw new Error(`Page not found: ${args.slugOrId}`);
    }
    const details = await sql`
      SELECT p.id, p.title, p.slug_id, s.name AS space_name, s.slug AS space_slug, p.text_content, p.updated_at
      FROM pages p
      JOIN spaces s ON s.id = p.space_id
      WHERE p.id = ${pageRow.id}
      LIMIT 1
    `;
    const backlinks = await sql`
      SELECT src.id, src.title, src.slug_id
      FROM backlinks b
      JOIN pages src ON src.id = b.source_page_id
      WHERE b.target_page_id = ${pageRow.id} AND src.deleted_at IS NULL
    `;
    return { ...details[0], backlinks };
  }

  if (name === "get_knowledge_graph") {
    const nodes = await sql`
      SELECT p.id, p.title, p.slug_id, s.name AS space_name, s.slug AS space_slug
      FROM pages p
      JOIN spaces s ON s.id = p.space_id
      WHERE p.deleted_at IS NULL AND s.deleted_at IS NULL
      LIMIT 300
    `;
    const edges = await sql`
      SELECT source_page_id AS source, target_page_id AS target, 'link' AS kind FROM backlinks
      UNION ALL
      SELECT parent_page_id AS source, id AS target, 'parent' AS kind FROM pages WHERE parent_page_id IS NOT NULL AND deleted_at IS NULL
    `;
    return { nodes, edges };
  }

  if (name === "create_space") {
    const { baseUrl, cookie } = await getLocalApiCookie();
    const cleanName = String(args.name || "").trim();
    const slug =
      String(args.slug || "")
        .replace(/[^a-zA-Z0-9]/g, "")
        .slice(0, 24) ||
      cleanName
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "")
        .slice(0, 18) ||
      `space${Date.now().toString().slice(-4)}`;
    const res = await httpPostJson(
      baseUrl,
      "/api/spaces/create",
      { name: cleanName, slug, description: args.description || "" },
      cookie,
    );
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Failed to create space (HTTP ${res.status}): ${res.body}`);
    }
    return JSON.parse(res.body).data;
  }

  if (name === "update_space") {
    const { baseUrl, cookie } = await getLocalApiCookie();
    const space = await resolveSpaceRow(sql, args.spaceIdOrSlug);
    if (!space) throw new Error(`Space not found: ${args.spaceIdOrSlug}`);
    const res = await httpPostJson(
      baseUrl,
      "/api/spaces/update",
      {
        spaceId: space.id,
        name: args.name || space.name,
        slug: space.slug,
        description: args.description !== undefined ? args.description : undefined,
      },
      cookie,
    );
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Failed to update space (HTTP ${res.status}): ${res.body}`);
    }
    return JSON.parse(res.body).data;
  }

  if (name === "delete_space") {
    if (args.confirmDelete !== true) {
      throw new Error(
        "Non-destructive guard: Refused to delete Space without explicit user permission (confirmDelete: true).",
      );
    }
    const { baseUrl, cookie } = await getLocalApiCookie();
    const space = await resolveSpaceRow(sql, args.spaceIdOrSlug);
    if (!space) throw new Error(`Space not found: ${args.spaceIdOrSlug}`);
    const res = await httpPostJson(
      baseUrl,
      "/api/spaces/delete",
      { spaceId: space.id },
      cookie,
    );
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Failed to delete space (HTTP ${res.status}): ${res.body}`);
    }
    return { ok: true, trashed: space };
  }

  if (name === "create_page") {
    const { baseUrl, cookie } = await getLocalApiCookie();
    const space = await resolveSpaceRow(sql, args.spaceSlug);
    if (!space) {
      throw new Error(
        args.spaceSlug
          ? `Space not found: ${args.spaceSlug}`
          : "No spaces exist in this workspace.",
      );
    }
    const payload = {
      spaceId: space.id,
      title: String(args.title || "Untitled").trim(),
    };
    if (args.parentPageId) payload.parentPageId = String(args.parentPageId);
    if (args.contentMarkdown) {
      payload.content = String(args.contentMarkdown);
      payload.format = "markdown";
    }
    const res = await httpPostJson(baseUrl, "/api/pages/create", payload, cookie);
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Failed to create page (HTTP ${res.status}): ${res.body}`);
    }
    const created = JSON.parse(res.body).data;
    return {
      ...created,
      url: `${baseUrl}/s/${space.slug}/p/${created.slugId}`,
    };
  }

  if (name === "update_page") {
    const { baseUrl, cookie } = await getLocalApiCookie();
    const pageRow = await resolvePageRow(sql, args.slugOrId);
    if (!pageRow) throw new Error(`Page not found: ${args.slugOrId}`);
    const existingRows = await sql`SELECT text_content FROM pages WHERE id = ${pageRow.id} LIMIT 1`;
    const hasExistingText = String(existingRows?.[0]?.text_content || "").trim().length > 0;
    const payload = { pageId: pageRow.id };
    if (args.title) payload.title = String(args.title);
    let protectedExisting = false;
    if (args.contentMarkdown !== undefined) {
      const opRaw = String(args.operation || "append").toLowerCase();
      let operation = opRaw === "prepend" ? "prepend" : opRaw === "replace" ? "replace" : "append";
      if (operation === "replace" && hasExistingText && args.confirmOverwrite !== true) {
        operation = "append";
        protectedExisting = true;
      }
      payload.content =
        operation === "append" && hasExistingText
          ? `\n\n---\n\n${String(args.contentMarkdown)}`
          : String(args.contentMarkdown);
      payload.format = "markdown";
      payload.operation = operation;
    }
    const res = await httpPostJson(baseUrl, "/api/pages/update", payload, cookie);
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Failed to update page (HTTP ${res.status}): ${res.body}`);
    }
    return {
      ...JSON.parse(res.body).data,
      preservedExistingContent: protectedExisting || payload.operation !== "replace",
      url: `${baseUrl}/s/${pageRow.space_slug}/p/${pageRow.slug_id}`,
    };
  }

  if (name === "move_page") {
    const { baseUrl, cookie } = await getLocalApiCookie();
    const pageRow = await resolvePageRow(sql, args.slugOrId);
    if (!pageRow) throw new Error(`Page not found: ${args.slugOrId}`);
    const targetSpace = await resolveSpaceRow(sql, args.targetSpaceSlug);
    if (!targetSpace) throw new Error(`Target space not found: ${args.targetSpaceSlug}`);
    const res = await httpPostJson(
      baseUrl,
      "/api/pages/move-to-space",
      { pageId: pageRow.id, spaceId: targetSpace.id },
      cookie,
    );
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Failed to move page (HTTP ${res.status}): ${res.body}`);
    }
    return {
      ok: true,
      pageId: pageRow.id,
      targetSpace: targetSpace.slug,
      url: `${baseUrl}/s/${targetSpace.slug}/p/${pageRow.slug_id}`,
    };
  }

  if (name === "delete_page") {
    if (args.confirmDelete !== true) {
      throw new Error(
        "Non-destructive guard: Refused to delete page without explicit user permission (confirmDelete: true).",
      );
    }
    const { baseUrl, cookie } = await getLocalApiCookie();
    const pageRow = await resolvePageRow(sql, args.slugOrId);
    if (!pageRow) throw new Error(`Page not found: ${args.slugOrId}`);
    const res = await httpPostJson(
      baseUrl,
      "/api/pages/delete",
      { pageId: pageRow.id },
      cookie,
    );
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Failed to delete page (HTTP ${res.status}): ${res.body}`);
    }
    return { ok: true, trashed: pageRow };
  }

  throw new Error(`Unknown WeDoc MCP tool: ${name}`);
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

async function handleMessage(msg) {
  if (!msg || typeof msg !== "object") return;
  const { id, method, params } = msg;

  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: {
          name: "wedoc",
          title: `${APP_NAME} Desktop MCP`,
          version: APP_VERSION,
        },
        instructions:
          `Connected to ${APP_NAME} v${APP_VERSION} (${TOOLS.length} tools). You can create/update/delete Spaces and Pages with rich Markdown, create new local Workspaces, query the Knowledge Graph, read active AI Skills, and run live web research.`,
      },
    });
    return;
  }

  if (method === "notifications/initialized" || method === "initialized") {
    return;
  }

  if (method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    return;
  }

  if (method === "tools/call") {
    try {
      const data = await handleToolCall(params?.name, params?.arguments || {});
      send({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
        },
      });
    } catch (err) {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: err?.message || String(err) }],
        },
      });
    }
    return;
  }

  if (id !== undefined) {
    send({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  }
}

let pendingCount = 0;
let stdinClosed = false;

async function maybeShutdown() {
  if (stdinClosed && pendingCount === 0 && sqlInstance) {
    const inst = sqlInstance;
    sqlInstance = null;
    await inst.end({ timeout: 2 }).catch(() => {});
  }
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const parsed = JSON.parse(trimmed);
    pendingCount += 1;
    handleMessage(parsed)
      .catch((err) => {
        if (parsed?.id !== undefined) {
          send({
            jsonrpc: "2.0",
            id: parsed.id,
            error: { code: -32603, message: err?.message || String(err) },
          });
        }
      })
      .finally(() => {
        pendingCount -= 1;
        maybeShutdown();
      });
  } catch (err) {
    send({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: `Parse error: ${err.message}` },
    });
  }
});

rl.on("close", () => {
  stdinClosed = true;
  maybeShutdown();
});
