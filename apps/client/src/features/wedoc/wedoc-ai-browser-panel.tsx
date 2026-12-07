import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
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
  Stack,
  Text,
  TextInput,
  Tooltip,
  useComputedColorScheme,
} from "@mantine/core";
import {
  IconArrowLeft,
  IconArrowRight,
  IconBookmarkPlus,
  IconCamera,
  IconCheck,
  IconExternalLink,
  IconFocus2,
  IconGlobe,
  IconPlayerStop,
  IconRefresh,
  IconSearch,
  IconSparkles,
  IconX,
} from "@tabler/icons-react";
import {
  BrowsedPageResult,
  BrowserBridgeCommand,
  browserFetch,
  browserSearch,
  captureWebScreenshot,
  saveBrowserPageToWedoc,
  WebSearchResultItem,
} from "@/features/wedoc/wedoc-api";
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
}

interface WedocAiBrowserPanelProps {
  state: BrowserResearchState;
  onNavigate: (url: string, title?: string) => void;
  onAskAiAboutPage: (info: { url: string; title: string; content: string }) => void;
  onSavedPage: (navigateTo: string) => void;
  onScreenshotCaptured?: (shot: { viewUrl: string; sourceUrl: string; title: string; localPath?: string }) => void;
  onStopAi?: () => void;
  onClose: () => void;
}

