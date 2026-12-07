import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Code,
  Group,
  Portal,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Tooltip,
  useComputedColorScheme,
} from "@mantine/core";
import {
  IconArrowUp,
  IconArrowsHorizontal,
  IconCheck,
  IconCopy,
  IconCpu,
  IconEye,
  IconEyeOff,
  IconMessageCircle,
  IconPlayerStop,
  IconPlugConnected,
  IconRefresh,
  IconSparkles,
  IconTrash,
  IconX,
} from "@tabler/icons-react";
import {
  copyToClipboard,
  fetchOllamaModels,
  loadAiConfig,
  saveAiConfig,
  sendWedocAiChat,
  WedocAiConfig,
} from "@/features/wedoc/wedoc-api";
import { NeuralThinkingVisualizer } from "@/features/wedoc/neural-thinking-visualizer";

interface WedocAiDrawerProps {
  opened: boolean;
  onClose: () => void;
}

interface ChatMsg {
  role: "user" | "assistant" | "error";
  content: string;
  sources?: Array<{ id: string; title: string; slugId: string; spaceSlug: string }>;
}

type PanelTab = "chat" | "providers" | "mcp";

const WIDTH_STORAGE_KEY = "wedoc_ai_panel_width_v2";
const CLARITY_STORAGE_KEY = "wedoc_ai_panel_clarity_v2";
const MIN_PANEL_WIDTH = 340;
const DEFAULT_PANEL_WIDTH = 460;
const MAX_PANEL_WIDTH = 980;

const THINKING_PHASES = [
  "Reading workspace context...",
  "Firing neural pathways...",
  "Linking concepts across pages...",
  "Synthesizing response...",
];

const MCP_TOOLS_LIST = [
  { name: "get_workspace_info", desc: "Version, save folder, live counts" },
  { name: "list_spaces", desc: "All folders (Spaces) in workspace" },
  { name: "list_pages", desc: "Pages across folders or a Space" },
  { name: "search_pages", desc: "Full-text search across documents" },
  { name: "read_page", desc: "Full page text & incoming backlinks" },
  { name: "get_knowledge_graph", desc: "Nodes, links & parent hierarchy" },
  { name: "create_space", desc: "Create a Space folder live" },
  { name: "create_page", desc: "Create a page live inside WeDoc" },
];

function clampPanelWidth(raw: number): number {
  const viewportMax =
    typeof window !== "undefined"
      ? Math.max(MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, window.innerWidth - 36))
      : MAX_PANEL_WIDTH;
  return Math.max(MIN_PANEL_WIDTH, Math.min(viewportMax, Math.round(raw)));
}

function loadSavedWidth(): number {
  try {
    const val = Number(localStorage.getItem(WIDTH_STORAGE_KEY));
    if (Number.isFinite(val) && val >= MIN_PANEL_WIDTH) {
      return clampPanelWidth(val);
    }
  } catch {}
  return clampPanelWidth(DEFAULT_PANEL_WIDTH);
}

function loadSavedClarity(): "frost" | "clear" {
  try {
    const val = localStorage.getItem(CLARITY_STORAGE_KEY);
    if (val === "clear" || val === "frost") return val;
  } catch {}
  return "frost";
}

