#!/usr/bin/env node
/**
 * WeDoc MCP Server (Model Context Protocol over stdio JSON-RPC 2.0)
 *
 * Connects Claude Code, Gemini CLI, Antigravity, Cursor, Windsurf, or Claude Desktop
 * directly to your unified WeDoc workspace PostgreSQL database.
 */

const fs = require("fs");
const { createRequire } = require("module");
const os = require("os");
const path = require("path");
const readline = require("readline");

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
    path.join(os.homedir(), "Applications", "WeDoc.app", "Contents", "Resources", "runtime", "apps", "server", "package.json"),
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
      "WeDoc local database URL not found. Open WeDoc Desktop once or set WEDOC_DATABASE_URL.",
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

const TOOLS = [
  {
    name: "wedoc_list_spaces",
    description: "List all spaces (folders) in the WeDoc workspace.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "wedoc_list_pages",
    description: "List pages in the WeDoc workspace, optionally filtered by space slug.",
    inputSchema: {
      type: "object",
      properties: {
        spaceSlug: { type: "string", description: "Optional space slug filter." },
        limit: { type: "number", description: "Maximum number of pages (default 50)." },
      },
    },
  },
  {
    name: "wedoc_search_pages",
    description: "Full-text search across WeDoc page titles and text content.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search keywords." },
      },
      required: ["query"],
    },
  },
  {
    name: "wedoc_read_page",
    description: "Read the full title, space, text content, and backlinks of a WeDoc page by slugId or id.",
    inputSchema: {
      type: "object",
      properties: {
        slugOrId: { type: "string", description: "The page slug_id or UUID." },
      },
      required: ["slugOrId"],
    },
  },
  {
    name: "wedoc_get_graph",
    description: "Get the WeDoc workspace Knowledge Graph (nodes and explicit/parent edges).",
    inputSchema: { type: "object", properties: {} },
  },
];

async function handleToolCall(name, args = {}) {
  const sql = getSql();

  if (name === "wedoc_list_spaces") {
    return await sql`
      SELECT id, name, slug, description, created_at
      FROM spaces
      WHERE deleted_at IS NULL
      ORDER BY name ASC
      LIMIT 100
    `;
  }

  if (name === "wedoc_list_pages") {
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

  if (name === "wedoc_search_pages") {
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

  if (name === "wedoc_read_page") {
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

  if (name === "wedoc_get_graph") {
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

  throw new Error(`Unknown tool: ${name}`);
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
        serverInfo: { name: "wedoc-mcp", version: "2.6.0" },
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

const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const parsed = JSON.parse(trimmed);
    handleMessage(parsed).catch((err) => {
      if (parsed?.id !== undefined) {
        send({
          jsonrpc: "2.0",
          id: parsed.id,
          error: { code: -32603, message: err?.message || String(err) },
        });
      }
    });
  } catch (err) {
    send({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: `Parse error: ${err.message}` },
    });
  }
});

rl.on("close", async () => {
  if (sqlInstance) {
    await sqlInstance.end({ timeout: 2 }).catch(() => {});
  }
});
