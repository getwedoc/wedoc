import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ErrorBoundary } from "react-error-boundary";
import { useAtom } from "jotai";
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Code,
  Group,
  Loader,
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
  IconArrowDown,
  IconArrowUp,
  IconArrowsHorizontal,
  IconBolt,
  IconBookmarkPlus,
  IconCheck,
  IconCopy,
  IconCpu,
  IconExternalLink,
  IconEye,
  IconEyeOff,
  IconGlobe,
  IconHistory,
  IconMessageCircle,
  IconPhotoPlus,
  IconPlayerStop,
  IconPlugConnected,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSparkles,
  IconTrash,
  IconWand,
  IconX,
} from "@tabler/icons-react";
import {
  AttachedChatImage,
  BrowserBridgeCommand,
  copyToClipboard,
  deleteAiChatSession,
  fetchAiChats,
  fetchAiSkills,
  fetchOllamaModels,
  insertImageToWedocPage,
  loadAiConfig,
  saveAiChatSession,
  saveAiConfig,
  saveBrowserPageToWedoc,
  sendBrowserCommandResult,
  streamDeepWebResearch,
  streamWedocAiChat,
  uploadWorkspaceImage,
  WedocAgentAction,
  WedocAiConfig,
  WedocAiSkill,
  WedocChatSession,
  WedocChatWorkItem,
} from "@/features/wedoc/wedoc-api";
import { WedocChatMarkdown } from "@/features/wedoc/wedoc-chat-markdown";
import { NeuralThinkingVisualizer } from "@/features/wedoc/neural-thinking-visualizer";
import {
  CropTargetImage,
  WedocImageCropModal,
} from "@/features/wedoc/wedoc-image-crop-modal";
import { buildMcpSnippets } from "@/features/wedoc/wedoc-platform";
import {
  BrowserResearchState,
  WedocAiBrowserPanel,
  WedocBrowserHandle,
} from "@/features/wedoc/wedoc-ai-browser-panel";
import {
  computeDockedLayout,
  WEDOC_AI_DEFAULT_WIDTH,
  WEDOC_AI_MAX_WIDTH,
  WEDOC_AI_MIN_WIDTH,
  WEDOC_BROWSER_DEFAULT_WIDTH,
  WEDOC_BROWSER_MAX_WIDTH,
  WEDOC_BROWSER_MIN_WIDTH,
  wedocAiOpenAtom,
  wedocAiWidthAtom,
  wedocBrowserAutoOpenAtom,
  wedocBrowserOpenAtom,
  wedocBrowserWidthAtom,
  wedocDockResizingAtom,
  wedocViewportWidthAtom,
} from "@/features/wedoc/wedoc-dock-atoms";

interface WedocAiDrawerProps {
  opened?: boolean;
  onClose?: () => void;
}

interface ChatMsg {
  role: "user" | "assistant" | "error";
  content: string;
  sources?: Array<{ id: string; title: string; slugId: string; spaceSlug: string }>;
  actions?: WedocAgentAction[];
  visitedUrls?: Array<{ url: string; title: string; excerpt?: string }>;
}

type PanelTab = "chat" | "providers" | "mcp";

const CLARITY_STORAGE_KEY = "wedoc_ai_panel_clarity_v3";
const CHATS_LOCAL_KEY = "wedoc_ai_chat_sessions_v1";
const ACTIVE_CHAT_LOCAL_KEY = "wedoc_ai_active_chat_id_v1";

const WELCOME_MSG: ChatMsg = {
  role: "assistant",
  content:
    "WeDoc AI is ready with full workspace superpowers, deep web research, and persistent chat & work history. Start a new chat anytime or resume previous sessions from History.",
};

function createFreshSession(): WedocChatSession {
  const now = new Date().toISOString();
  return {
    id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: "New Chat",
    createdAt: now,
    updatedAt: now,
    messages: [WELCOME_MSG],
    workHistory: [],
    visitedUrls: [],
  };
}

