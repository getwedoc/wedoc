// WeDoc v2.5 Local Workspace Controller
// Features: Offline Vault, [[Wikilinks]], Backlinks & Unlinked Mentions, Outline->Diagram,
// Visual Knowledge Graph, Split View, Zen Focus Mode, Voice Notes, Drag-and-Drop Media,
// Templates & Daily Notes, Private AI (Ollama/Gemini/Claude/OpenAI) + MCP Bridge, LAN Wi-Fi Collab
(async function initWeDocLocal() {
  const EMOJIS = [
    "📘", "📄", "⚡", "🕸️", "🚀", "🗺️",
    "💡", "✨", "🔥", "🎯", "🧠", "📐",
    "🌐", "🛠️", "📦", "📝", "📡", "📅",
  ];

  const SLASH_COMMANDS = [
    { id: "h1", icon: "H1", label: "Heading 1", desc: "Large section title" },
    { id: "h2", icon: "H2", label: "Heading 2", desc: "Medium section heading" },
    { id: "ul", icon: "•", label: "Bullet List", desc: "Unordered list" },
    { id: "callout", icon: "💡", label: "Callout", desc: "Highlighted note box" },
    { id: "quote", icon: "❝", label: "Quote", desc: "Blockquote" },
    { id: "codeblock", icon: "{ }", label: "Code Block", desc: "Monospace snippet" },
    { id: "diagram", icon: "🗺️", label: "Outline → Diagram", desc: "Generate SVG diagram from page" },
    { id: "wikilink", icon: "◈", label: "Link Page [[", desc: "Connect another page" },
    { id: "ai", icon: "✨", label: "Ask WeDoc AI", desc: "Open private AI assistant" },
  ];

  let state = null;
  let activeSpaceId = null;
  let activePageId = null;
  let splitPageId = null;
  let currentView = "editor";
  let saveTimer = null;
  let splitSaveTimer = null;
  let lanState = { running: false, peers: [] };
  let aiHistory = [];
  let mediaRecorder = null;
  let audioChunks = [];

  let popupMode = null;
  let popupItems = [];
  let popupIndex = 0;

  // Core DOM refs
  const appShell = document.getElementById("app-shell");
  const spacesList = document.getElementById("spaces-list");
  const pagesTree = document.getElementById("pages-tree");
  const favoritesSection = document.getElementById("favorites-section");
  const favoritesList = document.getElementById("favorites-list");
  const activeSpaceLabel = document.getElementById("active-space-label");
  const graphBadge = document.getElementById("graph-badge");
  const btnGraph = document.getElementById("btn-graph");

  const editorView = document.getElementById("editor-view");
  const graphView = document.getElementById("graph-view");
  const crumbSpace = document.getElementById("crumb-space");
  const crumbPage = document.getElementById("crumb-page");
  const saveStatus = document.getElementById("save-status");
  const btnFavorite = document.getElementById("btn-favorite");
  const btnLan = document.getElementById("btn-lan");
  const pageIconBtn = document.getElementById("page-icon-btn");
  const pageTitleInput = document.getElementById("page-title-input");
  const editorEl = document.getElementById("editor");
  const wordCountEl = document.getElementById("word-count");
  const zenPill = document.getElementById("zen-pill");
  const zenStats = document.getElementById("zen-stats");

  // Split View refs
  const splitPane = document.getElementById("split-pane");
  const splitSelect = document.getElementById("split-page-select");
  const splitTitle = document.getElementById("split-title");
  const splitEditor = document.getElementById("split-editor");

  // Connections refs
  const backlinksList = document.getElementById("backlinks-list");
  const outgoingList = document.getElementById("outgoing-list");
  const unlinkedBox = document.getElementById("unlinked-box");
  const unlinkedList = document.getElementById("unlinked-list");
  const outgoingCount = document.getElementById("outgoing-count");
  const backlinksCount = document.getElementById("backlinks-count");
  const unlinkedCount = document.getElementById("unlinked-count");

  // Popups & Modals
  const popupEl = document.getElementById("popup-menu");
  const emojiPopover = document.getElementById("emoji-popover");
  const exportDropdown = document.getElementById("export-dropdown");
  const cmdBackdrop = document.getElementById("cmd-backdrop");
  const cmdInput = document.getElementById("cmd-input");
  const cmdResults = document.getElementById("cmd-results");
  const spaceBackdrop = document.getElementById("space-backdrop");
  const spaceForm = document.getElementById("space-form");
  const spaceNameInput = document.getElementById("space-name-input");
  const spaceIconInput = document.getElementById("space-icon-input");
  const tplBackdrop = document.getElementById("tpl-backdrop");
  const tplGrid = document.getElementById("tpl-grid");

  // LAN Modal refs
  const lanBackdrop = document.getElementById("lan-backdrop");
  const lanStoppedView = document.getElementById("lan-stopped-view");
  const lanRunningView = document.getElementById("lan-running-view");
  const lanQr = document.getElementById("lan-qr");
  const lanUrl = document.getElementById("lan-url");
  const lanPin = document.getElementById("lan-pin");
  const lanPeers = document.getElementById("lan-peers");
  const lanStartReadOnly = document.getElementById("lan-start-readonly");
  const lanLiveReadOnly = document.getElementById("lan-live-readonly");

  // AI & MCP Drawer refs
  const aiDrawer = document.getElementById("ai-drawer");
  const aiMessages = document.getElementById("ai-messages");
  const aiPromptInput = document.getElementById("ai-prompt-input");
  const aiRagCheck = document.getElementById("ai-rag-check");
  const aiSendBtn = document.getElementById("ai-send-btn");
  const aiProvider = document.getElementById("ai-provider");
  const aiSaveMsg = document.getElementById("ai-save-msg");
  const ollamaStatus = document.getElementById("ollama-status");
  const mcpClaudeCmd = document.getElementById("mcp-claude-cmd");
  const mcpJsonCfg = document.getElementById("mcp-json-cfg");

  // Graph UI refs
  const graphCanvas = document.getElementById("graph-canvas");
  const graphStats = document.getElementById("graph-stats");
  const graphFilters = document.getElementById("graph-filters");
  const graphSearch = document.getElementById("graph-search");
  const graphInspector = document.getElementById("graph-inspector");
  const inspIcon = document.getElementById("insp-icon");
  const inspTitle = document.getElementById("insp-title");
  const inspSpace = document.getElementById("insp-space");
  const inspPreview = document.getElementById("insp-preview");
  const inspLinks = document.getElementById("insp-links");
  const inspOpenBtn = document.getElementById("insp-open");
  const btnGraphLocal = document.getElementById("btn-graph-local");

  let inspectedNode = null;
  let localGraphMode = false;

  const graph = new window.WeDocKnowledgeGraph(graphCanvas, {
    onSelectNode: (node) => renderInspector(node),
    onOpenNode: (node) => openGraphNode(node),
  });

  // Theme init
  const savedTheme = localStorage.getItem("wedoc-local-theme");
  if (savedTheme === "light" || savedTheme === "dark") {
    document.documentElement.setAttribute("data-theme", savedTheme);
  }

  function getActivePage() {
    return state?.pages.find((p) => p.id === activePageId) || null;
  }

  function getSpace(spaceId) {
    return state?.spaces.find((s) => s.id === spaceId) || null;
  }

  function plainText(html) {
    const tmp = document.createElement("div");
    tmp.innerHTML = html || "";
    return (tmp.textContent || "").trim();
  }

  function updateWordCount() {
    const txt = (editorEl.textContent || "").trim();
    const count = txt ? txt.split(/\s+/).length : 0;
    const mins = Math.max(1, Math.ceil(count / 200));
    const label = `${count} ${count === 1 ? "word" : "words"} · ~${mins} min read`;
    wordCountEl.textContent = label;
    zenStats.textContent = label;
  }

  function flashStatus(msg) {
    saveStatus.textContent = msg;
    setTimeout(() => {
      if (saveStatus.textContent === msg) saveStatus.textContent = "Saved locally";
    }, 2400);
  }

  function renderSidebar() {
    if (!state) return;

    graphBadge.textContent = `${state.graph.nodes.length} · ${state.graph.edges.length}`;
    btnGraph.classList.toggle("active", currentView === "graph");

    const favs = state.pages.filter((p) => p.favorite);
    if (favs.length > 0) {
      favoritesSection.style.display = "block";
      favoritesList.innerHTML = "";
      for (const p of favs) favoritesList.appendChild(buildPageRow(p, false));
    } else {
      favoritesSection.style.display = "none";
    }

    spacesList.innerHTML = "";
    for (const sp of state.spaces) {
      const row = document.createElement("div");
      row.className = `space-item ${sp.id === activeSpaceId ? "active" : ""}`;
      row.innerHTML = `<div class="item-left"><span class="space-dot" style="background:${sp.color}"></span><span>${sp.icon || "📁"}</span><span class="item-label"></span></div>`;
      row.querySelector(".item-label").textContent = sp.name;
      row.addEventListener("click", () => {
        activeSpaceId = sp.id;
        const first = state.pages.find((p) => p.spaceId === sp.id);
        if (first) openPage(first.id);
        else renderSidebar();
      });
      spacesList.appendChild(row);
    }

    const activeSpace = getSpace(activeSpaceId) || state.spaces[0];
    activeSpaceLabel.textContent = activeSpace ? activeSpace.name : "Pages";

    const spacePages = state.pages.filter((p) => p.spaceId === activeSpace?.id);
    const roots = spacePages.filter(
      (p) => !p.parentId || !spacePages.some((other) => other.id === p.parentId),
    );
    const childrenByParent = new Map();
    for (const p of spacePages) {
      if (p.parentId && spacePages.some((other) => other.id === p.parentId)) {
        if (!childrenByParent.has(p.parentId)) childrenByParent.set(p.parentId, []);
        childrenByParent.get(p.parentId).push(p);
      }
    }

    pagesTree.innerHTML = "";
    for (const rootPage of roots) {
      pagesTree.appendChild(buildPageRow(rootPage, false));
      for (const child of childrenByParent.get(rootPage.id) || []) {
        pagesTree.appendChild(buildPageRow(child, true));
      }
    }
  }

  function buildPageRow(page, isChild) {
    const row = document.createElement("div");
    row.className = `page-item ${isChild ? "child" : ""} ${
      page.id === activePageId && currentView === "editor" ? "active" : ""
    }`;

    const left = document.createElement("div");
    left.className = "item-left";
    const iconSpan = document.createElement("span");
    iconSpan.textContent = page.icon || "📄";
    const titleSpan = document.createElement("span");
    titleSpan.className = "item-label";
    titleSpan.textContent = page.title;
    left.appendChild(iconSpan);
    left.appendChild(titleSpan);

    const actions = document.createElement("div");
    actions.className = "page-actions";
    if (!isChild) {
      const addChild = document.createElement("button");
      addChild.type = "button";
      addChild.className = "tiny-btn";
      addChild.title = "Add sub-page";
      addChild.textContent = "+";
      addChild.addEventListener("click", async (e) => {
        e.stopPropagation();
        await createAndOpenPage({ spaceId: page.spaceId, parentId: page.id });
      });
      actions.appendChild(addChild);
    }

    row.appendChild(left);
    row.appendChild(actions);
    row.addEventListener("click", (e) => {
      if (e.altKey) openInSplitView(page.id);
      else openPage(page.id);
    });
    return row;
  }

  function renderEditor() {
    const page = getActivePage();
    if (!page) {
      pageTitleInput.value = "";
      editorEl.innerHTML = "";
      return;
    }

    const sp = getSpace(page.spaceId);
    crumbSpace.textContent = `${sp?.icon || "📁"} ${sp?.name || "Space"}`;
    crumbPage.textContent = page.title;
    pageIconBtn.textContent = page.icon || "📄";
    pageTitleInput.value = page.title;
    editorEl.innerHTML = page.content || "<p></p>";
    btnFavorite.textContent = page.favorite ? "★" : "☆";
    btnFavorite.classList.toggle("active-star", Boolean(page.favorite));
    document.title = `${page.title} — WeDoc`;

    updateWordCount();
    renderConnections();
    if (splitPane.style.display !== "none") renderSplitPane();
  }

  function renderConnections() {
    const page = getActivePage();
    if (!page || !state?.graph) return;

    const backlinks = state.graph.backlinksByPageId[page.id] || [];
    const outgoing = state.graph.outgoingByPageId[page.id] || [];
    const unlinked = state.graph.unlinkedMentionsByPageId?.[page.id] || [];

    backlinksCount.textContent = `${backlinks.length} ${backlinks.length === 1 ? "backlink" : "backlinks"}`;
    outgoingCount.textContent = `${outgoing.length} outgoing`;
    unlinkedCount.textContent = `${unlinked.length} unlinked`;

    // Backlinks
    backlinksList.innerHTML = "";
    if (backlinks.length === 0) {
      backlinksList.innerHTML = `<div class="conn-empty">No pages link here yet. Type <code>[[${page.title}]]</code> in any note.</div>`;
    } else {
      for (const bl of backlinks) {
        const card = document.createElement("div");
        card.className = "conn-card";
        card.innerHTML = `<div class="conn-card-title"><span></span><span></span></div><div class="conn-card-snippet"></div>`;
        card.querySelector(".conn-card-title span:first-child").textContent = bl.icon || "📄";
        card.querySelector(".conn-card-title span:last-child").textContent = bl.title;
        card.querySelector(".conn-card-snippet").textContent = bl.snippet || "";
        card.addEventListener("click", (e) => {
          if (e.altKey) openInSplitView(bl.id);
          else openPage(bl.id);
        });
        backlinksList.appendChild(card);
      }
    }

    // Outgoing
    outgoingList.innerHTML = "";
    if (outgoing.length === 0) {
      outgoingList.innerHTML = `<div class="conn-empty">No outgoing links yet. Type <code>[[</code> to connect a page.</div>`;
    } else {
      for (const out of outgoing) {
        const card = document.createElement("div");
        card.className = "conn-card";
        card.innerHTML = `<div class="conn-card-title"><span></span><span></span></div>`;
        card.querySelector(".conn-card-title span:first-child").textContent = out.exists ? (out.icon || "📄") : "+";
        card.querySelector(".conn-card-title span:last-child").textContent = out.exists
          ? out.title
          : `Create "${out.title}"`;
        card.addEventListener("click", (e) => {
          if (e.altKey && out.exists) openInSplitView(out.id);
          else navigateOrCreateByTitle(out.title);
        });
        outgoingList.appendChild(card);
      }
    }

    // Unlinked Mentions
    if (unlinked.length > 0) {
      unlinkedBox.style.display = "block";
      unlinkedList.innerHTML = "";
      for (const u of unlinked) {
        const card = document.createElement("div");
        card.className = "conn-card unlinked-row";
        card.innerHTML = `<div><div class="conn-card-title"><span></span><span></span></div><div class="conn-card-snippet"></div></div><button class="link-now-btn" type="button">+ Link</button>`;
        card.querySelector(".conn-card-title span:first-child").textContent = u.icon || "📄";
        card.querySelector(".conn-card-title span:last-child").textContent = u.title;
        card.querySelector(".conn-card-snippet").textContent = u.snippet || "";
        card.querySelector(".conn-card-title").addEventListener("click", () => openPage(u.sourcePageId));
        card.querySelector(".link-now-btn").addEventListener("click", async (e) => {
          e.stopPropagation();
          state = await window.wedocDesktop.linkUnlinkedMention({
            sourcePageId: u.sourcePageId,
            targetTitle: page.title,
          });
          renderSidebar();
          renderConnections();
          flashStatus(`Linked mention from "${u.title}"!`);
        });
        unlinkedList.appendChild(card);
      }
    } else {
      unlinkedBox.style.display = "none";
    }
  }

  // --- Side-by-Side Split View ---
  function renderSplitPane() {
    splitSelect.innerHTML = "";
    for (const p of state.pages) {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = `${p.icon || "📄"} ${p.title}`;
      if (p.id === splitPageId) opt.selected = true;
      splitSelect.appendChild(opt);
    }
    const page = state.pages.find((p) => p.id === splitPageId) || state.pages.find((p) => p.id !== activePageId) || state.pages[0];
    if (!page) return;
    splitPageId = page.id;
    splitSelect.value = page.id;
    splitTitle.textContent = `${page.icon || "📄"} ${page.title}`;
    splitEditor.innerHTML = page.content || "<p></p>";
  }

  function openInSplitView(pageId) {
    splitPageId = pageId || state.pages.find((p) => p.id !== activePageId)?.id || activePageId;
    splitPane.style.display = "flex";
    renderSplitPane();
  }

  function toggleSplitView() {
    if (splitPane.style.display === "none") openInSplitView(splitPageId);
    else splitPane.style.display = "none";
  }

  // --- Zen Focus Mode ---
  function toggleZenMode(force) {
    const next = typeof force === "boolean" ? force : !appShell.classList.contains("zen-mode");
    appShell.classList.toggle("zen-mode", next);
    zenPill.style.display = next ? "flex" : "none";
    if (next) aiDrawer.style.display = "none";
  }

  // --- Graph View ---
  function showView(viewName, focusNodeId = null) {
    currentView = viewName;
    editorView.classList.toggle("active", viewName === "editor");
    graphView.classList.toggle("active", viewName === "graph");
    renderSidebar();

    if (viewName === "graph") {
      renderGraphFilters();
      graph.setLocalFocus(localGraphMode ? focusNodeId || activePageId : null);
      graph.setData(state.graph, focusNodeId);
      graphStats.textContent = `${state.graph.nodes.length} nodes · ${state.graph.edges.length} connections`;
      graph.start();
      if (focusNodeId) {
        const node = state.graph.nodes.find((n) => n.id === focusNodeId);
        renderInspector(node || null);
      }
    } else {
      graph.stop();
    }
  }

  function renderGraphFilters() {
    graphFilters.innerHTML = "";
    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = `filter-pill ${graph.spaceFilter === "all" ? "active" : ""}`;
    allBtn.textContent = "All Spaces";
    allBtn.addEventListener("click", () => {
      graph.setSpaceFilter("all");
      renderGraphFilters();
    });
    graphFilters.appendChild(allBtn);

    for (const sp of state.spaces) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `filter-pill ${graph.spaceFilter === sp.id ? "active" : ""}`;
      btn.innerHTML = `<span class="space-dot" style="background:${sp.color}"></span><span></span>`;
      btn.querySelector("span:last-child").textContent = sp.name;
      btn.addEventListener("click", () => {
        graph.setSpaceFilter(sp.id);
        renderGraphFilters();
      });
      graphFilters.appendChild(btn);
    }
  }

  function renderInspector(node) {
    inspectedNode = node;
    if (!node) {
      graphInspector.style.display = "none";
      return;
    }
    graphInspector.style.display = "block";
    inspIcon.textContent = node.icon || "📄";
    inspTitle.textContent = node.title;
    inspSpace.textContent = node.unresolved
      ? "Uncreated page (linked mention)"
      : `${node.spaceName || "Space"} · ${node.degree} connections`;

    const page = state.pages.find((p) => p.id === node.id);
    const txt = page ? plainText(page.content) : "";
    inspPreview.textContent = page
      ? txt.slice(0, 170) + (txt.length > 170 ? "…" : "")
      : "Referenced via [[wikilink]] — click below to create this page.";

    inspLinks.innerHTML = "";
    if (!node.unresolved) {
      const combined = [
        ...(state.graph.outgoingByPageId[node.id] || []),
        ...(state.graph.backlinksByPageId[node.id] || []),
      ].slice(0, 6);
      for (const item of combined) {
        const chip = document.createElement("span");
        chip.className = "insp-chip";
        chip.textContent = `◈ ${item.title}`;
        chip.addEventListener("click", () => navigateOrCreateByTitle(item.title));
        inspLinks.appendChild(chip);
      }
    }
    inspOpenBtn.textContent = node.unresolved ? `Create "${node.title}"` : "Open Page";
  }

  async function openGraphNode(node) {
    if (!node) return;
    if (node.unresolved) await navigateOrCreateByTitle(node.title);
    else await openPage(node.id);
  }

  async function openPage(pageId) {
    const page = state.pages.find((p) => p.id === pageId);
    if (!page) return;
    activePageId = page.id;
    activeSpaceId = page.spaceId;
    await window.wedocDesktop.setLastPage(page.id);
    showView("editor");
    renderEditor();
  }

  async function navigateOrCreateByTitle(title) {
    const clean = String(title || "").trim();
    if (!clean) return;
    const existing = state.pages.find(
      (p) => p.title.trim().toLowerCase() === clean.toLowerCase(),
    );
    if (existing) {
      await openPage(existing.id);
      return;
    }
    await createAndOpenPage({
      spaceId: activeSpaceId || state.spaces[0].id,
      title: clean,
      icon: "📄",
      content: `<p>Created from a <code>[[${clean}]]</code> link.</p>`,
    });
  }

  async function createAndOpenPage(payload) {
    const res = await window.wedocDesktop.createPage(payload);
    state = res.state;
    activePageId = res.page.id;
    activeSpaceId = res.page.spaceId;
    showView("editor");
    renderEditor();
    pageTitleInput.focus();
    pageTitleInput.select();
  }

  async function openTodaysDailyNote() {
    const res = await window.wedocDesktop.openDailyNote();
    state = res.state;
    activePageId = res.page.id;
    activeSpaceId = res.page.spaceId;
    showView("editor");
    renderEditor();
  }

  function scheduleSave() {
    const page = getActivePage();
    if (!page) return;
    saveStatus.textContent = "Saving…";
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const res = await window.wedocDesktop.updatePage({
        id: page.id,
        title: pageTitleInput.value,
        content: editorEl.innerHTML,
      });
      state = res.state;
      saveStatus.textContent = "Saved locally";
      crumbPage.textContent = res.page.title;
      document.title = `${res.page.title} — WeDoc`;
      renderSidebar();
      renderConnections();
    }, 300);
  }

  // --- [[Wikilink]] & / Slash Commands ---
  function createWikilinkChip(targetTitle) {
    const span = document.createElement("span");
    span.className = "wd-wikilink";
    span.setAttribute("data-wikilink", targetTitle);
    span.setAttribute("contenteditable", "false");
    span.textContent = targetTitle;
    return span;
  }

  function convertRawWikilinksInSelection() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const node = sel.anchorNode;
    if (!node || node.nodeType !== Node.TEXT_NODE) return;
    const text = node.textContent || "";
    const match = /\[\[([^\[\]]+?)\]\]/.exec(text);
    if (!match) return;

    const target = match[1].trim();
    if (!target) return;
    const parent = node.parentNode;
    const beforeNode = document.createTextNode(text.slice(0, match.index));
    const chip = createWikilinkChip(target);
    const spaceNode = document.createTextNode(text.slice(match.index + match[0].length) || "\u00A0");

    parent.insertBefore(beforeNode, node);
    parent.insertBefore(chip, node);
    parent.insertBefore(spaceNode, node);
    parent.removeChild(node);

    const range = document.createRange();
    range.setStart(spaceNode, spaceNode.textContent.length);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    hidePopup();
    scheduleSave();
  }

  function insertWikilinkAtCursor(targetTitle, replaceTrigger = true) {
    const sel = window.getSelection();
    if (replaceTrigger && sel && sel.rangeCount && sel.anchorNode?.nodeType === Node.TEXT_NODE) {
      const node = sel.anchorNode;
      const text = node.textContent || "";
      const cursor = sel.anchorOffset;
      const beforeCursor = text.slice(0, cursor);
      const cutIdx = beforeCursor.lastIndexOf("[[") !== -1
        ? beforeCursor.lastIndexOf("[[")
        : beforeCursor.lastIndexOf("/");
      if (cutIdx !== -1) {
        const parent = node.parentNode;
        const bNode = document.createTextNode(text.slice(0, cutIdx));
        const chip = createWikilinkChip(targetTitle);
        const aNode = document.createTextNode(text.slice(cursor) || "\u00A0");
        parent.insertBefore(bNode, node);
        parent.insertBefore(chip, node);
        parent.insertBefore(aNode, node);
        parent.removeChild(node);
        const range = document.createRange();
        range.setStart(aNode, 1);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
        hidePopup();
        scheduleSave();
        return;
      }
    }

    editorEl.focus();
    const chip = createWikilinkChip(targetTitle);
    const space = document.createTextNode("\u00A0");
    if (sel && sel.rangeCount && editorEl.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      range.insertNode(space);
      range.insertNode(chip);
      range.setStartAfter(space);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    } else {
      const p = document.createElement("p");
      p.appendChild(chip);
      p.appendChild(space);
      editorEl.appendChild(p);
    }
    hidePopup();
    scheduleSave();
  }

  function insertOutlineDiagram() {
    const html = window.WeDocDiagram.generateDiagramBlockHtml(
      pageTitleInput.value,
      editorEl,
    );
    editorEl.insertAdjacentHTML("beforeend", html);
    scheduleSave();
    flashStatus("Inserted Outline Diagram!");
  }

  function applyBlockCommand(cmd, stripSlashText = false) {
    if (stripSlashText) {
      const sel = window.getSelection();
      if (sel && sel.rangeCount && sel.anchorNode?.nodeType === Node.TEXT_NODE) {
        const node = sel.anchorNode;
        const before = node.textContent.slice(0, sel.anchorOffset);
        const idx = before.lastIndexOf("/");
        if (idx !== -1) {
          node.textContent = node.textContent.slice(0, idx) + node.textContent.slice(sel.anchorOffset);
        }
      }
    }

    editorEl.focus();
    switch (cmd) {
      case "h1": document.execCommand("formatBlock", false, "h1"); break;
      case "h2": document.execCommand("formatBlock", false, "h2"); break;
      case "bold": document.execCommand("bold"); break;
      case "italic": document.execCommand("italic"); break;
      case "code": {
        const selText = window.getSelection()?.toString() || "code";
        document.execCommand("insertHTML", false, `<code>${selText}</code>&nbsp;`);
        break;
      }
      case "ul": document.execCommand("insertUnorderedList"); break;
      case "quote": document.execCommand("formatBlock", false, "blockquote"); break;
      case "callout":
        document.execCommand("insertHTML", false, `<div class="wd-callout"><span class="wd-callout-icon">💡</span><div>Write a callout note here…</div></div><p></p>`);
        break;
      case "codeblock":
        document.execCommand("insertHTML", false, `<pre><code>// code snippet</code></pre><p></p>`);
        break;
      case "diagram":
        hidePopup();
        insertOutlineDiagram();
        return;
      case "wikilink":
        openWikilinkPopup("");
        return;
      case "ai":
        hidePopup();
        toggleAiDrawer(true);
        return;
    }
    hidePopup();
    scheduleSave();
  }

  function getCaretRect() {
    const sel = window.getSelection();
    if (sel && sel.rangeCount) {
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (rect && (rect.left || rect.top)) return rect;
    }
    const edRect = editorEl.getBoundingClientRect();
    return { left: edRect.left + 40, bottom: edRect.top + 80 };
  }

  function openWikilinkPopup(query) {
    popupMode = "wikilink";
    const q = String(query || "").trim().toLowerCase();
    const matches = state.pages
      .filter((p) => p.title.toLowerCase().includes(q))
      .slice(0, 8)
      .map((p) => ({
        icon: p.icon || "📄",
        label: p.title,
        sub: getSpace(p.spaceId)?.name || "",
        onPick: () => insertWikilinkAtCursor(p.title, true),
      }));

    if (q && !state.pages.some((p) => p.title.trim().toLowerCase() === q)) {
      matches.push({
        icon: "+",
        label: `Create & link "${query.trim()}"`,
        sub: "New Page",
        onPick: () => insertWikilinkAtCursor(query.trim(), true),
      });
    }
    popupItems = matches;
    popupIndex = 0;
    renderPopup("Link to Page [[");
  }

  function openSlashPopup(query) {
    popupMode = "slash";
    const q = String(query || "").trim().toLowerCase();
    popupItems = SLASH_COMMANDS.filter(
      (c) => c.label.toLowerCase().includes(q) || c.desc.toLowerCase().includes(q),
    ).map((c) => ({
      icon: c.icon,
      label: c.label,
      sub: c.desc,
      onPick: () => applyBlockCommand(c.id, true),
    }));
    popupIndex = 0;
    renderPopup("Insert Block");
  }

  function renderPopup(title) {
    if (!popupItems.length) {
      hidePopup();
      return;
    }
    const rect = getCaretRect();
    popupEl.style.left = `${Math.min(window.innerWidth - 310, Math.max(20, rect.left))}px`;
    popupEl.style.top = `${Math.min(window.innerHeight - 280, rect.bottom + 8)}px`;
    popupEl.style.display = "block";
    popupEl.innerHTML = `<div class="popup-header">${title}</div>`;
    popupItems.forEach((item, idx) => {
      const row = document.createElement("div");
      row.className = `popup-item ${idx === popupIndex ? "selected" : ""}`;
      row.innerHTML = `<span></span><span></span><span class="popup-sub"></span>`;
      row.children[0].textContent = item.icon;
      row.children[1].textContent = item.label;
      row.children[2].textContent = item.sub || "";
      row.addEventListener("mousedown", (e) => {
        e.preventDefault();
        item.onPick();
      });
      popupEl.appendChild(row);
    });
  }

  function hidePopup() {
    popupMode = null;
    popupItems = [];
    popupEl.style.display = "none";
  }

  function checkEditorTriggers() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.anchorNode?.nodeType !== Node.TEXT_NODE) {
      hidePopup();
      return;
    }
    const before = (sel.anchorNode.textContent || "").slice(0, sel.anchorOffset);
    if (/\[\[[^\[\]]+\]\]$/.test(before)) {
      convertRawWikilinksInSelection();
      return;
    }
    const wikiMatch = /\[\[([^\[\]\n]{0,40})$/.exec(before);
    if (wikiMatch) {
      openWikilinkPopup(wikiMatch[1]);
      return;
    }
    const slashMatch = /(?:^|\s)\/([a-zA-Z0-9]{0,20})$/.exec(before);
    if (slashMatch) {
      openSlashPopup(slashMatch[1]);
      return;
    }
    hidePopup();
  }

  // --- Drag-and-Drop Images & Markdown Files ---
  editorEl.addEventListener("dragover", (e) => e.preventDefault());
  editorEl.addEventListener("drop", async (e) => {
    const files = Array.from(e.dataTransfer?.files || []);
    if (!files.length) return;
    e.preventDefault();

    for (const file of files) {
      if (file.type.startsWith("image/")) {
        const dataUrl = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.readAsDataURL(file);
        });
        const saved = await window.wedocDesktop.saveMediaAsset({
          filename: file.name,
          base64Data: dataUrl,
          mimeType: file.type,
        });
        editorEl.insertAdjacentHTML(
          "beforeend",
          `<p><img src="${saved.fileUrl}" alt="${file.name}" /></p><p></p>`,
        );
        scheduleSave();
        flashStatus(`Saved image "${file.name}"`);
      } else if (/\.(md|markdown|txt)$/i.test(file.name)) {
        const text = await file.text();
        const cleanTitle = file.name.replace(/\.(md|markdown|txt)$/i, "");
        const paragraphs = text
          .split(/\n{2,}/)
          .map((b) => `<p>${b.replace(/</g, "&lt;").replace(/\n/g, "<br/>")}</p>`)
          .join("");
        await createAndOpenPage({
          spaceId: activeSpaceId || state.spaces[0].id,
          title: cleanTitle,
          icon: "📝",
          content: paragraphs,
        });
        flashStatus(`Imported "${file.name}"`);
      }
    }
  });

  // --- Voice Note Recorder ---
  const voiceBtn = document.getElementById("btn-voice-note");
  voiceBtn.addEventListener("click", async () => {
    if (mediaRecorder && mediaRecorder.state === "recording") {
      mediaRecorder.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunks = [];
      mediaRecorder = new MediaRecorder(stream);
      mediaRecorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunks.push(ev.data);
      };
      mediaRecorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        voiceBtn.classList.remove("recording");
        voiceBtn.textContent = "🎙️ Voice";
        const blob = new Blob(audioChunks, { type: "audio/webm" });
        const dataUrl = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.readAsDataURL(blob);
        });
        const saved = await window.wedocDesktop.saveMediaAsset({
          filename: `voice-note-${Date.now()}.webm`,
          base64Data: dataUrl,
          mimeType: "audio/webm",
        });
        const stamp = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        editorEl.insertAdjacentHTML(
          "beforeend",
          `<div class="wd-audio-block" contenteditable="false"><span>🎙️ Voice Memo (${stamp})</span><audio controls src="${saved.fileUrl}"></audio></div><p></p>`,
        );
        scheduleSave();
        flashStatus("Voice memo saved!");
      };
      mediaRecorder.start();
      voiceBtn.classList.add("recording");
      voiceBtn.textContent = "⏹ Stop Rec";
    } catch (err) {
      flashStatus("Microphone permission needed");
    }
  });

  // --- Private AI & MCP Drawer ---
  function toggleAiDrawer(force) {
    const show = typeof force === "boolean" ? force : aiDrawer.style.display === "none";
    aiDrawer.style.display = show ? "flex" : "none";
    if (show) {
      loadAiSettingsUi();
      loadMcpSetupUi();
    }
  }

  function updateProviderFields() {
    const p = aiProvider.value;
    document.getElementById("cfg-ollama").style.display = p === "ollama" ? "block" : "none";
    document.getElementById("cfg-gemini").style.display = p === "gemini" ? "block" : "none";
    document.getElementById("cfg-anthropic").style.display = p === "anthropic" ? "block" : "none";
    document.getElementById("cfg-openai").style.display = p === "openai" ? "block" : "none";
  }

  async function loadAiSettingsUi() {
    const cfg = await window.wedocDesktop.aiGetConfig();
    aiProvider.value = cfg.provider || "ollama";
    document.getElementById("ai-ollama-url").value = cfg.ollamaUrl || "http://localhost:11434";
    document.getElementById("ai-ollama-model").value = cfg.ollamaModel || "llama3.2";
    document.getElementById("ai-gemini-key").value = cfg.geminiApiKey || "";
    document.getElementById("ai-gemini-model").value = cfg.geminiModel || "gemini-2.5-flash";
    document.getElementById("ai-anthropic-key").value = cfg.anthropicApiKey || "";
    document.getElementById("ai-anthropic-model").value = cfg.anthropicModel || "claude-sonnet-4-5-20250929";
    document.getElementById("ai-openai-url").value = cfg.openaiBaseUrl || "https://api.openai.com/v1";
    document.getElementById("ai-openai-key").value = cfg.openaiApiKey || "";
    document.getElementById("ai-openai-model").value = cfg.openaiModel || "gpt-4o-mini";
    updateProviderFields();
  }

  async function loadMcpSetupUi() {
    const setup = await window.wedocDesktop.mcpGetSetup();
    mcpClaudeCmd.textContent = setup.claudeCodeCmd;
    mcpJsonCfg.textContent = setup.jsonConfig;
  }

  function appendAiMessage(role, text, sources = []) {
    const div = document.createElement("div");
    div.className = `ai-msg ${role}`;
    div.textContent = text;

    if (role === "assistant") {
      const footer = document.createElement("div");
      footer.className = "ai-msg-footer";

      const insBtn = document.createElement("button");
      insBtn.type = "button";
      insBtn.className = "link-now-btn";
      insBtn.textContent = "+ Insert into Page";
      insBtn.addEventListener("click", () => {
        const html = text
          .split(/\n{2,}/)
          .map((p) => `<p>${p.replace(/</g, "&lt;").replace(/\n/g, "<br/>")}</p>`)
          .join("");
        editorEl.insertAdjacentHTML("beforeend", html);
        scheduleSave();
        flashStatus("Inserted AI reply into page");
      });
      footer.appendChild(insBtn);

      for (const src of sources.slice(0, 3)) {
        const chip = document.createElement("span");
        chip.className = "insp-chip";
        chip.textContent = `${src.icon || "📄"} ${src.title}`;
        chip.addEventListener("click", () => openPage(src.id));
        footer.appendChild(chip);
      }
      div.appendChild(footer);
    }

    aiMessages.appendChild(div);
    aiMessages.scrollTop = aiMessages.scrollHeight;
  }

  async function sendAiPrompt(promptText) {
    const prompt = String(promptText || "").trim();
    if (!prompt) return;
    appendAiMessage("user", prompt);
    aiSendBtn.disabled = true;
    aiSendBtn.textContent = "…";

    const res = await window.wedocDesktop.aiChat({
      activePageId,
      prompt,
      history: aiHistory,
      useWorkspaceRag: aiRagCheck.checked,
    });

    aiSendBtn.disabled = false;
    aiSendBtn.textContent = "Send";

    if (!res.ok) {
      appendAiMessage("error", res.error || "AI request failed. Check Providers tab.");
      return;
    }

    aiHistory.push({ role: "user", content: prompt }, { role: "assistant", content: res.reply });
    appendAiMessage("assistant", res.reply, res.sources || []);
  }

  // --- LAN Wi-Fi Collaboration UI ---
  function renderLanStatus(status) {
    lanState = status || { running: false, peers: [] };
    const guestCount = Math.max(0, (lanState.peers?.length || 1) - 1);
    btnLan.classList.toggle("live", Boolean(lanState.running));
    btnLan.textContent = lanState.running
      ? `📡 Wi-Fi Live (${guestCount})`
      : "📡 Wi-Fi Share";

    if (lanState.running) {
      lanStoppedView.style.display = "none";
      lanRunningView.style.display = "block";
      lanUrl.textContent = lanState.url || "";
      lanPin.textContent = lanState.pin || "";
      if (lanState.qrDataUrl) lanQr.src = lanState.qrDataUrl;
      lanLiveReadOnly.checked = Boolean(lanState.readOnly);

      lanPeers.innerHTML = "";
      for (const peer of lanState.peers || []) {
        const chip = document.createElement("span");
        chip.className = "peer-chip";
        chip.innerHTML = `<span class="space-dot" style="background:${peer.color || "#3b82f6"}"></span><span></span>`;
        chip.querySelector("span:last-child").textContent = peer.name;
        lanPeers.appendChild(chip);
      }
    } else {
      lanStoppedView.style.display = "block";
      lanRunningView.style.display = "none";
    }
  }

  // --- Templates Gallery ---
  function openTemplatesModal() {
    tplGrid.innerHTML = "";
    for (const tpl of state.templates || []) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "tpl-card";
      card.innerHTML = `<div class="tpl-icon"></div><div class="tpl-name"></div><div class="tpl-desc"></div>`;
      card.children[0].textContent = tpl.icon;
      card.children[1].textContent = tpl.name;
      card.children[2].textContent = tpl.description;
      card.addEventListener("click", async () => {
        tplBackdrop.style.display = "none";
        await createAndOpenPage({
          spaceId: activeSpaceId || state.spaces[0].id,
          templateId: tpl.id,
        });
      });
      tplGrid.appendChild(card);
    }
    tplBackdrop.style.display = "flex";
  }

  // --- Command Palette (⌘K) ---
  function openCommandPalette() {
    cmdBackdrop.style.display = "flex";
    cmdInput.value = "";
    renderCommandResults("");
    setTimeout(() => cmdInput.focus(), 20);
  }

  function closeCommandPalette() {
    cmdBackdrop.style.display = "none";
  }

  function renderCommandResults(query) {
    const q = query.trim().toLowerCase();
    const items = [];

    for (const p of state.pages) {
      const sp = getSpace(p.spaceId);
      const hay = `${p.title} ${sp?.name || ""} ${plainText(p.content)}`.toLowerCase();
      if (!q || hay.includes(q)) {
        items.push({
          icon: p.icon || "📄",
          label: p.title,
          sub: sp?.name || "Page",
          run: () => openPage(p.id),
        });
      }
    }

    const actions = [
      { icon: "🕸️", label: "Open Visual Knowledge Graph", sub: "⌘G", run: () => showView("graph", activePageId) },
      { icon: "📡", label: "Local LAN Wi-Fi Live Collaboration", sub: "Share", run: () => { lanBackdrop.style.display = "flex"; } },
      { icon: "✨", label: "Open Private AI & MCP Bridge", sub: "⌘J", run: () => toggleAiDrawer(true) },
      { icon: "📅", label: "Open Today's Daily Note", sub: "⌘D", run: openTodaysDailyNote },
      { icon: "🧩", label: "Create Page from Template", sub: "⌘⇧T", run: openTemplatesModal },
      { icon: "◫", label: "Toggle Side-by-Side Split View", sub: "⌘\\", run: toggleSplitView },
      { icon: "◎", label: "Toggle Zen Focus Mode", sub: "⌘⇧F", run: () => toggleZenMode() },
      { icon: "🗺️", label: "Generate Outline → Diagram", sub: "SVG", run: insertOutlineDiagram },
      {
        icon: "➕",
        label: q ? `Create new page "${query.trim()}"` : "Create New Page",
        sub: "⌘N",
        run: () => createAndOpenPage({ spaceId: activeSpaceId || state.spaces[0].id, title: query.trim() || "Untitled Page" }),
      },
      { icon: "🌐", label: "Connect Team Server (Self-Hosted / Cloud)", sub: "⌘⇧S", run: () => window.wedocDesktop.openServerPicker() },
    ];

    for (const act of actions) {
      if (!q || act.label.toLowerCase().includes(q)) items.push(act);
    }

    cmdResults.innerHTML = "";
    items.slice(0, 14).forEach((item, i) => {
      const row = document.createElement("div");
      row.className = `popup-item ${i === 0 ? "selected" : ""}`;
      row.innerHTML = `<span></span><span></span><span class="popup-sub"></span>`;
      row.children[0].textContent = item.icon;
      row.children[1].textContent = item.label;
      row.children[2].textContent = item.sub;
      row.addEventListener("click", () => {
        closeCommandPalette();
        item.run();
      });
      cmdResults.appendChild(row);
    });
  }

  // --- Wire Event Listeners ---
  pageTitleInput.addEventListener("input", scheduleSave);
  editorEl.addEventListener("input", () => {
    updateWordCount();
    checkEditorTriggers();
    scheduleSave();
  });

  editorEl.addEventListener("keydown", (e) => {
    if (popupMode && popupItems.length) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        popupIndex = (popupIndex + 1) % popupItems.length;
        renderPopup(popupMode === "wikilink" ? "Link to Page [[" : "Insert Block");
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        popupIndex = (popupIndex - 1 + popupItems.length) % popupItems.length;
        renderPopup(popupMode === "wikilink" ? "Link to Page [[" : "Insert Block");
      } else if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        popupItems[popupIndex]?.onPick();
      } else if (e.key === "Escape") {
        e.preventDefault();
        hidePopup();
      }
    }
  });

  editorEl.addEventListener("click", (e) => {
    const chip = e.target.closest(".wd-wikilink");
    if (chip) {
      e.preventDefault();
      const target = chip.getAttribute("data-wikilink") || chip.textContent;
      if (e.altKey) {
        const found = state.pages.find((p) => p.title.toLowerCase() === target.trim().toLowerCase());
        if (found) openInSplitView(found.id);
      } else {
        navigateOrCreateByTitle(target);
      }
    }
  });

  // Split pane editing & switching
  splitSelect.addEventListener("change", () => openInSplitView(splitSelect.value));
  document.getElementById("btn-split-close").addEventListener("click", () => { splitPane.style.display = "none"; });
  document.getElementById("btn-split-swap").addEventListener("click", () => {
    if (splitPageId) openPage(splitPageId);
  });
  splitEditor.addEventListener("input", () => {
    if (!splitPageId) return;
    clearTimeout(splitSaveTimer);
    splitSaveTimer = setTimeout(async () => {
      const res = await window.wedocDesktop.updatePage({
        id: splitPageId,
        content: splitEditor.innerHTML,
      });
      state = res.state;
      renderSidebar();
      renderConnections();
    }, 350);
  });

  // Format bar buttons
  document.querySelectorAll(".fmt-btn[data-cmd]").forEach((btn) => {
    btn.addEventListener("click", () => applyBlockCommand(btn.dataset.cmd, false));
  });
  document.getElementById("btn-insert-wikilink").addEventListener("click", () => {
    editorEl.focus();
    openWikilinkPopup("");
  });
  document.getElementById("btn-outline-diagram").addEventListener("click", insertOutlineDiagram);

  // Emoji Picker
  emojiPopover.innerHTML = "";
  for (const em of EMOJIS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "emoji-btn";
    b.textContent = em;
    b.addEventListener("click", async () => {
      emojiPopover.style.display = "none";
      const page = getActivePage();
      if (!page) return;
      const res = await window.wedocDesktop.updatePage({ id: page.id, icon: em });
      state = res.state;
      pageIconBtn.textContent = em;
      renderSidebar();
    });
    emojiPopover.appendChild(b);
  }
  pageIconBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const r = pageIconBtn.getBoundingClientRect();
    emojiPopover.style.left = `${r.left}px`;
    emojiPopover.style.top = `${r.bottom + 8}px`;
    emojiPopover.style.display = emojiPopover.style.display === "grid" ? "none" : "grid";
  });

  // Export dropdown
  document.getElementById("btn-export-menu").addEventListener("click", (e) => {
    e.stopPropagation();
    exportDropdown.style.display = exportDropdown.style.display === "flex" ? "none" : "flex";
  });
  exportDropdown.querySelectorAll("button[data-export]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      exportDropdown.style.display = "none";
      const mode = btn.dataset.export;
      if (mode === "md" && activePageId) {
        const r = await window.wedocDesktop.exportPageMarkdown(activePageId);
        if (r.ok) flashStatus("Exported Markdown!");
      } else if (mode === "html" && activePageId) {
        const r = await window.wedocDesktop.exportPageHtml(activePageId);
        if (r.ok) flashStatus("Exported Shareable HTML!");
      } else if (mode === "pdf" && activePageId) {
        flashStatus("Rendering PDF…");
        const r = await window.wedocDesktop.exportPagePdf(activePageId);
        if (r.ok) flashStatus("Exported Styled PDF!");
      } else if (mode === "space") {
        const r = await window.wedocDesktop.exportSpaceFolder(activeSpaceId);
        if (r.ok) flashStatus(`Exported ${r.count} pages!`);
      }
    });
  });

  document.addEventListener("click", (e) => {
    if (!emojiPopover.contains(e.target) && e.target !== pageIconBtn) emojiPopover.style.display = "none";
    if (!exportDropdown.contains(e.target)) exportDropdown.style.display = "none";
    if (!popupEl.contains(e.target)) hidePopup();
  });

  // Topbar, Sidebar, AI, LAN, Templates buttons
  btnFavorite.addEventListener("click", async () => {
    const page = getActivePage();
    if (!page) return;
    const res = await window.wedocDesktop.updatePage({ id: page.id, favorite: !page.favorite });
    state = res.state;
    renderEditor();
    renderSidebar();
  });

  document.getElementById("btn-delete-page").addEventListener("click", async () => {
    const page = getActivePage();
    if (!page || !confirm(`Delete "${page.title}"?`)) return;
    state = await window.wedocDesktop.deletePage(page.id);
    if (state.pages.length === 0) await createAndOpenPage({ spaceId: state.spaces[0].id });
    else await openPage(state.lastPageId || state.pages[0].id);
  });

  document.getElementById("btn-split").addEventListener("click", toggleSplitView);
  document.getElementById("btn-zen").addEventListener("click", () => toggleZenMode(true));
  document.getElementById("btn-exit-zen").addEventListener("click", () => toggleZenMode(false));
  document.getElementById("btn-daily").addEventListener("click", openTodaysDailyNote);
  document.getElementById("btn-templates").addEventListener("click", openTemplatesModal);
  document.getElementById("tpl-close").addEventListener("click", () => { tplBackdrop.style.display = "none"; });

  document.getElementById("btn-new-page").addEventListener("click", () => {
    createAndOpenPage({ spaceId: activeSpaceId || state.spaces[0].id });
  });
  document.getElementById("btn-new-space").addEventListener("click", () => {
    spaceBackdrop.style.display = "flex";
    spaceNameInput.value = "";
    spaceIconInput.value = "📚";
    setTimeout(() => spaceNameInput.focus(), 20);
  });
  document.getElementById("space-cancel").addEventListener("click", () => { spaceBackdrop.style.display = "none"; });
  spaceForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const res = await window.wedocDesktop.createSpace({
      name: spaceNameInput.value,
      icon: spaceIconInput.value || "📚",
    });
    state = res.state;
    activeSpaceId = res.space.id;
    spaceBackdrop.style.display = "none";
    await createAndOpenPage({
      spaceId: res.space.id,
      title: `${res.space.name} Overview`,
      icon: res.space.icon,
      content: `<p>Welcome to <strong>${res.space.name}</strong>. Type <code>[[</code> to connect pages across spaces.</p>`,
    });
  });

  // Graph controls
  btnGraph.addEventListener("click", () => showView(currentView === "graph" ? "editor" : "graph", activePageId));
  document.getElementById("btn-focus-graph").addEventListener("click", () => showView("graph", activePageId));
  document.getElementById("btn-back-editor").addEventListener("click", () => showView("editor"));
  btnGraphLocal.addEventListener("click", () => {
    localGraphMode = !localGraphMode;
    btnGraphLocal.classList.toggle("active-star", localGraphMode);
    graph.setLocalFocus(localGraphMode ? activePageId : null);
  });
  document.getElementById("btn-graph-labels").addEventListener("click", () => graph.toggleLabels());
  document.getElementById("btn-graph-png").addEventListener("click", () => {
    const a = document.createElement("a");
    a.href = graph.exportPngDataUrl();
    a.download = "wedoc-knowledge-graph.png";
    a.click();
  });
  document.getElementById("btn-graph-zoom-in").addEventListener("click", () => graph.zoomBy(1.2));
  document.getElementById("btn-graph-zoom-out").addEventListener("click", () => graph.zoomBy(0.82));
  document.getElementById("btn-graph-fit").addEventListener("click", () => graph.fitView());
  graphSearch.addEventListener("input", () => graph.setSearchQuery(graphSearch.value));
  document.getElementById("insp-close").addEventListener("click", () => renderInspector(null));
  inspOpenBtn.addEventListener("click", () => openGraphNode(inspectedNode));

  // AI & MCP tabs & actions
  document.getElementById("btn-ai-toggle").addEventListener("click", () => toggleAiDrawer());
  document.getElementById("btn-ai-close").addEventListener("click", () => toggleAiDrawer(false));
  document.querySelectorAll(".ai-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".ai-tab").forEach((t) => t.classList.remove("active"));
      document.querySelectorAll(".ai-pane").forEach((p) => p.classList.remove("active"));
      tab.classList.add("active");
      document.getElementById(`ai-tab-${tab.dataset.tab}`).classList.add("active");
    });
  });

  document.querySelectorAll(".chip-action").forEach((btn) => {
    btn.addEventListener("click", () => sendAiPrompt(btn.dataset.prompt));
  });

  document.getElementById("ai-chat-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const val = aiPromptInput.value;
    aiPromptInput.value = "";
    sendAiPrompt(val);
  });

  aiPromptInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      const val = aiPromptInput.value;
      aiPromptInput.value = "";
      sendAiPrompt(val);
    }
  });

  aiProvider.addEventListener("change", updateProviderFields);
  document.getElementById("btn-detect-ollama").addEventListener("click", async () => {
    ollamaStatus.textContent = "Checking Ollama…";
    const res = await window.wedocDesktop.aiListOllama(document.getElementById("ai-ollama-url").value);
    if (res.ok && res.models.length) {
      document.getElementById("ai-ollama-model").value = res.models[0];
      ollamaStatus.textContent = `Found: ${res.models.join(", ")}`;
    } else {
      ollamaStatus.textContent = res.error || "No local models found.";
    }
  });

  document.getElementById("ai-tab-settings").addEventListener("submit", async (e) => {
    e.preventDefault();
    await window.wedocDesktop.aiSaveConfig({
      provider: aiProvider.value,
      ollamaUrl: document.getElementById("ai-ollama-url").value.trim(),
      ollamaModel: document.getElementById("ai-ollama-model").value.trim(),
      geminiApiKey: document.getElementById("ai-gemini-key").value.trim(),
      geminiModel: document.getElementById("ai-gemini-model").value.trim(),
      anthropicApiKey: document.getElementById("ai-anthropic-key").value.trim(),
      anthropicModel: document.getElementById("ai-anthropic-model").value.trim(),
      openaiBaseUrl: document.getElementById("ai-openai-url").value.trim(),
      openaiApiKey: document.getElementById("ai-openai-key").value.trim(),
      openaiModel: document.getElementById("ai-openai-model").value.trim(),
    });
    aiSaveMsg.textContent = "Saved locally!";
    setTimeout(() => (aiSaveMsg.textContent = ""), 2200);
  });

  document.getElementById("btn-copy-claude-mcp").addEventListener("click", async () => {
    await navigator.clipboard.writeText(mcpClaudeCmd.textContent);
    flashStatus("Copied Claude Code MCP command!");
  });
  document.getElementById("btn-copy-json-mcp").addEventListener("click", async () => {
    await navigator.clipboard.writeText(mcpJsonCfg.textContent);
    flashStatus("Copied MCP JSON config!");
  });

  // LAN Wi-Fi Modal actions
  btnLan.addEventListener("click", async () => {
    renderLanStatus(await window.wedocDesktop.lanStatus());
    lanBackdrop.style.display = "flex";
  });
  document.getElementById("lan-close").addEventListener("click", () => { lanBackdrop.style.display = "none"; });
  document.getElementById("btn-lan-start").addEventListener("click", async () => {
    const status = await window.wedocDesktop.lanStart({ readOnly: lanStartReadOnly.checked });
    renderLanStatus(status);
  });
  document.getElementById("btn-lan-stop").addEventListener("click", async () => {
    renderLanStatus(await window.wedocDesktop.lanStop());
  });
  lanLiveReadOnly.addEventListener("change", async () => {
    renderLanStatus(await window.wedocDesktop.lanSetReadOnly(lanLiveReadOnly.checked));
  });
  document.getElementById("btn-lan-copy").addEventListener("click", async () => {
    if (lanState.joinUrl) {
      await navigator.clipboard.writeText(lanState.joinUrl);
      flashStatus("Copied Wi-Fi join link!");
    }
  });

  // Search, Team Server, Vault, Theme
  document.getElementById("btn-search").addEventListener("click", openCommandPalette);
  cmdInput.addEventListener("input", () => renderCommandResults(cmdInput.value));
  cmdInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeCommandPalette();
    if (e.key === "Enter") cmdResults.querySelector(".popup-item")?.click();
  });
  cmdBackdrop.addEventListener("click", (e) => { if (e.target === cmdBackdrop) closeCommandPalette(); });
  document.getElementById("btn-team-server").addEventListener("click", () => window.wedocDesktop.openServerPicker());
  document.getElementById("btn-reveal-vault").addEventListener("click", () => window.wedocDesktop.revealVaultFolder());
  document.getElementById("btn-theme").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("wedoc-local-theme", next);
  });

  // Global keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    const meta = e.metaKey || e.ctrlKey;
    if (e.key === "Escape" && appShell.classList.contains("zen-mode")) {
      toggleZenMode(false);
    } else if (meta && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (cmdBackdrop.style.display === "flex") closeCommandPalette();
      else openCommandPalette();
    } else if (meta && e.key.toLowerCase() === "g") {
      e.preventDefault();
      showView(currentView === "graph" ? "editor" : "graph", activePageId);
    } else if (meta && e.key.toLowerCase() === "j") {
      e.preventDefault();
      toggleAiDrawer();
    } else if (meta && e.key === "\\") {
      e.preventDefault();
      toggleSplitView();
    } else if (meta && e.shiftKey && e.key.toLowerCase() === "f") {
      e.preventDefault();
      toggleZenMode();
    } else if (meta && e.key.toLowerCase() === "d") {
      e.preventDefault();
      openTodaysDailyNote();
    } else if (meta && e.key.toLowerCase() === "n") {
      e.preventDefault();
      createAndOpenPage({ spaceId: activeSpaceId || state.spaces[0].id });
    }
  });

  // Push events from Main Process
  window.wedocDesktop.onMenuAction((action) => {
    if (action === "new-page") createAndOpenPage({ spaceId: activeSpaceId || state.spaces[0].id });
    else if (action === "open-search") openCommandPalette();
    else if (action === "toggle-graph") showView(currentView === "graph" ? "editor" : "graph", activePageId);
    else if (action === "toggle-split") toggleSplitView();
    else if (action === "toggle-zen") toggleZenMode();
    else if (action === "toggle-ai") toggleAiDrawer();
    else if (action === "daily-note") openTodaysDailyNote();
    else if (action === "open-templates") openTemplatesModal();
    else if (action === "open-lan") { lanBackdrop.style.display = "flex"; }
    else if (action === "export-md" && activePageId) window.wedocDesktop.exportPageMarkdown(activePageId);
    else if (action === "export-html" && activePageId) window.wedocDesktop.exportPageHtml(activePageId);
    else if (action === "export-pdf" && activePageId) window.wedocDesktop.exportPagePdf(activePageId);
    else if (action === "export-space") window.wedocDesktop.exportSpaceFolder(activeSpaceId);
  });

  window.wedocDesktop.onLanStatus((status) => renderLanStatus(status));

  window.wedocDesktop.onVaultUpdated(({ reason, pageId, peerName, state: nextState }) => {
    if (!nextState) return;
    state = nextState;
    renderSidebar();
    if (pageId && pageId === activePageId) {
      const updated = state.pages.find((p) => p.id === activePageId);
      if (updated && document.activeElement !== editorEl && document.activeElement !== pageTitleInput) {
        editorEl.innerHTML = updated.content || "";
        pageTitleInput.value = updated.title;
        updateWordCount();
      } else if (updated && reason === "lan-edit") {
        editorEl.innerHTML = updated.content || "";
        pageTitleInput.value = updated.title;
        updateWordCount();
      }
      renderConnections();
    }
    if (reason === "lan-edit" && peerName) flashStatus(`Live edit from ${peerName}`);
    if (reason === "quick-capture") flashStatus("Captured from Quick Capture!");
  });

  // Bootstrap
  state = await window.wedocDesktop.getVaultState();
  renderLanStatus(await window.wedocDesktop.lanStatus());
  const initialPage = state.pages.find((p) => p.id === state.lastPageId) || state.pages[0];
  if (initialPage) {
    activePageId = initialPage.id;
    activeSpaceId = initialPage.spaceId;
  } else if (state.spaces[0]) {
    activeSpaceId = state.spaces[0].id;
  }
  renderSidebar();
  renderEditor();
})();
