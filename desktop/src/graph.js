// Offline 60fps Force-Directed Visual Knowledge Graph for WeDoc
class WeDocKnowledgeGraph {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.callbacks = callbacks;

    this.nodes = [];
    this.edges = [];
    this.nodeMap = new Map();

    this.spaceFilter = "all";
    this.localFocusId = null;
    this.showLabels = true;
    this.searchQuery = "";
    this.hoveredNode = null;
    this.selectedNode = null;
    this.draggingNode = null;
    this.isPanning = false;
    this.panStart = { x: 0, y: 0 };
    this.dragMoved = false;

    this.cam = { x: 0, y: 0, zoom: 1 };
    this.rafId = null;
    this.running = false;
    this.lastClick = { time: 0, id: null };

    this.bindEvents();
  }

  setData(graphData, focusNodeId = null) {
    const prevPositions = new Map(
      this.nodes.map((n) => [n.id, { x: n.x, y: n.y, vx: n.vx, vy: n.vy }]),
    );

    const count = Math.max(1, graphData.nodes.length);
    this.nodes = graphData.nodes.map((n, idx) => {
      const prev = prevPositions.get(n.id);
      const angle = (idx / count) * Math.PI * 2;
      const spread = 120 + (idx % 3) * 45;
      return {
        ...n,
        x: prev ? prev.x : Math.cos(angle) * spread,
        y: prev ? prev.y : Math.sin(angle) * spread,
        vx: prev ? prev.vx : 0,
        vy: prev ? prev.vy : 0,
        radius: Math.min(26, 11 + Math.sqrt(n.degree || 0) * 4.5),
      };
    });

    this.nodeMap = new Map(this.nodes.map((n) => [n.id, n]));
    this.edges = graphData.edges
      .map((e) => ({
        ...e,
        sourceNode: this.nodeMap.get(e.source),
        targetNode: this.nodeMap.get(e.target),
      }))
      .filter((e) => e.sourceNode && e.targetNode);

    if (focusNodeId && this.nodeMap.has(focusNodeId)) {
      this.selectedNode = this.nodeMap.get(focusNodeId);
      this.cam.x = -this.selectedNode.x;
      this.cam.y = -this.selectedNode.y;
      this.cam.zoom = 1.15;
    } else if (!this.selectedNode || !this.nodeMap.has(this.selectedNode.id)) {
      this.selectedNode = null;
    }
  }

  setSpaceFilter(spaceId) {
    this.spaceFilter = spaceId;
  }

  setLocalFocus(pageId) {
    this.localFocusId = pageId || null;
  }

  toggleLabels() {
    this.showLabels = !this.showLabels;
    return this.showLabels;
  }

  exportPngDataUrl() {
    return this.canvas.toDataURL("image/png");
  }

  setSearchQuery(query) {
    this.searchQuery = String(query || "").trim().toLowerCase();
  }

  zoomBy(factor) {
    this.cam.zoom = Math.max(0.35, Math.min(2.8, this.cam.zoom * factor));
  }

  fitView() {
    this.cam = { x: 0, y: 0, zoom: 1 };
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.resize();
    const tick = () => {
      if (!this.running) return;
      this.stepPhysics();
      this.render();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop() {
    this.running = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.width = Math.max(300, rect.width);
    this.height = Math.max(200, rect.height);
    this.canvas.width = Math.floor(this.width * dpr);
    this.canvas.height = Math.floor(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  screenToWorld(sx, sy) {
    return {
      x: (sx - this.width / 2) / this.cam.zoom - this.cam.x,
      y: (sy - this.height / 2) / this.cam.zoom - this.cam.y,
    };
  }

  getVisibleNodes() {
    let list = this.nodes;
    if (this.spaceFilter !== "all") {
      list = list.filter((n) => n.spaceId === this.spaceFilter || n.unresolved);
    }
    if (this.localFocusId) {
      const allowed = new Set([this.localFocusId]);
      for (const e of this.edges) {
        if (e.source === this.localFocusId) allowed.add(e.target);
        if (e.target === this.localFocusId) allowed.add(e.source);
      }
      list = list.filter((n) => allowed.has(n.id));
    }
    return list;
  }

  hitTest(sx, sy) {
    const pt = this.screenToWorld(sx, sy);
    const visible = this.getVisibleNodes();
    for (let i = visible.length - 1; i >= 0; i--) {
      const n = visible[i];
      const dx = pt.x - n.x;
      const dy = pt.y - n.y;
      if (dx * dx + dy * dy <= (n.radius + 7) * (n.radius + 7)) {
        return n;
      }
    }
    return null;
  }

  bindEvents() {
    window.addEventListener("resize", () => {
      if (this.running) this.resize();
    });

    this.canvas.addEventListener("mousedown", (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const hit = this.hitTest(sx, sy);
      this.dragMoved = false;

      if (hit) {
        this.draggingNode = hit;
      } else {
        this.isPanning = true;
        this.panStart = { x: sx, y: sy, camX: this.cam.x, camY: this.cam.y };
      }
    });

    window.addEventListener("mousemove", (e) => {
      if (!this.running) return;
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (this.draggingNode) {
        this.dragMoved = true;
        const pt = this.screenToWorld(sx, sy);
        this.draggingNode.x = pt.x;
        this.draggingNode.y = pt.y;
        this.draggingNode.vx = 0;
        this.draggingNode.vy = 0;
      } else if (this.isPanning) {
        this.dragMoved = true;
        this.cam.x = this.panStart.camX + (sx - this.panStart.x) / this.cam.zoom;
        this.cam.y = this.panStart.camY + (sy - this.panStart.y) / this.cam.zoom;
      } else {
        this.hoveredNode = this.hitTest(sx, sy);
        this.canvas.style.cursor = this.hoveredNode ? "pointer" : "grab";
      }
    });

    window.addEventListener("mouseup", (e) => {
      if (!this.running) return;
      if (this.draggingNode && !this.dragMoved) {
        const clicked = this.draggingNode;
        const now = Date.now();
        this.selectedNode = clicked;
        if (this.lastClick.id === clicked.id && now - this.lastClick.time < 340) {
          this.callbacks.onOpenNode?.(clicked);
        } else {
          this.callbacks.onSelectNode?.(clicked);
        }
        this.lastClick = { time: now, id: clicked.id };
      } else if (this.isPanning && !this.dragMoved) {
        this.selectedNode = null;
        this.callbacks.onSelectNode?.(null);
      }
      this.draggingNode = null;
      this.isPanning = false;
    });

    this.canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.09 : 0.92;
        this.zoomBy(factor);
      },
      { passive: false },
    );
  }

  stepPhysics() {
    const nodes = this.getVisibleNodes();
    const visibleIds = new Set(nodes.map((n) => n.id));
    const repulsion = 3400;
    const springLen = 135;
    const springK = 0.018;
    const centerK = 0.008;
    const damping = 0.84;

    // Pairwise repulsion
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let distSq = dx * dx + dy * dy + 0.01;
        if (distSq > 180000) continue;
        const dist = Math.sqrt(distSq);
        const force = repulsion / distSq;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        a.vx += fx;
        a.vy += fy;
        b.vx -= fx;
        b.vy -= fy;
      }
    }

    // Spring edges
    for (const e of this.edges) {
      if (!visibleIds.has(e.source) || !visibleIds.has(e.target)) continue;
      const a = e.sourceNode;
      const b = e.targetNode;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const delta = dist - springLen;
      const f = delta * springK;
      const fx = (dx / dist) * f;
      const fy = (dy / dist) * f;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }

    // Center gravity & velocity integration
    for (const n of nodes) {
      if (n === this.draggingNode) continue;
      n.vx = (n.vx - n.x * centerK) * damping;
      n.vy = (n.vy - n.y * centerK) * damping;
      n.x += n.vx;
      n.y += n.vy;
    }
  }

  render() {
    const ctx = this.ctx;
    const isDark = document.documentElement.getAttribute("data-theme") !== "light";
    ctx.clearRect(0, 0, this.width, this.height);

    const visibleNodes = this.getVisibleNodes();
    const visibleIds = new Set(visibleNodes.map((n) => n.id));
    const focus = this.hoveredNode || this.selectedNode;

    // Connected neighborhood set
    const neighborIds = new Set();
    if (focus) {
      neighborIds.add(focus.id);
      for (const e of this.edges) {
        if (e.source === focus.id) neighborIds.add(e.target);
        if (e.target === focus.id) neighborIds.add(e.source);
      }
    }

    ctx.save();
    ctx.translate(this.width / 2, this.height / 2);
    ctx.scale(this.cam.zoom, this.cam.zoom);
    ctx.translate(this.cam.x, this.cam.y);

    // Draw edges
    for (const e of this.edges) {
      if (!visibleIds.has(e.source) || !visibleIds.has(e.target)) continue;
      const a = e.sourceNode;
      const b = e.targetNode;
      const isHighlighted =
        focus && (e.source === focus.id || e.target === focus.id);
      const dimmed = focus && !isHighlighted;

      ctx.beginPath();
      if (e.unresolved) ctx.setLineDash([5, 5]);
      else ctx.setLineDash([]);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineWidth = isHighlighted ? 2.4 : 1.3;
      ctx.strokeStyle = isHighlighted
        ? a.color || "#3b82f6"
        : dimmed
          ? isDark
            ? "rgba(148,163,184,0.09)"
            : "rgba(15,23,42,0.07)"
          : isDark
            ? "rgba(148,163,184,0.32)"
            : "rgba(15,23,42,0.22)";
      ctx.stroke();

      // Subtle directional arrowhead near target node
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      const ax = b.x - Math.cos(angle) * (b.radius + 5);
      const ay = b.y - Math.sin(angle) * (b.radius + 5);
      const arrowLen = isHighlighted ? 7 : 5;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(
        ax - arrowLen * Math.cos(angle - Math.PI / 6),
        ay - arrowLen * Math.sin(angle - Math.PI / 6),
      );
      ctx.lineTo(
        ax - arrowLen * Math.cos(angle + Math.PI / 6),
        ay - arrowLen * Math.sin(angle + Math.PI / 6),
      );
      ctx.closePath();
      ctx.fillStyle = ctx.strokeStyle;
      ctx.fill();
    }

    // Draw nodes
    for (const n of visibleNodes) {
      const searchMatch =
        this.searchQuery && n.title.toLowerCase().includes(this.searchQuery);
      const isFocus = focus && focus.id === n.id;
      const isNeighbor = focus && neighborIds.has(n.id);
      const dimmed =
        (focus && !isNeighbor) || (this.searchQuery && !searchMatch);

      ctx.save();
      ctx.globalAlpha = dimmed ? 0.22 : 1;

      // Ambient glow ring on active / matching nodes
      if (isFocus || searchMatch) {
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.radius + 8, 0, Math.PI * 2);
        ctx.fillStyle = isDark
          ? "rgba(59, 130, 246, 0.24)"
          : "rgba(37, 99, 235, 0.18)";
        ctx.fill();
      }

      // Main circuit-style node circle
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.radius, 0, Math.PI * 2);
      ctx.fillStyle = n.unresolved
        ? isDark
          ? "#1e293b"
          : "#e2e8f0"
        : isDark
          ? "#0f172a"
          : "#ffffff";
      ctx.fill();

      ctx.lineWidth = isFocus ? 3.5 : 2.5;
      if (n.unresolved) ctx.setLineDash([4, 3]);
      else ctx.setLineDash([]);
      ctx.strokeStyle = n.color || "#3b82f6";
      ctx.stroke();
      ctx.setLineDash([]);

      // Inner glowing node dot (echoing WeDoc's circuit-node brand!)
      ctx.beginPath();
      ctx.arc(n.x, n.y, Math.max(3.5, n.radius * 0.28), 0, Math.PI * 2);
      ctx.fillStyle = n.color || "#3b82f6";
      ctx.fill();

      // Label below node
      if (this.showLabels || isFocus || searchMatch) {
        ctx.font = `${isFocus ? "700" : "600"} 12.5px -apple-system, BlinkMacSystemFont, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillStyle = isDark ? "#e2e8f0" : "#0f172a";
        ctx.fillText(n.title, n.x, n.y + n.radius + 7);
      }

      ctx.restore();
    }

    ctx.restore();
  }
}

window.WeDocKnowledgeGraph = WeDocKnowledgeGraph;
