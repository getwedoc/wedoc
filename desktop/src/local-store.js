const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const SPACE_COLORS = [
  "#3b82f6",
  "#8b5cf6",
  "#10b981",
  "#f59e0b",
  "#ec4899",
  "#06b6d4",
  "#ef4444",
];

const TEMPLATES = [
  {
    id: "meeting-notes",
    name: "Meeting Notes",
    icon: "🗓️",
    description: "Agenda, attendees, decisions, and action items",
    buildContent: (dateStr) => `
<p><strong>Date:</strong> ${dateStr} · <strong>Attendees:</strong> </p>
<h2>Agenda</h2>
<ul><li>Topic 1</li><li>Topic 2</li></ul>
<h2>Key Decisions</h2>
<div class="wd-callout"><span class="wd-callout-icon">✅</span><div>Record agreed decisions and rationale here.</div></div>
<h2>Action Items</h2>
<ul><li>[ ] Owner — Follow-up task</li><li>[ ] Owner — Next milestone</li></ul>
    `.trim(),
  },
  {
    id: "project-rfc",
    name: "Project Brief / RFC",
    icon: "📐",
    description: "Problem statement, goals, architecture, and milestones",
    buildContent: () => `
<h2>Context &amp; Problem</h2>
<p>Summarize the user problem and why solving it matters right now.</p>
<h2>Goals &amp; Non-Goals</h2>
<ul><li><strong>Goal:</strong> Clear measurable outcome</li><li><strong>Non-Goal:</strong> Out-of-scope item for v1</li></ul>
<h2>Proposed Solution</h2>
<p>Describe architecture, workflows, and link related specs with <code>[[Page Name]]</code>.</p>
<h2>Milestones</h2>
<ul><li>Phase 1 — Prototype &amp; validation</li><li>Phase 2 — Launch &amp; feedback</li></ul>
    `.trim(),
  },
  {
    id: "study-guide",
    name: "Study & Research Notes",
    icon: "🧠",
    description: "Core concepts, key questions, and connected references",
    buildContent: () => `
<h2>Core Concepts</h2>
<ul><li>Concept A — concise explanation</li><li>Concept B — how it connects to Concept A</li></ul>
<h2>Summary in Own Words</h2>
<blockquote>Explain the topic as simply as possible to verify understanding.</blockquote>
<h2>Open Questions &amp; Links</h2>
<ul><li>What needs deeper exploration?</li></ul>
    `.trim(),
  },
  {
    id: "weekly-review",
    name: "Weekly Review",
    icon: "🎯",
    description: "Wins, blockers, and top 3 priorities for next week",
    buildContent: (dateStr) => `
<p><strong>Week of:</strong> ${dateStr}</p>
<h2>Top Wins</h2>
<ul><li>Completed key deliverable</li></ul>
<h2>Lessons &amp; Blockers</h2>
<ul><li>What slowed us down and how to fix it</li></ul>
<h2>Next Week's Top 3 Priorities</h2>
<ul><li>Priority 1</li><li>Priority 2</li><li>Priority 3</li></ul>
    `.trim(),
  },
  {
    id: "api-spec",
    name: "Technical / API Spec",
    icon: "🛠️",
    description: "Endpoints, payloads, edge cases, and verification plan",
    buildContent: () => `
<h2>Overview</h2>
<p>Service responsibility and consumer contracts.</p>
<h2>Endpoint Contract</h2>
<pre><code>POST /api/v1/resource
{
  "name": "example",
  "enabled": true
}</code></pre>
<h2>Error Handling &amp; Verification</h2>
<ul><li>Validate inputs and return structured 4xx errors</li><li>Automated integration test coverage</li></ul>
    `.trim(),
  },
];

function slugify(text) {
  return (
    String(text || "untitled")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "untitled"
  );
}

function makeId(prefix = "pg") {
  return `${prefix}_${crypto.randomBytes(6).toString("hex")}`;
}

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function stripHtmlToText(html) {
  return decodeHtmlEntities(
    String(html || "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|h[1-6]|blockquote|pre)>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  );
}

function extractWikilinks(textOrHtml) {
  const rawHtml = String(textOrHtml || "");
  const found = new Set();

  const attrRe = /data-wikilink="([^"]+)"/g;
  let m;
  while ((m = attrRe.exec(rawHtml)) !== null) {
    const target = decodeHtmlEntities(m[1]).trim();
    if (target) found.add(target);
  }

  const withoutCode = rawHtml
    .replace(/<pre[^>]*>[\s\S]*?<\/pre>/gi, " ")
    .replace(/<code[^>]*>[\s\S]*?<\/code>/gi, " ");
  const plain = stripHtmlToText(withoutCode);

  const re = /\[\[([^\]|]+?)(?:\|[^\]]+)?\]\]/g;
  while ((m = re.exec(plain)) !== null) {
    const target = decodeHtmlEntities(m[1]).trim();
    if (target) found.add(target);
  }
  return Array.from(found);
}

