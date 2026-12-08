import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Group,
  Loader,
  Menu,
  Stack,
  Text,
  TextInput,
  Tooltip,
  useComputedColorScheme,
} from "@mantine/core";
import {
  IconAlertCircle,
  IconArrowLeft,
  IconArrowRight,
  IconBookmarkPlus,
  IconCamera,
  IconCheck,
  IconChevronDown,
  IconChevronUp,
  IconDotsVertical,
  IconExternalLink,
  IconFocus2,
  IconGlobe,
  IconHome,
  IconLock,
  IconPlayerStop,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSparkles,
  IconX,
  IconZoomIn,
  IconZoomOut,
} from "@tabler/icons-react";
import {
  BrowsedPageResult,
  BrowserBridgeCommand,
  browserFetch,
  browserSearch,
  captureWebScreenshot,
  insertImageToWedocPage,
  saveBrowserPageToWedoc,
  WebSearchResultItem,
} from "@/features/wedoc/wedoc-api";
import { useAtomValue } from "jotai";
import { pageEditorBindingAtom } from "@/features/editor/atoms/editor-atoms";
import { workspaceAtom } from "@/features/user/atoms/current-user-atom";
import {
  buildDomSnapshotScript,
  clearOverlaysScript,
  clickElementScript,
  extractPageScript,
  pressKeyScript,
  scrollPageScript,
  typeElementScript,
} from "@/features/wedoc/browser-use-dom";
import { NeuralThinkingVisualizer } from "@/features/wedoc/neural-thinking-visualizer";

export interface BrowserResearchState {
  url: string;
  title: string;
  aiActive: boolean;
  aiActivityLabel: string;
  liveFrame?: string | null;
  activityLog?: string[];
  visited: Array<{ url: string; title: string }>;
}

export interface WedocBrowserHandle {
  executeCommand: (
    cmd: BrowserBridgeCommand,
  ) => Promise<{ ok: boolean; data?: any; error?: string }>;
  clearOverlays: () => void;
  openUrlInTab: (url: string, title?: string, newTab?: boolean) => void;
}

interface BrowserTab {
  id: string;
  url: string;
  title: string;
  loading?: boolean;
  canGoBack?: boolean;
  canGoForward?: boolean;
  error?: string | null;
}

interface WedocAiBrowserPanelProps {
  state: BrowserResearchState;
  onNavigate: (url: string, title?: string) => void;
  onAskAiAboutPage: (info: { url: string; title: string; content: string }) => void;
  onSavedPage: (navigateTo: string) => void;
  onScreenshotCaptured?: (shot: {
    viewUrl: string;
    sourceUrl: string;
    title: string;
    localPath?: string;
  }) => void;
  onStopAi?: () => void;
  onClose: () => void;
}

const QUICK_BOOKMARKS = [
  { label: "DuckDuckGo", url: "https://duckduckgo.com", desc: "Private Web Search" },
  { label: "Europe PMC", url: "https://europepmc.org", desc: "Open Biomedical Papers" },
  { label: "arXiv", url: "https://arxiv.org", desc: "Science & AI Preprints" },
  { label: "Wikipedia", url: "https://en.wikipedia.org", desc: "Encyclopedia" },
  { label: "GitHub", url: "https://github.com", desc: "Code & Docs" },
  { label: "MDN Docs", url: "https://developer.mozilla.org", desc: "Web Standards" },
];

function createTab(url = "", title = "New Tab"): BrowserTab {
  return {
    id: `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    url,
    title: title || (url ? getDomainLabel(url) : "New Tab"),
    loading: false,
    canGoBack: false,
    canGoForward: false,
    error: null,
  };
}

function getDomainLabel(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    return u.hostname.replace(/^www\./i, "");
  } catch {
    return rawUrl.slice(0, 28) || "New Tab";
  }
}

function normalizeUserInputToUrlOrQuery(raw: string): { kind: "url" | "search"; value: string } {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return { kind: "search", value: "" };
  if (/^https?:\/\//i.test(trimmed)) return { kind: "url", value: trimmed };
  if (/^localhost(:\d+)?(\/.*)?$/i.test(trimmed)) {
    return { kind: "url", value: `http://${trimmed}` };
  }
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#].*)?$/i.test(trimmed) && !trimmed.includes(" ")) {
    return { kind: "url", value: `https://${trimmed}` };
  }
  return { kind: "search", value: trimmed };
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Isolated per-tab Electron Chromium <webview> pane.
 * Each open tab keeps its own independent Chromium page, history, scroll position, and DOM state
 * so users can browse multiple topics across tabs with instant switching.
 */
function TabWebviewPane({
  tab,
  isActive,
  isDark,
  zoomFactor,
  showElementTags,
  aiActive,
  onRegisterWebview,
  onTabUpdate,
  onUrlChangedByWebview,
  onSwitchToReader,
}: {
  tab: BrowserTab;
  isActive: boolean;
  isDark: boolean;
  zoomFactor: number;
  showElementTags: boolean;
  aiActive: boolean;
  onRegisterWebview: (tabId: string, wv: any | null, ready: boolean) => void;
  onTabUpdate: (tabId: string, patch: Partial<BrowserTab>) => void;
  onUrlChangedByWebview: (tabId: string, url: string) => void;
  onSwitchToReader: (url: string) => void;
}) {
  const wvRef = useRef<any>(null);
  const readyRef = useRef(false);
  const initialSrcRef = useRef<string>(tab.url);
  const lastKnownUrlRef = useRef<string>(tab.url);
  const pendingUrlRef = useRef<string | null>(null);

  const safeLoadUrl = useCallback((targetUrl: string) => {
    const clean = String(targetUrl || "").trim();
    if (!clean) return;
    const wv = wvRef.current;
    if (!wv || !readyRef.current || typeof wv.loadURL !== "function") {
      pendingUrlRef.current = clean;
      return;
    }
    pendingUrlRef.current = null;
    lastKnownUrlRef.current = clean;
    onTabUpdate(tab.id, { error: null });
    try {
      Promise.resolve(wv.loadURL(clean)).catch(() => {});
    } catch {}
  }, [tab.id, onTabUpdate]);

  // Navigate this tab's webview whenever the user types a new URL/search in this tab
  useEffect(() => {
    if (!tab.url || tab.url === "about:blank") return;
    if (tab.url !== lastKnownUrlRef.current) {
      safeLoadUrl(tab.url);
    }
  }, [tab.url, safeLoadUrl]);

  // Apply zoom factor cleanly when active
  useEffect(() => {
    if (!readyRef.current || !wvRef.current) return;
    try {
      wvRef.current.setZoomFactor?.(zoomFactor);
    } catch {}
  }, [zoomFactor]);

  // Sync element index badges on this tab when active
  useEffect(() => {
    if (!isActive || !readyRef.current || !wvRef.current?.executeJavaScript) return;
    try {
      if (!aiActive && !showElementTags) {
        Promise.resolve(wvRef.current.executeJavaScript(clearOverlaysScript())).catch(() => {});
      } else if (showElementTags) {
        Promise.resolve(wvRef.current.executeJavaScript(buildDomSnapshotScript(true))).catch(() => {});
      }
    } catch {}
  }, [isActive, aiActive, showElementTags]);

  // Attach Electron <webview> lifecycle listeners once per tab mount
  useEffect(() => {
    const wv = wvRef.current;
    if (!wv) return;

    readyRef.current = false;
    onRegisterWebview(tab.id, wv, false);

    const onDomReady = () => {
      readyRef.current = true;
      onRegisterWebview(tab.id, wv, true);
      onTabUpdate(tab.id, { error: null });
      try {
        wv.setZoomFactor?.(zoomFactor);
      } catch {}
      if (pendingUrlRef.current && pendingUrlRef.current !== lastKnownUrlRef.current) {
        const queued = pendingUrlRef.current;
        pendingUrlRef.current = null;
        safeLoadUrl(queued);
      }
    };

    const onStart = () => {
      onTabUpdate(tab.id, { loading: true, error: null });
    };

    const onStop = () => {
      readyRef.current = true;
      onRegisterWebview(tab.id, wv, true);
      let back = false;
      let fwd = false;
      try {
        back = Boolean(wv.canGoBack?.());
        fwd = Boolean(wv.canGoForward?.());
      } catch {}
      onTabUpdate(tab.id, { loading: false, canGoBack: back, canGoForward: fwd });
    };

    const onNav = (e: any) => {
      let back = false;
      let fwd = false;
      try {
        back = Boolean(wv.canGoBack?.());
        fwd = Boolean(wv.canGoForward?.());
      } catch {}
      if (e?.url) {
        lastKnownUrlRef.current = e.url;
        onTabUpdate(tab.id, { url: e.url, canGoBack: back, canGoForward: fwd });
        onUrlChangedByWebview(tab.id, e.url);
      } else {
        onTabUpdate(tab.id, { canGoBack: back, canGoForward: fwd });
      }
    };

    const onTitle = (e: any) => {
      if (e?.title) {
        onTabUpdate(tab.id, { title: e.title });
      }
    };

    const onFailLoad = (e: any) => {
      if (e?.errorCode === -3 || e?.isMainFrame === false) return;
      onTabUpdate(tab.id, {
        loading: false,
        error: e?.errorDescription
          ? `Could not load page (${e.errorDescription}). Retry, try Reader mode, or open externally.`
          : "This website could not be loaded here. Try Reader mode or Open in System Browser.",
      });
    };

    const onGone = () => {
      readyRef.current = false;
      onRegisterWebview(tab.id, wv, false);
      onTabUpdate(tab.id, {
        loading: false,
        error: "This browser tab stopped unexpectedly. Click Retry or open a new tab.",
      });
    };

    wv.addEventListener("dom-ready", onDomReady);
    wv.addEventListener("did-start-loading", onStart);
    wv.addEventListener("did-stop-loading", onStop);
    wv.addEventListener("did-navigate", onNav);
    wv.addEventListener("did-navigate-in-page", onNav);
    wv.addEventListener("page-title-updated", onTitle);
    wv.addEventListener("did-fail-load", onFailLoad);
    wv.addEventListener("render-process-gone", onGone);

    return () => {
      readyRef.current = false;
      onRegisterWebview(tab.id, null, false);
      wv.removeEventListener("dom-ready", onDomReady);
      wv.removeEventListener("did-start-loading", onStart);
      wv.removeEventListener("did-stop-loading", onStop);
      wv.removeEventListener("did-navigate", onNav);
      wv.removeEventListener("did-navigate-in-page", onNav);
      wv.removeEventListener("page-title-updated", onTitle);
      wv.removeEventListener("did-fail-load", onFailLoad);
      wv.removeEventListener("render-process-gone", onGone);
    };
  }, [tab.id, onRegisterWebview, onTabUpdate, onUrlChangedByWebview, safeLoadUrl, zoomFactor]);

  return (
    <Box
      style={{
        display: isActive ? "flex" : "none",
        flex: "1 1 0%",
        minHeight: 0,
        width: "100%",
        height: "100%",
        flexDirection: "column",
        position: "relative",
      }}
    >
      {tab.error && (
        <Group
          justify="space-between"
          align="center"
          px="sm"
          py={6}
          gap="xs"
          style={{
            flexShrink: 0,
            background: isDark ? "rgba(239,68,68,0.16)" : "rgba(239,68,68,0.08)",
            borderBottom: "1px solid rgba(239,68,68,0.28)",
          }}
        >
          <Text size="xs" c="red" style={{ flex: 1 }}>
            {tab.error}
          </Text>
          <Group gap={4} wrap="nowrap">
            <Button
              size="compact-xs"
              radius="xl"
              variant="default"
              onClick={() => {
                onTabUpdate(tab.id, { error: null });
                if (tab.url) safeLoadUrl(tab.url);
              }}
            >
              Retry
            </Button>
            <Button
              size="compact-xs"
              radius="xl"
              variant="filled"
              onClick={() => {
                onTabUpdate(tab.id, { error: null });
                if (tab.url) onSwitchToReader(tab.url);
              }}
            >
              Reader Mode
            </Button>
          </Group>
        </Group>
      )}
      {React.createElement("webview", {
        ref: wvRef,
        src: initialSrcRef.current,
        partition: "persist:wedoc-browser",
        allowpopups: "true",
        style: {
          width: "100%",
          height: "100%",
          flex: "1 1 0%",
          border: "none",
          background: "#ffffff",
        },
      })}
    </Box>
  );
}

