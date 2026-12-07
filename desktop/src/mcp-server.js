#!/usr/bin/env node
/**
 * WeDoc MCP Server (Model Context Protocol over stdio JSON-RPC 2.0)
 *
 * Clean, Blender-MCP-style integration for WeDoc Desktop.
 * Server ID: wedoc (WeDoc v2.6.1)
 *
 * Works with Claude Code, Gemini CLI, Antigravity, Cursor, Windsurf, and Claude Desktop.
 */

const fs = require("fs");
const http = require("http");
const { createRequire } = require("module");
const os = require("os");
const path = require("path");
const readline = require("readline");

const APP_NAME = "WeDoc";
const APP_VERSION = "2.6.2";

const USER_DATA_DIR =
  process.env.WEDOC_DATA_DIR ||
  path.join(os.homedir(), "Library", "Application Support", "WeDoc");

function loadRuntimeConfig() {
  try {
    const p = path.join(USER_DATA_DIR, "wedoc-runtime.json");
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, "utf8"));
    }
  } catch {}
  return {};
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
        timeout: 10000,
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

const TOOLS = [
  {
    name: "get_workspace_info",
    description:
      "Get WeDoc app version, active workspace name, local save folder, live URL, and space/page counts.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "list_spaces",
    description: "List all spaces (folders) in the active WeDoc workspace.",
    inputSchema: { type: "object", properties: {} },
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
        slugOrId: { type: "string", description: "Page slug_id or UUID." },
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
    name: "create_page",
    description: "Create a new document page inside a WeDoc Space in real time.",
    inputSchema: {
      type: "object",
      properties: {
        spaceSlug: {
          type: "string",
          description: "Target space slug (defaults to first available space if omitted).",
        },
        title: { type: "string", description: "Page title." },
        parentPageId: { type: "string", description: "Optional parent page UUID." },
      },
      required: ["title"],
    },
  },
];

async function handleToolCall(name, args = {}) {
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
        WHERE p.deleted_at IS NULL AND s.deleted_at IS NULL AND s.slug = ${String(args.spaceSlug)}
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
    const key = String(args.slugOrId || "");
    const pages = await sql`
      SELECT p.id, p.title, p.slug_id, s.name AS space_name, s.slug AS space_slug, p.text_content, p.updated_at
      FROM pages p
      JOIN spaces s ON s.id = p.space_id
      WHERE p.deleted_at IS NULL AND (p.slug_id = ${key} OR p.id::text = ${key})
      LIMIT 1
    `;
    if (!pages.length) {
      throw new Error(`Page not found: ${key}`);
    }
    const page = pages[0];
    const backlinks = await sql`
      SELECT src.id, src.title, src.slug_id
      FROM backlinks b
      JOIN pages src ON src.id = b.source_page_id
      WHERE b.target_page_id = ${page.id} AND src.deleted_at IS NULL
    `;
    return { ...page, backlinks };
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

  if (name === "create_page") {
    const { baseUrl, cookie } = await getLocalApiCookie();
    const spaces = args.spaceSlug
      ? await sql`SELECT id, slug FROM spaces WHERE deleted_at IS NULL AND slug = ${String(args.spaceSlug)} LIMIT 1`
      : await sql`SELECT id, slug FROM spaces WHERE deleted_at IS NULL ORDER BY created_at ASC LIMIT 1`;
    if (!spaces.length) {
      throw new Error(
        args.spaceSlug
          ? `Space not found: ${args.spaceSlug}`
          : "No spaces exist in this workspace.",
      );
    }
    const payload = {
      spaceId: spaces[0].id,
      title: String(args.title || "Untitled").trim(),
    };
    if (args.parentPageId) payload.parentPageId = String(args.parentPageId);
    const res = await httpPostJson(baseUrl, "/api/pages/create", payload, cookie);
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Failed to create page (HTTP ${res.status}): ${res.body}`);
    }
    const created = JSON.parse(res.body).data;
    return {
      ...created,
      url: `${baseUrl}/s/${spaces[0].slug}/p/${created.slugId}`,
    };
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
          `Connected to ${APP_NAME} v${APP_VERSION}. Use get_workspace_info, list_spaces, list_pages, search_pages, read_page, get_knowledge_graph, create_space, and create_page to inspect and edit the live WeDoc workspace.`,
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