function loadLocalChatSessions(): WedocChatSession[] {
  try {
    const raw = localStorage.getItem(CHATS_LOCAL_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((s) => s && s.id) : [];
  } catch {
    return [];
  }
}

function saveLocalChatSessions(sessions: WedocChatSession[]) {
  try {
    localStorage.setItem(CHATS_LOCAL_KEY, JSON.stringify(sessions.slice(0, 40)));
  } catch {}
}

function inferWorkKind(tool: string): WedocChatWorkItem["kind"] {
  if (tool === "deep_web_research" || tool === "web_search" || tool.startsWith("browser_")) return "research";
  if (tool === "create_page") return "page_created";
  if (tool === "update_page" || tool === "move_page") return "page_updated";
  if (tool === "create_space" || tool === "update_space") return "space_created";
  if (tool === "take_web_screenshot") return "screenshot";
  if (tool === "download_web_file") return "download";
  if (tool === "create_workspace") return "workspace";
  return "tool";
}
const THINKING_PHASES = [
  "Reading workspace context...",
  "Firing neural pathways...",
  "Selecting superpower tools...",
  "Synthesizing response...",
];

const MCP_TOOLS_LIST = [
  { name: "get_workspace_info", desc: "Version, save folder & live counts" },
  { name: "list_workspaces", desc: "All local WeDoc workspaces on disk" },
  { name: "create_workspace", desc: "Create a new isolated local workspace" },
  { name: "list_spaces", desc: "All Space folders in workspace" },
  { name: "create_space", desc: "Create a Space folder live" },
  { name: "update_space", desc: "Rename or edit a Space" },
  { name: "delete_space", desc: "Move a Space to Trash" },
  { name: "list_pages", desc: "Pages across folders or a Space" },
  { name: "search_pages", desc: "Full-text search across documents" },
  { name: "read_page", desc: "Read full page text & backlinks" },
  { name: "create_page", desc: "Create rich Markdown page live" },
  { name: "update_page", desc: "Edit/append/replace page live" },
  { name: "move_page", desc: "Move a page into another Space" },
  { name: "delete_page", desc: "Soft-delete a page to Trash" },
  { name: "get_knowledge_graph", desc: "Nodes, links & parent hierarchy" },
  { name: "deep_web_research", desc: "Autonomous browser-use deep web research" },
  { name: "web_search", desc: "Live web research search engine" },
  { name: "browser_navigate", desc: "Open ANY live website in Chromium" },
  { name: "browser_click", desc: "Click indexed element [1..N] like a human" },
  { name: "browser_type", desc: "Type into search/form inputs + Enter" },
  { name: "browser_scroll", desc: "Scroll live webpages up or down" },
  { name: "browser_press_key", desc: "Press keyboard keys on live page" },
  { name: "browser_back", desc: "Go back in live browser history" },
  { name: "browser_inspect", desc: "Inspect live DOM elements & text" },
  { name: "browser_extract", desc: "Extract full JS-rendered text & links" },
  { name: "take_web_screenshot", desc: "Capture viewable webpage screenshots" },
  { name: "find_web_images", desc: "Find & localize verified topic images" },
  { name: "generate_image", desc: "Generate AI images (Gemini / OpenAI) & fit to page" },
  { name: "create_svg_visual", desc: "Create crisp vector diagrams & charts (any model)" },
  { name: "crop_fit_image", desc: "Crop & fit any image cleanly to a WeDoc page" },
  { name: "insert_image_to_page", desc: "Insert fitted images directly onto active page" },
  { name: "download_web_file", desc: "Download web files into workspace" },
  { name: "extract_page_media", desc: "Get viewable images & file references" },
  { name: "list_skills", desc: "Read active & imported AI Skills" },
];

function loadSavedClarity(): "frost" | "clear" {
  try {
    const val = localStorage.getItem(CLARITY_STORAGE_KEY);
    if (val === "clear" || val === "frost") return val;
  } catch {}
  return "frost";
}

function extractActivePageSlug(pathname: string): string | undefined {
  const m = pathname.match(/\/p\/([^/?#]+)/i);
  if (!m) return undefined;
  const raw = decodeURIComponent(m[1]);
  const parts = raw.split("-");
  return parts[parts.length - 1] || raw;
}

export function WedocAiDrawer({ opened: openedProp, onClose: onCloseProp }: WedocAiDrawerProps = {}) {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const colorScheme = useComputedColorScheme("light");
  const isDark = colorScheme === "dark";

  const [aiOpenAtomVal, setAiOpenAtomVal] = useAtom(wedocAiOpenAtom);
  const [aiWidth, setAiWidth] = useAtom(wedocAiWidthAtom);
  const [browserOpen, setBrowserOpen] = useAtom(wedocBrowserOpenAtom);
  const [browserWidth, setBrowserWidth] = useAtom(wedocBrowserWidthAtom);
  const [browserAutoOpen, setBrowserAutoOpen] = useAtom(wedocBrowserAutoOpenAtom);
  const [isResizing, setIsResizing] = useAtom(wedocDockResizingAtom);
  const [viewportWidth] = useAtom(wedocViewportWidthAtom);

  const aiOpen = openedProp !== undefined ? openedProp : aiOpenAtomVal;
  const closeAiPanel = useCallback(() => {
    if (onCloseProp) onCloseProp();
    else setAiOpenAtomVal(false);
  }, [onCloseProp, setAiOpenAtomVal]);
  const anyDockOpen = aiOpen || browserOpen;

  const [activeTab, setActiveTab] = useState<PanelTab>("chat");
  const [clarity, setClarity] = useState<"frost" | "clear">(() => loadSavedClarity());

  // Live Research Browser state
  const [allowBrowser, setAllowBrowser] = useState(true);
  const [deepResearchMode, setDeepResearchMode] = useState(false);
  const [mobilePane, setMobilePane] = useState<"ai" | "browser">("ai");
  const resizeTargetRef = useRef<"outer" | "divider" | null>(null);
  const resizeStartBrowserWidthRef = useRef(WEDOC_BROWSER_DEFAULT_WIDTH);
  const [browserState, setBrowserState] = useState<BrowserResearchState>({
    url: "",
    title: "WeDoc Research Activity",
    aiActive: false,
    aiActivityLabel: "",
    liveFrame: null,
    activityLog: [],
    visited: [],
  });
  const [savingMsgIdx, setSavingMsgIdx] = useState<number | null>(null);
  const [savedMsgIdx, setSavedMsgIdx] = useState<number | null>(null);
  const stopReasonRef = useRef<"user" | "timeout" | null>(null);
  const [attachedBrowserContext, setAttachedBrowserContext] = useState<{
    url: string;
    title: string;
    content: string;
  } | null>(null);
  const [attachedImages, setAttachedImages] = useState<AttachedChatImage[]>([]);
  const [cropTarget, setCropTarget] = useState<CropTargetImage | null>(null);
  const imageFileInputRef = useRef<HTMLInputElement | null>(null);

  const [skills, setSkills] = useState<WedocAiSkill[]>([]);
  const [cfg, setCfg] = useState<WedocAiConfig>(() => loadAiConfig());

  // Persistent Chat & Work History Sessions
  const [sessions, setSessions] = useState<WedocChatSession[]>(() => {
    const saved = loadLocalChatSessions();
    return saved.length > 0 ? saved : [createFreshSession()];
  });
  const [activeSessionId, setActiveSessionId] = useState<string>(() => {
    try {
      const savedId = localStorage.getItem(ACTIVE_CHAT_LOCAL_KEY);
      const saved = loadLocalChatSessions();
      if (savedId && saved.some((s) => s.id === savedId)) return savedId;
      if (saved.length > 0) return saved[0].id;
    } catch {}
    return "";
  });
  const activeSession = useMemo(() => {
    const found = sessions.find((s) => s.id === activeSessionId);
    return found || sessions[0];
  }, [sessions, activeSessionId]);

  const [messages, setMessages] = useState<ChatMsg[]>(() =>
    activeSession?.messages?.length ? activeSession.messages : [WELCOME_MSG],
  );
  const [workHistory, setWorkHistory] = useState<WedocChatWorkItem[]>(
    () => activeSession?.workHistory || [],
  );
  const [showHistoryPane, setShowHistoryPane] = useState(false);
  const [historySubTab, setHistorySubTab] = useState<"chats" | "work">("chats");
  const [historySearch, setHistorySearch] = useState("");
  const [prompt, setPrompt] = useState("");
  const [useRag, setUseRag] = useState(true);
  const [sending, setSending] = useState(false);
  const [liveStatusText, setLiveStatusText] = useState("");
  const [liveActions, setLiveActions] = useState<WedocAgentAction[]>([]);
  const [thinkingPhaseIdx, setThinkingPhaseIdx] = useState(0);
  const [thinkingElapsed, setThinkingElapsed] = useState(0);
  const [ollamaInfo, setOllamaInfo] = useState("");
  const [saveNotice, setSaveNotice] = useState("");
  const [copiedLabel, setCopiedLabel] = useState("");
  const [copiedMsgIdx, setCopiedMsgIdx] = useState<number | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const pinnedToBottomRef = useRef(true);
  const resizeStartXRef = useRef(0);
  const resizeStartWidthRef = useRef(WEDOC_AI_DEFAULT_WIDTH);
  const browserRef = useRef<WedocBrowserHandle | null>(null);
  const hasElectronWebview = Boolean((window as any)?.wedocDesktop?.hasWebview);

  const runBrowserBridgeCommand = useCallback(async (cmd: BrowserBridgeCommand) => {
    setBrowserOpen(true);
    setBrowserState((prev) => ({
      ...prev,
      url: cmd.args?.url ? String(cmd.args.url) : prev.url,
      aiActive: true,
      aiActivityLabel: `Running browser ${cmd.action}...`,
    }));

    // Wait briefly for WedocAiBrowserPanel ref to mount if browser panel was just opened
    for (let i = 0; i < 40 && !browserRef.current; i++) {
      await new Promise((r) => setTimeout(r, 80));
    }

    if (!browserRef.current) {
      await sendBrowserCommandResult({
        commandId: cmd.commandId,
        ok: false,
        error: "WeDoc Browser panel could not mount in time.",
      }).catch(() => {});
      return;
    }

    const res = await browserRef.current.executeCommand(cmd);
    if (res.ok && res.data?.url) {
      setBrowserState((prev) => ({
        ...prev,
        url: res.data.url,
        title: res.data.title || prev.title,
        visited: [
          ...prev.visited.filter((v) => v.url !== res.data.url),
          { url: res.data.url, title: res.data.title || res.data.url },
        ].slice(-10),
      }));
    }
    await sendBrowserCommandResult({
      commandId: cmd.commandId,
      ok: res.ok,
      data: res.data,
      error: res.error,
    }).catch(() => {});
  }, []);

  // Keep a live SSE bridge connected whenever AI or Browser dock is open so live tools & MCP work cleanly
  useEffect(() => {
    if (!anyDockOpen || !hasElectronWebview) return;
    let es: EventSource | null = null;
    try {
      es = new EventSource("/api/wedoc/browser/events", { withCredentials: true });
      es.addEventListener("browser_command", (ev: MessageEvent) => {
        try {
          const cmd = JSON.parse(ev.data) as BrowserBridgeCommand;
          if (cmd?.commandId) {
            runBrowserBridgeCommand(cmd);
          }
        } catch {}
      });
    } catch {}
    return () => {
      es?.close();
    };
  }, [anyDockOpen, hasElectronWebview, runBrowserBridgeCommand]);

  const dockLayout = computeDockedLayout({
    viewportWidth,
    aiOpen,
    aiWidth,
    browserOpen,
    browserWidth,
  });
  const canSplitBrowser = dockLayout.canShowBothSideBySide;
  const effectivePanelWidth = dockLayout.isOverlayMode ? viewportWidth : dockLayout.dockRightOffset;
  const aiColumnWidth = dockLayout.aiPx;
  const browserColumnWidth = dockLayout.browserPx;
  const isWide = aiColumnWidth >= 500;

  const activeSkillsCount = useMemo(() => skills.filter((s) => s.enabled).length, [skills]);

  // Load AI skills + workspace-persisted Chat & Work History when AI panel opens
  useEffect(() => {
    if (!aiOpen) return;
    fetchAiSkills()
      .then((res) => {
        if (res?.ok && Array.isArray(res.skills)) {
          setSkills(res.skills);
        }
      })
      .catch(() => {});

    fetchAiChats()
      .then((res) => {
        if (!res?.ok || !Array.isArray(res.sessions) || res.sessions.length === 0) return;
        setSessions((prev) => {
          const byId = new Map<string, WedocChatSession>();
          for (const s of res.sessions) byId.set(s.id, s);
          for (const s of prev) {
            const existing = byId.get(s.id);
            if (!existing || String(s.updatedAt) > String(existing.updatedAt)) {
              // Keep local session if newer or has user messages
              if ((s.messages?.length || 0) > 1 || !existing) byId.set(s.id, s);
            }
          }
          const merged = Array.from(byId.values()).sort((a, b) =>
            String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")),
          );
          saveLocalChatSessions(merged);
          return merged;
        });
      })
      .catch(() => {});
  }, [aiOpen]);

  // Persist active chat session & work history automatically to localStorage + workspace disk
  const persistCurrentSession = useCallback(
    (
      nextMessages: ChatMsg[],
      nextWork: WedocChatWorkItem[],
      nextVisited: Array<{ url: string; title: string }>,
      sessionIdOverride?: string,
    ) => {
      const targetId = sessionIdOverride || activeSession?.id;
      if (!targetId) return;
      const firstUser = nextMessages.find((m) => m.role === "user")?.content?.trim();
      const autoTitle = firstUser
        ? firstUser.replace(/\s+/g, " ").slice(0, 56)
        : "New Chat";
      const now = new Date().toISOString();
      const updatedSession: WedocChatSession = {
        id: targetId,
        title: autoTitle,
        createdAt: activeSession?.createdAt || now,
        updatedAt: now,
        messages: nextMessages.slice(-120),
        workHistory: nextWork.slice(-100),
        visitedUrls: nextVisited.slice(-30),
      };

      setSessions((prev) => {
        const rest = prev.filter((s) => s.id !== targetId);
        const nextList = [updatedSession, ...rest].slice(0, 60);
        saveLocalChatSessions(nextList);
        return nextList;
      });
      try {
        localStorage.setItem(ACTIVE_CHAT_LOCAL_KEY, targetId);
      } catch {}
      // Persist to workspace disk silently
      if (nextMessages.length > 1 || nextWork.length > 0) {
        saveAiChatSession(updatedSession).catch(() => {});
      }
    },
    [activeSession],
  );

  // Sync persistence whenever messages or workHistory update (debounced cleanly)
  useEffect(() => {
    if (!activeSession?.id) return;
    if (messages.length <= 1 && workHistory.length === 0) return;
    const t = window.setTimeout(() => {
      persistCurrentSession(messages, workHistory, browserState.visited, activeSession.id);
    }, 350);
    return () => window.clearTimeout(t);
  }, [messages, workHistory, browserState.visited, activeSession?.id, persistCurrentSession]);

  const handleNewChat = useCallback(() => {
    if (sending) {
      stopReasonRef.current = "user";
      abortRef.current?.abort();
      abortRef.current = null;
      setSending(false);
    }
    const fresh = createFreshSession();
    setSessions((prev) => {
      const next = [fresh, ...prev].slice(0, 60);
      saveLocalChatSessions(next);
      return next;
    });
    setActiveSessionId(fresh.id);
    try {
      localStorage.setItem(ACTIVE_CHAT_LOCAL_KEY, fresh.id);
    } catch {}
    setMessages([WELCOME_MSG]);
    setWorkHistory([]);
    setBrowserState((prev) => ({
      ...prev,
      url: "",
      title: "WeDoc Research Activity",
      aiActive: false,
      aiActivityLabel: "",
      liveFrame: null,
      activityLog: [],
      visited: [],
    }));
    setShowHistoryPane(false);
    setActiveTab("chat");
  }, [sending]);

  const handleSelectSession = useCallback(
    (sess: WedocChatSession) => {
      if (sending) {
        stopReasonRef.current = "user";
        abortRef.current?.abort();
        abortRef.current = null;
        setSending(false);
      }
      setActiveSessionId(sess.id);
      try {
        localStorage.setItem(ACTIVE_CHAT_LOCAL_KEY, sess.id);
      } catch {}
      setMessages(sess.messages?.length ? sess.messages : [WELCOME_MSG]);
      setWorkHistory(sess.workHistory || []);
      setBrowserState((prev) => ({
        ...prev,
        url: sess.visitedUrls?.[sess.visitedUrls.length - 1]?.url || "",
        title: sess.visitedUrls?.[sess.visitedUrls.length - 1]?.title || "WeDoc Research Activity",
        aiActive: false,
        aiActivityLabel: "",
        liveFrame: null,
        visited: sess.visitedUrls || [],
      }));
      setShowHistoryPane(false);
      setActiveTab("chat");
    },
    [sending],
  );

  const handleDeleteSession = useCallback(
    (id: string) => {
      deleteAiChatSession(id).catch(() => {});
      setSessions((prev) => {
        const remaining = prev.filter((s) => s.id !== id);
        const nextList = remaining.length > 0 ? remaining : [createFreshSession()];
        saveLocalChatSessions(nextList);
        if (id === activeSession?.id) {
          const nextActive = nextList[0];
          setActiveSessionId(nextActive.id);
          setMessages(nextActive.messages?.length ? nextActive.messages : [WELCOME_MSG]);
          setWorkHistory(nextActive.workHistory || []);
        }
        return nextList;
      });
    },
    [activeSession?.id],
  );

  const allWorkHistory = useMemo(() => {
    const items: Array<WedocChatWorkItem & { sessionTitle: string; sessionId: string }> = [];
    for (const s of sessions) {
      for (const w of s.workHistory || []) {
        items.push({ ...w, sessionTitle: s.title, sessionId: s.id });
      }
    }
    return items.sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp))).slice(0, 80);
  }, [sessions]);

  // Switch mobile pane automatically when only one of AI or Browser is opened
  useEffect(() => {
    if (aiOpen && !browserOpen) setMobilePane("ai");
    else if (browserOpen && !aiOpen) setMobilePane("browser");
  }, [aiOpen, browserOpen]);

  // Escape closes active dock panel(s)
  useEffect(() => {
    if (!anyDockOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Don't hijack Escape when user is typing in browser find bar or an input inside browser
        const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
        if (tag === "input" || tag === "textarea") return;
        if (browserOpen && !aiOpen) setBrowserOpen(false);
        else closeAiPanel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [anyDockOpen, aiOpen, browserOpen, closeAiPanel, setBrowserOpen]);

  const scrollChatToBottom = useCallback((smooth = true) => {
    const el = chatScrollRef.current;
    if (!el) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth ? "smooth" : "auto",
    });
    pinnedToBottomRef.current = true;
    setShowScrollToBottom(false);
  }, []);

  // Track user's scroll position so manual scrolling up is NEVER fought by auto-scroll
  const handleChatScroll = useCallback(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distFromBottom < 72;
    pinnedToBottomRef.current = nearBottom;
    setShowScrollToBottom(!nearBottom && el.scrollHeight > el.clientHeight + 80);
  }, []);

  // Only auto-scroll if user is already at the bottom
  useEffect(() => {
    if (aiOpen && activeTab === "chat" && pinnedToBottomRef.current) {
      scrollChatToBottom(true);
    }
  }, [messages, liveActions, sending, aiOpen, activeTab, scrollChatToBottom]);

  // Cycle living neural thinking timer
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

  // Drag-to-resize outer left edge of the docked shell (resizes AI when AI is open, or Browser when only Browser is open)
  const handleResizePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      resizeTargetRef.current = "outer";
      resizeStartXRef.current = e.clientX;
      resizeStartWidthRef.current = aiOpen ? aiWidth : browserWidth;
      setIsResizing(true);
    },
    [aiOpen, aiWidth, browserWidth, setIsResizing],
  );

  const handleResizePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isResizing || resizeTargetRef.current !== "outer") return;
      const deltaX = resizeStartXRef.current - e.clientX;
      if (aiOpen) {
        const next = Math.max(
          WEDOC_AI_MIN_WIDTH,
          Math.min(WEDOC_AI_MAX_WIDTH, Math.round(resizeStartWidthRef.current + deltaX)),
        );
        setAiWidth(next);
      } else if (browserOpen) {
        const next = Math.max(
          WEDOC_BROWSER_MIN_WIDTH,
          Math.min(WEDOC_BROWSER_MAX_WIDTH, Math.round(resizeStartWidthRef.current + deltaX)),
        );
        setBrowserWidth(next);
      }
    },
    [isResizing, aiOpen, browserOpen, setAiWidth, setBrowserWidth],
  );

  const handleResizePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isResizing) return;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      resizeTargetRef.current = null;
      setIsResizing(false);
    },
    [isResizing, setIsResizing],
  );

  // Drag-to-resize splitter between AI Chat Panel (left) and Edge Browser Panel (right)
  const handleDividerPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      resizeTargetRef.current = "divider";
      resizeStartXRef.current = e.clientX;
      resizeStartBrowserWidthRef.current = browserWidth;
      setIsResizing(true);
    },
    [browserWidth, setIsResizing],
  );

  const handleDividerPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isResizing || resizeTargetRef.current !== "divider") return;
      const deltaX = resizeStartXRef.current - e.clientX;
      const next = Math.max(
        WEDOC_BROWSER_MIN_WIDTH,
        Math.min(WEDOC_BROWSER_MAX_WIDTH, Math.round(resizeStartBrowserWidthRef.current + deltaX)),
      );
      setBrowserWidth(next);
    },
    [isResizing, setBrowserWidth],
  );

  const cyclePanelWidth = () => {
    const presets = [380, 480, 600];
    const next = presets.find((p) => p > aiWidth + 24) ?? presets[0];
    setAiWidth(Math.max(WEDOC_AI_MIN_WIDTH, Math.min(WEDOC_AI_MAX_WIDTH, next)));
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

  const [desktopMcpMeta, setDesktopMcpMeta] = useState<{ path?: string; platform?: string }>({});

  useEffect(() => {
    const desktop = (window as any).wedocDesktop;
    if (desktop && typeof desktop.getConfig === "function") {
      desktop
        .getConfig()
        .then((info: any) => {
          if (info?.mcpServerPath || info?.platform) {
            setDesktopMcpMeta({ path: info.mcpServerPath, platform: info.platform });
          }
        })
        .catch(() => {});
    }
  }, []);

  const {
    claudeCliCommand: mcpCommand,
    geminiCliCommand: geminiCommand,
    mcpJson,
  } = useMemo(
    () => buildMcpSnippets(desktopMcpMeta.path, desktopMcpMeta.platform),
    [desktopMcpMeta.path, desktopMcpMeta.platform],
  );

  const appendActivityLog = useCallback((line: string) => {
    const clean = String(line || "").trim();
    if (!clean) return;
    setBrowserState((prev) => ({
      ...prev,
      aiActivityLabel: clean,
      activityLog: [...(prev.activityLog || []), clean].slice(-20),
    }));
  }, []);

  const handleStop = () => {
    stopReasonRef.current = "user";
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setSending(false);
    setBrowserState((prev) => ({
      ...prev,
      aiActive: false,
      aiActivityLabel: "Stopped by you",
      liveFrame: null,
    }));
  };

  const handleApproveSaveMessage = async (msg: ChatMsg, idx: number) => {
    if (savingMsgIdx !== null) return;
    setSavingMsgIdx(idx);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const sourcesBlock =
        msg.visitedUrls && msg.visitedUrls.length > 0
          ? `\n\n### Sources (${today})\n${msg.visitedUrls.map((v) => `- [${v.title || v.url}](${v.url})`).join("\n")}`
          : `\n\n*Saved from WeDoc Research on ${today}*`;
      const firstLine = msg.content.split("\n").find((l) => l.trim().length > 3) || "Research Notes";
      const cleanTitle = firstLine.replace(/^#+\s*/, "").replace(/\*\*/g, "").trim().slice(0, 72);
      const res = await saveBrowserPageToWedoc({
        url: msg.visitedUrls?.[0]?.url || "https://wedoc.local/research",
        title: `${cleanTitle} (${today})`,
        content: `${msg.content}${sourcesBlock}`,
      });
      if (res?.ok && res.page?.navigateTo) {
        queryClient.invalidateQueries();
        setSavedMsgIdx(idx);
        setTimeout(() => setSavedMsgIdx(null), 2600);
        navigate(res.page.navigateTo);
      }
    } finally {
      setSavingMsgIdx(null);
    }
  };

  const executeClientAction = async (
    action: NonNullable<WedocAgentAction["clientAction"]>,
  ) => {
    if (action.type === "create_workspace") {
      const desktop = (window as any)?.wedocDesktop;
      if (desktop?.createWorkspace) {
        try {
          await desktop.createWorkspace({
            name: action.name,
            parentDir: action.parentDir,
          });
        } catch {}
      }
    }
  };

  const attachImageFiles = useCallback(async (files: FileList | File[]) => {
    const arr = Array.from(files || []).filter((f) => f && f.type.startsWith("image/")).slice(0, 4);
    for (const file of arr) {
      try {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(new Error("Could not read image"));
          reader.readAsDataURL(file);
        });
        if (!dataUrl.startsWith("data:image/")) continue;
        const uploaded = await uploadWorkspaceImage({
          imageDataUrl: dataUrl,
          caption: file.name.replace(/\.[^.]+$/, "") || "attached-image",
          subfolder: "Uploads",
        }).catch(() => null);
        setAttachedImages((prev) =>
          [
            ...prev,
            {
              viewUrl: uploaded?.ok ? uploaded.viewUrl : undefined,
              dataUrl,
              mimeType: file.type || "image/png",
              name: file.name || "pasted-image.png",
            },
          ].slice(-4),
        );
      } catch {}
    }
  }, []);

  const handleInsertImageToActivePage = useCallback(
    async (img: { src: string; alt: string; sourceHref?: string }) => {
      const res = await insertImageToWedocPage({
        pageSlugOrId: extractActivePageSlug(location.pathname),
        imageUrl: img.src,
        alt: img.alt || "Figure",
        width: 720,
        align: "center",
        caption: img.alt || undefined,
      });
      if (res?.ok) {
        queryClient.invalidateQueries();
        if (res.page?.navigateTo && !extractActivePageSlug(location.pathname)) {
          navigate(res.page.navigateTo);
        }
      }
    },
    [location.pathname, navigate, queryClient],
  );

  const handleSend = async (
    textOverride?: string,
    extraBrowserCtx?: { url: string; title: string; content: string },
    forceDeepResearch = false,
  ) => {
    const clean = (textOverride ?? prompt).trim();
    const imagesToSend = !textOverride ? [...attachedImages] : [];
    if ((!clean && imagesToSend.length === 0) || sending) return;
    if (!textOverride) {
      setPrompt("");
      setAttachedImages([]);
    }
    const effectivePrompt =
      clean || "Analyze the attached image(s), describe key details, and suggest how to use or fit them on my page.";

    const history = messages
      .filter((m) => m.role === "user" || m.role === "assistant")
      .slice(-14)
      .map((m) => ({ role: m.role, content: m.content }));

    const workMemory =
      workHistory.length > 0
        ? workHistory
            .slice(-12)
            .map((w) => `- [${w.kind}] ${w.summary}${w.url ? ` (${w.url})` : ""}`)
            .join("\n")
        : undefined;

    const bCtx = extraBrowserCtx || attachedBrowserContext || undefined;
    if (attachedBrowserContext) setAttachedBrowserContext(null);

    const userMsgContent =
      imagesToSend.length > 0
        ? [
            effectivePrompt,
            ...imagesToSend
              .filter((im) => im.viewUrl)
              .map((im) => `![${im.name || "Attached image"}](${im.viewUrl})`),
          ].join("\n\n")
        : effectivePrompt;

    pinnedToBottomRef.current = true;
    setMessages((prev) => [...prev, { role: "user", content: userMsgContent }]);
    setLiveActions([]);
    setLiveStatusText(
      forceDeepResearch || deepResearchMode
        ? "Launching WeDoc Deep Research Browser..."
        : "Analyzing request...",
    );
    setSending(true);

    const controller = new AbortController();
    abortRef.current = controller;
    stopReasonRef.current = null;

    // Direct WeDoc Deep Research mode (powered by cloned browser-use 1.0 core + local/BYOK models)
    // Browser opening stays optional unless user enabled Auto-open!
    if (forceDeepResearch || deepResearchMode) {
      if (browserAutoOpen) setBrowserOpen(true);
      setBrowserState((prev) => ({
        ...prev,
        aiActive: true,
        aiActivityLabel: "Planning research (max 15 steps)...",
        liveFrame: null,
        activityLog: ["Planning research approach..."],
      }));
      let doneHandled = false;
      const sessionVisited = [
        ...browserState.visited,
        ...messages.flatMap((m) => m.visitedUrls || []),
      ].filter((v, idx, arr) => v?.url && arr.findIndex((x) => x.url === v.url) === idx).slice(-20);

      try {
        await streamDeepWebResearch(
          {
            task: clean,
            startUrl: bCtx?.url || undefined,
            maxSteps: 15,
            history,
            workMemory,
            visitedUrls: sessionVisited,
            activePageSlug: extractActivePageSlug(location.pathname),
            config: cfg,
          },
          {
            onStatus: (msg) => {
              setLiveStatusText(msg);
              appendActivityLog(msg);
            },
            onLog: (msg) => {
              setLiveStatusText(msg);
              appendActivityLog(msg);
            },
            onFrame: (frame) => {
              setBrowserState((prev) => {
                const isRealUrl = Boolean(frame.url && /^https?:\/\//i.test(frame.url));
                const nextVisited = isRealUrl
                  ? [
                      ...prev.visited.filter((v) => v.url !== frame.url),
                      { url: frame.url!, title: frame.title || frame.url! },
                    ].slice(-10)
                  : prev.visited;
                return {
                  ...prev,
                  url: isRealUrl ? frame.url! : prev.url,
                  title: frame.title || prev.title,
                  aiActive: true,
                  liveFrame: frame.image || prev.liveFrame,
                  visited: nextVisited,
                };
              });
            },
            onDone: (res) => {
              doneHandled = true;
              const nowIso = new Date().toISOString();
              setWorkHistory((prev) => [
                ...prev,
                {
                  id: `wh-${Date.now()}`,
                  timestamp: nowIso,
                  kind: "research",
                  summary: `Deep Research: "${clean.slice(0, 60)}" (${res.steps || 1} steps)`,
                  url: res.visitedUrls?.[0]?.url,
                },
              ]);
              setMessages((prev) => [
                ...prev,
                {
                  role: "assistant",
                  content: res.finalResult || "Deep research completed.",
                  visitedUrls: res.visitedUrls || [],
                  actions: [
                    {
                      id: `dr-${Date.now()}`,
                      tool: "deep_web_research",
                      ok: true,
                      summary: `Deep Research finished in ${res.steps || 1} steps (${res.durationSeconds || 0}s)`,
                    },
                  ],
                },
              ]);
            },
            onError: (errMsg) => {
              doneHandled = true;
              setMessages((prev) => [
                ...prev,
                { role: "error", content: errMsg || "Deep research failed." },
              ]);
            },
          },
          controller.signal,
        );
        if (!doneHandled && !controller.signal.aborted) {
          setMessages((prev) => [
            ...prev,
            {
              role: "error",
              content:
                "Stopped — connection closed before the model finished. Verify your AI Provider URL & API key in Providers.",
            },
          ]);
        }
      } catch (err: any) {
        if (err?.name === "AbortError" || controller.signal.aborted) {
          const reason =
            stopReasonRef.current === "timeout"
              ? "Stopped — deep research timed out before finishing."
              : "Stopped by you — you pressed Stop before deep research finished.";
          setMessages((prev) => [...prev, { role: "assistant", content: reason }]);
        } else {
          setMessages((prev) => [
            ...prev,
            { role: "error", content: err?.message || "Deep research failed." },
          ]);
        }
      } finally {
        abortRef.current = null;
        stopReasonRef.current = null;
        setSending(false);
        setLiveStatusText("");
        setBrowserState((prev) => ({
          ...prev,
          aiActive: false,
          aiActivityLabel: "",
          liveFrame: null,
        }));
      }
      return;
    }

    let finished = false;
    const accumulatedActions: WedocAgentAction[] = [];

    try {
      await streamWedocAiChat(
        {
          prompt: effectivePrompt,
          sessionId: `sess-${Date.now()}`,
          activePageSlug: extractActivePageSlug(location.pathname),
          history,
          workMemory,
          useWorkspaceRag: useRag,
          allowBrowser,
          liveBrowserAvailable: hasElectronWebview,
          enableTools: true,
          browserContext: bCtx,
          attachedImages: imagesToSend.length > 0 ? imagesToSend : undefined,
          config: cfg,
        },
        {
          onStatus: (st) => {
            if (st?.message) {
              setLiveStatusText(st.message);
              appendActivityLog(st.message);
            }
          },
          onBrowserCommand: (cmd) => {
            runBrowserBridgeCommand(cmd);
          },
          onBrowserFrame: (frame) => {
            if (browserAutoOpen) setBrowserOpen(true);
            setBrowserState((prev) => ({
              ...prev,
              url: frame.url || prev.url,
              title: frame.title || prev.title,
              aiActive: true,
              liveFrame: frame.image || prev.liveFrame,
              visited:
                frame.url && /^https?:\/\//i.test(frame.url)
                  ? [
                      ...prev.visited.filter((v) => v.url !== frame.url),
                      { url: frame.url, title: frame.title || frame.url },
                    ].slice(-10)
                  : prev.visited,
            }));
          },
          onBrowserLog: (log) => {
            if (log?.message) {
              setLiveStatusText(log.message);
              appendActivityLog(log.message);
            }
          },
          onBrowser: (b) => {
            // Keep Edge Browser strictly optional unless user turned Auto-open on
            if (browserAutoOpen) setBrowserOpen(true);
            setBrowserState((prev) => {
              const nextVisited =
                b.url && b.action !== "search"
                  ? [
                      ...prev.visited.filter((v) => v.url !== b.url),
                      { url: b.url, title: b.title || b.url },
                    ].slice(-10)
                  : prev.visited;
              return {
                ...prev,
                url: b.url || prev.url,
                title: b.title || prev.title,
                aiActive: true,
                aiActivityLabel:
                  b.action === "search"
                    ? `Searching web: "${b.query || ""}"`
                    : b.action === "reading"
                      ? `Reading: ${b.title || b.url}`
                      : `Navigating to ${b.url || ""}`,
                visited: nextVisited,
              };
            });
          },
          onToolStart: (act) => {
            accumulatedActions.push(act);
            setLiveActions([...accumulatedActions]);
            setLiveStatusText(act.summary || `Running ${act.tool}...`);
          },
          onToolResult: (act) => {
            const idx = accumulatedActions.findIndex((a) => a.id === act.id);
            if (idx >= 0) accumulatedActions[idx] = act;
            else accumulatedActions.push(act);
            setLiveActions([...accumulatedActions]);

            // Record work history item for every completed action so AI & user never lose track
            if (act.ok !== false && act.summary) {
              setWorkHistory((prev) => [
                ...prev,
                {
                  id: act.id || `wh-${Date.now()}`,
                  timestamp: new Date().toISOString(),
                  kind: inferWorkKind(act.tool),
                  summary: act.summary,
                  navigateTo: act.navigateTo,
                  url: act.args?.url ? String(act.args.url) : undefined,
                },
              ]);
            }

            // Refresh UI immediately when AI creates/edits spaces or pages!
            if (act.mutated === "space" || act.mutated === "page") {
              queryClient.invalidateQueries();
            }
            if (act.clientAction) {
              executeClientAction(act.clientAction);
            }
          },
          onDone: (data) => {
            finished = true;
            setMessages((prev) => [
              ...prev,
              {
                role: "assistant",
                content: data.reply || "Done.",
                sources: data.sources || [],
                actions: data.actions?.length ? data.actions : [...accumulatedActions],
                visitedUrls: data.visitedUrls || [],
              },
            ]);
          },
          onError: (errMsg) => {
            finished = true;
            setMessages((prev) => [
              ...prev,
              { role: "error", content: errMsg || "AI request failed. Check Providers settings." },
            ]);
          },
        },
        controller.signal,
      );

      if (!finished && !controller.signal.aborted) {
        setMessages((prev) => [
          ...prev,
          { role: "error", content: "Stream ended unexpectedly. Check your AI provider." },
        ]);
      }
    } catch (err: any) {
      if (err?.name === "AbortError" || controller.signal.aborted) {
        const reasonText =
          stopReasonRef.current === "timeout"
            ? "Stopped — request timed out before the model responded."
            : "Stopped by you — you pressed Stop before the response finished.";
        setMessages((prev) => [
          ...prev,
          { role: "assistant", content: reasonText, actions: [...accumulatedActions] },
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
      setLiveActions([]);
      setLiveStatusText("");
      setBrowserState((prev) => ({
        ...prev,
        aiActive: false,
        aiActivityLabel: "",
        liveFrame: null,
      }));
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
          "Conversation cleared. Ask me to research live websites, create spaces, edit pages directly, or build a new workspace.",
      },
    ]);
  };

  if (!anyDockOpen) return null;

  const tabIndex = activeTab === "chat" ? 0 : activeTab === "providers" ? 1 : 2;
  const showAiPane = aiOpen && (!browserOpen || canSplitBrowser || mobilePane === "ai");
  const showBrowserPane = browserOpen && (!aiOpen || canSplitBrowser || mobilePane === "browser");

  return (
    <Portal>
      <Box
        className="wedoc-glass-panel"
        data-thinking={sending ? "true" : "false"}
        data-clarity={clarity}
        data-resizing={isResizing ? "true" : "false"}
        data-overlay={dockLayout.isOverlayMode ? "true" : "false"}
        style={{ width: effectivePanelWidth, flexDirection: "column" }}
        role="complementary"
        aria-label="WeDoc AI & Edge Browser Dock"
      >
        {/* Outer Left Drag-to-Resize Handle (resizes the docked right shell & main app responsively) */}
        {!dockLayout.isOverlayMode && (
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
                if (aiOpen) setAiWidth(WEDOC_AI_DEFAULT_WIDTH);
                else setBrowserWidth(WEDOC_BROWSER_DEFAULT_WIDTH);
              }}
            >
              <div className="wedoc-glass-resize-pill" />
            </div>
          </Tooltip>
        )}

        {/* Narrow-viewport switcher when both AI and Browser are open */}
        {aiOpen && browserOpen && !canSplitBrowser && (
          <Group
            gap={6}
            px="md"
            py={6}
            justify="center"
            style={{
              flexShrink: 0,
              borderBottom: isDark
                ? "1px solid rgba(255,255,255,0.08)"
                : "1px solid rgba(15,23,42,0.07)",
            }}
          >
            <Button
              size="compact-xs"
              radius="xl"
              variant={mobilePane === "ai" ? "filled" : "default"}
              onClick={() => setMobilePane("ai")}
            >
              AI & MCP
            </Button>
            <Button
              size="compact-xs"
              radius="xl"
              variant={mobilePane === "browser" ? "filled" : "default"}
              leftSection={<IconGlobe size={12} />}
              onClick={() => setMobilePane("browser")}
            >
              Edge Browser
            </Button>
          </Group>
        )}

        {/* Responsive Docked Split Shell: Left = AI & MCP (optional), Right Edge = Live Browser (optional) */}
        <ErrorBoundary
          fallbackRender={({ error, resetErrorBoundary }) => {
            const errMsg =
              error instanceof Error
                ? error.message
                : typeof error === "string"
                  ? error
                  : "";
            return (
            <Box
              style={{
                flex: 1,
                position: "relative",
                display: "flex",
                flexDirection: "column",
                minHeight: 0,
              }}
            >
              <ActionIcon
                size="md"
                radius="md"
                variant="subtle"
                color={isDark ? "gray" : "dark"}
                onClick={() => {
                  setBrowserOpen(false);
                  resetErrorBoundary();
                  closeAiPanel();
                }}
                aria-label="Close AI panel"
                style={{ position: "absolute", top: 12, right: 12, zIndex: 10 }}
              >
                <IconX size={16} />
              </ActionIcon>
              <Stack p="xl" align="center" justify="center" gap="xs" style={{ flex: 1 }}>
                <Text size="sm" fw={700}>
                  WeDoc AI Panel recovered from a display error
                </Text>
                <Text size="xs" c="dimmed" ta="center" maw={340}>
                  Your chat history and workspace documents are safe.
                </Text>
                {errMsg && (
                  <Code fz={11} maw={380} style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                    {errMsg.slice(0, 220)}
                  </Code>
                )}
                <Group gap="xs" mt="xs">
                  <Button
                    size="xs"
                    radius="xl"
                    onClick={() => {
                      setBrowserOpen(false);
                      setMobilePane("ai");
                      setShowHistoryPane(false);
                      setBrowserState({
                        url: "",
                        title: "WeDoc Research Activity",
                        aiActive: false,
                        aiActivityLabel: "",
                        liveFrame: null,
                        activityLog: [],
                        visited: [],
                      });
                      resetErrorBoundary();
                    }}
                  >
                    Reload AI Panel
                  </Button>
                  <Button
                    size="xs"
                    radius="xl"
                    variant="default"
                    onClick={() => {
                      setBrowserOpen(false);
                      resetErrorBoundary();
                      closeAiPanel();
                    }}
                  >
                    Close
                  </Button>
                </Group>
              </Stack>
            </Box>
            );
          }}
        >
        <Box
          style={{
            flex: "1 1 0%",
            minHeight: 0,
            display: "flex",
            flexDirection: "row",
            overflow: "hidden",
          }}
        >
          {showAiPane && (
            <Box
              style={{
                width: canSplitBrowser ? aiColumnWidth : "100%",
                flexShrink: 0,
                minWidth: 0,
                minHeight: 0,
                display: "flex",
                flexDirection: "column",
                overflow: "hidden",
              }}
            >
              {/* Glass Header */}
              <Box
                px="md"
                pt="sm"
                pb="xs"
                style={{
                  flexShrink: 0,
                  paddingLeft: canSplitBrowser ? 14 : 18,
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
                        {sending ? liveStatusText || "Neural engine active..." : activeProviderBadge}
                      </Text>
                    </Box>
                  </Group>

                  <Group gap={4} wrap="nowrap">
                    <Tooltip label="Start a new chat (keeps current chat saved)" withArrow>
                      <ActionIcon
                        size="sm"
                        radius="md"
                        variant="subtle"
                        color={isDark ? "gray" : "dark"}
                        onClick={handleNewChat}
                        aria-label="New chat"
                      >
                        <IconPlus size={15} />
                      </ActionIcon>
                    </Tooltip>

                    <Tooltip label={`Chat & Work History (${sessions.length})`} withArrow>
                      <ActionIcon
                        size="sm"
                        radius="md"
                        variant={showHistoryPane ? "filled" : "subtle"}
                        color={isDark ? "gray" : "dark"}
                        onClick={() => {
                          setShowHistoryPane((prev) => !prev);
                          setActiveTab("chat");
                        }}
                        aria-label="Toggle chat and work history"
                      >
                        <IconHistory size={15} />
                      </ActionIcon>
                    </Tooltip>

                    <Tooltip
                      label={browserOpen ? "Close Edge Browser (Cmd+Shift+B)" : "Open Edge Browser next to AI (Cmd+Shift+B)"}
                      withArrow
                    >
                      <ActionIcon
                        size="sm"
                        radius="md"
                        variant={browserOpen ? "filled" : "subtle"}
                        color={isDark ? "gray" : "dark"}
                        onClick={() => {
                          setBrowserOpen((prev) => !prev);
                          if (!browserOpen) setMobilePane("browser");
                        }}
                        aria-label="Toggle Edge Browser panel"
                      >
                        <IconGlobe size={15} />
                      </ActionIcon>
                    </Tooltip>

                    <Tooltip
                      label={
                        clarity === "clear"
                          ? "Solid Frosted Glass (Default)"
                          : "Peek Behind Glass"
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
                      label={`Cycle AI width (${aiWidth}px) or drag left edge`}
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

                    <Tooltip label="Close AI Panel (Esc)" withArrow>
                      <ActionIcon
                        size="sm"
                        radius="md"
                        variant="subtle"
                        color={isDark ? "gray" : "dark"}
                        onClick={closeAiPanel}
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

              {/* CHAT & HISTORY TAB */}
              {activeTab === "chat" && showHistoryPane && (
                <Box
                  style={{
                    flex: "1 1 0%",
                    minHeight: 0,
                    display: "flex",
                    flexDirection: "column",
                    padding: "12px 14px",
                    paddingLeft: canSplitBrowser ? 14 : 18,
                    gap: 10,
                  }}
                >
                  <Group justify="space-between" align="center" gap="xs">
                    <Group gap={6}>
                      <Button
                        size="compact-xs"
                        radius="xl"
                        variant={historySubTab === "chats" ? "filled" : "default"}
                        onClick={() => setHistorySubTab("chats")}
                      >
                        Saved Chats ({sessions.length})
                      </Button>
                      <Button
                        size="compact-xs"
                        radius="xl"
                        variant={historySubTab === "work" ? "filled" : "default"}
                        onClick={() => setHistorySubTab("work")}
                      >
                        Work History ({allWorkHistory.length})
                      </Button>
                    </Group>
                    <Button
                      size="compact-xs"
                      radius="xl"
                      variant="filled"
                      leftSection={<IconPlus size={12} />}
                      onClick={handleNewChat}
                    >
                      New Chat
                    </Button>
                  </Group>

                  <TextInput
                    size="xs"
                    radius="xl"
                    leftSection={<IconSearch size={13} />}
                    placeholder="Search saved chats or work history..."
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.currentTarget.value)}
                  />

                  <div className="wedoc-glass-scroll" style={{ display: "flex", flexDirection: "column", gap: 6, paddingRight: 4 }}>
                    {historySubTab === "chats" &&
                      sessions
                        .filter((s) => {
                          const q = historySearch.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            String(s.title || "").toLowerCase().includes(q) ||
                            (Array.isArray(s.messages) &&
                              s.messages.some((m) => String(m?.content || "").toLowerCase().includes(q)))
                          );
                        })
                        .map((s) => {
                          const isCurrent = s.id === activeSession?.id;
                          return (
                            <Box
                              key={s.id}
                              className="wedoc-glass-card"
                              p="xs"
                              style={{
                                cursor: "pointer",
                                borderColor: isCurrent ? "var(--mantine-color-text)" : undefined,
                              }}
                              onClick={() => handleSelectSession(s)}
                            >
                              <Group justify="space-between" align="flex-start" wrap="nowrap" gap={6}>
                                <Box style={{ minWidth: 0, flex: 1 }}>
                                  <Group gap={6} wrap="nowrap">
                                    <Text size="xs" fw={700} truncate>
                                      {s.title || "New Chat"}
                                    </Text>
                                    {isCurrent && (
                                      <Badge size="xs" radius="xl" variant="filled">
                                        Active
                                      </Badge>
                                    )}
                                  </Group>
                                  <Text size="xs" c="dimmed" mt={2}>
                                    {Math.max(0, (s.messages?.length || 1) - 1)} messages ·{" "}
                                    {s.workHistory?.length || 0} actions ·{" "}
                                    {new Date(s.updatedAt).toLocaleString([], {
                                      month: "short",
                                      day: "numeric",
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    })}
                                  </Text>
                                </Box>
                                <ActionIcon
                                  size="xs"
                                  radius="sm"
                                  variant="subtle"
                                  color="gray"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteSession(s.id);
                                  }}
                                  aria-label="Delete chat"
                                >
                                  <IconTrash size={12} />
                                </ActionIcon>
                              </Group>
                            </Box>
                          );
                        })}

                    {historySubTab === "work" &&
                      (allWorkHistory.length === 0 ? (
                        <Text size="xs" c="dimmed" ta="center" py="lg">
                          No recorded AI work yet. Research runs, pages created/edited, screenshots, and downloads appear here automatically.
                        </Text>
                      ) : (
                        allWorkHistory
                          .filter((w) => {
                            const q = historySearch.trim().toLowerCase();
                            return !q || w.summary.toLowerCase().includes(q) || w.sessionTitle.toLowerCase().includes(q);
                          })
                          .map((w) => (
                            <Box key={`${w.sessionId}-${w.id}`} className="wedoc-glass-card" p="xs">
                              <Group justify="space-between" align="center" wrap="nowrap" gap={6}>
                                <Box style={{ minWidth: 0, flex: 1 }}>
                                  <Group gap={5} wrap="nowrap">
                                    <Badge size="xs" radius="xl" variant="default">
                                      {w.kind.replace("_", " ")}
                                    </Badge>
                                    <Text size="xs" c="dimmed" truncate>
                                      {new Date(w.timestamp).toLocaleTimeString([], {
                                        hour: "2-digit",
                                        minute: "2-digit",
                                      })}
                                    </Text>
                                  </Group>
                                  <Text size="xs" fw={600} mt={4} lh={1.35}>
                                    {w.summary}
                                  </Text>
                                </Box>
                                {w.navigateTo && (
                                  <Button
                                    size="compact-xs"
                                    radius="xl"
                                    variant="default"
                                    onClick={() => navigate(w.navigateTo!)}
                                  >
                                    Open
                                  </Button>
                                )}
                                {!w.navigateTo && w.url && (
                                  <Button
                                    size="compact-xs"
                                    radius="xl"
                                    variant="default"
                                    onClick={() => {
                                      setBrowserOpen(true);
                                      setShowHistoryPane(false);
                                      setBrowserState((prev) => ({ ...prev, url: w.url! }));
                                    }}
                                  >
                                    View
                                  </Button>
                                )}
                              </Group>
                            </Box>
                          ))
                      ))}
                  </div>
                </Box>
              )}

              {/* CHAT TAB */}
              {activeTab === "chat" && !showHistoryPane && (
                <Box
                  style={{
                    flex: "1 1 0%",
                    minHeight: 0,
                    display: "flex",
                    flexDirection: "column",
                    position: "relative",
                    padding: "10px 14px 12px",
                    paddingLeft: canSplitBrowser ? 14 : 18,
                    gap: 8,
                  }}
                >
                  {/* Quick Superpower Prompt Pills */}
                  <Group gap={6} wrap="wrap" justify="space-between" align="center" style={{ flexShrink: 0 }}>
                    <Group gap={6} wrap="wrap">
                      <Button
                        size="compact-xs"
                        radius="xl"
                        variant="default"
                        disabled={sending}
                        onClick={() =>
                          handleSend(
                            "Research the latest developments on this topic using the live browser and save a clean study guide page.",
                          )
                        }
                      >
                        Web Research & Save
                      </Button>
                      <Button
                        size="compact-xs"
                        radius="xl"
                        variant="default"
                        disabled={sending}
                        onClick={() =>
                          handleSend(
                            "Inspect my active page and polish its structure, headings, and clarity directly.",
                          )
                        }
                      >
                        Polish Current Page
                      </Button>
                      <Button
                        size="compact-xs"
                        radius="xl"
                        variant="default"
                        disabled={sending}
                        onClick={() =>
                          handleSend("Summarize key topics and extract all open action items across my workspace.")
                        }
                      >
                        Summarize Workspace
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

                  {/* Native High-Reliability Scrollable Chat Stream */}
                  <div
                    ref={chatScrollRef}
                    className="wedoc-glass-scroll"
                    onScroll={handleChatScroll}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                      paddingRight: 4,
                      paddingBottom: 8,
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
                            flexShrink: 0,
                            alignSelf: isUser ? "flex-end" : "stretch",
                            maxWidth: isUser ? "86%" : "100%",
                            borderRadius: isUser ? "16px 16px 4px 16px" : "14px",
                            background: isUser
                              ? isDark
                                ? "#ffffff"
                                : "#0a0a0a"
                              : isError
                                ? isDark
                                  ? "rgba(239, 68, 68, 0.16)"
                                  : "rgba(239, 68, 68, 0.08)"
                                : undefined,
                            border: isError
                              ? "1px solid rgba(239, 68, 68, 0.35)"
                              : undefined,
                            color: isUser ? (isDark ? "#0a0a0a" : "#ffffff") : undefined,
                            animation: "wedocMsgPop 0.2s var(--wedoc-ease-spring)",
                          }}
                        >
                          {/* Executed Superpower Action Pills */}
                          {m.actions && m.actions.length > 0 && (
                            <Stack gap={5} mb="xs">
                              {m.actions.map((act) => (
                                <Group
                                  key={act.id}
                                  className="wedoc-action-pill"
                                  justify="space-between"
                                  align="center"
                                  wrap="nowrap"
                                  gap={6}
                                >
                                  <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                                    <IconBolt size={12} />
                                    <Text size="xs" fw={600} truncate>
                                      {act.summary}
                                    </Text>
                                  </Group>
                                  {act.navigateTo && (
                                    <Button
                                      size="compact-xs"
                                      radius="xl"
                                      variant="default"
                                      rightSection={<IconExternalLink size={10} />}
                                      onClick={() => navigate(act.navigateTo!)}
                                    >
                                      Open
                                    </Button>
                                  )}
                                </Group>
                              ))}
                            </Stack>
                          )}

                          <Group justify="space-between" align="flex-start" gap="xs" wrap="nowrap">
                            <Box style={{ flex: 1, minWidth: 0 }}>
                              {isError ? (
                                <Text
                                  size="sm"
                                  style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", lineHeight: 1.55 }}
                                  c="red"
                                >
                                  {typeof m.content === "string" ? m.content : JSON.stringify(m.content || "")}
                                </Text>
                              ) : isUser && !(typeof m.content === "string" && m.content.includes("![")) ? (
                                <Text
                                  size="sm"
                                  style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", lineHeight: 1.55 }}
                                >
                                  {typeof m.content === "string" ? m.content : JSON.stringify(m.content || "")}
                                </Text>
                              ) : (
                                <WedocChatMarkdown
                                  content={typeof m.content === "string" ? m.content : JSON.stringify(m.content || "")}
                                  onOpenUrlInBrowser={(url, title) => {
                                    setBrowserOpen(true);
                                    setMobilePane("browser");
                                    setBrowserState((prev) => ({
                                      ...prev,
                                      url,
                                      title: title || url,
                                    }));
                                  }}
                                  onInsertImageToPage={handleInsertImageToActivePage}
                                  onCropImage={(img) => setCropTarget(img)}
                                />
                              )}
                            </Box>

                            {!isUser && !isError && i > 0 && (
                              <Group gap={2} wrap="nowrap">
                                <Tooltip
                                  label={
                                    savedMsgIdx === i
                                      ? "Saved to WeDoc"
                                      : "Approve & save findings to WeDoc"
                                  }
                                  withArrow
                                >
                                  <ActionIcon
                                    size="xs"
                                    radius="sm"
                                    variant="subtle"
                                    color="gray"
                                    loading={savingMsgIdx === i}
                                    onClick={() => handleApproveSaveMessage(m, i)}
                                    aria-label="Approve and save to WeDoc"
                                  >
                                    {savedMsgIdx === i ? (
                                      <IconCheck size={12} />
                                    ) : (
                                      <IconBookmarkPlus size={12} />
                                    )}
                                  </ActionIcon>
                                </Tooltip>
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
                              </Group>
                            )}
                          </Group>

                          {m.visitedUrls && m.visitedUrls.length > 0 && (
                            <Group gap={5} mt="xs" wrap="wrap">
                              {m.visitedUrls.map((v) => (
                                <Button
                                  key={v.url}
                                  size="compact-xs"
                                  radius="xl"
                                  variant="default"
                                  leftSection={<IconGlobe size={11} />}
                                  onClick={() => {
                                    setBrowserOpen(true);
                                    setMobilePane("browser");
                                    setBrowserState((prev) => ({
                                      ...prev,
                                      url: v.url,
                                      title: v.title,
                                    }));
                                  }}
                                >
                                  <Text size="xs" truncate maw={170}>
                                    {v.title || v.url}
                                  </Text>
                                </Button>
                              ))}
                            </Group>
                          )}

                          {m.sources && m.sources.length > 0 && (
                            <Group gap={6} mt="xs" wrap="wrap">
                              {m.sources.map((src) => (
                                <Button
                                  key={src.id}
                                  size="compact-xs"
                                  radius="xl"
                                  variant="default"
                                  onClick={() => navigate(`/s/${src.spaceSlug}/p/${src.slugId}`)}
                                >
                                  {src.title}
                                </Button>
                              ))}
                            </Group>
                          )}
                        </Box>
                      );
                    })}

                    {/* Live Running Tool Pills during Streaming */}
                    {sending && liveActions.length > 0 && (
                      <Stack gap={5} style={{ flexShrink: 0 }}>
                        {liveActions.map((act) => (
                          <Group
                            key={act.id}
                            className="wedoc-action-pill"
                            justify="space-between"
                            align="center"
                            wrap="nowrap"
                            gap={6}
                          >
                            <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                              {act.status === "running" ? (
                                <Loader size={11} />
                              ) : (
                                <IconCheck size={12} />
                              )}
                              <Text size="xs" fw={600} truncate>
                                {act.summary}
                              </Text>
                            </Group>
                            {act.navigateTo && (
                              <Button
                                size="compact-xs"
                                radius="xl"
                                variant="default"
                                onClick={() => navigate(act.navigateTo!)}
                              >
                                Open
                              </Button>
                            )}
                          </Group>
                        ))}
                      </Stack>
                    )}

                    {/* Compact Multi-Color Living Neural Synapse Thinking Visualizer */}
                    {sending && (
                      <Box className="wedoc-neural-thinking-card" style={{ flexShrink: 0 }}>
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
                                <Text size="xs" fw={700} truncate>
                                  {liveStatusText
                                    ? liveStatusText.split("...")[0].slice(0, 26)
                                    : "Thinking"}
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
                                {liveStatusText || THINKING_PHASES[thinkingPhaseIdx]}
                              </Text>
                            </Box>
                          </Group>

                          <Group gap={5} wrap="nowrap">
                            {browserState.aiActive && !browserOpen && (
                              <Tooltip label="Open optional Edge Browser to watch live" withArrow>
                                <Button
                                  size="compact-xs"
                                  radius="xl"
                                  variant="default"
                                  leftSection={<IconGlobe size={11} />}
                                  onClick={() => {
                                    setBrowserOpen(true);
                                    setMobilePane("browser");
                                  }}
                                >
                                  Watch
                                </Button>
                              </Tooltip>
                            )}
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
                        </Group>
                      </Box>
                    )}
                  </div>

                  {/* Floating Jump-to-Latest Pill when scrolled up */}
                  {showScrollToBottom && (
                    <Box
                      style={{
                        position: "absolute",
                        left: "50%",
                        bottom: 128,
                        transform: "translateX(-50%)",
                        zIndex: 12,
                      }}
                    >
                      <Button
                        size="compact-xs"
                        radius="xl"
                        variant="filled"
                        leftSection={<IconArrowDown size={12} />}
                        onClick={() => scrollChatToBottom(true)}
                        style={{ boxShadow: "0 6px 18px rgba(0,0,0,0.28)" }}
                      >
                        Jump to latest
                      </Button>
                    </Box>
                  )}

                  {/* Attached Browser Page Chip */}
                  {attachedBrowserContext && (
                    <Group
                      className="wedoc-action-pill"
                      justify="space-between"
                      align="center"
                      wrap="nowrap"
                      style={{ flexShrink: 0 }}
                    >
                      <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                        <IconGlobe size={12} />
                        <Text size="xs" truncate>
                          Attached browser page: {attachedBrowserContext.title}
                        </Text>
                      </Group>
                      <ActionIcon
                        size="xs"
                        variant="subtle"
                        color="gray"
                        onClick={() => setAttachedBrowserContext(null)}
                      >
                        <IconX size={11} />
                      </ActionIcon>
                    </Group>
                  )}

                  {/* Attached Images Preview Strip */}
                  {attachedImages.length > 0 && (
                    <Group gap={6} wrap="wrap" style={{ flexShrink: 0 }}>
                      {attachedImages.map((im, idx) => (
                        <Box
                          key={`${im.name}-${idx}`}
                          style={{
                            position: "relative",
                            width: 56,
                            height: 56,
                            borderRadius: 10,
                            overflow: "hidden",
                            border: isDark
                              ? "1px solid rgba(255,255,255,0.18)"
                              : "1px solid rgba(15,23,42,0.16)",
                          }}
                        >
                          <img
                            src={im.viewUrl || im.dataUrl}
                            alt={im.name || "Attached"}
                            style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                          />
                          <ActionIcon
                            size={16}
                            radius="xl"
                            variant="filled"
                            color="dark"
                            onClick={() =>
                              setAttachedImages((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label="Remove attached image"
                            style={{ position: "absolute", top: 2, right: 2 }}
                          >
                            <IconX size={10} />
                          </ActionIcon>
                        </Box>
                      ))}
                    </Group>
                  )}

                  {/* Hidden File Picker for Attaching Images */}
                  <input
                    ref={imageFileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    style={{ display: "none" }}
                    onChange={(e) => {
                      if (e.currentTarget.files?.length) {
                        attachImageFiles(e.currentTarget.files);
                      }
                      e.currentTarget.value = "";
                    }}
                  />

                  {/* Frosted Glass Composer Capsule */}
                  <Box className="wedoc-glass-composer" style={{ flexShrink: 0 }}>
                    <Textarea
                      variant="unstyled"
                      autosize
                      minRows={2}
                      maxRows={5}
                      placeholder="Ask WeDoc AI, paste an image, generate visuals, or crop & fit images to your page..."
                      value={prompt}
                      onChange={(e) => setPrompt(e.currentTarget.value)}
                      onPaste={(e) => {
                        const items = e.clipboardData?.items;
                        if (!items) return;
                        const imgs: File[] = [];
                        for (let i = 0; i < items.length; i++) {
                          if (items[i].type.startsWith("image/")) {
                            const f = items[i].getAsFile();
                            if (f) imgs.push(f);
                          }
                        }
                        if (imgs.length > 0) {
                          e.preventDefault();
                          attachImageFiles(imgs);
                        }
                      }}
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
                    <Group justify="space-between" align="center" mt={6} gap={6} wrap="wrap">
                      <Group gap={5} wrap="wrap">
                        <Tooltip label="Attach image (or paste with Cmd+V) to ask AI or fit to page" withArrow>
                          <ActionIcon
                            size="sm"
                            radius="xl"
                            variant={attachedImages.length > 0 ? "filled" : "default"}
                            onClick={() => imageFileInputRef.current?.click()}
                            aria-label="Attach image"
                          >
                            <IconPhotoPlus size={13} />
                          </ActionIcon>
                        </Tooltip>
                        <Button
                          size="compact-xs"
                          radius="xl"
                          variant={useRag ? "filled" : "default"}
                          leftSection={<IconSparkles size={11} />}
                          onClick={() => setUseRag((prev) => !prev)}
                        >
                          {useRag ? "RAG: On" : "RAG: Off"}
                        </Button>
                        <Button
                          size="compact-xs"
                          radius="xl"
                          variant={allowBrowser ? "filled" : "default"}
                          leftSection={<IconGlobe size={11} />}
                          onClick={() => setAllowBrowser((prev) => !prev)}
                        >
                          {allowBrowser ? "Browser: On" : "Browser: Off"}
                        </Button>
                        <Tooltip
                          label="Autonomous Deep Research browser agent (works with local Ollama & cloud models)"
                          withArrow
                        >
                          <Button
                            size="compact-xs"
                            radius="xl"
                            variant={deepResearchMode ? "filled" : "default"}
                            leftSection={<IconBolt size={11} />}
                            onClick={() => setDeepResearchMode((prev) => !prev)}
                          >
                            {deepResearchMode ? "Deep Research: On" : "Deep Research"}
                          </Button>
                        </Tooltip>
                        <Tooltip
                          label={
                            browserAutoOpen
                              ? "Auto-open Edge Browser during research: On (click to keep manual)"
                              : "Edge Browser stays closed unless you open it (click to auto-open on research)"
                          }
                          withArrow
                        >
                          <Button
                            size="compact-xs"
                            radius="xl"
                            variant={browserAutoOpen ? "filled" : "default"}
                            leftSection={<IconGlobe size={11} />}
                            onClick={() => setBrowserAutoOpen(!browserAutoOpen)}
                          >
                            {browserAutoOpen ? "Auto-View: On" : "Auto-View: Off"}
                          </Button>
                        </Tooltip>
                        <Tooltip label="Manage & import AI Skills in Settings" withArrow>
                          <Button
                            size="compact-xs"
                            radius="xl"
                            variant="default"
                            leftSection={<IconWand size={11} />}
                            onClick={() => {
                              navigate("/settings/ai");
                            }}
                          >
                            Skills ({activeSkillsCount})
                          </Button>
                        </Tooltip>
                      </Group>

                      <Group gap={6}>
                        {sending ? (
                          <Button
                            size="compact-sm"
                            radius="xl"
                            variant="default"
                            leftSection={<IconPlayerStop size={13} />}
                            onClick={handleStop}
                          >
                            {liveStatusText
                              ? `Stop · ${liveStatusText.replace(/\.+$/, "").slice(0, 18)}`
                              : "Stop"}
                          </Button>
                        ) : (
                          <Button
                            size="compact-sm"
                            radius="xl"
                            variant="filled"
                            disabled={!prompt.trim() && attachedImages.length === 0}
                            rightSection={<IconArrowUp size={13} />}
                            onClick={() => handleSend()}
                          >
                            Send
                          </Button>
                        )}
                      </Group>
                    </Group>
                  </Box>
                </Box>
              )}

              {/* PROVIDERS TAB */}
              {activeTab === "providers" && (
                <div
                  className="wedoc-glass-scroll"
                  style={{
                    padding: "14px 16px",
                    paddingLeft: canSplitBrowser ? 14 : 18,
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
                            setCfg({
                              ...cfg,
                              provider: (v as WedocAiConfig["provider"]) || "ollama",
                            })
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

                      <Box className="wedoc-glass-card" p="sm">
                        <Group justify="space-between" align="center">
                          <Box>
                            <Text size="xs" fw={700}>
                              AI Skills Library
                            </Text>
                            <Text size="xs" c="dimmed">
                              {activeSkillsCount} active skills · Import SKILL.md, Markdown, or JSON
                            </Text>
                          </Box>
                          <Button
                            size="xs"
                            radius="md"
                            variant="default"
                            leftSection={<IconWand size={13} />}
                            onClick={() => navigate("/settings/ai")}
                          >
                            Manage Skills
                          </Button>
                        </Group>
                      </Box>
                    </Stack>
                  </form>
                </div>
              )}

              {/* MCP BRIDGE TAB */}
              {activeTab === "mcp" && (
                <div
                  className="wedoc-glass-scroll"
                  style={{
                    padding: "14px 16px",
                    paddingLeft: canSplitBrowser ? 14 : 18,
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
                              {MCP_TOOLS_LIST.length} live tools · Free & Open Source
                            </Text>
                          </Box>
                        </Group>
                        <Badge size="sm" radius="xl" variant="default">
                          wedoc · v2.6.5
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
                </div>
              )}
            </Box>
          )}

          {/* Draggable Splitter Between AI Chat Panel (left) and Edge Browser Panel (right screen edge) */}
          {showAiPane && showBrowserPane && canSplitBrowser && (
            <Tooltip
              label="Drag to resize Edge Browser · Double-click to reset"
              position="left"
              withArrow
              openDelay={350}
            >
              <div
                className="wedoc-pane-divider"
                onPointerDown={handleDividerPointerDown}
                onPointerMove={handleDividerPointerMove}
                onPointerUp={handleResizePointerUp}
                onPointerCancel={handleResizePointerUp}
                onDoubleClick={() => setBrowserWidth(WEDOC_BROWSER_DEFAULT_WIDTH)}
              />
            </Tooltip>
          )}

          {/* Optional Edge Browser Panel — docked cleanly on the outer right edge of the screen */}
          {showBrowserPane && (
            <Box
              style={{
                width: canSplitBrowser ? browserColumnWidth : "100%",
                flex: "1 1 0%",
                minWidth: 0,
                minHeight: 0,
                display: "flex",
                flexDirection: "column",
              }}
            >
              <ErrorBoundary
                fallbackRender={({ error, resetErrorBoundary }) => {
                  const errMsg =
                    error instanceof Error
                      ? error.message
                      : typeof error === "string"
                        ? error
                        : "";
                  return (
                    <Box
                      style={{
                        flex: 1,
                        position: "relative",
                        display: "flex",
                        flexDirection: "column",
                      }}
                    >
                      <ActionIcon
                        size="sm"
                        radius="md"
                        variant="subtle"
                        color={isDark ? "gray" : "dark"}
                        onClick={() => {
                          setBrowserOpen(false);
                          setMobilePane("ai");
                          resetErrorBoundary();
                        }}
                        aria-label="Close Edge Browser"
                        style={{ position: "absolute", top: 10, right: 10, zIndex: 10 }}
                      >
                        <IconX size={15} />
                      </ActionIcon>
                      <Stack p="lg" align="center" justify="center" gap="xs" style={{ flex: 1 }}>
                        <Text size="sm" fw={700}>
                          Edge Browser recovered from an error
                        </Text>
                        {errMsg && (
                          <Text size="xs" c="dimmed" ta="center" maw={320}>
                            {errMsg.slice(0, 180)}
                          </Text>
                        )}
                        <Group gap="xs" mt={4}>
                          <Button
                            size="xs"
                            radius="xl"
                            onClick={() => {
                              setBrowserState((prev) => ({
                                ...prev,
                                url: "",
                                title: "WeDoc Research Activity",
                                aiActive: false,
                                liveFrame: null,
                              }));
                              resetErrorBoundary();
                            }}
                          >
                            Reset Browser
                          </Button>
                          <Button
                            size="xs"
                            radius="xl"
                            variant="default"
                            onClick={() => {
                              setBrowserOpen(false);
                              setMobilePane("ai");
                              resetErrorBoundary();
                            }}
                          >
                            Close Browser
                          </Button>
                        </Group>
                      </Stack>
                    </Box>
                  );
                }}
              >
                <WedocAiBrowserPanel
                  ref={browserRef}
                  state={browserState}
                  onNavigate={(url, title) =>
                    setBrowserState((prev) => ({
                      ...prev,
                      url,
                      title: title || prev.title,
                    }))
                  }
                  onAskAiAboutPage={(info) => {
                    setAiOpenAtomVal(true);
                    setAttachedBrowserContext(info);
                    setActiveTab("chat");
                    setMobilePane("ai");
                    setPrompt(`Summarize and save key takeaways from "${info.title}"`);
                  }}
                  onSavedPage={(navPath) => {
                    queryClient.invalidateQueries();
                    navigate(navPath);
                  }}
                  onScreenshotCaptured={(shot) => {
                    setAiOpenAtomVal(true);
                    setActiveTab("chat");
                    setMessages((prev) => [
                      ...prev,
                      {
                        role: "assistant",
                        content: `Captured live screenshot and saved to workspace Screenshots:\n\n![${shot.title}](${shot.viewUrl})\n\nSource: [${shot.sourceUrl}](${shot.sourceUrl})`,
                        visitedUrls: shot.sourceUrl
                          ? [{ url: shot.sourceUrl, title: shot.title }]
                          : [],
                      },
                    ]);
                  }}
                  onStopAi={handleStop}
                  onClose={() => {
                    try {
                      browserRef.current?.clearOverlays();
                    } catch {}
                    setBrowserOpen(false);
                    setMobilePane("ai");
                  }}
                />
              </ErrorBoundary>
            </Box>
          )}
        </Box>
        </ErrorBoundary>
      </Box>

      {/* Interactive Crop & Fit-to-Page Modal for Any Image in Chat */}
      <WedocImageCropModal
        image={cropTarget}
        activePageSlug={extractActivePageSlug(location.pathname)}
        onClose={() => setCropTarget(null)}
        onCroppedForChat={(res) => {
          setMessages((prev) => [
            ...prev,
            {
              role: "assistant",
              content: `Cropped & fitted image${res.width ? ` (${res.width}x${res.height}px)` : ""}:\n\n![${res.alt}](${res.viewUrl})`,
            },
          ]);
        }}
        onInsertedToPage={(res) => {
          queryClient.invalidateQueries();
          if (res.navigateTo && !extractActivePageSlug(location.pathname)) {
            navigate(res.navigateTo);
          }
          setMessages((prev) => [
            ...prev,
            {
              role: "assistant",
              content: `Cropped & inserted image cleanly into **${res.pageTitle || "your WeDoc page"}**${res.viewUrl ? `:\n\n![${res.pageTitle || "Inserted figure"}](${res.viewUrl})` : "."}`,
            },
          ]);
        }}
      />
    </Portal>
  );
}