export function WedocAiDrawer({ opened, onClose }: WedocAiDrawerProps) {
  const navigate = useNavigate();
  const colorScheme = useComputedColorScheme("light");
  const isDark = colorScheme === "dark";

  const [activeTab, setActiveTab] = useState<PanelTab>("chat");
  const [panelWidth, setPanelWidth] = useState<number>(() => loadSavedWidth());
  const [isResizing, setIsResizing] = useState(false);
  const [clarity, setClarity] = useState<"frost" | "clear">(() => loadSavedClarity());

  const [cfg, setCfg] = useState<WedocAiConfig>(() => loadAiConfig());
  const [messages, setMessages] = useState<ChatMsg[]>([
    {
      role: "assistant",
      content:
        "Ask anything across your WeDoc workspace. Drag the left edge to resize, toggle See-Through Glass to read your document underneath, or connect local Ollama, Gemini, Claude, or OpenAI.",
    },
  ]);
  const [prompt, setPrompt] = useState("");
  const [useRag, setUseRag] = useState(true);
  const [sending, setSending] = useState(false);
  const [thinkingPhaseIdx, setThinkingPhaseIdx] = useState(0);
  const [thinkingElapsed, setThinkingElapsed] = useState(0);
  const [ollamaInfo, setOllamaInfo] = useState("");
  const [saveNotice, setSaveNotice] = useState("");
  const [copiedLabel, setCopiedLabel] = useState("");
  const [copiedMsgIdx, setCopiedMsgIdx] = useState<number | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const resizeStartXRef = useRef(0);
  const resizeStartWidthRef = useRef(DEFAULT_PANEL_WIDTH);

  const isWide = panelWidth >= 580;

  // Keep panel responsive whenever the browser/desktop window is resized
  useEffect(() => {
    const onWinResize = () => {
      setPanelWidth((prev) => clampPanelWidth(prev));
    };
    window.addEventListener("resize", onWinResize);
    return () => window.removeEventListener("resize", onWinResize);
  }, []);

  // Escape closes panel cleanly
  useEffect(() => {
    if (!opened) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [opened, onClose]);

  // Smoothly auto-scroll chat stream as messages arrive or thinking starts
  useEffect(() => {
    if (opened && activeTab === "chat") {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages, sending, opened, activeTab]);

  // Cycle living neural thinking phase labels and elapsed seconds
  useEffect(() => {
    if (!sending) {
      setThinkingPhaseIdx(0);
      setThinkingElapsed(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      const secs = (Date.now() - started) / 1000;
      setThinkingElapsed(secs);
      setThinkingPhaseIdx(Math.floor(secs / 2.2) % THINKING_PHASES.length);
    }, 120);
    return () => window.clearInterval(timer);
  }, [sending]);

  // Drag-to-resize left edge with pointer capture
  const handleResizePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      resizeStartXRef.current = e.clientX;
      resizeStartWidthRef.current = panelWidth;
      setIsResizing(true);
    },
    [panelWidth],
  );

  const handleResizePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isResizing) return;
      const deltaX = resizeStartXRef.current - e.clientX;
      const next = clampPanelWidth(resizeStartWidthRef.current + deltaX);
      setPanelWidth(next);
    },
    [isResizing],
  );

  const handleResizePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isResizing) return;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      setIsResizing(false);
      try {
        localStorage.setItem(WIDTH_STORAGE_KEY, String(panelWidth));
      } catch {}
    },
    [isResizing, panelWidth],
  );

  const cyclePanelWidth = () => {
    const presets = [
      420,
      580,
      clampPanelWidth(Math.round((window.innerWidth || 1280) * 0.56)),
    ];
    const next = presets.find((p) => p > panelWidth + 24) ?? presets[0];
    const clamped = clampPanelWidth(next);
    setPanelWidth(clamped);
    try {
      localStorage.setItem(WIDTH_STORAGE_KEY, String(clamped));
    } catch {}
  };

  const toggleClarity = () => {
    const next = clarity === "frost" ? "clear" : "frost";
    setClarity(next);
    try {
      localStorage.setItem(CLARITY_STORAGE_KEY, next);
    } catch {}
  };

  const activeProviderBadge = useMemo(() => {
    if (cfg.provider === "ollama") return `Ollama · ${cfg.ollamaModel || "llama3.2"}`;
    if (cfg.provider === "gemini") return `Gemini · ${cfg.geminiModel || "gemini-2.5-flash"}`;
    if (cfg.provider === "anthropic") return `Claude · ${cfg.anthropicModel || "sonnet"}`;
    return `OpenAI · ${cfg.openaiModel || "gpt-4o-mini"}`;
  }, [cfg]);

  const mcpCommand =
    "claude mcp add wedoc -- node ~/Library/Application\\ Support/WeDoc/mcp-server.js";

  const geminiCommand =
    "gemini mcp add wedoc node ~/Library/Application\\ Support/WeDoc/mcp-server.js";

  const mcpJson = JSON.stringify(
    {
      mcpServers: {
        wedoc: {
          command: "node",
          args: ["~/Library/Application Support/WeDoc/mcp-server.js"],
        },
      },
    },
    null,
    2,
  );

  const handleStop = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setSending(false);
  };

  const handleSend = async (textOverride?: string) => {
    const clean = (textOverride ?? prompt).trim();
    if (!clean || sending) return;
    if (!textOverride) setPrompt("");

    const history = messages
      .filter((m) => m.role === "user" || m.role === "assistant")
      .slice(-6)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, { role: "user", content: clean }]);
    setSending(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await sendWedocAiChat(
        {
          prompt: clean,
          history,
          useWorkspaceRag: useRag,
          config: cfg,
        },
        controller.signal,
      );
      if (!res.ok) {
        setMessages((prev) => [
          ...prev,
          { role: "error", content: res.error || "AI request failed. Check Providers settings." },
        ]);
      } else {
        setMessages((prev) => [
          ...prev,
          { role: "assistant", content: res.reply || "", sources: res.sources || [] },
        ]);
      }
    } catch (err: any) {
      if (err?.name === "CanceledError" || err?.code === "ERR_CANCELED" || controller.signal.aborted) {
        setMessages((prev) => [
          ...prev,
          { role: "assistant", content: "Generation stopped." },
        ]);
      } else {
        setMessages((prev) => [
          ...prev,
          { role: "error", content: err?.message || "Could not reach WeDoc AI endpoint." },
        ]);
      }
    } finally {
      abortRef.current = null;
      setSending(false);
    }
  };

  const handleDetectOllama = async () => {
    setOllamaInfo("Checking local Ollama...");
    const res = await fetchOllamaModels(cfg.ollamaUrl);
    if (res.ok && res.models.length > 0) {
      const updated = { ...cfg, ollamaModel: res.models[0] };
      setCfg(updated);
      saveAiConfig(updated);
      setOllamaInfo(`Detected: ${res.models.join(", ")}`);
    } else {
      setOllamaInfo(res.error || "No local Ollama models detected.");
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    saveAiConfig(cfg);
    setSaveNotice("Provider settings saved locally.");
    setTimeout(() => setSaveNotice(""), 2400);
  };

  const copyText = async (text: string, label: string) => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedLabel(label);
      setTimeout(() => setCopiedLabel(""), 2000);
    }
  };

  const copyMessage = async (text: string, idx: number) => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedMsgIdx(idx);
      setTimeout(() => setCopiedMsgIdx(null), 1600);
    }
  };

  const handleClearChat = () => {
    if (sending) handleStop();
    setMessages([
      {
        role: "assistant",
        content:
          "Conversation cleared. Ask anything across your workspace or switch providers anytime.",
      },
    ]);
  };

  if (!opened) return null;

  const tabIndex = activeTab === "chat" ? 0 : activeTab === "providers" ? 1 : 2;

  return (
    <Portal>
      <Box
        className="wedoc-glass-panel"
        data-thinking={sending ? "true" : "false"}
        data-clarity={clarity}
        data-resizing={isResizing ? "true" : "false"}
        style={{ width: panelWidth }}
        role="dialog"
        aria-label="WeDoc AI & MCP Bridge"
      >
        {/* Tactile Benji Drag-to-Resize Handle */}
        <Tooltip
          label="Drag to resize · Double-click to reset"
          position="left"
          withArrow
          openDelay={350}
        >
          <div
            className="wedoc-glass-resize-handle"
            onPointerDown={handleResizePointerDown}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
            onPointerCancel={handleResizePointerUp}
            onDoubleClick={() => {
              const reset = clampPanelWidth(DEFAULT_PANEL_WIDTH);
              setPanelWidth(reset);
              try {
                localStorage.setItem(WIDTH_STORAGE_KEY, String(reset));
              } catch {}
            }}
          >
            <div className="wedoc-glass-resize-pill" />
          </div>
        </Tooltip>

        {/* Glass Header */}
        <Box
          px="md"
          pt="sm"
          pb="xs"
          style={{
            paddingLeft: 18,
            borderBottom: isDark
              ? "1px solid rgba(255,255,255,0.08)"
              : "1px solid rgba(15,23,42,0.07)",
          }}
        >
          <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
            <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
              <Box
                style={{
                  borderRadius: 10,
                  padding: "2px 4px",
                  background: isDark
                    ? "rgba(255,255,255,0.07)"
                    : "rgba(15,23,42,0.05)",
                  border: isDark
                    ? "1px solid rgba(255,255,255,0.1)"
                    : "1px solid rgba(15,23,42,0.08)",
                }}
              >
                <NeuralThinkingVisualizer
                  active={sending}
                  variant="badge"
                  dark={isDark}
                  width={32}
                  height={24}
                />
              </Box>
              <Box style={{ minWidth: 0 }}>
                <Text size="sm" fw={700} truncate lh={1.2}>
                  WeDoc AI & MCP
                </Text>
                <Text
                  size="xs"
                  c="dimmed"
                  truncate
                  lh={1.2}
                  style={{ cursor: "pointer" }}
                  onClick={() => setActiveTab("providers")}
                >
                  {sending ? "Neural engine active..." : activeProviderBadge}
                </Text>
              </Box>
            </Group>

            <Group gap={4} wrap="nowrap">
              <Tooltip
                label={
                  clarity === "clear"
                    ? "Switch to Frosted Glass"
                    : "See-Through Glass (view document underneath)"
                }
                withArrow
              >
                <ActionIcon
                  size="sm"
                  radius="md"
                  variant={clarity === "clear" ? "filled" : "subtle"}
                  color={isDark ? "gray" : "dark"}
                  onClick={toggleClarity}
                  aria-label="Toggle glass transparency"
                >
                  {clarity === "clear" ? <IconEye size={15} /> : <IconEyeOff size={15} />}
                </ActionIcon>
              </Tooltip>

              <Tooltip
                label={`Cycle width (${panelWidth}px) or drag left edge`}
                withArrow
              >
                <ActionIcon
                  size="sm"
                  radius="md"
                  variant="subtle"
                  color={isDark ? "gray" : "dark"}
                  onClick={cyclePanelWidth}
                  aria-label="Resize panel width"
                >
                  <IconArrowsHorizontal size={15} />
                </ActionIcon>
              </Tooltip>

              <Tooltip label="Close (Esc)" withArrow>
                <ActionIcon
                  size="sm"
                  radius="md"
                  variant="subtle"
                  color={isDark ? "gray" : "dark"}
                  onClick={onClose}
                  aria-label="Close AI & MCP panel"
                >
                  <IconX size={15} />
                </ActionIcon>
              </Tooltip>
            </Group>
          </Group>

          {/* Benji Segmented Pill Switcher */}
          <Box mt="xs">
            <div className="wedoc-benji-segments" role="tablist">
              <div
                className="wedoc-benji-segment-indicator"
                style={{ transform: `translateX(${tabIndex * 100}%)` }}
              />
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "chat"}
                className="wedoc-benji-segment-btn"
                style={{
                  color:
                    activeTab === "chat"
                      ? isDark
                        ? "#ffffff"
                        : "#0a0a0a"
                      : isDark
                        ? "rgba(255,255,255,0.62)"
                        : "rgba(15,23,42,0.6)",
                }}
                onClick={() => setActiveTab("chat")}
              >
                <IconMessageCircle size={13} />
                <span>Chat</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "providers"}
                className="wedoc-benji-segment-btn"
                style={{
                  color:
                    activeTab === "providers"
                      ? isDark
                        ? "#ffffff"
                        : "#0a0a0a"
                      : isDark
                        ? "rgba(255,255,255,0.62)"
                        : "rgba(15,23,42,0.6)",
                }}
                onClick={() => setActiveTab("providers")}
              >
                <IconCpu size={13} />
                <span>Providers</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "mcp"}
                className="wedoc-benji-segment-btn"
                style={{
                  color:
                    activeTab === "mcp"
                      ? isDark
                        ? "#ffffff"
                        : "#0a0a0a"
                      : isDark
                        ? "rgba(255,255,255,0.62)"
                        : "rgba(15,23,42,0.6)",
                }}
                onClick={() => setActiveTab("mcp")}
              >
                <IconPlugConnected size={13} />
                <span>MCP Bridge</span>
              </button>
            </div>
          </Box>
        </Box>

        {/* Panel Body */}
        {activeTab === "chat" && (
          <Stack
            gap="xs"
            p="md"
            pt="sm"
            style={{
              flex: 1,
              minHeight: 0,
              paddingLeft: 18,
              display: "flex",
              flexDirection: "column",
            }}
          >
            {/* Quick Prompt Pills */}
            <Group gap={6} wrap="wrap" justify="space-between" align="center">
              <Group gap={6} wrap="wrap">
                <Button
                  size="compact-xs"
                  radius="xl"
                  variant="default"
                  disabled={sending}
                  style={{
                    background: isDark
                      ? "rgba(255,255,255,0.06)"
                      : "rgba(255,255,255,0.6)",
                  }}
                  onClick={() => handleSend("Summarize the key topics across my workspace.")}
                >
                  Summarize Workspace
                </Button>
                <Button
                  size="compact-xs"
                  radius="xl"
                  variant="default"
                  disabled={sending}
                  style={{
                    background: isDark
                      ? "rgba(255,255,255,0.06)"
                      : "rgba(255,255,255,0.6)",
                  }}
                  onClick={() =>
                    handleSend("List all open action items and tasks mentioned in my pages.")
                  }
                >
                  Extract Action Items
                </Button>
                <Button
                  size="compact-xs"
                  radius="xl"
                  variant="default"
                  disabled={sending}
                  style={{
                    background: isDark
                      ? "rgba(255,255,255,0.06)"
                      : "rgba(255,255,255,0.6)",
                  }}
                  onClick={() =>
                    handleSend("Suggest missing documentation pages we should write next.")
                  }
                >
                  Suggest Docs
                </Button>
              </Group>

              {messages.length > 1 && (
                <Tooltip label="Clear chat" withArrow>
                  <ActionIcon
                    size="xs"
                    radius="md"
                    variant="subtle"
                    color="gray"
                    onClick={handleClearChat}
                    aria-label="Clear conversation"
                  >
                    <IconTrash size={13} />
                  </ActionIcon>
                </Tooltip>
              )}
            </Group>

            {/* Message Stream */}
            <Stack
              gap="xs"
              style={{
                flex: 1,
                minHeight: 0,
                overflowY: "auto",
                paddingRight: 4,
              }}
            >
              {messages.map((m, i) => {
                const isUser = m.role === "user";
                const isError = m.role === "error";
                return (
                  <Box
                    key={i}
                    className={isUser ? undefined : "wedoc-glass-card"}
                    p="sm"
                    style={{
                      alignSelf: isUser ? "flex-end" : "stretch",
                      maxWidth: isUser ? "86%" : "100%",
                      borderRadius: isUser ? "16px 16px 4px 16px" : "14px",
                      background: isUser
                        ? isDark
                          ? "#ffffff"
                          : "#0a0a0a"
                        : isError
                          ? isDark
                            ? "rgba(239, 68, 68, 0.14)"
                            : "rgba(239, 68, 68, 0.08)"
                          : undefined,
                      border: isError
                        ? "1px solid rgba(239, 68, 68, 0.35)"
                        : undefined,
                      color: isUser ? (isDark ? "#0a0a0a" : "#ffffff") : undefined,
                      animation: "wedocMsgPop 0.2s var(--wedoc-ease-spring)",
                    }}
                  >
                    <Group justify="space-between" align="flex-start" gap="xs" wrap="nowrap">
                      <Text
                        size="sm"
                        style={{
                          whiteSpace: "pre-wrap",
                          wordBreak: "break-word",
                          lineHeight: 1.5,
                          flex: 1,
                        }}
                        c={isError ? "red" : undefined}
                      >
                        {m.content}
                      </Text>

                      {!isUser && !isError && i > 0 && (
                        <Tooltip label={copiedMsgIdx === i ? "Copied" : "Copy"} withArrow>
                          <ActionIcon
                            size="xs"
                            radius="sm"
                            variant="subtle"
                            color="gray"
                            onClick={() => copyMessage(m.content, i)}
                            aria-label="Copy response"
                          >
                            {copiedMsgIdx === i ? (
                              <IconCheck size={12} />
                            ) : (
                              <IconCopy size={12} />
                            )}
                          </ActionIcon>
                        </Tooltip>
                      )}
                    </Group>

                    {m.sources && m.sources.length > 0 && (
                      <Group gap={6} mt="xs" wrap="wrap">
                        {m.sources.map((src) => (
                          <Button
                            key={src.id}
                            size="compact-xs"
                            radius="xl"
                            variant="default"
                            onClick={() => {
                              navigate(`/s/${src.spaceSlug}/p/${src.slugId}`);
                            }}
                          >
                            {src.title}
                          </Button>
                        ))}
                      </Group>
                    )}
                  </Box>
                );
              })}

              {/* Compact Multi-Color Living Neural Synapse Thinking Visualizer */}
              {sending && (
                <Box className="wedoc-neural-thinking-card">
                  <Group justify="space-between" align="center" wrap="nowrap" gap="sm">
                    <Group gap="sm" align="center" wrap="nowrap" style={{ minWidth: 0 }}>
                      <NeuralThinkingVisualizer
                        active={true}
                        variant="thinking"
                        dark={isDark}
                        width={108}
                        height={44}
                      />
                      <Box style={{ minWidth: 0 }}>
                        <Group gap={6} align="center" wrap="nowrap">
                          <Text size="xs" fw={700}>
                            Thinking
                          </Text>
                          <Badge
                            size="xs"
                            radius="xl"
                            variant="light"
                            color={isDark ? "gray" : "dark"}
                          >
                            {thinkingElapsed.toFixed(1)}s
                          </Badge>
                        </Group>
                        <Text size="xs" c="dimmed" truncate mt={2}>
                          {THINKING_PHASES[thinkingPhaseIdx]}
                        </Text>
                      </Box>
                    </Group>

                    <Tooltip label="Stop generation" withArrow>
                      <ActionIcon
                        size="sm"
                        radius="xl"
                        variant="default"
                        onClick={handleStop}
                        aria-label="Stop generation"
                      >
                        <IconPlayerStop size={13} />
                      </ActionIcon>
                    </Tooltip>
                  </Group>
                </Box>
              )}

              <div ref={messagesEndRef} />
            </Stack>

            {/* Frosted Glass Composer Capsule */}
            <Box className="wedoc-glass-composer">
              <Textarea
                variant="unstyled"
                autosize
                minRows={2}
                maxRows={5}
                placeholder="Ask WeDoc AI anything about your notes..."
                value={prompt}
                onChange={(e) => setPrompt(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                styles={{
                  input: {
                    fontSize: 13.5,
                    lineHeight: 1.45,
                    padding: "2px 4px",
                  },
                }}
              />
              <Group justify="space-between" align="center" mt={6} gap="xs">
                <Button
                  size="compact-xs"
                  radius="xl"
                  variant={useRag ? "filled" : "default"}
                  leftSection={<IconSparkles size={12} />}
                  onClick={() => setUseRag((prev) => !prev)}
                >
                  {useRag ? "Workspace RAG: On" : "Workspace RAG: Off"}
                </Button>

                <Group gap={6}>
                  {sending ? (
                    <Button
                      size="compact-sm"
                      radius="xl"
                      variant="default"
                      leftSection={<IconPlayerStop size={13} />}
                      onClick={handleStop}
                    >
                      Stop
                    </Button>
                  ) : (
                    <Button
                      size="compact-sm"
                      radius="xl"
                      variant="filled"
                      disabled={!prompt.trim()}
                      rightSection={<IconArrowUp size={13} />}
                      onClick={() => handleSend()}
                    >
                      Send
                    </Button>
                  )}
                </Group>
              </Group>
            </Box>
          </Stack>
        )}

        {activeTab === "providers" && (
          <Box
            p="md"
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: "auto",
              paddingLeft: 18,
            }}
          >
            <form onSubmit={handleSave}>
              <Stack gap="sm">
                <Box className="wedoc-glass-card" p="sm">
                  <Group justify="space-between" align="center" mb={6}>
                    <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                      Free Open-Source AI Engine
                    </Text>
                    <Badge size="xs" radius="xl" variant="default">
                      100% Local or BYOK
                    </Badge>
                  </Group>
                  <Select
                    label="Active AI Provider"
                    value={cfg.provider}
                    onChange={(v) =>
                      setCfg({ ...cfg, provider: (v as WedocAiConfig["provider"]) || "ollama" })
                    }
                    data={[
                      { value: "ollama", label: "Ollama (Free Local Offline)" },
                      { value: "gemini", label: "Google Gemini API (BYOK)" },
                      { value: "anthropic", label: "Anthropic Claude API (BYOK)" },
                      { value: "openai", label: "OpenAI / LM Studio / Compatible" },
                    ]}
                  />
                </Box>

                <Box className="wedoc-glass-card" p="sm">
                  {cfg.provider === "ollama" && (
                    <Stack gap="xs">
                      <SimpleGrid cols={isWide ? 2 : 1} spacing="xs">
                        <TextInput
                          label="Ollama Server URL"
                          value={cfg.ollamaUrl}
                          onChange={(e) =>
                            setCfg({ ...cfg, ollamaUrl: e.currentTarget.value })
                          }
                        />
                        <TextInput
                          label="Model Name"
                          value={cfg.ollamaModel}
                          onChange={(e) =>
                            setCfg({ ...cfg, ollamaModel: e.currentTarget.value })
                          }
                        />
                      </SimpleGrid>
                      <Group justify="space-between" align="center">
                        <Button
                          size="xs"
                          radius="md"
                          variant="default"
                          leftSection={<IconRefresh size={13} />}
                          onClick={handleDetectOllama}
                        >
                          Detect Local Models
                        </Button>
                        {ollamaInfo && (
                          <Text size="xs" c="dimmed" style={{ flex: 1, textAlign: "right" }}>
                            {ollamaInfo}
                          </Text>
                        )}
                      </Group>
                    </Stack>
                  )}

                  {cfg.provider === "gemini" && (
                    <SimpleGrid cols={isWide ? 2 : 1} spacing="xs">
                      <TextInput
                        label="Gemini API Key"
                        type="password"
                        value={cfg.geminiApiKey}
                        onChange={(e) =>
                          setCfg({ ...cfg, geminiApiKey: e.currentTarget.value })
                        }
                      />
                      <TextInput
                        label="Gemini Model"
                        value={cfg.geminiModel}
                        onChange={(e) =>
                          setCfg({ ...cfg, geminiModel: e.currentTarget.value })
                        }
                      />
                    </SimpleGrid>
                  )}

                  {cfg.provider === "anthropic" && (
                    <SimpleGrid cols={isWide ? 2 : 1} spacing="xs">
                      <TextInput
                        label="Anthropic API Key"
                        type="password"
                        value={cfg.anthropicApiKey}
                        onChange={(e) =>
                          setCfg({ ...cfg, anthropicApiKey: e.currentTarget.value })
                        }
                      />
                      <TextInput
                        label="Claude Model"
                        value={cfg.anthropicModel}
                        onChange={(e) =>
                          setCfg({ ...cfg, anthropicModel: e.currentTarget.value })
                        }
                      />
                    </SimpleGrid>
                  )}

                  {cfg.provider === "openai" && (
                    <Stack gap="xs">
                      <TextInput
                        label="Base URL"
                        value={cfg.openaiBaseUrl}
                        onChange={(e) =>
                          setCfg({ ...cfg, openaiBaseUrl: e.currentTarget.value })
                        }
                      />
                      <SimpleGrid cols={isWide ? 2 : 1} spacing="xs">
                        <TextInput
                          label="API Key"
                          type="password"
                          value={cfg.openaiApiKey}
                          onChange={(e) =>
                            setCfg({ ...cfg, openaiApiKey: e.currentTarget.value })
                          }
                        />
                        <TextInput
                          label="Model"
                          value={cfg.openaiModel}
                          onChange={(e) =>
                            setCfg({ ...cfg, openaiModel: e.currentTarget.value })
                          }
                        />
                      </SimpleGrid>
                    </Stack>
                  )}
                </Box>

                <Button type="submit" radius="md" fullWidth>
                  Save Provider Settings
                </Button>
                {saveNotice && (
                  <Text size="xs" c="dimmed" ta="center">
                    {saveNotice}
                  </Text>
                )}
              </Stack>
            </form>
          </Box>
        )}

        {activeTab === "mcp" && (
          <Box
            p="md"
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: "auto",
              paddingLeft: 18,
            }}
          >
            <Stack gap="sm">
              <Box className="wedoc-glass-card" p="sm">
                <Group justify="space-between" align="center" wrap="nowrap">
                  <Group gap="xs" wrap="nowrap">
                    <NeuralThinkingVisualizer
                      active={true}
                      variant="badge"
                      dark={isDark}
                      width={30}
                      height={22}
                    />
                    <Box>
                      <Text size="sm" fw={700} lh={1.2}>
                        WeDoc.app · MCP Server
                      </Text>
                      <Text size="xs" c="dimmed">
                        Local STDIO bridge · Free & Open Source
                      </Text>
                    </Box>
                  </Group>
                  <Badge size="sm" radius="xl" variant="default">
                    wedoc · v2.6.3
                  </Badge>
                </Group>

                <SimpleGrid cols={isWide ? 2 : 1} spacing={6} mt="sm">
                  {MCP_TOOLS_LIST.map((tool) => (
                    <Box
                      key={tool.name}
                      px={8}
                      py={6}
                      style={{
                        borderRadius: 9,
                        background: isDark
                          ? "rgba(255,255,255,0.04)"
                          : "rgba(15,23,42,0.04)",
                        border: isDark
                          ? "1px solid rgba(255,255,255,0.06)"
                          : "1px solid rgba(15,23,42,0.06)",
                      }}
                    >
                      <Code
                        fz={11}
                        style={{
                          background: "transparent",
                          padding: 0,
                          fontWeight: 700,
                        }}
                      >
                        {tool.name}
                      </Code>
                      <Text size="xs" c="dimmed" lh={1.3} mt={2}>
                        {tool.desc}
                      </Text>
                    </Box>
                  ))}
                </SimpleGrid>
              </Box>

              <Box className="wedoc-glass-card" p="sm">
                <Group justify="space-between" align="center" mb={6}>
                  <Text size="xs" fw={700}>
                    Claude Code CLI
                  </Text>
                  <Button
                    size="compact-xs"
                    radius="md"
                    variant="default"
                    leftSection={<IconCopy size={12} />}
                    onClick={() => copyText(mcpCommand, "Copied Claude Code command")}
                  >
                    Copy
                  </Button>
                </Group>
                <Code block style={{ overflowX: "auto" }}>
                  {mcpCommand}
                </Code>
              </Box>

              <Box className="wedoc-glass-card" p="sm">
                <Group justify="space-between" align="center" mb={6}>
                  <Text size="xs" fw={700}>
                    Gemini CLI
                  </Text>
                  <Button
                    size="compact-xs"
                    radius="md"
                    variant="default"
                    leftSection={<IconCopy size={12} />}
                    onClick={() => copyText(geminiCommand, "Copied Gemini CLI command")}
                  >
                    Copy
                  </Button>
                </Group>
                <Code block style={{ overflowX: "auto" }}>
                  {geminiCommand}
                </Code>
              </Box>

              <Box className="wedoc-glass-card" p="sm">
                <Group justify="space-between" align="center" mb={6}>
                  <Text size="xs" fw={700}>
                    Antigravity / Cursor / Claude Desktop JSON
                  </Text>
                  <Button
                    size="compact-xs"
                    radius="md"
                    variant="default"
                    leftSection={<IconCopy size={12} />}
                    onClick={() => copyText(mcpJson, "Copied MCP JSON config")}
                  >
                    Copy JSON
                  </Button>
                </Group>
                <Code block style={{ overflowX: "auto" }}>
                  {mcpJson}
                </Code>
              </Box>

              {copiedLabel && (
                <Text size="xs" c="dimmed" ta="center">
                  {copiedLabel}
                </Text>
              )}
            </Stack>
          </Box>
        )}
      </Box>
    </Portal>
  );
}