function extractSnippet(textOrHtml, targetTitle) {
  const plain = stripHtmlToText(textOrHtml);
  const idx = plain.toLowerCase().indexOf(targetTitle.toLowerCase());
  if (idx === -1) return plain.slice(0, 140);
  const start = Math.max(0, idx - 55);
  const end = Math.min(plain.length, idx + targetTitle.length + 85);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < plain.length ? "…" : "";
  return `${prefix}${plain.slice(start, end).replace(/\s+/g, " ").trim()}${suffix}`;
}

function htmlToMarkdown(title, html) {
  let md = String(html || "");
  md = md.replace(/<div[^>]*class="wd-diagram-block"[^>]*data-mermaid="([^"]*)"[^>]*>[\s\S]*?<\/div>\s*<\/div>/gi, (_, mmd) => {
    return `\n\`\`\`mermaid\n${decodeHtmlEntities(mmd)}\n\`\`\`\n\n`;
  });
  md = md.replace(/<span[^>]*data-wikilink="([^"]+)"[^>]*>.*?<\/span>/gi, "[[$1]]");
  md = md.replace(/<img[^>]*src="([^"]+)"[^>]*alt="([^"]*)"[^>]*\/?>/gi, "![$2]($1)\n\n");
  md = md.replace(/<h1[^>]*>(.*?)<\/h1>/gi, "# $1\n\n");
  md = md.replace(/<h2[^>]*>(.*?)<\/h2>/gi, "## $1\n\n");
  md = md.replace(/<h3[^>]*>(.*?)<\/h3>/gi, "### $1\n\n");
  md = md.replace(/<blockquote[^>]*>(.*?)<\/blockquote>/gis, (_, inner) => {
    return (
      stripHtmlToText(inner)
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n") + "\n\n"
    );
  });
  md = md.replace(/<pre[^>]*><code[^>]*>(.*?)<\/code><\/pre>/gis, "```\n$1\n```\n\n");
  md = md.replace(/<li[^>]*>(.*?)<\/li>/gi, "- $1\n");
  md = md.replace(/<strong[^>]*>(.*?)<\/strong>/gi, "**$1**");
  md = md.replace(/<b[^>]*>(.*?)<\/b>/gi, "**$1**");
  md = md.replace(/<em[^>]*>(.*?)<\/em>/gi, "*$1*");
  md = md.replace(/<i[^>]*>(.*?)<\/i>/gi, "*$1*");
  md = md.replace(/<code[^>]*>(.*?)<\/code>/gi, "`$1`");
  md = md.replace(/<hr\s*\/?>/gi, "\n---\n\n");
  md = md.replace(/<br\s*\/?>/gi, "\n");
  md = md.replace(/<\/(p|div)>/gi, "\n\n");
  md = md.replace(/<[^>]+>/g, "");
  md = decodeHtmlEntities(md).replace(/\n{3,}/g, "\n\n").trim();
  return `# ${title}\n\n${md}\n`;
}