export const WedocAiBrowserPanel = forwardRef<WedocBrowserHandle, WedocAiBrowserPanelProps>(
  function WedocAiBrowserPanel(
    { state, onNavigate, onAskAiAboutPage, onSavedPage, onScreenshotCaptured, onStopAi, onClose },
    ref,
  ) {
    const colorScheme = useComputedColorScheme("light");
    const isDark = colorScheme === "dark";

    const hasElectronWebview = Boolean((window as any)?.wedocDesktop?.hasWebview);
    const webviewMapRef = useRef<Map<string, { wv: any; ready: boolean }>>(new Map());
    const addressInputRef = useRef<HTMLInputElement | null>(null);
    const findInputRef = useRef<HTMLInputElement | null>(null);
    const panelRootRef = useRef<HTMLDivElement | null>(null);

    // Track last external URL synced from parent so user tab switches / new tabs / closes NEVER snap back!
    const lastExternalUrlRef = useRef<string>(state.url || "");

    const workspace = useAtomValue(workspaceAtom);
    const editorBinding = useAtomValue(pageEditorBindingAtom);
    const tabsStorageKey = `wedoc.edgeTabs.${workspace?.id || "default"}`;

    // Multi-tab state — restore saved tab session per workspace when available
    const initialSession = useMemo(() => {
      try {
        const raw = localStorage.getItem(tabsStorageKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed?.tabs) && parsed.tabs.length > 0) {
            const restored: BrowserTab[] = parsed.tabs
              .slice(0, 12)
              .map((t: any) => ({
                id: String(t.id || `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
                url: String(t.url || ""),
                title: String(t.title || (t.url ? getDomainLabel(t.url) : "New Tab")),
                loading: false,
                canGoBack: false,
                canGoForward: false,
                error: null,
              }));
            const validActive = restored.some((t) => t.id === parsed.activeTabId)
              ? String(parsed.activeTabId)
              : restored[0].id;
            return { tabs: restored, activeTabId: validActive };
          }
        }
      } catch {}
      const fallback = createTab(
        state.url && state.url !== "about:blank" ? state.url : "",
        state.url && state.url !== "about:blank"
          ? state.title && state.title !== "WeDoc Research Activity"
            ? state.title
            : getDomainLabel(state.url)
          : "New Tab",
      );
      return { tabs: [fallback], activeTabId: fallback.id };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const [tabs, setTabs] = useState<BrowserTab[]>(() => initialSession.tabs);
    const [activeTabId, setActiveTabId] = useState<string>(() => initialSession.activeTabId);
    const activeTabIdRef = useRef<string>(initialSession.activeTabId);
    activeTabIdRef.current = activeTabId;

    // Persist multi-tab session per workspace
    useEffect(() => {
      try {
        const payload = {
          activeTabId,
          tabs: tabs.slice(0, 12).map((t) => ({
            id: t.id,
            url: t.url || "",
            title: t.title || "New Tab",
          })),
        };
        localStorage.setItem(tabsStorageKey, JSON.stringify(payload));
      } catch {}
    }, [tabs, activeTabId, tabsStorageKey]);

    const activeTab = useMemo(() => {
      return tabs.find((t) => t.id === activeTabId) || tabs[0];
    }, [tabs, activeTabId]);

    const currentUrl = activeTab?.url || "";
    const currentTitle = activeTab?.title || "New Tab";
    const loading = Boolean(activeTab?.loading);
    const canGoBack = Boolean(activeTab?.canGoBack);
    const canGoForward = Boolean(activeTab?.canGoForward);

    const [addressInput, setAddressInput] = useState(currentUrl);
    const [homeSearchInput, setHomeSearchInput] = useState("");
    const [readerLoading, setReaderLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [savedOk, setSavedOk] = useState(false);
    const [capturingShot, setCapturingShot] = useState(false);
    const [shotSavedFlash, setShotSavedFlash] = useState(false);
    const [readerMode, setReaderMode] = useState(!hasElectronWebview);
    const [showElementTags, setShowElementTags] = useState(false);
    const [lastAiAction, setLastAiAction] = useState("");
    const [interactionNotice, setInteractionNotice] = useState<string | null>(null);
    const [readerData, setReaderData] = useState<BrowsedPageResult | null>(null);
    const [searchResults, setSearchResults] = useState<WebSearchResultItem[]>([]);
    const [zoomFactor, setZoomFactor] = useState(1);
    const [findOpen, setFindOpen] = useState(false);
    const [findQuery, setFindQuery] = useState("");

    const showingLiveFrame = Boolean(state.aiActive && state.liveFrame);
    const hasActiveUrl = Boolean(currentUrl && currentUrl !== "about:blank");

    const getActiveWebviewEntry = useCallback(() => {
      return webviewMapRef.current.get(activeTabIdRef.current) || null;
    }, []);

    const handleRegisterWebview = useCallback((tabId: string, wv: any | null, ready: boolean) => {
      if (!wv) {
        webviewMapRef.current.delete(tabId);
      } else {
        webviewMapRef.current.set(tabId, { wv, ready });
      }
    }, []);

    const updateTabById = useCallback((tabId: string, patch: Partial<BrowserTab>) => {
      setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, ...patch } : t)));
    }, []);

    const syncParentUrl = useCallback(
      (url: string, title?: string) => {
        lastExternalUrlRef.current = url;
        onNavigate(url, title);
      },
      [onNavigate],
    );

    const handleUrlChangedByWebview = useCallback(
      (tabId: string, url: string) => {
        if (tabId === activeTabIdRef.current) {
          setAddressInput(url);
          setInteractionNotice(null);
          syncParentUrl(url);
        }
      },
      [syncParentUrl],
    );

    const loadInReader = useCallback(
      async (url: string, targetTabId?: string) => {
        const tid = targetTabId || activeTabIdRef.current;
        setReaderLoading(true);
        setSearchResults([]);
        try {
          const res = await browserFetch(url);
          setReaderData(res);
          if (res.title) updateTabById(tid, { title: res.title });
        } catch (err: any) {
          setReaderData({
            ok: false,
            url,
            finalUrl: url,
            title: url,
            description: "",
            content: "",
            excerpt: "",
            links: [],
            fetchedAt: new Date().toISOString(),
            error: err?.message || "Could not load page.",
          });
        } finally {
          setReaderLoading(false);
        }
      },
      [updateTabById],
    );

    const openUrlInTab = useCallback(
      (rawUrl: string, title?: string, openNewTab = false) => {
        const clean = String(rawUrl || "").trim();
        if (!clean) return;
        setInteractionNotice(null);
        setSearchResults([]);
        setAddressInput(clean);

        if (openNewTab) {
          const next = createTab(clean, title || getDomainLabel(clean));
          setTabs((prev) => [...prev.slice(-11), next]);
          setActiveTabId(next.id);
          activeTabIdRef.current = next.id;
          syncParentUrl(clean, next.title);
          if (readerMode || !hasElectronWebview) {
            loadInReader(clean, next.id);
          }
        } else {
          const tid = activeTabIdRef.current;
          updateTabById(tid, {
            url: clean,
            title: title || getDomainLabel(clean),
            error: null,
          });
          syncParentUrl(clean, title || getDomainLabel(clean));
          if (readerMode || !hasElectronWebview) {
            loadInReader(clean, tid);
          }
        }
      },
      [updateTabById, syncParentUrl, readerMode, hasElectronWebview, loadInReader],
    );

    const handleNewTab = useCallback(() => {
      const next = createTab("", "New Tab");
      setTabs((prev) => [...prev.slice(-11), next]);
      setActiveTabId(next.id);
      activeTabIdRef.current = next.id;
      setAddressInput("");
      setHomeSearchInput("");
      setInteractionNotice(null);
      setSearchResults([]);
      setReaderData(null);
      syncParentUrl("", "New Tab");
      setTimeout(() => addressInputRef.current?.focus(), 60);
    }, [syncParentUrl]);

    const handleCloseTab = useCallback(
      (tabId: string, e?: React.MouseEvent) => {
        e?.stopPropagation();
        webviewMapRef.current.delete(tabId);
        setTabs((prev) => {
          const idx = prev.findIndex((t) => t.id === tabId);
          const remaining = prev.filter((t) => t.id !== tabId);
          if (remaining.length === 0) {
            const fresh = createTab("", "New Tab");
            setActiveTabId(fresh.id);
            activeTabIdRef.current = fresh.id;
            setAddressInput("");
            setHomeSearchInput("");
            setInteractionNotice(null);
            setSearchResults([]);
            setReaderData(null);
            syncParentUrl("", "New Tab");
            return [fresh];
          }
          if (tabId === activeTabIdRef.current) {
            const nextIdx = Math.min(Math.max(0, idx), remaining.length - 1);
            const nextActive = remaining[nextIdx];
            setActiveTabId(nextActive.id);
            activeTabIdRef.current = nextActive.id;
            setAddressInput(nextActive.url || "");
            setInteractionNotice(null);
            syncParentUrl(nextActive.url || "", nextActive.title);
          }
          return remaining;
        });
      },
      [syncParentUrl],
    );

    const handleSwitchTab = useCallback(
      (tab: BrowserTab) => {
        setActiveTabId(tab.id);
        activeTabIdRef.current = tab.id;
        setAddressInput(tab.url || "");
        setInteractionNotice(null);
        setSearchResults([]);
        syncParentUrl(tab.url || "", tab.title);
        if ((readerMode || !hasElectronWebview) && tab.url) {
          loadInReader(tab.url, tab.id);
        }
      },
      [syncParentUrl, readerMode, hasElectronWebview, loadInReader],
    );

    // Sync ONLY genuinely new external URLs from parent (e.g. clicking a link in AI Chat).
    // Never reacts to internal tab switches, new tabs, closes, or Home clicks!
    useEffect(() => {
      const incoming = String(state.url || "").trim();
      if (!incoming || incoming === "about:blank") return;
      if (incoming === lastExternalUrlRef.current) return;
      lastExternalUrlRef.current = incoming;

      setTabs((prev) => {
        const existing = prev.find((t) => t.url === incoming);
        if (existing) {
          setActiveTabId(existing.id);
          activeTabIdRef.current = existing.id;
          setAddressInput(existing.url);
          return prev;
        }
        const cur = prev.find((t) => t.id === activeTabIdRef.current) || prev[0];
        const nextTitle =
          state.title && state.title !== "WeDoc Research Activity"
            ? state.title
            : getDomainLabel(incoming);
        // Reuse current tab if it's an empty New Tab; otherwise open in a new tab so topics stay separate!
        if (cur && !cur.url) {
          setAddressInput(incoming);
          return prev.map((t) =>
            t.id === cur.id ? { ...t, url: incoming, title: nextTitle, error: null } : t,
          );
        }
        const created = createTab(incoming, nextTitle);
        setActiveTabId(created.id);
        activeTabIdRef.current = created.id;
        setAddressInput(incoming);
        return [...prev.slice(-11), created];
      });
    }, [state.url, state.title]);

    const waitForActiveWebviewReady = useCallback(async (timeoutMs = 8000): Promise<any> => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const entry = webviewMapRef.current.get(activeTabIdRef.current);
        if (entry?.wv && entry.ready) return entry.wv;
        if (entry?.wv && typeof entry.wv.executeJavaScript === "function") {
          try {
            const url = entry.wv.getURL?.();
            if (url) {
              webviewMapRef.current.set(activeTabIdRef.current, { wv: entry.wv, ready: true });
              return entry.wv;
            }
          } catch {}
        }
        await sleep(100);
      }
      return webviewMapRef.current.get(activeTabIdRef.current)?.wv || null;
    }, []);

    const waitForStopLoading = useCallback((wv: any, maxMs = 9500): Promise<void> => {
      return new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          wv.removeEventListener?.("did-stop-loading", onStop);
          wv.removeEventListener?.("did-fail-load", onFail);
          resolve();
        };
        const onStop = () => finish();
        const onFail = () => finish();
        const timer = setTimeout(finish, maxMs);
        wv.addEventListener?.("did-stop-loading", onStop);
        wv.addEventListener?.("did-fail-load", onFail);
      });
    }, []);

    // Keyboard shortcuts when browser panel is focused
    useEffect(() => {
      const el = panelRootRef.current;
      if (!el) return;
      const onKey = (e: KeyboardEvent) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
          e.preventDefault();
          e.stopPropagation();
          setFindOpen(true);
          setTimeout(() => findInputRef.current?.focus(), 40);
        } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "l") {
          e.preventDefault();
          e.stopPropagation();
          addressInputRef.current?.focus();
          addressInputRef.current?.select();
        } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "t") {
          e.preventDefault();
          e.stopPropagation();
          handleNewTab();
        } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "w") {
          e.preventDefault();
          e.stopPropagation();
          handleCloseTab(activeTabIdRef.current);
        }
      };
      el.addEventListener("keydown", onKey);
      return () => el.removeEventListener("keydown", onKey);
    }, [handleNewTab, handleCloseTab]);

    // Expose live browser-use human action & screenshot executor to AI Drawer & MCP bridge
    useImperativeHandle(
      ref,
      () => ({
        openUrlInTab,
        clearOverlays: () => {
          const entry = getActiveWebviewEntry();
          if (hasElectronWebview && !readerMode && entry?.ready && entry.wv?.executeJavaScript) {
            Promise.resolve(entry.wv.executeJavaScript(clearOverlaysScript())).catch(() => {});
          }
        },
        executeCommand: async (cmd: BrowserBridgeCommand) => {
          if (hasElectronWebview && readerMode) {
            setReaderMode(false);
            await sleep(250);
          }

          if (!hasElectronWebview) {
            if ((cmd.action === "navigate" || cmd.action === "extract") && cmd.args?.url) {
              const res = await browserFetch(String(cmd.args.url));
              setReaderData(res);
              if (res.title) updateTabById(activeTabIdRef.current, { title: res.title });
              if (res.finalUrl) setAddressInput(res.finalUrl);
              return {
                ok: res.ok,
                data: {
                  url: res.finalUrl,
                  title: res.title,
                  visibleText: res.content,
                  content: res.content,
                  links: res.links,
                  summary: `Read "${res.title || res.url}"`,
                },
                error: res.error,
              };
            }
            return {
              ok: false,
              error: "Interactive browser actions require WeDoc Desktop app.",
            };
          }

          // If target URL is provided on navigate/screenshot and active tab is blank, mount its webview first
          if ((cmd.action === "navigate" || cmd.action === "screenshot") && cmd.args?.url) {
            const targetUrl = String(cmd.args.url).trim();
            const curTab = tabs.find((t) => t.id === activeTabIdRef.current);
            if (targetUrl && (!curTab?.url || curTab.url === "about:blank")) {
              openUrlInTab(targetUrl, undefined, false);
              await sleep(350);
            }
          }

          const wv = await waitForActiveWebviewReady(8500);
          if (!wv || typeof wv.executeJavaScript !== "function") {
            return { ok: false, error: "Embedded Chromium browser is still initializing." };
          }

          const overlaysOn = cmd.action !== "screenshot";

          try {
            if (cmd.action === "screenshot") {
              const requestedUrl = String(cmd.args?.url || "").trim();
              let activeWvUrl = "";
              try {
                activeWvUrl = wv.getURL?.() || "";
              } catch {}

              if (requestedUrl && activeWvUrl !== requestedUrl) {
                setLastAiAction(`Opening ${requestedUrl} for screenshot...`);
                const waitLoad = waitForStopLoading(wv, 10000);
                try {
                  await wv.loadURL(requestedUrl);
                } catch {}
                await waitLoad;
                await sleep(750);
              }

              try {
                await wv.executeJavaScript(clearOverlaysScript());
              } catch {}
              await sleep(120);

              const snapMeta = await wv
                .executeJavaScript(buildDomSnapshotScript(false))
                .catch(() => null);
              if (snapMeta?.hasChallengeNotice) {
                setInteractionNotice(
                  "This page shows a sign-in or human verification check. Complete it directly in the browser below, then click Capture Screenshot.",
                );
              }

              if (typeof wv.capturePage !== "function") {
                return { ok: false, error: "Live tab screenshot capture is unavailable." };
              }
              const nativeImg = await wv.capturePage();
              const dataUrl = nativeImg?.toDataURL?.();
              if (!dataUrl || dataUrl.length < 100) {
                return { ok: false, error: "Captured live screenshot was empty." };
              }
              const finalUrl = snapMeta?.url || wv.getURL?.() || requestedUrl;
              const finalTitle = snapMeta?.title || currentTitle || finalUrl;
              setLastAiAction(`Captured live screenshot of ${finalTitle}`);
              return {
                ok: true,
                data: {
                  imageDataUrl: dataUrl,
                  url: finalUrl,
                  title: finalTitle,
                  hasChallengeNotice: Boolean(snapMeta?.hasChallengeNotice),
                  summary: `Captured live screenshot of "${finalTitle}"`,
                },
              };
            }

            if (cmd.action === "navigate") {
              const targetUrl = String(cmd.args?.url || "").trim();
              if (!targetUrl) return { ok: false, error: "URL is required." };
              setAddressInput(targetUrl);
              setLastAiAction(`Opening ${targetUrl}`);
              const waitLoad = waitForStopLoading(wv, 10000);
              let currentWvUrl = "";
              try {
                currentWvUrl = wv.getURL?.() || "";
              } catch {}
              if (currentWvUrl !== targetUrl) {
                try {
                  await wv.loadURL(targetUrl);
                } catch {}
                await waitLoad;
              }
              await sleep(650);
              const snap = await wv.executeJavaScript(buildDomSnapshotScript(overlaysOn));
              if (snap?.hasChallengeNotice) {
                setInteractionNotice(
                  "This website asks for human verification or sign-in. Complete it directly in the browser below, then click Ask AI or Capture Screenshot.",
                );
              }
              if (snap?.url) {
                setAddressInput(snap.url);
                updateTabById(activeTabIdRef.current, {
                  url: snap.url,
                  title: snap.title || getDomainLabel(snap.url),
                });
                syncParentUrl(snap.url, snap.title);
              }
              setLastAiAction(`Viewing: ${snap?.title || targetUrl}`);
              return {
                ok: true,
                data: { ...snap, summary: `Opened "${snap?.title || targetUrl}"` },
              };
            }

            if (cmd.action === "click") {
              const idx = Number(cmd.args?.index);
              setLastAiAction(`Clicking element [${idx}]...`);
              const beforeUrl = wv.getURL?.() || "";
              const clickRes = await wv.executeJavaScript(clickElementScript(idx));
              if (!clickRes?.ok) {
                return { ok: false, error: clickRes?.error || `Could not click [${idx}]` };
              }
              await sleep(450);
              if (wv.isLoading?.()) {
                await waitForStopLoading(wv, 8000);
                await sleep(450);
              } else if ((wv.getURL?.() || "") !== beforeUrl) {
                await sleep(450);
              }
              const snap = await wv.executeJavaScript(buildDomSnapshotScript(overlaysOn));
              if (snap?.hasChallengeNotice) {
                setInteractionNotice(
                  "Verification or sign-in required on this page. Complete it directly in the browser below to continue.",
                );
              }
              if (snap?.url) {
                setAddressInput(snap.url);
                updateTabById(activeTabIdRef.current, {
                  url: snap.url,
                  title: snap.title || getDomainLabel(snap.url),
                });
                syncParentUrl(snap.url, snap.title);
              }
              const label = clickRes.label || `#${idx}`;
              setLastAiAction(`Clicked [${idx}] "${label}"`);
              return {
                ok: true,
                data: {
                  ...snap,
                  actionDetails: clickRes,
                  summary: `Clicked [${idx}] "${label}"`,
                },
              };
            }

            if (cmd.action === "type") {
              const idx = Number(cmd.args?.index);
              const text = String(cmd.args?.text || "");
              const pressEnter = Boolean(cmd.args?.pressEnter);
              setLastAiAction(`Typing "${text.slice(0, 30)}" into [${idx}]...`);
              const typeRes = await wv.executeJavaScript(typeElementScript(idx, text, pressEnter));
              if (!typeRes?.ok) {
                return { ok: false, error: typeRes?.error || `Could not type into [${idx}]` };
              }
              await sleep(pressEnter ? 600 : 250);
              if (wv.isLoading?.()) {
                await waitForStopLoading(wv, 8000);
                await sleep(500);
              }
              const snap = await wv.executeJavaScript(buildDomSnapshotScript(overlaysOn));
              if (snap?.url) {
                setAddressInput(snap.url);
                updateTabById(activeTabIdRef.current, {
                  url: snap.url,
                  title: snap.title || getDomainLabel(snap.url),
                });
                syncParentUrl(snap.url, snap.title);
              }
              setLastAiAction(
                `Typed "${text.slice(0, 28)}" into [${idx}]${pressEnter ? " + Enter" : ""}`,
              );
              return {
                ok: true,
                data: {
                  ...snap,
                  actionDetails: typeRes,
                  summary: `Typed "${text.slice(0, 28)}" into [${idx}]${pressEnter ? " + Enter" : ""}`,
                },
              };
            }

            if (cmd.action === "scroll") {
              const dir = cmd.args?.direction === "up" ? "up" : "down";
              const pages = Number(cmd.args?.pages) || 0.85;
              setLastAiAction(`Scrolling ${dir}...`);
              const scr = await wv.executeJavaScript(scrollPageScript(dir, pages));
              const snap = await wv.executeJavaScript(buildDomSnapshotScript(overlaysOn));
              setLastAiAction(`Scrolled ${dir} (${snap?.scrollPercent ?? 0}%)`);
              return {
                ok: true,
                data: {
                  ...snap,
                  actionDetails: scr,
                  summary: `Scrolled ${dir} (${snap?.scrollPercent ?? 0}%)`,
                },
              };
            }

            if (cmd.action === "press_key") {
              const key = String(cmd.args?.key || "Enter");
              setLastAiAction(`Pressing ${key}...`);
              await wv.executeJavaScript(pressKeyScript(key));
              await sleep(450);
              if (wv.isLoading?.()) {
                await waitForStopLoading(wv, 8000);
                await sleep(400);
              }
              const snap = await wv.executeJavaScript(buildDomSnapshotScript(overlaysOn));
              setLastAiAction(`Pressed ${key}`);
              return {
                ok: true,
                data: { ...snap, summary: `Pressed ${key}` },
              };
            }

            if (cmd.action === "back") {
              setLastAiAction("Going back...");
              if (wv.canGoBack?.()) {
                const waitLoad = waitForStopLoading(wv, 7000);
                wv.goBack();
                await waitLoad;
                await sleep(400);
              }
              const snap = await wv.executeJavaScript(buildDomSnapshotScript(overlaysOn));
              if (snap?.url) {
                setAddressInput(snap.url);
                updateTabById(activeTabIdRef.current, {
                  url: snap.url,
                  title: snap.title || getDomainLabel(snap.url),
                });
                syncParentUrl(snap.url, snap.title);
              }
              setLastAiAction(`Back to ${snap?.title || "previous page"}`);
              return {
                ok: true,
                data: { ...snap, summary: `Went back to "${snap?.title || "previous page"}"` },
              };
            }

            if (cmd.action === "forward") {
              if (wv.canGoForward?.()) {
                const waitLoad = waitForStopLoading(wv, 7000);
                wv.goForward();
                await waitLoad;
                await sleep(400);
              }
              const snap = await wv.executeJavaScript(buildDomSnapshotScript(overlaysOn));
              return {
                ok: true,
                data: { ...snap, summary: `Went forward to "${snap?.title || "next page"}"` },
              };
            }

            if (cmd.action === "inspect") {
              setLastAiAction("Inspecting page elements...");
              const snap = await wv.executeJavaScript(buildDomSnapshotScript(overlaysOn));
              if (snap?.hasChallengeNotice) {
                setInteractionNotice(
                  "This page requires human sign-in or verification. Complete it directly in the browser below.",
                );
              }
              setLastAiAction(`Indexed ${snap?.elements?.length || 0} elements`);
              return {
                ok: true,
                data: {
                  ...snap,
                  summary: `Inspected "${snap?.title}" (${snap?.elements?.length || 0} elements)`,
                },
              };
            }

            if (cmd.action === "extract") {
              setLastAiAction("Extracting live page content...");
              const extracted = await wv.executeJavaScript(extractPageScript());
              setLastAiAction(
                `Extracted ${(extracted?.content?.length || 0).toLocaleString()} chars`,
              );
              return {
                ok: true,
                data: {
                  ...extracted,
                  summary: `Extracted "${extracted?.title || "page"}"`,
                },
              };
            }

            return { ok: false, error: `Unsupported browser action: ${cmd.action}` };
          } catch (err: any) {
            return {
              ok: false,
              error: err?.message || `Browser action "${cmd.action}" failed.`,
            };
          }
        },
      }),
      [
        hasElectronWebview,
        readerMode,
        tabs,
        currentTitle,
        openUrlInTab,
        updateTabById,
        syncParentUrl,
        getActiveWebviewEntry,
        waitForActiveWebviewReady,
        waitForStopLoading,
      ],
    );

    const navigateFromInput = async (rawValue: string) => {
      const parsed = normalizeUserInputToUrlOrQuery(rawValue);
      if (!parsed.value) return;

      if (parsed.kind === "url") {
        openUrlInTab(parsed.value, getDomainLabel(parsed.value), false);
      } else {
        if (hasElectronWebview && !readerMode) {
          const searchUrl = `https://duckduckgo.com/?q=${encodeURIComponent(parsed.value)}`;
          openUrlInTab(searchUrl, `${parsed.value} — Search`, false);
        } else {
          setReaderLoading(true);
          setReaderData(null);
          const res = await browserSearch(parsed.value, 8);
          setSearchResults(res.results || []);
          updateTabById(activeTabIdRef.current, { title: `Search: ${parsed.value}` });
          setReaderLoading(false);
        }
      }
    };

    const handleGo = async (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      if (!addressInput.trim()) return;
      await navigateFromInput(addressInput);
    };

    const handleHomeSearch = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!homeSearchInput.trim()) return;
      await navigateFromInput(homeSearchInput);
      setHomeSearchInput("");
    };

    const handleOpenExternal = () => {
      const target = currentUrl || addressInput;
      if (!target) return;
      if ((window as any)?.wedocDesktop?.openExternal) {
        (window as any).wedocDesktop.openExternal(target);
      } else {
        window.open(target, "_blank", "noopener,noreferrer");
      }
    };

    const extractLiveContent = async () => {
      const target = currentUrl || addressInput;
      const entry = getActiveWebviewEntry();
      if (hasElectronWebview && !readerMode && entry?.ready && entry.wv?.executeJavaScript) {
        try {
          const live = await entry.wv.executeJavaScript(extractPageScript());
          if (live?.ok && live.content) {
            return {
              url: live.url || target,
              title: live.title || currentTitle || target,
              content: live.content,
            };
          }
        } catch {}
      }
      const fetched =
        readerData && readerData.ok && readerData.url === target
          ? readerData
          : await browserFetch(target);
      return {
        url: fetched.finalUrl || target,
        title: fetched.title || currentTitle || target,
        content: fetched.content || fetched.excerpt || "",
      };
    };

    const handleSaveToWedoc = async () => {
      const target = currentUrl || addressInput;
      if (!target || saving) return;
      setSaving(true);
      setSavedOk(false);
      try {
        const live = await extractLiveContent();
        const res = await saveBrowserPageToWedoc({
          url: live.url,
          title: live.title,
          content: live.content,
        });
        if (res.ok && res.page?.navigateTo) {
          setSavedOk(true);
          onSavedPage(res.page.navigateTo);
          setTimeout(() => setSavedOk(false), 2400);
        }
      } finally {
        setSaving(false);
      }
    };

    // Listen for right-click Clip-to-Page / Ask-AI / Open-in-New-Tab events from Electron <webview>
    useEffect(() => {
      const onBrowserClip = async (ev: Event) => {
        const detail = (ev as CustomEvent)?.detail || {};
        const action = String(detail.action || "");
        if (!action) return;

        if (action === "open-new-tab" && detail.url) {
          openUrlInTab(String(detail.url), String(detail.title || ""), true);
          return;
        }

        if (action === "clip-page") {
          await handleSaveToWedoc();
          return;
        }

        if (action === "ask-selection" && detail.text) {
          onAskAiAboutPage({
            url: String(detail.url || currentUrl),
            title: String(detail.title || currentTitle),
            content: `Selected excerpt from page:\n\n${String(detail.text)}`,
          });
          return;
        }

        if (action === "ask-image" && detail.imageUrl) {
          onAskAiAboutPage({
            url: String(detail.url || currentUrl),
            title: String(detail.title || currentTitle),
            content: `Please analyze this image from the page: ${String(detail.imageUrl)}`,
          });
          return;
        }

        if (action === "clip-selection" && detail.text) {
          const text = String(detail.text).trim();
          const sourceUrl = String(detail.url || currentUrl || "");
          const sourceTitle = String(detail.title || currentTitle || sourceUrl);
          const activeEd = editorBinding?.editor;
          if (activeEd && editorBinding?.editable) {
            const safeHtml = `<blockquote><p>${text
              .replace(/&/g, "&amp;")
              .replace(/</g, "&lt;")
              .replace(/>/g, "&gt;")
              .replace(/\n+/g, "<br/>")}</p></blockquote><p><em>Source: <a href="${sourceUrl}">${sourceTitle}</a></em></p>`;
            activeEd.chain().focus().insertContent(safeHtml).run();
            setInteractionNotice("Clipped selection into active WeDoc page.");
            setTimeout(() => setInteractionNotice(null), 2600);
          } else {
            const res = await saveBrowserPageToWedoc({
              url: sourceUrl,
              title: `${sourceTitle} — Clip`,
              content: `> ${text.replace(/\n/g, "\n> ")}\n\nSource: [${sourceTitle}](${sourceUrl})`,
            });
            if (res.ok && res.page?.navigateTo) {
              onSavedPage(res.page.navigateTo);
              setInteractionNotice("Created a new WeDoc page with clipped selection.");
              setTimeout(() => setInteractionNotice(null), 2600);
            }
          }
          return;
        }

        if (action === "clip-image" && detail.imageUrl) {
          const imageUrl = String(detail.imageUrl);
          const sourceTitle = String(detail.title || currentTitle || "Clipped Image");
          if (editorBinding?.pageId) {
            setInteractionNotice("Importing clipped image into active WeDoc page...");
            const res = await insertImageToWedocPage({
              pageSlugOrId: editorBinding.pageId,
              imageUrl,
              caption: sourceTitle,
              width: "100%",
            });
            if (res?.ok) {
              setInteractionNotice("Clipped image inserted into active WeDoc page.");
            } else {
              setInteractionNotice(res?.error || "Could not import clipped image.");
            }
            setTimeout(() => setInteractionNotice(null), 2800);
          } else {
            onAskAiAboutPage({
              url: String(detail.url || currentUrl),
              title: sourceTitle,
              content: `Please insert this image into a page: ${imageUrl}`,
            });
          }
        }
      };

      window.addEventListener("wedoc:browser-clip", onBrowserClip as EventListener);
      return () => {
        window.removeEventListener("wedoc:browser-clip", onBrowserClip as EventListener);
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editorBinding, currentUrl, currentTitle, openUrlInTab, onAskAiAboutPage, onSavedPage]);

    const handleCaptureScreenshot = async () => {
      const target = currentUrl || addressInput;
      if ((!target && !state.liveFrame) || capturingShot) return;
      setCapturingShot(true);
      try {
        let imageDataUrl: string | undefined =
          state.aiActive && state.liveFrame ? state.liveFrame : undefined;
        const entry = getActiveWebviewEntry();
        if (!imageDataUrl && hasElectronWebview && !readerMode && entry?.ready && entry.wv?.capturePage) {
          try {
            if (showElementTags) {
              await entry.wv.executeJavaScript(clearOverlaysScript());
            }
            const nativeImg = await entry.wv.capturePage();
            if (nativeImg?.toDataURL) imageDataUrl = nativeImg.toDataURL();
            if (showElementTags) {
              Promise.resolve(entry.wv.executeJavaScript(buildDomSnapshotScript(true))).catch(() => {});
            }
          } catch {}
        }
        const res = await captureWebScreenshot({
          imageDataUrl,
          url: target || undefined,
          caption: currentTitle || target || "web-screenshot",
        });
        if (res?.ok && res.viewUrl) {
          setShotSavedFlash(true);
          setTimeout(() => setShotSavedFlash(false), 2200);
          onScreenshotCaptured?.({
            viewUrl: res.viewUrl,
            sourceUrl: res.sourceUrl || target,
            title: currentTitle || target || "Screenshot",
            localPath: res.localPath,
          });
        }
      } finally {
        setCapturingShot(false);
      }
    };

    const handleAskAboutCurrent = async () => {
      if (!hasActiveUrl) return;
      const live = await extractLiveContent();
      onAskAiAboutPage(live);
    };

    const runFindInPage = (direction: "next" | "prev" = "next") => {
      const q = findQuery.trim();
      const entry = getActiveWebviewEntry();
      if (!entry?.ready || typeof entry.wv?.findInPage !== "function") return;
      if (!q) {
        try {
          entry.wv.stopFindInPage?.("clearSelection");
        } catch {}
        return;
      }
      try {
        entry.wv.findInPage(q, { forward: direction === "next", findNext: true });
      } catch {}
    };

    const closeFindBar = () => {
      setFindOpen(false);
      setFindQuery("");
      try {
        const entry = getActiveWebviewEntry();
        if (entry?.ready) entry.wv?.stopFindInPage?.("clearSelection");
      } catch {}
    };

    const isHttps = /^https:\/\//i.test(addressInput);
    const liveWebviewTabs = useMemo(
      () =>
        hasElectronWebview && !readerMode
          ? tabs.filter((t) => Boolean(t.url && t.url !== "about:blank"))
          : [],
      [hasElectronWebview, readerMode, tabs],
    );

    return (
      <Box
        ref={panelRootRef}
        tabIndex={-1}
        style={{
          display: "flex",
          flexDirection: "column",
          height: "100%",
          width: "100%",
          minHeight: 0,
          minWidth: 0,
          outline: "none",
          background: isDark ? "#111116" : "#ffffff",
        }}
      >
        {/* 1. Native-Style Multi-Tab Strip */}
        <Box className="wedoc-browser-tabstrip" style={{ flexShrink: 0 }}>
          {tabs.map((tab) => {
            const isActive = tab.id === activeTab?.id;
            return (
              <div
                key={tab.id}
                className="wedoc-browser-tab"
                data-active={isActive ? "true" : "false"}
                onClick={() => handleSwitchTab(tab)}
                onMouseDown={(e) => {
                  // Middle-click closes tab like Chrome/Arc
                  if (e.button === 1) {
                    e.preventDefault();
                    handleCloseTab(tab.id);
                  }
                }}
                title={tab.url || tab.title}
              >
                {tab.loading ? (
                  <Loader size={11} />
                ) : (
                  <IconGlobe size={12} style={{ flexShrink: 0, opacity: 0.72 }} />
                )}
                <Text size="xs" truncate style={{ flex: 1, minWidth: 0, fontSize: 11.5 }}>
                  {tab.title || "New Tab"}
                </Text>
                <ActionIcon
                  size={16}
                  radius="xl"
                  variant="subtle"
                  color={isDark ? "gray" : "dark"}
                  onClick={(e) => handleCloseTab(tab.id, e)}
                  aria-label="Close tab"
                  style={{ opacity: isActive ? 0.85 : 0.5 }}
                >
                  <IconX size={10} />
                </ActionIcon>
              </div>
            );
          })}

          <Tooltip label="New Tab (Cmd+T)" withArrow>
            <ActionIcon
              size={24}
              radius="md"
              variant="subtle"
              color={isDark ? "gray" : "dark"}
              onClick={handleNewTab}
              aria-label="New browser tab"
              style={{ flexShrink: 0, marginBottom: 4 }}
            >
              <IconPlus size={13} />
            </ActionIcon>
          </Tooltip>

          <Box style={{ flex: 1 }} />

          {state.aiActive && (
            <Group gap={5} wrap="nowrap" style={{ flexShrink: 0, marginBottom: 4, marginRight: 4 }}>
              <Badge
                size="xs"
                radius="xl"
                variant="light"
                color="violet"
                leftSection={
                  <NeuralThinkingVisualizer
                    active={true}
                    variant="badge"
                    dark={isDark}
                    width={16}
                    height={12}
                  />
                }
              >
                AI Active
              </Badge>
              {onStopAi && (
                <Tooltip label="Pause AI & take manual control" withArrow>
                  <ActionIcon
                    size={22}
                    radius="xl"
                    variant="default"
                    onClick={onStopAi}
                    aria-label="Stop AI browser control"
                  >
                    <IconPlayerStop size={11} />
                  </ActionIcon>
                </Tooltip>
              )}
            </Group>
          )}

          <Tooltip label="Close Edge Browser (Cmd+Shift+B)" withArrow>
            <ActionIcon
              size={24}
              radius="md"
              variant="subtle"
              color={isDark ? "gray" : "dark"}
              onClick={onClose}
              aria-label="Close Browser Panel"
              style={{ flexShrink: 0, marginBottom: 4 }}
            >
              <IconX size={14} />
            </ActionIcon>
          </Tooltip>
        </Box>

        {/* 2. Clean Normal Browser Navigation & Omnibox Bar */}
        <Box
          px={8}
          py={6}
          style={{
            flexShrink: 0,
            background: isDark ? "#17171d" : "#ffffff",
            borderBottom: isDark
              ? "1px solid rgba(255,255,255,0.09)"
              : "1px solid rgba(15,23,42,0.09)",
          }}
        >
          <form onSubmit={handleGo}>
            <Group gap={4} wrap="nowrap" align="center">
              <ActionIcon
                size="sm"
                radius="md"
                variant="subtle"
                color={isDark ? "gray" : "dark"}
                disabled={!hasElectronWebview || readerMode || !canGoBack}
                onClick={() => {
                  try {
                    const entry = getActiveWebviewEntry();
                    if (entry?.ready) entry.wv?.goBack?.();
                  } catch {}
                }}
                aria-label="Back"
              >
                <IconArrowLeft size={14} />
              </ActionIcon>
              <ActionIcon
                size="sm"
                radius="md"
                variant="subtle"
                color={isDark ? "gray" : "dark"}
                disabled={!hasElectronWebview || readerMode || !canGoForward}
                onClick={() => {
                  try {
                    const entry = getActiveWebviewEntry();
                    if (entry?.ready) entry.wv?.goForward?.();
                  } catch {}
                }}
                aria-label="Forward"
              >
                <IconArrowRight size={14} />
              </ActionIcon>
              <ActionIcon
                size="sm"
                radius="md"
                variant="subtle"
                color={isDark ? "gray" : "dark"}
                onClick={() => {
                  const entry = getActiveWebviewEntry();
                  if (loading && hasElectronWebview && !readerMode && entry?.ready) {
                    try {
                      entry.wv?.stop?.();
                    } catch {}
                    updateTabById(activeTabIdRef.current, { loading: false });
                    return;
                  }
                  if (hasElectronWebview && !readerMode) {
                    try {
                      if (entry?.ready) entry.wv?.reload?.();
                    } catch {}
                  } else if (currentUrl) {
                    loadInReader(currentUrl);
                  }
                }}
                aria-label={loading ? "Stop loading" : "Reload"}
              >
                {loading || readerLoading ? <IconX size={13} /> : <IconRefresh size={14} />}
              </ActionIcon>
              <Tooltip label="New Tab / Start Page" withArrow>
                <ActionIcon
                  size="sm"
                  radius="md"
                  variant="subtle"
                  color={isDark ? "gray" : "dark"}
                  onClick={() => {
                    webviewMapRef.current.delete(activeTabIdRef.current);
                    updateTabById(activeTabIdRef.current, {
                      url: "",
                      title: "New Tab",
                      loading: false,
                      canGoBack: false,
                      canGoForward: false,
                      error: null,
                    });
                    setAddressInput("");
                    setHomeSearchInput("");
                    setInteractionNotice(null);
                    setReaderData(null);
                    setSearchResults([]);
                    syncParentUrl("", "New Tab");
                  }}
                  aria-label="Home"
                >
                  <IconHome size={14} />
                </ActionIcon>
              </Tooltip>

              {/* Unified Omnibox */}
              <TextInput
                ref={addressInputRef}
                size="xs"
                radius="xl"
                style={{ flex: 1, minWidth: 0 }}
                leftSection={
                  isHttps ? (
                    <IconLock size={12} style={{ opacity: 0.7 }} />
                  ) : (
                    <IconSearch size={12} style={{ opacity: 0.65 }} />
                  )
                }
                rightSection={
                  addressInput ? (
                    <ActionIcon
                      size="xs"
                      radius="xl"
                      variant="subtle"
                      color="gray"
                      onClick={() => {
                        setAddressInput("");
                        addressInputRef.current?.focus();
                      }}
                      aria-label="Clear URL"
                    >
                      <IconX size={11} />
                    </ActionIcon>
                  ) : null
                }
                placeholder="Search or enter website URL..."
                value={addressInput}
                onChange={(e) => setAddressInput(e.currentTarget.value)}
                onFocus={(e) => e.currentTarget.select()}
                styles={{
                  input: {
                    background: isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.045)",
                    borderColor: isDark ? "rgba(255,255,255,0.1)" : "rgba(15,23,42,0.1)",
                    fontSize: 12,
                  },
                }}
              />

              {/* Key Action Controls */}
              <Tooltip label="Take live screenshot & send to AI / Workspace" withArrow>
                <ActionIcon
                  size="sm"
                  radius="md"
                  variant={shotSavedFlash ? "filled" : "subtle"}
                  color={shotSavedFlash ? "teal" : isDark ? "gray" : "dark"}
                  loading={capturingShot}
                  disabled={!hasActiveUrl && !state.liveFrame}
                  onClick={handleCaptureScreenshot}
                  aria-label="Capture live webpage screenshot"
                >
                  {shotSavedFlash ? <IconCheck size={14} /> : <IconCamera size={14} />}
                </ActionIcon>
              </Tooltip>

              <Tooltip label="Send current live page to AI chat" withArrow>
                <ActionIcon
                  size="sm"
                  radius="md"
                  variant="subtle"
                  color={isDark ? "gray" : "dark"}
                  disabled={!hasActiveUrl}
                  onClick={handleAskAboutCurrent}
                  aria-label="Ask AI about this page"
                >
                  <IconSparkles size={14} />
                </ActionIcon>
              </Tooltip>

              <Tooltip label="Save webpage as WeDoc note" withArrow>
                <ActionIcon
                  size="sm"
                  radius="md"
                  variant={savedOk ? "filled" : "subtle"}
                  color={savedOk ? "teal" : isDark ? "gray" : "dark"}
                  loading={saving}
                  disabled={!hasActiveUrl}
                  onClick={handleSaveToWedoc}
                  aria-label="Save page to WeDoc"
                >
                  {savedOk ? <IconCheck size={14} /> : <IconBookmarkPlus size={14} />}
                </ActionIcon>
              </Tooltip>

              {/* Browser Tools Menu */}
              <Menu position="bottom-end" withinPortal shadow="md" width={220}>
                <Menu.Target>
                  <ActionIcon
                    size="sm"
                    radius="md"
                    variant="subtle"
                    color={isDark ? "gray" : "dark"}
                    aria-label="Browser options"
                  >
                    <IconDotsVertical size={14} />
                  </ActionIcon>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Label>View & Navigation</Menu.Label>
                  {hasElectronWebview && !readerMode && (
                    <Box px={10} py={4}>
                      <Group justify="space-between" align="center">
                        <Text size="xs" c="dimmed">
                          Zoom
                        </Text>
                        <Group gap={4}>
                          <ActionIcon
                            size="xs"
                            variant="default"
                            onClick={() => setZoomFactor((z) => Math.max(0.6, +(z - 0.1).toFixed(2)))}
                            aria-label="Zoom out"
                          >
                            <IconZoomOut size={12} />
                          </ActionIcon>
                          <Button
                            size="compact-xs"
                            variant="subtle"
                            onClick={() => setZoomFactor(1)}
                            px={6}
                          >
                            {Math.round(zoomFactor * 100)}%
                          </Button>
                          <ActionIcon
                            size="xs"
                            variant="default"
                            onClick={() => setZoomFactor((z) => Math.min(1.6, +(z + 0.1).toFixed(2)))}
                            aria-label="Zoom in"
                          >
                            <IconZoomIn size={12} />
                          </ActionIcon>
                        </Group>
                      </Group>
                    </Box>
                  )}
                  {hasElectronWebview && !readerMode && (
                    <Menu.Item
                      leftSection={<IconSearch size={13} />}
                      onClick={() => {
                        setFindOpen(true);
                        setTimeout(() => findInputRef.current?.focus(), 40);
                      }}
                    >
                      Find in Page (Cmd+F)
                    </Menu.Item>
                  )}
                  {hasElectronWebview && !readerMode && (
                    <Menu.Item
                      leftSection={<IconFocus2 size={13} />}
                      onClick={() => setShowElementTags((prev) => !prev)}
                    >
                      {showElementTags ? "Hide AI Element Tags" : "Show AI Element Tags [1..N]"}
                    </Menu.Item>
                  )}
                  {hasElectronWebview && (
                    <Menu.Item
                      leftSection={<IconGlobe size={13} />}
                      onClick={() => {
                        const next = !readerMode;
                        setReaderMode(next);
                        if (next && currentUrl) loadInReader(currentUrl);
                      }}
                    >
                      {readerMode ? "Switch to Live Chromium" : "Switch to Reader Mode"}
                    </Menu.Item>
                  )}
                  <Menu.Divider />
                  <Menu.Item
                    leftSection={<IconExternalLink size={13} />}
                    disabled={!hasActiveUrl}
                    onClick={handleOpenExternal}
                  >
                    Open in System Browser
                  </Menu.Item>
                </Menu.Dropdown>
              </Menu>
            </Group>
          </form>

          {/* Optional Find-in-Page Bar */}
          {findOpen && hasElectronWebview && !readerMode && (
            <Group gap={6} mt={6} wrap="nowrap">
              <TextInput
                ref={findInputRef}
                size="xs"
                radius="md"
                style={{ flex: 1 }}
                placeholder="Find on page..."
                value={findQuery}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  setFindQuery(val);
                  const entry = getActiveWebviewEntry();
                  if (entry?.ready && entry.wv?.findInPage) {
                    if (val.trim()) entry.wv.findInPage(val.trim());
                    else entry.wv.stopFindInPage?.("clearSelection");
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    runFindInPage(e.shiftKey ? "prev" : "next");
                  } else if (e.key === "Escape") {
                    closeFindBar();
                  }
                }}
              />
              <ActionIcon size="sm" variant="default" onClick={() => runFindInPage("prev")} aria-label="Previous match">
                <IconChevronUp size={13} />
              </ActionIcon>
              <ActionIcon size="sm" variant="default" onClick={() => runFindInPage("next")} aria-label="Next match">
                <IconChevronDown size={13} />
              </ActionIcon>
              <ActionIcon size="sm" variant="subtle" onClick={closeFindBar} aria-label="Close find bar">
                <IconX size={13} />
              </ActionIcon>
            </Group>
          )}
        </Box>

        {/* Human-in-the-Loop Interaction / Sign-In Notice Banner */}
        {interactionNotice && (
          <Group
            justify="space-between"
            align="center"
            px="sm"
            py={7}
            gap="xs"
            style={{
              flexShrink: 0,
              background: isDark ? "rgba(245, 158, 11, 0.14)" : "rgba(245, 158, 11, 0.1)",
              borderBottom: "1px solid rgba(245, 158, 11, 0.3)",
            }}
          >
            <Group gap={6} wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
              <IconAlertCircle size={14} style={{ flexShrink: 0, color: "#d97706" }} />
              <Text size="xs" lh={1.35}>
                {interactionNotice}
              </Text>
            </Group>
            <Group gap={4} wrap="nowrap">
              <Button
                size="compact-xs"
                radius="xl"
                variant="default"
                leftSection={<IconCamera size={11} />}
                onClick={handleCaptureScreenshot}
              >
                Snap
              </Button>
              <ActionIcon
                size="xs"
                variant="subtle"
                color="gray"
                onClick={() => setInteractionNotice(null)}
                aria-label="Dismiss notice"
              >
                <IconX size={12} />
              </ActionIcon>
            </Group>
          </Group>
        )}

        {/* 3. Multi-Tab Browser Viewport */}
        <Box
          style={{
            flex: "1 1 0%",
            minHeight: 0,
            position: "relative",
            display: "flex",
            flexDirection: "column",
            background: isDark ? "#0d0d10" : "#ffffff",
            boxShadow: state.aiActive
              ? "inset 0 0 0 2px rgba(139, 92, 246, 0.62)"
              : undefined,
            transition: "box-shadow 0.25s ease",
          }}
        >
          {/* Persistent Live Chromium <webview> per open tab — hidden when inactive or when showing live frame */}
          {liveWebviewTabs.map((tab) => (
            <TabWebviewPane
              key={tab.id}
              tab={tab}
              isActive={!showingLiveFrame && tab.id === activeTab?.id}
              isDark={isDark}
              zoomFactor={zoomFactor}
              showElementTags={showElementTags}
              aiActive={state.aiActive}
              onRegisterWebview={handleRegisterWebview}
              onTabUpdate={updateTabById}
              onUrlChangedByWebview={handleUrlChangedByWebview}
              onSwitchToReader={(url) => {
                setReaderMode(true);
                loadInReader(url, tab.id);
              }}
            />
          ))}

          {/* A. Live Stream Viewport while browser-use deep research is driving Chromium */}
          {showingLiveFrame && (
            <Box
              style={{
                flex: "1 1 0%",
                minHeight: 0,
                display: "flex",
                flexDirection: "column",
                background: isDark ? "#08080a" : "#f4f4f6",
              }}
            >
              <Group
                justify="space-between"
                align="center"
                px="sm"
                py={6}
                gap="xs"
                style={{
                  flexShrink: 0,
                  background: isDark ? "rgba(139,92,246,0.14)" : "rgba(139,92,246,0.08)",
                  borderBottom: "1px solid rgba(139,92,246,0.22)",
                }}
              >
                <Text size="xs" fw={600} truncate style={{ flex: 1 }}>
                  Live Research Stream: {state.title || state.url || "Browsing..."}
                </Text>
                <Group gap={4} wrap="nowrap">
                  {state.url && /^https?:\/\//i.test(state.url) && (
                    <Button
                      size="compact-xs"
                      radius="xl"
                      variant="default"
                      onClick={() => {
                        onStopAi?.();
                        openUrlInTab(state.url, state.title, true);
                      }}
                    >
                      Open in New Tab
                    </Button>
                  )}
                  <Button
                    size="compact-xs"
                    radius="xl"
                    variant="filled"
                    leftSection={<IconCamera size={11} />}
                    loading={capturingShot}
                    onClick={handleCaptureScreenshot}
                  >
                    Capture
                  </Button>
                </Group>
              </Group>
              <Box
                style={{
                  flex: "1 1 0%",
                  minHeight: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  overflow: "hidden",
                  padding: 8,
                }}
              >
                <img
                  src={state.liveFrame || ""}
                  alt={state.title || "WeDoc Deep Research live browser view"}
                  style={{
                    width: "100%",
                    height: "100%",
                    objectFit: "contain",
                    borderRadius: 10,
                    boxShadow: "0 12px 32px rgba(0, 0, 0, 0.22)",
                  }}
                />
              </Box>
            </Box>
          )}

          {/* B. Clean Normal Browser New Tab / Start Page */}
          {!showingLiveFrame && !hasActiveUrl && (
            <div
              className="wedoc-glass-scroll"
              style={{
                padding: "28px 20px",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 18,
              }}
            >
              <Stack gap={6} align="center" style={{ width: "100%", maxWidth: 440, textAlign: "center" }}>
                <Group gap={8} justify="center">
                  <IconGlobe size={22} />
                  <Text size="lg" fw={700}>
                    WeDoc Browser
                  </Text>
                </Group>
                <Text size="xs" c="dimmed" lh={1.5}>
                  Open multiple tabs for different topics alongside your notes and AI chat. Search below, take live screenshots, or save any page to WeDoc.
                </Text>

                <form onSubmit={handleHomeSearch} style={{ width: "100%", marginTop: 8 }}>
                  <TextInput
                    size="sm"
                    radius="xl"
                    leftSection={<IconSearch size={14} />}
                    placeholder="Search any topic or type a website URL..."
                    value={homeSearchInput}
                    onChange={(e) => setHomeSearchInput(e.currentTarget.value)}
                  />
                </form>
              </Stack>

              {/* Quick Bookmarks Grid */}
              <Box style={{ width: "100%", maxWidth: 460 }}>
                <Text size="xs" fw={700} tt="uppercase" c="dimmed" mb={8}>
                  Quick Links
                </Text>
                <Box
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(132px, 1fr))",
                    gap: 8,
                  }}
                >
                  {QUICK_BOOKMARKS.map((bm) => (
                    <Box
                      key={bm.url}
                      className="wedoc-glass-card"
                      p="xs"
                      style={{ cursor: "pointer" }}
                      onClick={() => openUrlInTab(bm.url, bm.label, false)}
                    >
                      <Text size="xs" fw={700} truncate>
                        {bm.label}
                      </Text>
                      <Text size="xs" c="dimmed" truncate style={{ fontSize: 11 }}>
                        {bm.desc}
                      </Text>
                    </Box>
                  ))}
                </Box>
              </Box>

              {/* Recently Visited Trail */}
              {Array.isArray(state.visited) && state.visited.length > 0 && (
                <Box style={{ width: "100%", maxWidth: 460 }}>
                  <Text size="xs" fw={700} tt="uppercase" c="dimmed" mb={8}>
                    Recent Sites
                  </Text>
                  <Group gap={6} wrap="wrap">
                    {state.visited.slice(-8).map((item, idx) => (
                      <Button
                        key={item?.url || idx}
                        size="compact-xs"
                        radius="xl"
                        variant="default"
                        leftSection={<IconGlobe size={11} />}
                        onClick={() => openUrlInTab(item.url, item.title, false)}
                        style={{ maxWidth: 210 }}
                      >
                        <Text size="xs" truncate>
                          {item.title || getDomainLabel(item.url)}
                        </Text>
                      </Button>
                    ))}
                  </Group>
                </Box>
              )}

              {/* Live AI Research Activity Feed */}
              {(state.aiActive || (state.activityLog && state.activityLog.length > 0)) && (
                <Box style={{ width: "100%", maxWidth: 460 }}>
                  <Group justify="space-between" align="center" mb={6}>
                    <Group gap={6}>
                      <NeuralThinkingVisualizer
                        active={state.aiActive}
                        variant="badge"
                        dark={isDark}
                        width={22}
                        height={15}
                      />
                      <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                        {state.aiActive
                          ? state.aiActivityLabel || "AI Agent Activity"
                          : "Recent AI Research Activity"}
                      </Text>
                    </Group>
                  </Group>
                  <Stack gap={5}>
                    {(state.activityLog || []).slice(-8).map((entry, idx) => (
                      <Box key={idx} className="wedoc-action-pill">
                        <Text size="xs" lh={1.4} style={{ wordBreak: "break-word" }}>
                          {entry}
                        </Text>
                      </Box>
                    ))}
                  </Stack>
                </Box>
              )}
            </div>
          )}

          {/* C. Reader / Non-Electron Web Fallback Mode */}
          {!showingLiveFrame && hasActiveUrl && (!hasElectronWebview || readerMode) && (
            <div className="wedoc-glass-scroll" style={{ padding: 16 }}>
              {readerLoading && (
                <Group gap="xs" py="md" justify="center">
                  <NeuralThinkingVisualizer
                    active={true}
                    variant="thinking"
                    dark={isDark}
                    width={90}
                    height={36}
                  />
                  <Text size="xs" c="dimmed">
                    Loading page...
                  </Text>
                </Group>
              )}

              {!readerLoading && searchResults.length > 0 && (
                <Stack gap="xs">
                  <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                    Search Results
                  </Text>
                  {searchResults.map((r) => (
                    <Box
                      key={r.url}
                      className="wedoc-glass-card"
                      p="sm"
                      style={{ cursor: "pointer" }}
                      onClick={() => openUrlInTab(r.url, r.title, false)}
                    >
                      <Text size="sm" fw={600}>
                        {r.title}
                      </Text>
                      <Text size="xs" c="dimmed" truncate>
                        {r.url}
                      </Text>
                      {r.snippet && (
                        <Text size="xs" mt={4} style={{ lineHeight: 1.45 }}>
                          {r.snippet}
                        </Text>
                      )}
                    </Box>
                  ))}
                </Stack>
              )}

              {!readerLoading && readerData && (
                <Stack gap="xs">
                  {!readerData.ok ? (
                    <Box className="wedoc-glass-card" p="sm">
                      <Text size="sm" c="red" fw={600}>
                        Could not load webpage
                      </Text>
                      <Text size="xs" c="dimmed" mt={4}>
                        {readerData.error}
                      </Text>
                    </Box>
                  ) : (
                    <>
                      <Text size="md" fw={700} lh={1.3}>
                        {readerData.title}
                      </Text>
                      <Text size="xs" c="dimmed" truncate>
                        {readerData.finalUrl}
                      </Text>
                      <Text
                        size="sm"
                        style={{
                          whiteSpace: "pre-wrap",
                          lineHeight: 1.6,
                          wordBreak: "break-word",
                        }}
                      >
                        {readerData.content}
                      </Text>
                    </>
                  )}
                </Stack>
              )}
            </div>
          )}

          {/* Subtle Floating AI Action Pill only while AI is actively controlling */}
          {state.aiActive && (
            <Box
              style={{
                position: "absolute",
                left: 12,
                right: 12,
                bottom: 10,
                pointerEvents: "none",
                display: "flex",
                justifyContent: "center",
              }}
            >
              <Group
                gap={8}
                px={12}
                py={6}
                wrap="nowrap"
                style={{
                  maxWidth: "94%",
                  borderRadius: 999,
                  background: isDark
                    ? "rgba(14, 14, 18, 0.92)"
                    : "rgba(255, 255, 255, 0.94)",
                  border: isDark
                    ? "1px solid rgba(167, 139, 250, 0.35)"
                    : "1px solid rgba(124, 58, 237, 0.25)",
                  boxShadow: "0 10px 28px rgba(0, 0, 0, 0.22)",
                  backdropFilter: "blur(16px)",
                }}
              >
                <NeuralThinkingVisualizer
                  active={true}
                  variant="badge"
                  dark={isDark}
                  width={20}
                  height={14}
                />
                <Text size="xs" fw={600} truncate>
                  {lastAiAction || state.aiActivityLabel || "WeDoc AI is interacting with this page..."}
                </Text>
              </Group>
            </Box>
          )}
        </Box>
      </Box>
    );
  },
);
