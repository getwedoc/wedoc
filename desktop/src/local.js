// WeDoc Local Workspace Controller (Offline-First Editor + [[Wikilinks]] + Knowledge Graph)
(async function initWeDocLocal() {
  const EMOJIS = [
    "📘", "📄", "⚡", "🕸️", "🚀", "🗺️",
    "💡", "✨", "🔥", "🎯", "🧠", "📐",
    "🌐", "🛠️", "📦", "📝", "🧪", "🎨",
  ];

  const SLASH_COMMANDS = [
    { id: "h1", icon: "H1", label: "Heading 1", desc: "Large section title" },
    { id: "h2", icon: "H2", label: "Heading 2", desc: "Medium section heading" },
    { id: "ul", icon: "•", label: "Bullet List", desc: "Unordered list" },
    { id: "callout", icon: "💡", label: "Callout", desc: "Highlighted note box" },
    { id: "quote", icon: "❝", label: "Quote", desc: "Blockquote" },
    { id: "codeblock", icon: "{ }", label: "Code Block", desc: "Monospace snippet" },
    { id: "wikilink", icon: "◈", label: "Link Page [[", desc: "Connect another page" },
  ];

  let state = null;
  let activeSpaceId = null;
  let activePageId = null;
  let currentView = "editor"; // "editor" | "graph"
  let saveTimer = null;

  // Popup state for [[wikilinks]] and / slash commands
  let popupMode = null; // "wikilink" | "slash" | null
  let popupItems = [];
  let popupIndex = 0;

  // DOM refs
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
  const pageIconBtn = document.getElementById("page-icon-btn");
  const pageTitleInput = document.getElementById("page-title-input");
  const editorEl = document.getElementById("editor");
  const wordCountEl = document.getElementById("word-count");

  const backlinksList = document.getElementById("backlinks-list");
  const outgoingList = document.getElementById("outgoing-list");
  const outgoingCount = document.getElementById("outgoing-count");
  const backlinksCount = document.getElementById("backlinks-count");

  const popupEl = document.getElementById("popup-menu");
  const emojiPopover = document.getElementById("emoji-popover");
  const cmdBackdrop = document.getElementById("cmd-backdrop");
  const cmdInput = document.getElementById("cmd-input");
  const cmdResults = document.getElementById("cmd-results");
  const spaceBackdrop = document.getElementById("space-backdrop");
  const spaceForm = document.getElementById("space-form");
  const spaceNameInput = document.getElementById("space-name-input");
  const spaceIconInput = document.getElementById("space-icon-input");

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

  let inspectedNode = null;

  const graph = new window.WeDocKnowledgeGraph(graphCanvas, {
    onSelectNode: (node) => renderInspector(node),
    onOpenNode: (node) => openGraphNode(node),
  });

  // Theme initialization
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
    wordCountEl.textContent = `${count} ${count === 1 ? "word" : "words"}`;
  }

  function renderSidebar() {
    if (!state) return;

    const totalEdges = state.graph.edges.length;
    graphBadge.textContent = `${state.graph.nodes.length} · ${totalEdges}`;
    btnGraph.classList.toggle("active", currentView === "graph");

    // Favorites
    const favs = state.pages.filter((p) => p.favorite);
    if (favs.length > 0) {
      favoritesSection.style.display = "block";
      favoritesList.innerHTML = "";
      for (const p of favs) {
        favoritesList.appendChild(buildPageRow(p, false));
      }
    } else {
      favoritesSection.style.display = "none";
    }

    // Spaces
    spacesList.innerHTML = "";
    for (const sp of state.spaces) {
      const row = document.createElement("div");
      row.className = `space-item ${sp.id === activeSpaceId ? "active" : ""}`;
      row.innerHTML = `
        <div class="item-left">
          <span class="space-dot" style="background:${sp.color}"></span>
          <span>${sp.icon || "📁"}</span>
          <span class="item-label"></span>
        </div>
      `;
      row.querySelector(".item-label").textContent = sp.name;
      row.addEventListener("click", () => {
        activeSpaceId = sp.id;
        const firstInSpace = state.pages.find((p) => p.spaceId === sp.id);
        if (firstInSpace) openPage(firstInSpace.id);
        else renderSidebar();
      });
      spacesList.appendChild(row);
    }

    // Pages in active space (root + nested children)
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
      const kids = childrenByParent.get(rootPage.id) || [];
      for (const child of kids) {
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
    row.addEventListener("click", () => openPage(page.id));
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
  }

  function renderConnections() {
    const page = getActivePage();
    if (!page || !state?.graph) return;

    const backlinks = state.graph.backlinksByPageId[page.id] || [];
    const outgoing = state.graph.outgoingByPageId[page.id] || [];

    backlinksCount.textContent = `${backlinks.length} ${backlinks.length === 1 ? "backlink" : "backlinks"}`;
    outgoingCount.textContent = `${outgoing.length} outgoing`;

    // Backlinks
    backlinksList.innerHTML = "";
    if (backlinks.length === 0) {
      backlinksList.innerHTML = `<div class="conn-empty">No pages link here yet. Type <code>[[${page.title}]]</code> in any note to connect it.</div>`;
    } else {
      for (const bl of backlinks) {
        const card = document.createElement("div");
        card.className = "conn-card";
        card.innerHTML = `<div class="conn-card-title"><span></span><span></span></div><div class="conn-card-snippet"></div>`;
        card.querySelector(".conn-card-title span:first-child").textContent = bl.icon || "📄";
        card.querySelector(".conn-card-title span:last-child").textContent = bl.title;
        card.querySelector(".conn-card-snippet").textContent = bl.snippet || "";
        card.addEventListener("click", () => openPage(bl.id));
        backlinksList.appendChild(card);
      }
    }

    // Outgoing
    outgoingList.innerHTML = "";
    if (outgoing.length === 0) {
      outgoingList.innerHTML = `<div class="conn-empty">No outgoing links yet. Type <code>[[</code> in the editor to link another page.</div>`;
    } else {
      for (const out of outgoing) {
        const card = document.createElement("div");
        card.className = "conn-card";
        card.innerHTML = `<div class="conn-card-title"><span></span><span></span></div>`;
        card.querySelector(".conn-card-title span:first-child").textContent = out.exists ? (out.icon || "📄") : "+";
        card.querySelector(".conn-card-title span:last-child").textContent = out.exists
          ? out.title
          : `Create "${out.title}"`;
        card.addEventListener("click", () => navigateOrCreateByTitle(out.title));
        outgoingList.appendChild(card);
      }
    }
  }

  function showView(viewName, focusNodeId = null) {
    currentView = viewName;
    editorView.classList.toggle("active", viewName === "editor");
    graphView.classList.toggle("active", viewName === "graph");
    renderSidebar();

    if (viewName === "graph") {
      renderGraphFilters();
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
    inspPreview.textContent = page
      ? plainText(page.content).slice(0, 170) + (plainText(page.content).length > 170 ? "…" : "")
      : "This page is referenced via [[wikilink]] but has not been created yet.";

    inspLinks.innerHTML = "";
    if (!node.unresolved) {
      const outs = state.graph.outgoingByPageId[node.id] || [];
      const bks = state.graph.backlinksByPageId[node.id] || [];
      const combined = [...outs, ...bks].slice(0, 6);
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
    if (node.unresolved) {
      await navigateOrCreateByTitle(node.title);
    } else {
      await openPage(node.id);
    }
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
    }, 320);
  }

  // Convert raw typed [[Page Title]] into interactive chip on closing ]]
  function convertRawWikilinksInSelection() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const node = sel.anchorNode;
    if (!node || node.nodeType !== Node.TEXT_NODE) return;
    const text = node.textContent || "";
    const match = /\[\[([^\[\]]+?)\]\]/.exec(text);
    if (!match) return;

    const full = match[0];
    const target = match[1].trim();
    if (!target) return;

    const start = match.index;
    const before = text.slice(0, start);
    const after = text.slice(start + full.length);

    const parent = node.parentNode;
    const beforeNode = document.createTextNode(before);
    const chip = createWikilinkChip(target);
    const spaceNode = document.createTextNode(after || "\u00A0");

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

  function createWikilinkChip(targetTitle) {
    const span = document.createElement("span");
    span.className = "wd-wikilink";
    span.setAttribute("data-wikilink", targetTitle);
    span.setAttribute("contenteditable", "false");
    span.textContent = targetTitle;
    return span;
  }

  function insertWikilinkAtCursor(targetTitle, replaceTriggerQuery = true) {
    const sel = window.getSelection();
    if (replaceTriggerQuery && sel && sel.rangeCount) {
      const node = sel.anchorNode;
      if (node && node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent || "";
        const cursor = sel.anchorOffset;
        const beforeCursor = text.slice(0, cursor);
        const triggerIdx = beforeCursor.lastIndexOf("[[");
        const slashIdx = beforeCursor.lastIndexOf("/");
        const cutIdx = triggerIdx !== -1 ? triggerIdx : slashIdx;
        if (cutIdx !== -1) {
          const before = text.slice(0, cutIdx);
          const after = text.slice(cursor);
          const parent = node.parentNode;
          const bNode = document.createTextNode(before);
          const chip = createWikilinkChip(targetTitle);
          const aNode = document.createTextNode(after || "\u00A0");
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

  function applyBlockCommand(cmd, stripSlashText = false) {
    if (stripSlashText) {
      const sel = window.getSelection();
      if (sel && sel.rangeCount && sel.anchorNode?.nodeType === Node.TEXT_NODE) {
        const node = sel.anchorNode;
        const before = node.textContent.slice(0, sel.anchorOffset);
        const idx = before.lastIndexOf("/");
        if (idx !== -1) {
          node.textContent =
            node.textContent.slice(0, idx) + node.textContent.slice(sel.anchorOffset);
        }
      }
    }

    editorEl.focus();
    switch (cmd) {
      case "h1":
        document.execCommand("formatBlock", false, "h1");
        break;
      case "h2":
        document.execCommand("formatBlock", false, "h2");
        break;
      case "bold":
        document.execCommand("bold");
        break;
      case "italic":
        document.execCommand("italic");
        break;
      case "code": {
        const selText = window.getSelection()?.toString() || "code";
        document.execCommand("insertHTML", false, `<code>${selText}</code>&nbsp;`);
        break;
      }
      case "ul":
        document.execCommand("insertUnorderedList");
        break;
      case "quote":
        document.execCommand("formatBlock", false, "blockquote");
        break;
      case "callout":
        document.execCommand(
          "insertHTML",
          false,
          `<div class="wd-callout"><span class="wd-callout-icon">💡</span><div>Write a callout note here…</div></div><p></p>`,
        );
        break;
      case "codeblock":
        document.execCommand(
          "insertHTML",
          false,
          `<pre><code>// code snippet</code></pre><p></p>`,
        );
        break;
      case "wikilink":
        openWikilinkPopup("");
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

    if (
      q &&
      !state.pages.some((p) => p.title.trim().toLowerCase() === q)
    ) {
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
      (c) =>
        c.label.toLowerCase().includes(q) || c.desc.toLowerCase().includes(q),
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

    // Check for completed [[Page]]
    if (/\[\[[^\[\]]+\]\]$/.test(before)) {
      convertRawWikilinksInSelection();
      return;
    }

    // Check for active [[ trigger
    const wikiMatch = /\[\[([^\[\]\n]{0,40})$/.exec(before);
    if (wikiMatch) {
      openWikilinkPopup(wikiMatch[1]);
      return;
    }

    // Check for active / slash trigger at start of line or after space
    const slashMatch = /(?:^|\s)\/([a-zA-Z0-9]{0,20})$/.exec(before);
    if (slashMatch) {
      openSlashPopup(slashMatch[1]);
      return;
    }

    hidePopup();
  }

  // Command Palette (⌘K)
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
      {
        icon: "🕸️",
        label: "Open Visual Knowledge Graph",
        sub: "⌘G",
        run: () => showView("graph", activePageId),
      },
      {
        icon: "➕",
        label: q ? `Create new page "${query.trim()}"` : "Create New Page",
        sub: "⌘N",
        run: () =>
          createAndOpenPage({
            spaceId: activeSpaceId || state.spaces[0].id,
            title: query.trim() || "Untitled Page",
          }),
      },
      {
        icon: "🌐",
        label: "Connect Team Server (Self-Hosted / Cloud)",
        sub: "⌘⇧S",
        run: () => window.wedocDesktop.openServerPicker(),
      },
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
      navigateOrCreateByTitle(target);
    }
  });

  document.querySelectorAll(".fmt-btn[data-cmd]").forEach((btn) => {
    btn.addEventListener("click", () => applyBlockCommand(btn.dataset.cmd, false));
  });

  document.getElementById("btn-insert-wikilink").addEventListener("click", () => {
    editorEl.focus();
    openWikilinkPopup("");
  });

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
    emojiPopover.style.display =
      emojiPopover.style.display === "grid" ? "none" : "grid";
  });

  document.addEventListener("click", (e) => {
    if (!emojiPopover.contains(e.target) && e.target !== pageIconBtn) {
      emojiPopover.style.display = "none";
    }
    if (!popupEl.contains(e.target)) hidePopup();
  });

  // Topbar & Sidebar Buttons
  btnFavorite.addEventListener("click", async () => {
    const page = getActivePage();
    if (!page) return;
    const res = await window.wedocDesktop.updatePage({
      id: page.id,
      favorite: !page.favorite,
    });
    state = res.state;
    renderEditor();
    renderSidebar();
  });

  document.getElementById("btn-delete-page").addEventListener("click", async () => {
    const page = getActivePage();
    if (!page) return;
    if (!confirm(`Delete "${page.title}"?`)) return;
    state = await window.wedocDesktop.deletePage(page.id);
    if (state.pages.length === 0) {
      await createAndOpenPage({ spaceId: state.spaces[0].id, title: "Untitled Page" });
    } else {
      await openPage(state.lastPageId || state.pages[0].id);
    }
  });

  document.getElementById("btn-export-md").addEventListener("click", async () => {
    if (!activePageId) return;
    const res = await window.wedocDesktop.exportPageMarkdown(activePageId);
    if (res.ok) {
      saveStatus.textContent = "Exported Markdown!";
      setTimeout(() => (saveStatus.textContent = "Saved locally"), 2200);
    }
  });

  document.getElementById("btn-new-page").addEventListener("click", () => {
    createAndOpenPage({ spaceId: activeSpaceId || state.spaces[0].id });
  });

  document.getElementById("btn-new-space").addEventListener("click", () => {
    spaceBackdrop.style.display = "flex";
    spaceNameInput.value = "";
    spaceIconInput.value = "📚";
    setTimeout(() => spaceNameInput.focus(), 20);
  });

  document.getElementById("space-cancel").addEventListener("click", () => {
    spaceBackdrop.style.display = "none";
  });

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
      content: `<p>Welcome to your new <strong>${res.space.name}</strong> space. Type <code>[[</code> to connect pages across any space.</p>`,
    });
  });

  btnGraph.addEventListener("click", () => {
    showView(currentView === "graph" ? "editor" : "graph", activePageId);
  });

  document.getElementById("btn-focus-graph").addEventListener("click", () => {
    showView("graph", activePageId);
  });

  document.getElementById("btn-back-editor").addEventListener("click", () => {
    showView("editor");
  });

  document.getElementById("btn-graph-zoom-in").addEventListener("click", () => graph.zoomBy(1.2));
  document.getElementById("btn-graph-zoom-out").addEventListener("click", () => graph.zoomBy(0.82));
  document.getElementById("btn-graph-fit").addEventListener("click", () => graph.fitView());
  graphSearch.addEventListener("input", () => graph.setSearchQuery(graphSearch.value));
  document.getElementById("insp-close").addEventListener("click", () => renderInspector(null));
  inspOpenBtn.addEventListener("click", () => openGraphNode(inspectedNode));

  document.getElementById("btn-search").addEventListener("click", openCommandPalette);
  cmdInput.addEventListener("input", () => renderCommandResults(cmdInput.value));
  cmdInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeCommandPalette();
    if (e.key === "Enter") {
      cmdResults.querySelector(".popup-item")?.click();
    }
  });
  cmdBackdrop.addEventListener("click", (e) => {
    if (e.target === cmdBackdrop) closeCommandPalette();
  });

  document.getElementById("btn-team-server").addEventListener("click", () => {
    window.wedocDesktop.openServerPicker();
  });

  document.getElementById("btn-reveal-vault").addEventListener("click", () => {
    window.wedocDesktop.revealVaultFolder();
  });

  document.getElementById("btn-theme").addEventListener("click", () => {
    const next =
      document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("wedoc-local-theme", next);
  });

  // Global keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    const meta = e.metaKey || e.ctrlKey;
    if (meta && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (cmdBackdrop.style.display === "flex") closeCommandPalette();
      else openCommandPalette();
    } else if (meta && e.key.toLowerCase() === "g") {
      e.preventDefault();
      showView(currentView === "graph" ? "editor" : "graph", activePageId);
    } else if (meta && e.key.toLowerCase() === "n") {
      e.preventDefault();
      createAndOpenPage({ spaceId: activeSpaceId || state.spaces[0].id });
    }
  });

  // Native Electron menu actions
  window.wedocDesktop.onMenuAction((action) => {
    if (action === "new-page") createAndOpenPage({ spaceId: activeSpaceId || state.spaces[0].id });
    else if (action === "open-search") openCommandPalette();
    else if (action === "toggle-graph") showView(currentView === "graph" ? "editor" : "graph", activePageId);
    else if (action === "export-md" && activePageId) window.wedocDesktop.exportPageMarkdown(activePageId);
  });

  // Bootstrap initial local vault state
  state = await window.wedocDesktop.getVaultState();
  const initialPage =
    state.pages.find((p) => p.id === state.lastPageId) || state.pages[0];
  if (initialPage) {
    activePageId = initialPage.id;
    activeSpaceId = initialPage.spaceId;
  } else if (state.spaces[0]) {
    activeSpaceId = state.spaces[0].id;
  }

  renderSidebar();
  renderEditor();
})();
