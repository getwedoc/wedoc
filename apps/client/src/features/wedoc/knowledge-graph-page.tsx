import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Box,
  Button,
  Group,
  Paper,
  Stack,
  Text,
  TextInput,
  useComputedColorScheme,
} from "@mantine/core";
import {
  IconDownload,
  IconFocus2,
  IconRefresh,
  IconSearch,
  IconTag,
  IconZoomIn,
  IconZoomOut,
} from "@tabler/icons-react";
import {
  fetchWorkspaceGraph,
  GraphNode,
  WorkspaceGraphResponse,
} from "@/features/wedoc/wedoc-api";
import {
  getContrastText,
  getSpaceColor,
} from "@/features/space/space-color-store";

interface SimNode extends GraphNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
}

export default function KnowledgeGraphPage() {
  const navigate = useNavigate();
  const colorScheme = useComputedColorScheme("dark");
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [graphData, setGraphData] = useState<WorkspaceGraphResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [spaceFilter, setSpaceFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [showLabels, setShowLabels] = useState(true);
  const [localFocus, setLocalFocus] = useState(false);
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);

  const simRef = useRef<{
    nodes: SimNode[];
    edges: Array<{ source: SimNode; target: SimNode; kind: "link" | "parent" }>;
    cam: { x: number; y: number; zoom: number };
    hovered: SimNode | null;
    selected: SimNode | null;
    dragging: SimNode | null;
    panning: boolean;
    dragMoved: boolean;
    panStart: { x: number; y: number; camX: number; camY: number };
    lastClick: { time: number; id: string | null };
  }>({
    nodes: [],
    edges: [],
    cam: { x: 0, y: 0, zoom: 1 },
    hovered: null,
    selected: null,
    dragging: null,
    panning: false,
    dragMoved: false,
    panStart: { x: 0, y: 0, camX: 0, camY: 0 },
    lastClick: { time: 0, id: null },
  });

  const loadGraph = async () => {
    setLoading(true);
    try {
      const data = await fetchWorkspaceGraph();
      setGraphData(data);
      const count = Math.max(1, data.nodes.length);
      const nodes: SimNode[] = data.nodes.map((n, i) => {
        const angle = (i / count) * Math.PI * 2;
        const spread = 130 + (i % 3) * 48;
        return {
          ...n,
          x: Math.cos(angle) * spread,
          y: Math.sin(angle) * spread,
          vx: 0,
          vy: 0,
          radius: Math.min(25, 10 + Math.sqrt(n.degree) * 4.2),
          color: getSpaceColor(n.spaceSlug),
        };
      });
      const map = new Map(nodes.map((n) => [n.id, n]));
      const edges = data.edges
        .map((e) => ({
          source: map.get(e.source)!,
          target: map.get(e.target)!,
          kind: e.kind,
        }))
        .filter((e) => e.source && e.target);
      simRef.current.nodes = nodes;
      simRef.current.edges = edges;
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadGraph();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let width = 800;
    let height = 600;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      width = Math.max(320, rect.width);
      height = Math.max(300, rect.height);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const screenToWorld = (sx: number, sy: number) => ({
      x: (sx - width / 2) / simRef.current.cam.zoom - simRef.current.cam.x,
      y: (sy - height / 2) / simRef.current.cam.zoom - simRef.current.cam.y,
    });

    const getVisible = () => {
      let list = simRef.current.nodes;
      if (spaceFilter !== "all") {
        list = list.filter((n) => n.spaceId === spaceFilter);
      }
      if (localFocus && simRef.current.selected) {
        const focusId = simRef.current.selected.id;
        const allowed = new Set([focusId]);
        for (const e of simRef.current.edges) {
          if (e.source.id === focusId) allowed.add(e.target.id);
          if (e.target.id === focusId) allowed.add(e.source.id);
        }
        list = list.filter((n) => allowed.has(n.id));
      }
      return list;
    };

    const hitTest = (sx: number, sy: number) => {
      const pt = screenToWorld(sx, sy);
      const vis = getVisible();
      for (let i = vis.length - 1; i >= 0; i--) {
        const n = vis[i];
        const dx = pt.x - n.x;
        const dy = pt.y - n.y;
        if (dx * dx + dy * dy <= (n.radius + 7) * (n.radius + 7)) return n;
      }
      return null;
    };

    const onDown = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const hit = hitTest(sx, sy);
      simRef.current.dragMoved = false;
      if (hit) simRef.current.dragging = hit;
      else {
        simRef.current.panning = true;
        simRef.current.panStart = {
          x: sx,
          y: sy,
          camX: simRef.current.cam.x,
          camY: simRef.current.cam.y,
        };
      }
    };

    const onMove = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      if (simRef.current.dragging) {
        simRef.current.dragMoved = true;
        const pt = screenToWorld(sx, sy);
        simRef.current.dragging.x = pt.x;
        simRef.current.dragging.y = pt.y;
        simRef.current.dragging.vx = 0;
        simRef.current.dragging.vy = 0;
      } else if (simRef.current.panning) {
        simRef.current.dragMoved = true;
        simRef.current.cam.x =
          simRef.current.panStart.camX + (sx - simRef.current.panStart.x) / simRef.current.cam.zoom;
        simRef.current.cam.y =
          simRef.current.panStart.camY + (sy - simRef.current.panStart.y) / simRef.current.cam.zoom;
      } else {
        simRef.current.hovered = hitTest(sx, sy);
        canvas.style.cursor = simRef.current.hovered ? "pointer" : "grab";
      }
    };

    const onUp = () => {
      if (simRef.current.dragging && !simRef.current.dragMoved) {
        const clicked = simRef.current.dragging;
        const now = Date.now();
        simRef.current.selected = clicked;
        setSelectedNode(clicked);
        if (
          simRef.current.lastClick.id === clicked.id &&
          now - simRef.current.lastClick.time < 340
        ) {
          navigate(`/s/${clicked.spaceSlug}/p/${clicked.slugId}`);
        }
        simRef.current.lastClick = { time: now, id: clicked.id };
      } else if (simRef.current.panning && !simRef.current.dragMoved) {
        simRef.current.selected = null;
        setSelectedNode(null);
      }
      simRef.current.dragging = null;
      simRef.current.panning = false;
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.09 : 0.92;
      simRef.current.cam.zoom = Math.max(0.35, Math.min(2.8, simRef.current.cam.zoom * factor));
    };

    canvas.addEventListener("mousedown", onDown);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });

    const isDark = colorScheme === "dark";
    const q = search.trim().toLowerCase();

    const tick = () => {
      const nodes = getVisible();
      const visIds = new Set(nodes.map((n) => n.id));

      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const d2 = dx * dx + dy * dy + 0.01;
          if (d2 > 180000) continue;
          const d = Math.sqrt(d2);
          const f = 3200 / d2;
          a.vx += (dx / d) * f;
          a.vy += (dy / d) * f;
          b.vx -= (dx / d) * f;
          b.vy -= (dy / d) * f;
        }
      }

      for (const e of simRef.current.edges) {
        if (!visIds.has(e.source.id) || !visIds.has(e.target.id)) continue;
        const dx = e.target.x - e.source.x;
        const dy = e.target.y - e.source.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const f = (d - 130) * 0.018;
        e.source.vx += (dx / d) * f;
        e.source.vy += (dy / d) * f;
        e.target.vx -= (dx / d) * f;
        e.target.vy -= (dy / d) * f;
      }

      for (const n of nodes) {
        if (n === simRef.current.dragging) continue;
        n.vx = (n.vx - n.x * 0.008) * 0.84;
        n.vy = (n.vy - n.y * 0.008) * 0.84;
        n.x += n.vx;
        n.y += n.vy;
      }

      ctx.clearRect(0, 0, width, height);
      ctx.save();
      ctx.translate(width / 2, height / 2);
      ctx.scale(simRef.current.cam.zoom, simRef.current.cam.zoom);
      ctx.translate(simRef.current.cam.x, simRef.current.cam.y);

      const focus = simRef.current.hovered || simRef.current.selected;
      const neighbors = new Set<string>();
      if (focus) {
        neighbors.add(focus.id);
        for (const e of simRef.current.edges) {
          if (e.source.id === focus.id) neighbors.add(e.target.id);
          if (e.target.id === focus.id) neighbors.add(e.source.id);
        }
      }

      for (const e of simRef.current.edges) {
        if (!visIds.has(e.source.id) || !visIds.has(e.target.id)) continue;
        const hi = focus && (e.source.id === focus.id || e.target.id === focus.id);
        ctx.beginPath();
        ctx.setLineDash(e.kind === "parent" ? [4, 4] : []);
        ctx.moveTo(e.source.x, e.source.y);
        ctx.lineTo(e.target.x, e.target.y);
        ctx.lineWidth = hi ? 2.2 : 1.1;
        ctx.strokeStyle = hi
          ? isDark ? "#ffffff" : "#0a0a0a"
          : isDark ? "rgba(255,255,255,0.18)" : "rgba(0,0,0,0.16)";
        ctx.stroke();
      }
      ctx.setLineDash([]);

      for (const n of nodes) {
        const match = q && n.title.toLowerCase().includes(q);
        const isFocus = focus?.id === n.id;
        const dim = (focus && !neighbors.has(n.id)) || (q && !match);
        ctx.save();
        ctx.globalAlpha = dim ? 0.2 : 1;

        ctx.beginPath();
        ctx.arc(n.x, n.y, n.radius, 0, Math.PI * 2);
        ctx.fillStyle = n.color;
        ctx.fill();
        ctx.lineWidth = isFocus || match ? 3 : 1.5;
        ctx.strokeStyle = isDark ? "#ffffff" : "#0a0a0a";
        ctx.stroke();

        if (showLabels || isFocus || match) {
          ctx.font = `${isFocus ? "700" : "600"} 12px -apple-system, BlinkMacSystemFont, sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "top";
          ctx.fillStyle = isDark ? "#f5f5f5" : "#0a0a0a";
          ctx.fillText(n.title, n.x, n.y + n.radius + 7);
        }
        ctx.restore();
      }

      ctx.restore();
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("mousedown", onDown);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      canvas.removeEventListener("wheel", onWheel);
    };
  }, [colorScheme, spaceFilter, search, showLabels, localFocus, navigate]);

  const exportPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = "wedoc-knowledge-graph.png";
    a.click();
  };

  const backlinks = selectedNode && graphData ? graphData.backlinksByPageId[selectedNode.id] || [] : [];
  const unlinked = selectedNode && graphData ? graphData.unlinkedMentionsByPageId[selectedNode.id] || [] : [];

  return (
    <Box style={{ display: "flex", flexDirection: "column", height: "calc(100vh - 50px)" }}>
      <Paper
        px="md"
        py="xs"
        style={{
          borderBottom: "1px solid var(--mantine-color-default-border)",
          borderRadius: 0,
        }}
      >
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Group gap="sm">
            <Text fw={700} size="sm">
              Knowledge Graph
            </Text>
            <Text size="xs" c="dimmed">
              {loading
                ? "Loading workspace..."
                : `${graphData?.nodes.length ?? 0} pages · ${graphData?.edges.length ?? 0} connections`}
            </Text>
          </Group>

          <Group gap="xs" wrap="wrap">
            <TextInput
              size="xs"
              placeholder="Highlight page..."
              leftSection={<IconSearch size={14} />}
              value={search}
              onChange={(e) => setSearch(e.currentTarget.value)}
              w={180}
            />
            <Button
              size="xs"
              variant={localFocus ? "filled" : "default"}
              leftSection={<IconFocus2 size={14} />}
              onClick={() => setLocalFocus((v) => !v)}
            >
              Local Focus
            </Button>
            <Button
              size="xs"
              variant={showLabels ? "filled" : "default"}
              leftSection={<IconTag size={14} />}
              onClick={() => setShowLabels((v) => !v)}
            >
              Labels
            </Button>
            <Button
              size="xs"
              variant="default"
              leftSection={<IconDownload size={14} />}
              onClick={exportPng}
            >
              Export PNG
            </Button>
            <Button
              size="xs"
              variant="default"
              leftSection={<IconZoomIn size={14} />}
              onClick={() => {
                simRef.current.cam.zoom = Math.min(2.8, simRef.current.cam.zoom * 1.2);
              }}
            >
              Zoom In
            </Button>
            <Button
              size="xs"
              variant="default"
              leftSection={<IconZoomOut size={14} />}
              onClick={() => {
                simRef.current.cam.zoom = Math.max(0.35, simRef.current.cam.zoom * 0.82);
              }}
            >
              Zoom Out
            </Button>
            <Button
              size="xs"
              variant="default"
              leftSection={<IconRefresh size={14} />}
              onClick={() => {
                simRef.current.cam = { x: 0, y: 0, zoom: 1 };
                loadGraph();
              }}
            >
              Reset View
            </Button>
          </Group>
        </Group>
      </Paper>

      <Box style={{ position: "relative", flex: 1, overflow: "hidden" }}>
        {/* Full-fill colored folder filters */}
        <Group
          gap={6}
          style={{ position: "absolute", top: 14, left: 16, zIndex: 10, flexWrap: "wrap" }}
        >
          <Button
            size="xs"
            radius="xl"
            variant={spaceFilter === "all" ? "filled" : "default"}
            onClick={() => setSpaceFilter("all")}
          >
            All Folders
          </Button>
          {(graphData?.spaces || []).map((sp) => {
            const fill = getSpaceColor(sp.slug);
            const fg = getContrastText(fill);
            return (
              <Button
                key={sp.id}
                size="xs"
                radius="xl"
                className="wedoc-folder-filled"
                style={{
                  backgroundColor: fill,
                  color: fg,
                  outline: spaceFilter === sp.id ? "2px solid var(--mantine-color-text)" : "none",
                }}
                onClick={() => setSpaceFilter(sp.id)}
              >
                {sp.name}
              </Button>
            );
          })}
        </Group>

        <canvas ref={canvasRef} style={{ width: "100%", height: "100%", display: "block" }} />

        {selectedNode && (
          <Paper
            p="md"
            radius="md"
            withBorder
            shadow="lg"
            style={{
              position: "absolute",
              top: 14,
              right: 16,
              width: 310,
              zIndex: 12,
              maxHeight: "calc(100% - 28px)",
              overflowY: "auto",
            }}
          >
            <Stack gap="xs">
              <Group justify="space-between" align="flex-start">
                <div>
                  <Text fw={700} size="sm">
                    {selectedNode.title}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {selectedNode.spaceName} · {selectedNode.degree} connections
                  </Text>
                </div>
                <Button size="xs" variant="default" onClick={() => setSelectedNode(null)}>
                  Close
                </Button>
              </Group>

              {selectedNode.excerpt && (
                <Text size="xs" c="dimmed" lineClamp={4}>
                  {selectedNode.excerpt}
                </Text>
              )}

              {backlinks.length > 0 && (
                <div>
                  <Text size="xs" fw={700} mb={4}>
                    Backlinks ({backlinks.length})
                  </Text>
                  <Group gap={6}>
                    {backlinks.slice(0, 6).map((b) => (
                      <Button
                        key={b.id}
                        size="compact-xs"
                        variant="default"
                        onClick={() => navigate(`/s/${b.spaceSlug}/p/${b.slugId}`)}
                      >
                        {b.title}
                      </Button>
                    ))}
                  </Group>
                </div>
              )}

              {unlinked.length > 0 && (
                <div>
                  <Text size="xs" fw={700} mb={4}>
                    Unlinked Mentions ({unlinked.length})
                  </Text>
                  <Stack gap={4}>
                    {unlinked.slice(0, 4).map((u) => (
                      <Paper
                        key={u.id}
                        p="xs"
                        withBorder
                        style={{ cursor: "pointer" }}
                        onClick={() => navigate(`/s/${u.spaceSlug}/p/${u.slugId}`)}
                      >
                        <Text size="xs" fw={600}>
                          {u.title}
                        </Text>
                        <Text size="xs" c="dimmed" lineClamp={2}>
                          {u.snippet}
                        </Text>
                      </Paper>
                    ))}
                  </Stack>
                </div>
              )}

              <Button
                fullWidth
                size="xs"
                onClick={() => navigate(`/s/${selectedNode.spaceSlug}/p/${selectedNode.slugId}`)}
              >
                Open Page
              </Button>
            </Stack>
          </Paper>
        )}
      </Box>
    </Box>
  );
}