function buildStandaloneHtmlDocument(page, space, backlinks = []) {
  const safeTitle = escapeHtml(page.title);
  const safeSpace = escapeHtml(space?.name || "WeDoc");
  const updated = new Date(page.updatedAt || Date.now()).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
  const backlinkSection = backlinks.length
    ? `<section class="backlinks"><h3>Connected Pages</h3><ul>${backlinks
        .map((b) => `<li><strong>${escapeHtml(b.icon || "📄")} ${escapeHtml(b.title)}</strong> — ${escapeHtml(b.snippet || "")}</li>`)
        .join("")}</ul></section>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle} — WeDoc</title>
  <style>
    :root { --bg: #ffffff; --text: #0f172a; --muted: #64748b; --border: #e2e8f0; --code: #f1f5f9; --accent: #2563eb; --accent-soft: #eff6ff; }
    @media (prefers-color-scheme: dark) {
      :root { --bg: #0b0f19; --text: #f1f5f9; --muted: #94a3b8; --border: #1e293b; --code: #111827; --accent: #60a5fa; --accent-soft: rgba(59,130,246,0.14); }
    }
    @media print { :root { --bg: #ffffff; --text: #0f172a; --muted: #475569; --border: #cbd5e1; --code: #f8fafc; --accent: #1d4ed8; --accent-soft: #eff6ff; } }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif; background: var(--bg); color: var(--text); line-height: 1.7; padding: 48px 24px 72px; }
    article { max-width: 780px; margin: 0 auto; }
    .meta { font-size: 13px; color: var(--muted); margin-bottom: 10px; display: flex; gap: 10px; align-items: center; }
    h1.doc-title { margin: 0 0 26px; font-size: 36px; line-height: 1.15; letter-spacing: -0.03em; }
    h1, h2, h3 { letter-spacing: -0.02em; }
    h2 { margin-top: 28px; font-size: 22px; border-bottom: 1px solid var(--border); padding-bottom: 6px; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.88em; background: var(--code); padding: 2px 6px; border-radius: 5px; }
    pre { background: var(--code); border: 1px solid var(--border); padding: 14px 16px; border-radius: 10px; overflow-x: auto; }
    pre code { background: none; padding: 0; }
    blockquote { margin: 16px 0; padding: 10px 16px; border-left: 3px solid var(--accent); background: var(--accent-soft); border-radius: 0 8px 8px 0; }
    .wd-callout { display: flex; gap: 10px; padding: 14px 16px; margin: 16px 0; border-radius: 10px; border: 1px solid var(--border); background: var(--accent-soft); }
    .wd-wikilink { display: inline-block; padding: 1px 8px; border-radius: 6px; background: var(--accent-soft); color: var(--accent); font-weight: 600; font-size: 0.94em; }
    .wd-diagram-block { margin: 18px 0; padding: 16px; border: 1px solid var(--border); border-radius: 12px; background: var(--code); overflow-x: auto; }
    .wd-diagram-block svg { max-width: 100%; height: auto; display: block; margin: 0 auto; }
    img { max-width: 100%; border-radius: 10px; }
    .backlinks { margin-top: 44px; padding-top: 20px; border-top: 1px solid var(--border); font-size: 14px; color: var(--muted); }
    footer { max-width: 780px; margin: 48px auto 0; padding-top: 16px; border-top: 1px solid var(--border); font-size: 12px; color: var(--muted); }
  </style>
</head>
<body>
  <article>
    <div class="meta"><span>${escapeHtml(space?.icon || "📘")} ${safeSpace}</span><span>·</span><span>Updated ${updated}</span></div>
    <h1 class="doc-title">${escapeHtml(page.icon || "📄")} ${safeTitle}</h1>
    <div class="content">${page.content || ""}</div>
    ${backlinkSection}
  </article>
  <footer>Exported with WeDoc · https://getwedoc.github.io/</footer>
</body>
</html>`;
}

class LocalVaultStore {
  constructor(vaultDir) {
    this.vaultDir = vaultDir;
    this.metaDir = path.join(vaultDir, ".wedoc");
    this.assetsDir = path.join(this.metaDir, "assets");
    this.dbFile = path.join(this.metaDir, "vault.json");
    this.ensureInitialized();
  }

  ensureInitialized() {
    fs.mkdirSync(this.assetsDir, { recursive: true });
    if (!fs.existsSync(this.dbFile)) {
      const seed = this.createStarterVault();
      this.saveData(seed);
      this.syncAllMarkdownFiles(seed);
    }
  }

