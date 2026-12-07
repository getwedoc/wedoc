#!/usr/bin/env node
/**
 * WeDoc Model Context Protocol (MCP) Server (stdio JSON-RPC 2.0)
 * Connects Claude Code, Gemini CLI, Antigravity, Cursor, and Claude Desktop
 * directly to your local WeDoc vault (~/Documents/WeDoc).
 */
const os = require("os");
const path = require("path");
const { LocalVaultStore, htmlToMarkdown, stripHtmlToText, escapeHtml } = require("./local-store");

const VAULT_DIR = process.env.WEDOC_VAULT_DIR || path.join(os.homedir(), "Documents", "WeDoc");
const store = new LocalVaultStore(VAULT_DIR);

const TOOLS = [
  {
    name: "wedoc_list_spaces",
    description: "List all WeDoc spaces with their IDs, names, icons, and colors.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "wedoc_list_pages",
    description: "List pages in the WeDoc vault, optionally filtered by spaceId.",
    inputSchema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "Optional Space ID filter" },
      },
    },
  },
  {
    name: "wedoc_search_pages",
    description: "Full-text search across all WeDoc spaces and pages.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query text" },
        limit: { type: "number", description: "Max results (default 8)" },
      },
      required: ["query"],
    },
  },
  {
    name: "wedoc_read_page",
    description: "Read a WeDoc page as clean Markdown along with its backlinks and outgoing [[wikilinks]].",
    inputSchema: {
      type: "object",
      properties: {
        pageId: { type: "string", description: "Page ID (optional if title is given)" },
        title: { type: "string", description: "Exact page title (optional if pageId is given)" },
      },
    },
  },
  {
    name: "wedoc_create_page",
    description: "Create a new page in the WeDoc vault. Supports [[Wikilinks]] which automatically connect in the Knowledge Graph.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Title of the new page" },
        markdown: { type: "string", description: "Markdown or plain text body (supports [[Page Title]] links)" },
        spaceId: { type: "string", description: "Optional Space ID (defaults to first space)" },
        icon: { type: "string", description: "Optional emoji icon" },
      },
      required: ["title", "markdown"],
    },
  },
  {
    name: "wedoc_update_page",
    description: "Update an existing WeDoc page's title or content.",
    inputSchema: {
      type: "object",
      properties: {
        pageId: { type: "string", description: "Page ID to update" },
        title: { type: "string", description: "Optional new title" },
        markdown: { type: "string", description: "Optional replacement Markdown/text body" },
        appendMarkdown: { type: "string", description: "Optional Markdown/text to append to the end of the page" },
      },
      required: ["pageId"],
    },
  },
  {
    name: "wedoc_get_graph",
    description: "Inspect the WeDoc Knowledge Graph: all nodes, wikilink edges, backlinks, and unlinked mentions.",
    inputSchema: { type: "object", properties: {} },
  },
];

function markdownToSimpleHtml(md) {
  const lines = String(md || "").split("\n");
  const out = [];
  let inList = false;
  let inCode = false;
  let codeBuf = [];

  const formatInline = (text) =>
    escapeHtml(text)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>")
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(
        /\[\[([^\]]+)\]\]/g,
        (_, t) => `<span class="wd-wikilink" data-wikilink="${t}" contenteditable="false">${t}</span>`,
      );

  const flushList = () => {
    if (inList) {
      out.push("</ul>");
      inList = false;
    }
  };

  for (const raw of lines) {
    if (raw.trim().startsWith("```")) {
      flushList();
      if (!inCode) {
        inCode = true;
        codeBuf = [];
      } else {
        out.push(`<pre><code>${escapeHtml(codeBuf.join("\n"))}</code></pre>`);
        inCode = false;
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(raw);
      continue;
    }
    const line = raw.trim();
    if (!line) {
      flushList();
      continue;
    }
    if (line.startsWith("### ")) {
      flushList();
      out.push(`<h3>${formatInline(line.slice(4))}</h3>`);
    } else if (line.startsWith("## ")) {
      flushList();
      out.push(`<h2>${formatInline(line.slice(3))}</h2>`);
    } else if (line.startsWith("# ")) {
      flushList();
      out.push(`<h1>${formatInline(line.slice(2))}</h1>`);
    } else if (line.startsWith("- ") || line.startsWith("* ")) {
      if (!inList) {
        out.push("<ul>");
        inList = true;
      }
      out.push(`<li>${formatInline(line.slice(2))}</li>`);
    } else if (line.startsWith("> ")) {
      flushList();
      out.push(`<blockquote>${formatInline(line.slice(2))}</blockquote>`);
    } else {
      flushList();
      out.push(`<p>${formatInline(line)}</p>`);
    }
  }
  flushList();
  return out.join("\n") || "<p></p>";
}

