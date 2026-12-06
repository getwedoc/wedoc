const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const SPACE_COLORS = [
  "#3b82f6", // blue
  "#8b5cf6", // violet
  "#10b981", // emerald
  "#f59e0b", // amber
  "#ec4899", // pink
  "#06b6d4", // cyan
  "#ef4444", // red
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

function stripHtmlToText(html) {
  return String(html || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|blockquote|pre)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n")
    .trim();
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

function extractWikilinks(textOrHtml) {
  const rawHtml = String(textOrHtml || "");
  const found = new Set();

  // Match rendered wikilink chip data-target attributes first
  const attrRe = /data-wikilink="([^"]+)"/g;
  let m;
  while ((m = attrRe.exec(rawHtml)) !== null) {
    const target = decodeHtmlEntities(m[1]).trim();
    if (target) found.add(target);
  }

  // Strip code/pre blocks so literal examples like `[[Page Name]]` aren't treated as links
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
  md = md.replace(/<span[^>]*data-wikilink="([^"]+)"[^>]*>.*?<\/span>/gi, "[[$1]]");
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
  md = md
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return `# ${title}\n\n${md}\n`;
}

class LocalVaultStore {
  constructor(vaultDir) {
    this.vaultDir = vaultDir;
    this.metaDir = path.join(vaultDir, ".wedoc");
    this.dbFile = path.join(this.metaDir, "vault.json");
    this.ensureInitialized();
  }