  createStarterVault() {
    const now = new Date().toISOString();
    const spaceWelcome = "sp_getting_started";
    const spaceProjects = "sp_projects";

    const pages = [
      {
        id: "pg_welcome",
        spaceId: spaceWelcome,
        parentId: null,
        title: "Welcome to WeDoc",
        icon: "📘",
        favorite: true,
        content: `
<p>Welcome to <strong>WeDoc</strong> — your fast, private, offline-first knowledge base with a built-in visual knowledge graph, private AI assistant, MCP integration, and instant LAN Wi-Fi collaboration. No Docker, no terminal, no sign-up required.</p>
<div class="wd-callout"><span class="wd-callout-icon">✨</span><div><strong>Zero setup, 100% yours:</strong> Every page you write here is saved locally in <code>~/Documents/WeDoc</code> as clean portable Markdown, ready whenever you are.</div></div>
<h2>Explore Your Connected Workspace</h2>
<ul>
  <li>Read the <span class="wd-wikilink" data-wikilink="Quick Start Guide" contenteditable="false">Quick Start Guide</span> to master slash commands, Split View, Zen Mode, and Quick Capture.</li>
  <li>Press <code>⌘G</code> or open <span class="wd-wikilink" data-wikilink="Knowledge Graph" contenteditable="false">Knowledge Graph</span> to visualize how your notes connect and discover unlinked mentions.</li>
  <li>Try <strong>LAN Wi-Fi Share</strong> in the top bar to co-edit live with anyone on the same Wi-Fi — zero cloud needed.</li>
  <li>Press <code>⌘J</code> for the private <strong>AI Assistant</strong> (Ollama, Gemini, Claude, OpenAI) or copy your <strong>MCP config</strong> for Claude Code &amp; Gemini CLI.</li>
  <li>Explore <span class="wd-wikilink" data-wikilink="Project Ideas" contenteditable="false">Project Ideas</span> to see cross-space linking and Outline → Diagram in action.</li>
</ul>
<h2>Try Creating a Link Right Now</h2>
<p>Type <code>[[</code> anywhere on this page to link to an existing note or spin up a brand-new connected page on the fly.</p>
        `.trim(),
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "pg_quickstart",
        spaceId: spaceWelcome,
        parentId: "pg_welcome",
        title: "Quick Start Guide",
        icon: "⚡",
        favorite: false,
        content: `
<p>Everything in WeDoc is designed for speed and effortless flow. Start typing, format naturally, and connect ideas as you think.</p>
<h2>Essential Shortcuts</h2>
<ul>
  <li><code>⌘K</code> — Instant Search &amp; Command Palette across all spaces</li>
  <li><code>⌘G</code> — Toggle the interactive <span class="wd-wikilink" data-wikilink="Knowledge Graph" contenteditable="false">Knowledge Graph</span></li>
  <li><code>⌘J</code> — Open Private AI Assistant (Ollama + BYOK + MCP)</li>
  <li><code>⌘\\</code> — Toggle Side-by-Side Split View (or <code>⌥+Click</code> any wikilink)</li>
  <li><code>⌘⇧F</code> — Toggle distraction-free Zen Focus Mode</li>
  <li><code>⌘⇧Space</code> — Global macOS Quick Capture scratchpad from any app</li>
  <li><code>⌘D</code> — Open or create Today's Daily Note</li>
  <li><code>[[</code> — Insert a bidirectional wikilink · <code>/</code> — Open Slash Block Menu</li>
</ul>
<blockquote>Tip: Click <strong>Outline → Diagram</strong> in the toolbar to convert any page's headings and bullets into a crisp flowchart or mindmap automatically.</blockquote>
<p>Return to <span class="wd-wikilink" data-wikilink="Welcome to WeDoc" contenteditable="false">Welcome to WeDoc</span> or jump into <span class="wd-wikilink" data-wikilink="Product Roadmap" contenteditable="false">Product Roadmap</span>.</p>
        `.trim(),
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "pg_graph",
        spaceId: spaceWelcome,
        parentId: null,
        title: "Knowledge Graph",
        icon: "🕸️",
        favorite: true,
        content: `
<p>Just like the connected nodes in the WeDoc emblem, great ideas rarely live in isolation. Every time you write <code>[[Page Name]]</code>, WeDoc links those concepts together in real time.</p>
<h2>How the Graph Works</h2>
<ul>
  <li><strong>Node size</strong> scales automatically with how many connections a page has.</li>
  <li><strong>Colors</strong> represent different Spaces so you can spot cross-team bridges immediately.</li>
  <li><strong>Unlinked Mentions</strong> automatically surface pages that mention this title in plain text so you can link them in 1 click.</li>
  <li><strong>Local Focus &amp; PNG Export:</strong> Filter to 1-hop neighbors around the active page or export the graph as a PNG image.</li>
</ul>
<div class="wd-callout"><span class="wd-callout-icon">🔗</span><div>Notice how this page links to <span class="wd-wikilink" data-wikilink="Welcome to WeDoc" contenteditable="false">Welcome to WeDoc</span>, <span class="wd-wikilink" data-wikilink="Project Ideas" contenteditable="false">Project Ideas</span>, and <span class="wd-wikilink" data-wikilink="Product Roadmap" contenteditable="false">Product Roadmap</span> — press <code>⌘G</code> to watch those bridges light up!</div></div>
        `.trim(),
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "pg_lan",
        spaceId: spaceWelcome,
        parentId: null,
        title: "LAN Wi-Fi Collaboration",
        icon: "📡",
        favorite: false,
        content: `
<p>Collaborate with anyone on the same Wi-Fi network without creating accounts, paying for cloud seats, or setting up Docker.</p>
<h2>How to Co-Edit Over Local Wi-Fi</h2>
<ul>
  <li>Click <strong>📡 Wi-Fi Share</strong> in the top bar to start your instant local session.</li>
  <li>Share the local URL, 6-digit PIN, or scannable QR code with teammates on the same Wi-Fi.</li>
  <li>Teammates open it in any browser (Mac, Windows, iPad, phone) — edits sync live over WebSockets straight into your WeDoc workspace.</li>
  <li>Toggle between <strong>Live Co-Edit</strong> and <strong>Read-Only Presentation</strong> mode anytime.</li>
</ul>
<p>Back to <span class="wd-wikilink" data-wikilink="Welcome to WeDoc" contenteditable="false">Welcome to WeDoc</span> · Also explore <span class="wd-wikilink" data-wikilink="Quick Start Guide" contenteditable="false">Quick Start Guide</span>.</p>
        `.trim(),
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "pg_ideas",
        spaceId: spaceProjects,
        parentId: null,
        title: "Project Ideas",
        icon: "🚀",
        favorite: false,
        content: `
<p>Use spaces to keep personal notes, research, and team specs organized while still linking freely across boundaries. Notice how mentioning Knowledge Graph in plain text shows up as an Unlinked Mention automatically!</p>
<h2>Active Brainstorm</h2>
<ul>
  <li>Turn outlines into visual diagrams using Outline → Diagram</li>
  <li>Draft milestones inside <span class="wd-wikilink" data-wikilink="Product Roadmap" contenteditable="false">Product Roadmap</span></li>
  <li>Share specs instantly via PDF, standalone HTML, or <span class="wd-wikilink" data-wikilink="LAN Wi-Fi Collaboration" contenteditable="false">LAN Wi-Fi Collaboration</span></li>
</ul>
<p>Linked from <span class="wd-wikilink" data-wikilink="Welcome to WeDoc" contenteditable="false">Welcome to WeDoc</span>.</p>
        `.trim(),
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "pg_roadmap",
        spaceId: spaceProjects,
        parentId: "pg_ideas",
        title: "Product Roadmap",
        icon: "🗺️",
        favorite: false,
        content: `
<p>Track key initiatives and connect specs back to <span class="wd-wikilink" data-wikilink="Project Ideas" contenteditable="false">Project Ideas</span> and <span class="wd-wikilink" data-wikilink="LAN Wi-Fi Collaboration" contenteditable="false">LAN Wi-Fi Collaboration</span>.</p>
<h2>Release Milestones</h2>
<ul>
  <li><strong>v2.0:</strong> Zero-Setup Local Workspace + Visual Knowledge Graph &amp; Wikilinks</li>
  <li><strong>v2.5:</strong> Outline→Diagram, Unlinked Mentions, Private AI (Ollama + BYOK + MCP), Quick Capture, Split View, Zen Mode, PDF/HTML Export &amp; LAN Wi-Fi Live Co-Editing</li>
  <li><strong>v3.0:</strong> Optional WeDoc Cloud Sync &amp; Hosted Team Workspaces</li>
</ul>
        `.trim(),
        createdAt: now,
        updatedAt: now,
      },
    ];

    return {
      version: 3,
      spaces: [
        {
          id: spaceWelcome,
          name: "Getting Started",
          icon: "📘",
          color: "#3b82f6",
          createdAt: now,
        },
        {
          id: spaceProjects,
          name: "Projects",
          icon: "🚀",
          color: "#8b5cf6",
          createdAt: now,
        },
      ],
      pages,
      lastPageId: "pg_welcome",
    };
  }