function executeTool(name, args = {}) {
  const state = store.getState();

  if (name === "wedoc_list_spaces") {
    return state.spaces;
  }

  if (name === "wedoc_list_pages") {
    const pages = args.spaceId
      ? state.pages.filter((p) => p.spaceId === args.spaceId)
      : state.pages;
    return pages.map((p) => ({
      id: p.id,
      spaceId: p.spaceId,
      title: p.title,
      icon: p.icon,
      favorite: p.favorite,
      updatedAt: p.updatedAt,
    }));
  }

  if (name === "wedoc_search_pages") {
    return store.searchPages(args.query || "", args.limit || 8);
  }

  if (name === "wedoc_read_page") {
    const page = args.pageId
      ? state.pages.find((p) => p.id === args.pageId)
      : state.pages.find(
          (p) => p.title.toLowerCase() === String(args.title || "").trim().toLowerCase(),
        );
    if (!page) throw new Error("Page not found.");
    return {
      id: page.id,
      spaceId: page.spaceId,
      title: page.title,
      icon: page.icon,
      updatedAt: page.updatedAt,
      markdown: htmlToMarkdown(page.title, page.content),
      backlinks: state.graph.backlinksByPageId[page.id] || [],
      outgoingLinks: state.graph.outgoingByPageId[page.id] || [],
      unlinkedMentions: state.graph.unlinkedMentionsByPageId[page.id] || [],
    };
  }

  if (name === "wedoc_create_page") {
    const res = store.createPage({
      spaceId: args.spaceId || state.spaces[0]?.id,
      title: args.title,
      icon: args.icon || "📄",
      content: markdownToSimpleHtml(args.markdown || ""),
    });
    return {
      created: true,
      id: res.page.id,
      title: res.page.title,
      spaceId: res.page.spaceId,
    };
  }

  if (name === "wedoc_update_page") {
    const existing = state.pages.find((p) => p.id === args.pageId);
    if (!existing) throw new Error("Page not found.");
    let nextContent = existing.content;
    if (typeof args.markdown === "string") {
      nextContent = markdownToSimpleHtml(args.markdown);
    } else if (typeof args.appendMarkdown === "string") {
      nextContent = `${existing.content || ""}\n${markdownToSimpleHtml(args.appendMarkdown)}`;
    }
    const res = store.updatePage({
      id: existing.id,
      title: args.title,
      content: nextContent,
    });
    return { updated: true, id: res.page.id, title: res.page.title };
  }

  if (name === "wedoc_get_graph") {
    return {
      nodeCount: state.graph.nodes.length,
      edgeCount: state.graph.edges.length,
      nodes: state.graph.nodes,
      edges: state.graph.edges,
    };
  }

  throw new Error(`Unknown tool: ${name}`);
}

function handleJsonRpc(msg) {
  if (!msg || typeof msg !== "object") return null;
  const { id, method, params } = msg;

  // Notifications have no id
  if (method === "notifications/initialized" || id === undefined) {
    return null;
  }

  try {
    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: "wedoc-mcp", version: "2.5.0" },
        },
      };
    }

    if (method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }

    if (method === "tools/list") {
      return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
    }

    if (method === "tools/call") {
      const output = executeTool(params?.name, params?.arguments || {});
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(output, null, 2) }],
        },
      };
    }

    if (method === "resources/list") {
      const state = store.getState();
      return {
        jsonrpc: "2.0",
        id,
        result: {
          resources: state.pages.map((p) => ({
            uri: `wedoc://page/${p.id}`,
            name: p.title,
            mimeType: "text/markdown",
          })),
        },
      };
    }

    if (method === "resources/read") {
      const uri = String(params?.uri || "");
      const pageId = uri.replace(/^wedoc:\/\/page\//, "");
      const state = store.getState();
      const page = state.pages.find((p) => p.id === pageId);
      if (!page) throw new Error(`Resource not found: ${uri}`);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          contents: [
            {
              uri,
              mimeType: "text/markdown",
              text: htmlToMarkdown(page.title, page.content),
            },
          ],
        },
      };
    }

    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  } catch (err) {
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32000, message: err.message || String(err) },
    };
  }
}

// Support both newline-delimited JSON-RPC (standard MCP stdio) and Content-Length framing
let inputBuf = "";
let useContentLength = false;

function writeResponse(resp) {
  if (!resp) return;
  const payload = JSON.stringify(resp);
  if (useContentLength) {
    const len = Buffer.byteLength(payload, "utf8");
    process.stdout.write(`Content-Length: ${len}\r\n\r\n${payload}`);
  } else {
    process.stdout.write(`${payload}\n`);
  }
}

process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  inputBuf += chunk;

  while (true) {
    if (inputBuf.startsWith("Content-Length:")) {
      useContentLength = true;
      const sepIdx = inputBuf.indexOf("\r\n\r\n");
      if (sepIdx === -1) break;
      const header = inputBuf.slice(0, sepIdx);
      const lenMatch = /Content-Length:\s*(\d+)/i.exec(header);
      if (!lenMatch) break;
      const len = Number(lenMatch[1]);
      const bodyStart = sepIdx + 4;
      if (Buffer.byteLength(inputBuf.slice(bodyStart), "utf8") < len) break;
      const body = inputBuf.slice(bodyStart, bodyStart + len);
      inputBuf = inputBuf.slice(bodyStart + len);
      try {
        writeResponse(handleJsonRpc(JSON.parse(body)));
      } catch {}
    } else {
      const nl = inputBuf.indexOf("\n");
      if (nl === -1) break;
      const line = inputBuf.slice(0, nl).trim();
      inputBuf = inputBuf.slice(nl + 1);
      if (!line) continue;
      try {
        writeResponse(handleJsonRpc(JSON.parse(line)));
      } catch {}
    }
  }
});