function normalizeUserInputToUrlOrQuery(raw: string): { kind: "url" | "search"; value: string } {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return { kind: "search", value: "" };
  if (/^https?:\/\//i.test(trimmed)) return { kind: "url", value: trimmed };
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#].*)?$/i.test(trimmed) && !trimmed.includes(" ")) {
    return { kind: "url", value: `https://${trimmed}` };
  }
  return { kind: "search", value: trimmed };
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export const WedocAiBrowserPanel = forwardRef<WedocBrowserHandle, WedocAiBrowserPanelProps>(
  function WedocAiBrowserPanel(
    { state, onNavigate, onAskAiAboutPage, onSavedPage, onScreenshotCaptured, onStopAi, onClose },
    ref,
  ) {
    const colorScheme = useComputedColorScheme("light");
    const isDark = colorScheme === "dark";

    const hasElectronWebview = Boolean((window as any)?.wedocDesktop?.hasWebview);
    const webviewRef = useRef<any>(null);
    const webviewReadyRef = useRef(false);
    const webviewInitialUrlRef = useRef<string>("");
    const lastKnownWebviewUrlRef = useRef<string>("");
    const pendingUrlRef = useRef<string | null>(null);

    const [addressInput, setAddressInput] = useState(state.url || "");
    const [loading, setLoading] = useState(false);
    const [canGoBack, setCanGoBack] = useState(false);
    const [canGoForward, setCanGoForward] = useState(false);
    const [pageTitle, setPageTitle] = useState(state.title || "WeDoc Research Activity");
    const [saving, setSaving] = useState(false);
    const [savedOk, setSavedOk] = useState(false);
    const [capturingShot, setCapturingShot] = useState(false);
    const [readerMode, setReaderMode] = useState(!hasElectronWebview);
    const [showElementTags, setShowElementTags] = useState(false);
    const [lastAiAction, setLastAiAction] = useState("");
    const [webviewError, setWebviewError] = useState<string | null>(null);
    const [readerData, setReaderData] = useState<BrowsedPageResult | null>(null);
    const [searchResults, setSearchResults] = useState<WebSearchResultItem[]>([]);

    const showingLiveFrame = Boolean(state.aiActive && state.liveFrame);
    const hasActiveUrl = Boolean(state.url && state.url !== "about:blank");
    const showingWebview = hasElectronWebview && !readerMode && !showingLiveFrame && hasActiveUrl;
    if (showingWebview && !webviewInitialUrlRef.current && state.url) {
      webviewInitialUrlRef.current = state.url;
      lastKnownWebviewUrlRef.current = state.url;
    }
    if (!showingWebview) {
      webviewInitialUrlRef.current = "";
    }

    const safeWebviewExec = useCallback((script: string): Promise<any> | null => {
      if (!webviewReadyRef.current) return null;
      const wv = webviewRef.current;
      if (!wv || typeof wv.executeJavaScript !== "function") return null;
      try {
        return Promise.resolve(wv.executeJavaScript(script));
      } catch {
        return null;
      }
    }, []);

    const safeWebviewLoadUrl = useCallback((targetUrl: string) => {
      const clean = String(targetUrl || "").trim();
      if (!clean) return;
      const wv = webviewRef.current;
      if (!wv || !webviewReadyRef.current || typeof wv.loadURL !== "function") {
        pendingUrlRef.current = clean;
        return;
      }
      pendingUrlRef.current = null;
      lastKnownWebviewUrlRef.current = clean;
      setWebviewError(null);
      try {
        Promise.resolve(wv.loadURL(clean)).catch(() => {});
      } catch {}
    }, []);

    // Wait until the Electron <webview> guest has mounted & is ready for executeJavaScript
    const waitForWebviewReady = useCallback(async (timeoutMs = 7000): Promise<any> => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const wv = webviewRef.current;
        if (wv && webviewReadyRef.current) return wv;
        if (wv && typeof wv.executeJavaScript === "function") {
          try {
            const url = wv.getURL?.();
            if (url) {
              webviewReadyRef.current = true;
              return wv;
            }
          } catch {}
        }
        await sleep(100);
      }
      return webviewRef.current;
    }, []);

    const waitForStopLoading = useCallback((wv: any, maxMs = 9000): Promise<void> => {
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

    // Expose real browser-use human action executor to WeDocAiDrawer & MCP bridge
    useImperativeHandle(
      ref,
      () => ({
        clearOverlays: () => {
          if (hasElectronWebview && !readerMode && webviewReadyRef.current) {
            safeWebviewExec(clearOverlaysScript())?.catch(() => {});
          }
        },
        executeCommand: async (cmd: BrowserBridgeCommand) => {
          // Ensure Live View is active inside Electron for full browser-use control
          if (hasElectronWebview && readerMode) {
            setReaderMode(false);
            await sleep(250);
          }

          if (!hasElectronWebview) {
            if ((cmd.action === "navigate" || cmd.action === "extract") && cmd.args?.url) {
              const res = await browserFetch(String(cmd.args.url));
              setReaderData(res);
              if (res.title) setPageTitle(res.title);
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
              error: "Interactive browser-use actions require WeDoc Desktop app.",
            };
          }

          const wv = await waitForWebviewReady(8000);
          if (!wv || typeof wv.executeJavaScript !== "function") {
            return { ok: false, error: "Embedded Chromium browser is still initializing." };
          }

          const overlaysOn = true;

          try {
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
                } catch {
                  try {
                    wv.src = targetUrl;
                  } catch {}
                }
                await waitLoad;
              }
              await sleep(650);
              const snap = await wv.executeJavaScript(buildDomSnapshotScript(overlaysOn));
              if (snap?.url) {
                setAddressInput(snap.url);
                onNavigate(snap.url, snap.title);
              }
              if (snap?.title) setPageTitle(snap.title);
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
              // Wait briefly to see if click triggered navigation or SPA render
              await sleep(450);
              if (wv.isLoading?.()) {
                await waitForStopLoading(wv, 8000);
                await sleep(450);
              } else if ((wv.getURL?.() || "") !== beforeUrl) {
                await sleep(450);
              }
              const snap = await wv.executeJavaScript(buildDomSnapshotScript(overlaysOn));
              if (snap?.url) {
                setAddressInput(snap.url);
                onNavigate(snap.url, snap.title);
              }
              if (snap?.title) setPageTitle(snap.title);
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
                onNavigate(snap.url, snap.title);
              }
              if (snap?.title) setPageTitle(snap.title);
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
                onNavigate(snap.url, snap.title);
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
      [hasElectronWebview, readerMode, onNavigate, waitForStopLoading, waitForWebviewReady],
    );

    // Clear DOM element badges automatically once AI stops controlling (unless user toggled Element Tags)
    // CRITICAL: Must NEVER call wv.executeJavaScript() before Electron's dom-ready event,
    // otherwise Electron throws synchronously and trips React's ErrorBoundary!
    useEffect(() => {
      if (!showingWebview || !webviewReadyRef.current) return;
      if (!state.aiActive && !showElementTags) {
        safeWebviewExec(clearOverlaysScript())?.catch(() => {});
      } else if (showElementTags) {
        safeWebviewExec(buildDomSnapshotScript(true))?.catch(() => {});
      }
    }, [state.aiActive, showElementTags, showingWebview, safeWebviewExec]);

    // Sync incoming URL changes cleanly without remounting or racing Electron <webview>
    useEffect(() => {
      if (!state.url || state.url === "about:blank") return;
      setAddressInput(state.url);
      if (state.title) setPageTitle(state.title);
      if (readerMode || !hasElectronWebview) {
        loadInReader(state.url);
      } else if (showingWebview && state.url !== lastKnownWebviewUrlRef.current) {
        safeWebviewLoadUrl(state.url);
      }
    }, [state.url, readerMode, hasElectronWebview, showingWebview, safeWebviewLoadUrl]);

    // Attach Electron <webview> lifecycle listeners safely whenever the <webview> is mounted
    useEffect(() => {
      if (!showingWebview) {
        webviewReadyRef.current = false;
        return;
      }
      const wv = webviewRef.current;
      if (!wv) return;

      webviewReadyRef.current = false;
      setWebviewError(null);

      const onDomReady = () => {
        webviewReadyRef.current = true;
        setWebviewError(null);
        if (pendingUrlRef.current && pendingUrlRef.current !== lastKnownWebviewUrlRef.current) {
          const queued = pendingUrlRef.current;
          pendingUrlRef.current = null;
          safeWebviewLoadUrl(queued);
          return;
        }
        if (showElementTags) {
          safeWebviewExec(buildDomSnapshotScript(true))?.catch(() => {});
        }
      };
      const onStart = () => {
        setLoading(true);
        setWebviewError(null);
      };
      const onStop = () => {
        webviewReadyRef.current = true;
        setLoading(false);
        try {
          setCanGoBack(Boolean(wv.canGoBack?.()));
          setCanGoForward(Boolean(wv.canGoForward?.()));
        } catch {}
      };
      const onNav = (e: any) => {
        if (e?.url) {
          lastKnownWebviewUrlRef.current = e.url;
          setAddressInput(e.url);
          onNavigate(e.url);
        }
        try {
          setCanGoBack(Boolean(wv.canGoBack?.()));
          setCanGoForward(Boolean(wv.canGoForward?.()));
        } catch {}
      };
      const onTitle = (e: any) => {
        if (e?.title) setPageTitle(e.title);
      };
      const onFailLoad = (e: any) => {
        // Ignore ERR_ABORTED (-3) caused by redirects or fast navigation, and ignore subframe errors
        if (e?.errorCode === -3 || e?.isMainFrame === false) return;
        setLoading(false);
        setWebviewError(
          e?.errorDescription
            ? `Could not load page (${e.errorDescription}). You can retry or switch to Reader mode.`
            : "This website could not be loaded in Live View. Try Reader mode or Open externally.",
        );
      };
      const onGone = () => {
        webviewReadyRef.current = false;
        setLoading(false);
        setWebviewError("The browser tab stopped unexpectedly. Click Retry or switch to Reader mode.");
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
        webviewReadyRef.current = false;
        wv.removeEventListener("dom-ready", onDomReady);
        wv.removeEventListener("did-start-loading", onStart);
        wv.removeEventListener("did-stop-loading", onStop);
        wv.removeEventListener("did-navigate", onNav);
        wv.removeEventListener("did-navigate-in-page", onNav);
        wv.removeEventListener("page-title-updated", onTitle);
        wv.removeEventListener("did-fail-load", onFailLoad);
        wv.removeEventListener("render-process-gone", onGone);
      };
    }, [showingWebview, safeWebviewExec, safeWebviewLoadUrl]);

    const loadInReader = async (url: string) => {
      setLoading(true);
      setSearchResults([]);
      try {
        const res = await browserFetch(url);
        setReaderData(res);
        if (res.title) setPageTitle(res.title);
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
        setLoading(false);
      }
    };

    const handleGo = async (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      if (!addressInput.trim()) return;
      const parsed = normalizeUserInputToUrlOrQuery(addressInput);
      if (!parsed.value) return;
      if (parsed.kind === "url") {
        setSearchResults([]);
        setWebviewError(null);
        onNavigate(parsed.value);
        if (hasElectronWebview && !readerMode) {
          if (webviewReadyRef.current) {
            safeWebviewLoadUrl(parsed.value);
          }
        } else {
          await loadInReader(parsed.value);
        }
      } else {
        if (hasElectronWebview && !readerMode) {
          const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(parsed.value)}`;
          setAddressInput(searchUrl);
          setWebviewError(null);
          onNavigate(searchUrl, `Search: ${parsed.value}`);
          if (webviewReadyRef.current) {
            safeWebviewLoadUrl(searchUrl);
          }
        } else {
          setLoading(true);
          setReaderData(null);
          const res = await browserSearch(parsed.value, 8);
          setSearchResults(res.results || []);
          setPageTitle(`Search: ${parsed.value}`);
          setLoading(false);
        }
      }
    };

    const handleOpenExternal = () => {
      const target = state.url || addressInput;
      if (!target) return;
      if ((window as any)?.wedocDesktop?.openExternal) {
        (window as any).wedocDesktop.openExternal(target);
      } else {
        window.open(target, "_blank", "noopener,noreferrer");
      }
    };

    const extractLiveContent = async () => {
      const target = state.url || addressInput;
      if (hasElectronWebview && !readerMode && webviewReadyRef.current && webviewRef.current?.executeJavaScript) {
        try {
          const live = await webviewRef.current.executeJavaScript(extractPageScript());
          if (live?.ok && live.content) {
            return {
              url: live.url || target,
              title: live.title || pageTitle || target,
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
        title: fetched.title || pageTitle || target,
        content: fetched.content || fetched.excerpt || "",
      };
    };

    const handleSaveToWedoc = async () => {
      const target = state.url || addressInput;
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

    const handleCaptureScreenshot = async () => {
      const target = state.url || addressInput;
      if ((!target && !state.liveFrame) || capturingShot) return;
      setCapturingShot(true);
      try {
        let imageDataUrl: string | undefined = state.liveFrame || undefined;
        if (!imageDataUrl && hasElectronWebview && !readerMode && webviewReadyRef.current && webviewRef.current?.capturePage) {
          try {
            const nativeImg = await webviewRef.current.capturePage();
            if (nativeImg?.toDataURL) imageDataUrl = nativeImg.toDataURL();
          } catch {}
        }
        const res = await captureWebScreenshot({
          imageDataUrl,
          url: target || undefined,
          caption: pageTitle || target || "web-screenshot",
        });
        if (res?.ok && res.viewUrl) {
          onScreenshotCaptured?.({
            viewUrl: res.viewUrl,
            sourceUrl: res.sourceUrl || target,
            title: pageTitle || target || "Screenshot",
            localPath: res.localPath,
          });
        }
      } finally {
        setCapturingShot(false);
      }
    };

    const handleAskAboutCurrent = async () => {
      setLoading(true);
      try {
        const live = await extractLiveContent();
        onAskAiAboutPage(live);
      } finally {
        setLoading(false);
      }
    };

    return (
      <Box
        style={{
          display: "flex",
          flexDirection: "column",
          height: "100%",
          minHeight: 0,
          borderRight: isDark
            ? "1px solid rgba(255,255,255,0.1)"
            : "1px solid rgba(15,23,42,0.09)",
        }}
      >
        {/* Benji Browser Top Chrome */}
        <Box
          px="sm"
          py={8}
          style={{
            flexShrink: 0,
            borderBottom: isDark
              ? "1px solid rgba(255,255,255,0.08)"
              : "1px solid rgba(15,23,42,0.07)",
          }}
        >
          <Group justify="space-between" align="center" wrap="nowrap" gap={6} mb={6}>
            <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
              <IconGlobe size={15} />
              <Text size="xs" fw={700} truncate>
                WeDoc Research Browser
              </Text>
              {state.aiActive ? (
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
                      width={18}
                      height={14}
                    />
                  }
                >
                  {state.liveFrame ? "Deep Research Live" : "AI Controlling"}
                </Badge>
              ) : (
                <Badge size="xs" radius="xl" variant="default">
                  Live Chromium
                </Badge>
              )}
            </Group>

            <Group gap={4} wrap="nowrap">
              {state.aiActive && onStopAi && (
                <Tooltip label="Pause AI & take manual control" withArrow>
                  <Button
                    size="compact-xs"
                    radius="xl"
                    variant="default"
                    leftSection={<IconPlayerStop size={11} />}
                    onClick={onStopAi}
                  >
                    Take Over
                  </Button>
                </Tooltip>
              )}
              {hasElectronWebview && !readerMode && (
                <Tooltip label="Show interactive element indices [1..N]" withArrow>
                  <ActionIcon
                    size="sm"
                    radius="md"
                    variant={showElementTags ? "filled" : "subtle"}
                    color={isDark ? "gray" : "dark"}
                    onClick={() => setShowElementTags((prev) => !prev)}
                    aria-label="Toggle element index badges"
                  >
                    <IconFocus2 size={14} />
                  </ActionIcon>
                </Tooltip>
              )}
              {hasElectronWebview && (
                <Button
                  size="compact-xs"
                  radius="xl"
                  variant={readerMode ? "filled" : "default"}
                  onClick={() => {
                    const next = !readerMode;
                    setReaderMode(next);
                    if (next && state.url) loadInReader(state.url);
                  }}
                >
                  {readerMode ? "Reader" : "Live"}
                </Button>
              )}
              <Tooltip label="Take screenshot & save to workspace" withArrow>
                <ActionIcon
                  size="sm"
                  radius="md"
                  variant="subtle"
                  color={isDark ? "gray" : "dark"}
                  loading={capturingShot}
                  disabled={!state.url && !state.liveFrame}
                  onClick={handleCaptureScreenshot}
                  aria-label="Take screenshot of current webpage"
                >
                  <IconCamera size={14} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label="Send current live page to AI chat" withArrow>
                <Button
                  size="compact-xs"
                  radius="xl"
                  variant="default"
                  leftSection={<IconSparkles size={12} />}
                  onClick={handleAskAboutCurrent}
                >
                  Ask AI
                </Button>
              </Tooltip>
              <Tooltip label="Save live webpage into WeDoc" withArrow>
                <Button
                  size="compact-xs"
                  radius="xl"
                  variant="filled"
                  loading={saving}
                  leftSection={savedOk ? <IconCheck size={12} /> : <IconBookmarkPlus size={12} />}
                  onClick={handleSaveToWedoc}
                >
                  {savedOk ? "Saved" : "Save"}
                </Button>
              </Tooltip>
              <Tooltip label="Close Browser" withArrow>
                <ActionIcon
                  size="sm"
                  radius="md"
                  variant="subtle"
                  color={isDark ? "gray" : "dark"}
                  onClick={onClose}
                  aria-label="Close Browser"
                >
                  <IconX size={14} />
                </ActionIcon>
              </Tooltip>
            </Group>
          </Group>

          {/* Address & Navigation Row */}
          <form onSubmit={handleGo}>
            <Group gap={5} wrap="nowrap">
              <ActionIcon
                size="sm"
                radius="md"
                variant="subtle"
                color={isDark ? "gray" : "dark"}
                disabled={!hasElectronWebview || readerMode || !canGoBack}
                onClick={() => {
                  try {
                    if (webviewReadyRef.current) webviewRef.current?.goBack?.();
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
                    if (webviewReadyRef.current) webviewRef.current?.goForward?.();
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
                  if (hasElectronWebview && !readerMode) {
                    try {
                      if (webviewReadyRef.current) webviewRef.current?.reload?.();
                      else if (state.url) safeWebviewLoadUrl(state.url);
                    } catch {}
                  } else if (state.url) {
                    loadInReader(state.url);
                  }
                }}
                aria-label="Reload"
              >
                {loading ? <Loader size={12} /> : <IconRefresh size={14} />}
              </ActionIcon>

              <TextInput
                size="xs"
                radius="xl"
                style={{ flex: 1 }}
                leftSection={<IconSearch size={12} />}
                placeholder="Type any website URL or search..."
                value={addressInput}
                onChange={(e) => setAddressInput(e.currentTarget.value)}
              />

              <Tooltip label="Open in System Browser" withArrow>
                <ActionIcon
                  size="sm"
                  radius="md"
                  variant="subtle"
                  color={isDark ? "gray" : "dark"}
                  onClick={handleOpenExternal}
                  aria-label="Open in system browser"
                >
                  <IconExternalLink size={14} />
                </ActionIcon>
              </Tooltip>
            </Group>
          </form>

          {/* Visited Source Trail */}
          {Array.isArray(state.visited) && state.visited.length > 0 && (
            <Group gap={5} mt={6} wrap="wrap" align="center">
              {state.visited.slice(-5).map((item, idx) => (
                <Button
                  key={item?.url || idx}
                  size="compact-xs"
                  radius="xl"
                  variant={state.url === item.url ? "filled" : "default"}
                  onClick={() => {
                    setAddressInput(item.url);
                    onNavigate(item.url, item.title);
                    if (hasElectronWebview && !readerMode) {
                      safeWebviewLoadUrl(item.url);
                    }
                  }}
                  style={{ maxWidth: 165 }}
                >
                  <Text size="xs" truncate>
                    {item.title || item.url}
                  </Text>
                </Button>
              ))}
            </Group>
          )}
        </Box>

        {/* Browser Viewport */}
        <Box
          style={{
            flex: "1 1 0%",
            minHeight: 0,
            position: "relative",
            display: "flex",
            flexDirection: "column",
            background: isDark ? "#0d0d10" : "#ffffff",
            boxShadow: state.aiActive
              ? "inset 0 0 0 2px rgba(139, 92, 246, 0.72)"
              : undefined,
            transition: "box-shadow 0.25s ease",
          }}
        >
          {/* Live Stream Viewport when WeDoc Deep Research (browser-use) is actively driving headless Chromium */}
          {state.aiActive && state.liveFrame ? (
            <Box
              style={{
                flex: "1 1 0%",
                minHeight: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: isDark ? "#08080a" : "#f4f4f6",
                overflow: "hidden",
                padding: 8,
              }}
            >
              <img
                src={state.liveFrame}
                alt={state.title || "WeDoc Deep Research live browser view"}
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "contain",
                  borderRadius: 12,
                  boxShadow: "0 12px 32px rgba(0, 0, 0, 0.25)",
                }}
              />
            </Box>
          ) : !state.url || state.url === "about:blank" ? (
            /* Live AI Activity Stage (replaces static Wikipedia page until a real URL is visited!) */
            <div
              className="wedoc-glass-scroll"
              style={{
                padding: 20,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: (state.activityLog?.length || 0) > 0 ? "flex-start" : "center",
                gap: 14,
              }}
            >
              <Box
                className="wedoc-glass-card"
                p="md"
                style={{ width: "100%", maxWidth: 420, textAlign: "center" }}
              >
                <Group justify="center" mb="xs">
                  <NeuralThinkingVisualizer
                    active={state.aiActive}
                    variant="thinking"
                    dark={isDark}
                    width={140}
                    height={52}
                  />
                </Group>
                <Text size="sm" fw={700}>
                  {state.aiActive
                    ? state.aiActivityLabel || "WeDoc AI Agent Working..."
                    : "WeDoc Live Research Stage"}
                </Text>
                <Text size="xs" c="dimmed" mt={4} lh={1.5}>
                  {state.aiActive
                    ? "Live browser frames, visited sources, and extracted visuals will appear right here as the agent browses."
                    : "Ask WeDoc AI to research any topic, take web screenshots, or type any URL above to browse directly."}
                </Text>
              </Box>

              {state.activityLog && state.activityLog.length > 0 && (
                <Stack gap={6} style={{ width: "100%", maxWidth: 420 }}>
                  <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                    Live Agent Activity
                  </Text>
                  {state.activityLog.slice(-10).map((entry, idx) => (
                    <Box key={idx} className="wedoc-action-pill">
                      <Text size="xs" lh={1.45} style={{ wordBreak: "break-word" }}>
                        {entry}
                      </Text>
                    </Box>
                  ))}
                </Stack>
              )}
            </div>
          ) : showingWebview ? (
            <Box style={{ flex: "1 1 0%", minHeight: 0, display: "flex", flexDirection: "column", position: "relative" }}>
              {webviewError && (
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
                    {webviewError}
                  </Text>
                  <Group gap={4} wrap="nowrap">
                    <Button
                      size="compact-xs"
                      radius="xl"
                      variant="default"
                      onClick={() => {
                        setWebviewError(null);
                        if (state.url) safeWebviewLoadUrl(state.url);
                      }}
                    >
                      Retry
                    </Button>
                    <Button
                      size="compact-xs"
                      radius="xl"
                      variant="filled"
                      onClick={() => {
                        setWebviewError(null);
                        setReaderMode(true);
                        if (state.url) loadInReader(state.url);
                      }}
                    >
                      Reader Mode
                    </Button>
                  </Group>
                </Group>
              )}
              {React.createElement("webview", {
                ref: webviewRef,
                src: webviewInitialUrlRef.current || state.url,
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
          ) : (
            <div className="wedoc-glass-scroll" style={{ padding: 14 }}>
              {loading && (
                <Group gap="xs" py="md" justify="center">
                  <NeuralThinkingVisualizer
                    active={true}
                    variant="thinking"
                    dark={isDark}
                    width={90}
                    height={36}
                  />
                  <Text size="xs" c="dimmed">
                    Fetching live page...
                  </Text>
                </Group>
              )}

              {!loading && searchResults.length > 0 && (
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
                      onClick={() => {
                        setAddressInput(r.url);
                        onNavigate(r.url, r.title);
                        loadInReader(r.url);
                      }}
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

              {!loading && readerData && (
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

          {/* Floating Benji Live AI Action Status Pill at bottom of Browser */}
          {(state.aiActive || lastAiAction) && (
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
                  boxShadow: "0 10px 28px rgba(0, 0, 0, 0.25)",
                  backdropFilter: "blur(16px)",
                }}
              >
                <NeuralThinkingVisualizer
                  active={state.aiActive}
                  variant="badge"
                  dark={isDark}
                  width={22}
                  height={16}
                />
                <Text size="xs" fw={600} truncate>
                  {state.aiActive
                    ? lastAiAction || state.aiActivityLabel || "WeDoc AI is interacting with this page..."
                    : lastAiAction}
                </Text>
              </Group>
            </Box>
          )}
        </Box>
      </Box>
    );
  },
);