  loadData() {
    try {
      const raw = fs.readFileSync(this.dbFile, "utf8");
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed.spaces) || !Array.isArray(parsed.pages)) {
        throw new Error("Invalid vault");
      }
      return parsed;
    } catch {
      const seed = this.createStarterVault();
      this.saveData(seed);
      return seed;
    }
  }

  saveData(data) {
    fs.mkdirSync(this.metaDir, { recursive: true });
    fs.writeFileSync(this.dbFile, JSON.stringify(data, null, 2), "utf8");
  }

  syncPageMarkdown(space, page) {
    try {
      const spaceFolder = path.join(this.vaultDir, slugify(space?.name || "general"));
      fs.mkdirSync(spaceFolder, { recursive: true });
      const mdPath = path.join(spaceFolder, `${slugify(page.title)}-${page.id.slice(-4)}.md`);
      fs.writeFileSync(mdPath, htmlToMarkdown(page.title, page.content), "utf8");
    } catch (err) {
      console.error("Failed to sync markdown mirror:", err);
    }
  }

  syncAllMarkdownFiles(data) {
    const spaceById = new Map(data.spaces.map((s) => [s.id, s]));
    for (const page of data.pages) {
      this.syncPageMarkdown(spaceById.get(page.spaceId), page);
    }
  }

  getTemplates() {
    return TEMPLATES.map((t) => ({
      id: t.id,
      name: t.name,
      icon: t.icon,
      description: t.description,
    }));
  }

  getState() {
    const data = this.loadData();
    return {
      vaultDir: this.vaultDir,
      spaces: data.spaces,
      pages: data.pages,
      lastPageId: data.lastPageId,
      templates: this.getTemplates(),
      graph: this.buildGraph(data),
    };
  }

  buildGraph(dataInput) {
    const data = dataInput || this.loadData();
    const spaceById = new Map(data.spaces.map((s) => [s.id, s]));
    const pageByTitleLower = new Map(
      data.pages.map((p) => [p.title.trim().toLowerCase(), p]),
    );

    const degree = new Map();
    const backlinksByPageId = {};
    const outgoingByPageId = {};
    const unlinkedMentionsByPageId = {};
    const linkedPairs = new Set();
    const edges = [];
    const ghostNodesMap = new Map();

    for (const p of data.pages) {
      degree.set(p.id, 0);
      backlinksByPageId[p.id] = [];
      outgoingByPageId[p.id] = [];
      unlinkedMentionsByPageId[p.id] = [];
    }

    for (const page of data.pages) {
      const targets = extractWikilinks(page.content);
      const seenTargets = new Set();

      for (const rawTarget of targets) {
        const key = rawTarget.trim().toLowerCase();
        if (!key || seenTargets.has(key)) continue;
        seenTargets.add(key);

        const targetPage = pageByTitleLower.get(key);
        if (targetPage && targetPage.id !== page.id) {
          edges.push({
            source: page.id,
            target: targetPage.id,
            unresolved: false,
          });
          linkedPairs.add(`${page.id}->${targetPage.id}`);
          degree.set(page.id, (degree.get(page.id) || 0) + 1);
          degree.set(targetPage.id, (degree.get(targetPage.id) || 0) + 1);

          outgoingByPageId[page.id].push({
            id: targetPage.id,
            title: targetPage.title,
            icon: targetPage.icon,
            spaceId: targetPage.spaceId,
            exists: true,
          });

          backlinksByPageId[targetPage.id].push({
            id: page.id,
            title: page.title,
            icon: page.icon,
            spaceId: page.spaceId,
            snippet: extractSnippet(page.content, targetPage.title),
          });
        } else if (!targetPage) {
          const ghostId = `ghost_${slugify(rawTarget)}`;
          if (!ghostNodesMap.has(ghostId)) {
            ghostNodesMap.set(ghostId, {
              id: ghostId,
              title: rawTarget,
              icon: "◌",
              spaceId: null,
              color: "#64748b",
              degree: 0,
              unresolved: true,
            });
          }
          ghostNodesMap.get(ghostId).degree += 1;
          degree.set(page.id, (degree.get(page.id) || 0) + 1);
          edges.push({
            source: page.id,
            target: ghostId,
            unresolved: true,
          });
          outgoingByPageId[page.id].push({
            id: null,
            title: rawTarget,
            icon: "+",
            spaceId: page.spaceId,
            exists: false,
          });
        }
      }
    }

    // Detect Unlinked Mentions (plain text mentions of another page's title without [[wikilink]])
    for (const sourcePage of data.pages) {
      const strippedHtml = String(sourcePage.content || "")
        .replace(/<span[^>]*data-wikilink="[^"]+"[^>]*>.*?<\/span>/gi, " ")
        .replace(/<pre[^>]*>[\s\S]*?<\/pre>/gi, " ")
        .replace(/<code[^>]*>[\s\S]*?<\/code>/gi, " ");
      const plain = stripHtmlToText(strippedHtml);
      const plainLower = plain.toLowerCase();

      for (const targetPage of data.pages) {
        if (targetPage.id === sourcePage.id) continue;
        if (linkedPairs.has(`${sourcePage.id}->${targetPage.id}`)) continue;
        const t = targetPage.title.trim();
        if (t.length < 4) continue; // Avoid noisy short word false positives
        const idx = plainLower.indexOf(t.toLowerCase());
        if (idx !== -1) {
          unlinkedMentionsByPageId[targetPage.id].push({
            sourcePageId: sourcePage.id,
            title: sourcePage.title,
            icon: sourcePage.icon,
            snippet: extractSnippet(plain, t),
          });
        }
      }
    }

    const nodes = data.pages.map((p) => {
      const sp = spaceById.get(p.spaceId);
      return {
        id: p.id,
        title: p.title,
        icon: p.icon || "📄",
        spaceId: p.spaceId,
        spaceName: sp?.name || "General",
        color: sp?.color || "#3b82f6",
        degree: degree.get(p.id) || 0,
        unresolved: false,
      };
    });

    for (const ghost of ghostNodesMap.values()) {
      nodes.push(ghost);
    }

    return {
      nodes,
      edges,
      backlinksByPageId,
      outgoingByPageId,
      unlinkedMentionsByPageId,
    };
  }

  linkUnlinkedMention({ sourcePageId, targetTitle }) {
    const data = this.loadData();
    const source = data.pages.find((p) => p.id === sourcePageId);
    if (!source) throw new Error("Source page not found");
    const escaped = targetTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // Replace first plain-text occurrence outside HTML tags
    const re = new RegExp(`(?![^<]*>)(${escaped})`, "i");
    const chip = `<span class="wd-wikilink" data-wikilink="${escapeHtml(targetTitle)}" contenteditable="false">${escapeHtml(targetTitle)}</span>`;
    const next = source.content.replace(re, chip);
    if (next !== source.content) {
      source.content = next;
      source.updatedAt = new Date().toISOString();
      this.saveData(data);
      const sp = data.spaces.find((s) => s.id === source.spaceId);
      this.syncPageMarkdown(sp, source);
    }
    return this.getState();
  }

  createSpace({ name, icon = "📁", color }) {
    const data = this.loadData();
    const cleanName = String(name || "").trim() || "Untitled Space";
    const space = {
      id: makeId("sp"),
      name: cleanName,
      icon,
      color: color || SPACE_COLORS[data.spaces.length % SPACE_COLORS.length],
      createdAt: new Date().toISOString(),
    };
    data.spaces.push(space);
    this.saveData(data);
    return { space, state: this.getState() };
  }

  deleteSpace(spaceId) {
    const data = this.loadData();
    if (data.spaces.length <= 1) {
      throw new Error("You must keep at least one space.");
    }
    data.spaces = data.spaces.filter((s) => s.id !== spaceId);
    data.pages = data.pages.filter((p) => p.spaceId !== spaceId);
    if (!data.pages.some((p) => p.id === data.lastPageId)) {
      data.lastPageId = data.pages[0]?.id || null;
    }
    this.saveData(data);
    return this.getState();
  }

  createPage({ spaceId, parentId = null, title = "Untitled Page", icon = "📄", content = "", templateId = null }) {
    const data = this.loadData();
    const targetSpace =
      data.spaces.find((s) => s.id === spaceId) || data.spaces[0];
    const now = new Date().toISOString();
    const dateStr = now.slice(0, 10);

    let finalTitle = String(title || "Untitled Page").trim() || "Untitled Page";
    let finalIcon = icon;
    let finalContent = content || "<p></p>";

    if (templateId) {
      const tpl = TEMPLATES.find((t) => t.id === templateId);
      if (tpl) {
        if (finalTitle === "Untitled Page") finalTitle = `${tpl.name} (${dateStr})`;
        finalIcon = tpl.icon;
        finalContent = tpl.buildContent(dateStr);
      }
    }

    const page = {
      id: makeId("pg"),
      spaceId: targetSpace.id,
      parentId,
      title: finalTitle,
      icon: finalIcon,
      favorite: false,
      content: finalContent,
      createdAt: now,
      updatedAt: now,
    };
    data.pages.push(page);
    data.lastPageId = page.id;
    this.saveData(data);
    this.syncPageMarkdown(targetSpace, page);
    return { page, state: this.getState() };
  }

  getOrCreateDailyNote() {
    const data = this.loadData();
    const today = new Date().toISOString().slice(0, 10);
    const title = `Daily Note — ${today}`;
    const existing = data.pages.find((p) => p.title === title);
    if (existing) {
      data.lastPageId = existing.id;
      this.saveData(data);
      return { page: existing, state: this.getState() };
    }

    let dailySpace = data.spaces.find((s) => s.name === "Daily Notes");
    if (!dailySpace) {
      dailySpace = {
        id: makeId("sp"),
        name: "Daily Notes",
        icon: "📅",
        color: "#10b981",
        createdAt: new Date().toISOString(),
      };
      data.spaces.push(dailySpace);
    }

    const now = new Date().toISOString();
    const page = {
      id: makeId("pg"),
      spaceId: dailySpace.id,
      parentId: null,
      title,
      icon: "📅",
      favorite: false,
      content: `
<p><strong>${new Date().toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" })}</strong></p>
<h2>Top Focus Today</h2>
<ul><li>[ ] Most important task</li><li>[ ] Secondary priority</li></ul>
<h2>Notes &amp; Quick Captures</h2>
<p>Jot ideas here or capture from anywhere with <code>⌘⇧Space</code>.</p>
      `.trim(),
      createdAt: now,
      updatedAt: now,
    };
    data.pages.push(page);
    data.lastPageId = page.id;
    this.saveData(data);
    this.syncPageMarkdown(dailySpace, page);
    return { page, state: this.getState() };
  }

  appendQuickCapture({ text, toDaily = true }) {
    const clean = String(text || "").trim();
    if (!clean) throw new Error("Nothing to capture.");

    let targetPage;
    if (toDaily) {
      targetPage = this.getOrCreateDailyNote().page;
    } else {
      const data = this.loadData();
      let inbox = data.pages.find((p) => p.title === "Quick Capture Inbox");
      if (!inbox) {
        inbox = this.createPage({
          spaceId: data.spaces[0].id,
          title: "Quick Capture Inbox",
          icon: "⚡",
          content: "<p>Fast thoughts captured via <code>⌘⇧Space</code>.</p>",
        }).page;
      }
      targetPage = inbox;
    }

    const data = this.loadData();
    const page = data.pages.find((p) => p.id === targetPage.id);
    const stamp = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    // Convert any [[Page]] typed in quick capture into wikilink chips
    const rendered = escapeHtml(clean).replace(
      /\[\[([^\]]+)\]\]/g,
      (_, t) => `<span class="wd-wikilink" data-wikilink="${t}" contenteditable="false">${t}</span>`,
    );
    page.content = `${page.content || ""}\n<p><strong>${stamp}</strong> — ${rendered}</p>`;
    page.updatedAt = new Date().toISOString();
    this.saveData(data);
    const sp = data.spaces.find((s) => s.id === page.spaceId);
    this.syncPageMarkdown(sp, page);
    return { page, state: this.getState() };
  }

  saveMediaAsset({ filename, base64Data, mimeType }) {
    fs.mkdirSync(this.assetsDir, { recursive: true });
    const ext = path.extname(filename || "") || (mimeType?.includes("webm") ? ".webm" : ".png");
    const safeName = `${Date.now()}-${slugify(path.basename(filename || "asset", ext))}${ext}`;
    const fullPath = path.join(this.assetsDir, safeName);
    const cleanB64 = String(base64Data || "").replace(/^data:[^;]+;base64,/, "");
    fs.writeFileSync(fullPath, Buffer.from(cleanB64, "base64"));
    return { filePath: fullPath, fileUrl: `file://${fullPath}`, filename: safeName };
  }

  updatePage({ id, title, icon, content, favorite, spaceId }) {
    const data = this.loadData();
    const page = data.pages.find((p) => p.id === id);
    if (!page) throw new Error("Page not found");

    const oldTitle = page.title;
    if (typeof title === "string") page.title = title.trim() || "Untitled Page";
    if (typeof icon === "string") page.icon = icon;
    if (typeof content === "string") page.content = content;
    if (typeof favorite === "boolean") page.favorite = favorite;
    if (typeof spaceId === "string") page.spaceId = spaceId;
    page.updatedAt = new Date().toISOString();
    data.lastPageId = page.id;

    if (typeof title === "string" && oldTitle && oldTitle !== page.title) {
      const escapedOld = oldTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const attrRe = new RegExp(`data-wikilink="${escapedOld}"`, "gi");
      const textChipRe = new RegExp(
        `(<span[^>]*data-wikilink="${escapedOld}"[^>]*>)${escapedOld}(<\\/span>)`,
        "gi",
      );
      const rawRe = new RegExp(`\\[\\[${escapedOld}\\]\\]`, "gi");
      for (const other of data.pages) {
        if (other.id === page.id) continue;
        let updated = other.content;
        updated = updated.replace(textChipRe, `$1${page.title}$2`);
        updated = updated.replace(attrRe, `data-wikilink="${page.title}"`);
        updated = updated.replace(rawRe, `[[${page.title}]]`);
        if (updated !== other.content) {
          other.content = updated;
          other.updatedAt = page.updatedAt;
        }
      }
    }

    this.saveData(data);
    const space = data.spaces.find((s) => s.id === page.spaceId);
    this.syncPageMarkdown(space, page);
    return { page, state: this.getState() };
  }

  deletePage(pageId) {
    const data = this.loadData();
    for (const p of data.pages) {
      if (p.parentId === pageId) p.parentId = null;
    }
    data.pages = data.pages.filter((p) => p.id !== pageId);
    if (data.lastPageId === pageId) {
      data.lastPageId = data.pages[0]?.id || null;
    }
    this.saveData(data);
    return this.getState();
  }

  setLastPage(pageId) {
    const data = this.loadData();
    data.lastPageId = pageId;
    this.saveData(data);
    return { ok: true };
  }

  searchPages(query, limit = 8) {
    const data = this.loadData();
    const q = String(query || "").trim().toLowerCase();
    const tokens = q.split(/\s+/).filter((t) => t.length > 1);
    const spaceById = new Map(data.spaces.map((s) => [s.id, s]));

    const scored = data.pages.map((p) => {
      const plain = stripHtmlToText(p.content);
      const titleLower = p.title.toLowerCase();
      const bodyLower = plain.toLowerCase();
      let score = 0;
      if (!q) score = 1;
      else {
        if (titleLower.includes(q)) score += 10;
        if (bodyLower.includes(q)) score += 5;
        for (const tok of tokens) {
          if (titleLower.includes(tok)) score += 4;
          if (bodyLower.includes(tok)) score += 1.5;
        }
      }
      return {
        id: p.id,
        title: p.title,
        icon: p.icon,
        spaceId: p.spaceId,
        spaceName: spaceById.get(p.spaceId)?.name || "General",
        score,
        excerpt: plain.slice(0, 600),
        updatedAt: p.updatedAt,
      };
    });

    return scored
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  exportPageMarkdown(pageId) {
    const data = this.loadData();
    const page = data.pages.find((p) => p.id === pageId);
    if (!page) throw new Error("Page not found");
    return {
      filename: `${slugify(page.title)}.md`,
      markdown: htmlToMarkdown(page.title, page.content),
    };
  }

  exportPageHtml(pageId) {
    const data = this.loadData();
    const page = data.pages.find((p) => p.id === pageId);
    if (!page) throw new Error("Page not found");
    const space = data.spaces.find((s) => s.id === page.spaceId);
    const graph = this.buildGraph(data);
    return {
      filename: `${slugify(page.title)}.html`,
      html: buildStandaloneHtmlDocument(page, space, graph.backlinksByPageId[page.id] || []),
    };
  }
}

module.exports = {
  LocalVaultStore,
  TEMPLATES,
  htmlToMarkdown,
  stripHtmlToText,
  escapeHtml,
  buildStandaloneHtmlDocument,
};