  ensureInitialized() {
    fs.mkdirSync(this.metaDir, { recursive: true });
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
<p>Welcome to <strong>WeDoc</strong> — your fast, private, offline-first knowledge base with a built-in visual knowledge graph. No Docker, no terminal, no sign-up required.</p>
<div class="wd-callout"><span class="wd-callout-icon">✨</span><div><strong>Zero setup, 100% yours:</strong> Every page you write here is saved locally in <code>~/Documents/WeDoc</code> as clean portable Markdown, ready whenever you are.</div></div>
<h2>Explore Your Connected Workspace</h2>
<ul>
  <li>Read the <span class="wd-wikilink" data-wikilink="Quick Start Guide" contenteditable="false">Quick Start Guide</span> to master slash commands and shortcuts.</li>
  <li>Press <code>⌘G</code> or open <span class="wd-wikilink" data-wikilink="Knowledge Graph" contenteditable="false">Knowledge Graph</span> to visualize how your notes connect.</li>
  <li>Explore <span class="wd-wikilink" data-wikilink="Project Ideas" contenteditable="false">Project Ideas</span> to see cross-space linking and backlinks in action.</li>
  <li>Ready to collaborate with a team? See <span class="wd-wikilink" data-wikilink="Team Sync &amp; Self-Hosting" contenteditable="false">Team Sync &amp; Self-Hosting</span> or press <code>⌘⇧S</code>.</li>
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
  <li><code>[[</code> — Insert a bidirectional wikilink to any page</li>
  <li><code>/</code> — Open the Slash Command block menu (headings, callouts, checklists, code)</li>
  <li><code>⌘N</code> — Create a new page in the current space</li>
  <li><code>⌘⇧S</code> — Switch between Local Workspace and a <span class="wd-wikilink" data-wikilink="Team Sync &amp; Self-Hosting" contenteditable="false">Team Sync &amp; Self-Hosting</span> server</li>
</ul>
<blockquote>Tip: Scroll to the bottom of any page to inspect <strong>Backlinks</strong> — every note that mentions this page appears automatically.</blockquote>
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
  <li><strong>Colors</strong> represent different Spaces so you can spot cross-team or cross-project bridges immediately.</li>
  <li><strong>Hover</strong> any node to highlight its direct neighborhood; <strong>click</strong> any node to open the page.</li>
  <li><strong>Drag, pan &amp; zoom</strong> freely — the physics engine runs 100% locally at 60fps.</li>
</ul>
<div class="wd-callout"><span class="wd-callout-icon">🔗</span><div>Notice how this page links to <span class="wd-wikilink" data-wikilink="Welcome to WeDoc" contenteditable="false">Welcome to WeDoc</span>, <span class="wd-wikilink" data-wikilink="Project Ideas" contenteditable="false">Project Ideas</span>, and <span class="wd-wikilink" data-wikilink="Product Roadmap" contenteditable="false">Product Roadmap</span> — press <code>⌘G</code> to watch those bridges light up!</div></div>
        `.trim(),
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "pg_team",
        spaceId: spaceWelcome,
        parentId: null,
        title: "Team Sync & Self-Hosting",
        icon: "🌐",
        favorite: false,
        content: `
<p>WeDoc works in <strong>Hybrid Mode</strong>: write locally with zero friction, and switch to a collaborative WeDoc server whenever you want real-time multiplayer editing with your team.</p>
<h2>Connecting a Team Server</h2>
<p>Press <code>⌘⇧S</code> (or click <strong>Team Server</strong> in the bottom-left sidebar) and enter your organization's WeDoc URL — or connect to a local server running on <code>http://localhost:3000</code>.</p>
<pre><code># Optional: self-host a team server with Docker
git clone https://github.com/getwedoc/wedoc.git
cd wedoc &amp;&amp; docker compose up -d --build</code></pre>
<p>Back to <span class="wd-wikilink" data-wikilink="Welcome to WeDoc" contenteditable="false">Welcome to WeDoc</span> · See <span class="wd-wikilink" data-wikilink="Quick Start Guide" contenteditable="false">Quick Start Guide</span>.</p>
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
<p>Use spaces to keep personal notes, research, and team specs organized while still linking freely across boundaries.</p>
<h2>Active Brainstorm</h2>
<ul>
  <li>Build a connected research hub using the <span class="wd-wikilink" data-wikilink="Knowledge Graph" contenteditable="false">Knowledge Graph</span></li>
  <li>Draft Q3 milestones inside <span class="wd-wikilink" data-wikilink="Product Roadmap" contenteditable="false">Product Roadmap</span></li>
  <li>Export polished Markdown specs to share with stakeholders</li>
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
<p>Track key initiatives and connect specs back to <span class="wd-wikilink" data-wikilink="Project Ideas" contenteditable="false">Project Ideas</span> and <span class="wd-wikilink" data-wikilink="Team Sync &amp; Self-Hosting" contenteditable="false">Team Sync &amp; Self-Hosting</span>.</p>
<h2>Upcoming Milestones</h2>
<ul>
  <li><strong>v2.0:</strong> Instant Offline Local Workspace + Visual Knowledge Graph &amp; <code>[[Wikilinks]]</code></li>
  <li><strong>v2.1:</strong> Local Ollama &amp; BYOK AI Assistant + Menu Bar Quick Capture</li>
  <li><strong>v2.2:</strong> 1-Click Local-to-Server Space Sync</li>
</ul>
        `.trim(),
        createdAt: now,
        updatedAt: now,
      },
    ];

    return {
      version: 2,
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

  getState() {
    const data = this.loadData();
    return {
      vaultDir: this.vaultDir,
      spaces: data.spaces,
      pages: data.pages,
      lastPageId: data.lastPageId,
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
    const edges = [];
    const ghostNodesMap = new Map();

    for (const p of data.pages) {
      degree.set(p.id, 0);
      backlinksByPageId[p.id] = [];
      outgoingByPageId[p.id] = [];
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
    };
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

  createPage({ spaceId, parentId = null, title = "Untitled Page", icon = "📄", content = "" }) {
    const data = this.loadData();
    const targetSpace =
      data.spaces.find((s) => s.id === spaceId) || data.spaces[0];
    const now = new Date().toISOString();
    const page = {
      id: makeId("pg"),
      spaceId: targetSpace.id,
      parentId,
      title: String(title || "Untitled Page").trim() || "Untitled Page",
      icon,
      favorite: false,
      content: content || "<p></p>",
      createdAt: now,
      updatedAt: now,
    };
    data.pages.push(page);
    data.lastPageId = page.id;
    this.saveData(data);
    this.syncPageMarkdown(targetSpace, page);
    return { page, state: this.getState() };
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

    // Auto-update wikilinks across other pages when a page is renamed!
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
    // Re-parent children to root so nothing is orphaned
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

  exportPageMarkdown(pageId) {
    const data = this.loadData();
    const page = data.pages.find((p) => p.id === pageId);
    if (!page) throw new Error("Page not found");
    return {
      filename: `${slugify(page.title)}.md`,
      markdown: htmlToMarkdown(page.title, page.content),
    };
  }
}

module.exports = { LocalVaultStore, htmlToMarkdown, stripHtmlToText };
