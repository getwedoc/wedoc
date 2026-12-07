import React, { useEffect, useRef, useState } from "react";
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
  IconCheck,
  IconExternalLink,
  IconGlobe,
  IconRefresh,
  IconSearch,
  IconSparkles,
  IconX,
} from "@tabler/icons-react";
import {
  BrowsedPageResult,
  browserFetch,
  browserSearch,
  saveBrowserPageToWedoc,
  WebSearchResultItem,
} from "@/features/wedoc/wedoc-api";
import { NeuralThinkingVisualizer } from "@/features/wedoc/neural-thinking-visualizer";

export interface BrowserResearchState {
  url: string;
  title: string;
  aiActive: boolean;
  aiActivityLabel: string;
  visited: Array<{ url: string; title: string }>;
}

interface WedocAiBrowserPanelProps {
  state: BrowserResearchState;
  onNavigate: (url: string, title?: string) => void;
  onAskAiAboutPage: (info: { url: string; title: string; content: string }) => void;
  onSavedPage: (navigateTo: string) => void;
  onClose: () => void;
}

function normalizeUserInputToUrlOrQuery(raw: string): { kind: "url" | "search"; value: string } {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return { kind: "url", value: "https://en.wikipedia.org" };
  if (/^https?:\/\//i.test(trimmed)) return { kind: "url", value: trimmed };
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#].*)?$/i.test(trimmed) && !trimmed.includes(" ")) {
    return { kind: "url", value: `https://${trimmed}` };
  }
  return { kind: "search", value: trimmed };
}

export function WedocAiBrowserPanel({
  state,
  onNavigate,
  onAskAiAboutPage,
  onSavedPage,
  onClose,
}: WedocAiBrowserPanelProps) {
  const colorScheme = useComputedColorScheme("light");
  const isDark = colorScheme === "dark";

  const hasElectronWebview = Boolean((window as any)?.wedocDesktop?.hasWebview);
  const webviewRef = useRef<any>(null);

  const [addressInput, setAddressInput] = useState(state.url || "https://en.wikipedia.org");
  const [loading, setLoading] = useState(false);
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const [pageTitle, setPageTitle] = useState(state.title || "WeDoc Research Browser");
  const [saving, setSaving] = useState(false);
  const [savedOk, setSavedOk] = useState(false);
  const [readerMode, setReaderMode] = useState(!hasElectronWebview);
  const [readerData, setReaderData] = useState<BrowsedPageResult | null>(null);
  const [searchResults, setSearchResults] = useState<WebSearchResultItem[]>([]);

  // Sync incoming AI navigation changes
  useEffect(() => {
    if (!state.url) return;
    setAddressInput(state.url);
    if (state.title) setPageTitle(state.title);

    if (readerMode || !hasElectronWebview) {
      loadInReader(state.url);
    }
  }, [state.url]);

  // Attach native Electron <webview> lifecycle listeners
  useEffect(() => {
    if (!hasElectronWebview || readerMode) return;
    const wv = webviewRef.current;
    if (!wv) return;

    const onStart = () => setLoading(true);
    const onStop = () => {
      setLoading(false);
      try {
        setCanGoBack(Boolean(wv.canGoBack?.()));
        setCanGoForward(Boolean(wv.canGoForward?.()));
      } catch {}
    };
    const onNav = (e: any) => {
      if (e?.url) {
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

    wv.addEventListener("did-start-loading", onStart);
    wv.addEventListener("did-stop-loading", onStop);
    wv.addEventListener("did-navigate", onNav);
    wv.addEventListener("did-navigate-in-page", onNav);
    wv.addEventListener("page-title-updated", onTitle);

    return () => {
      wv.removeEventListener("did-start-loading", onStart);
      wv.removeEventListener("did-stop-loading", onStop);
      wv.removeEventListener("did-navigate", onNav);
      wv.removeEventListener("did-navigate-in-page", onNav);
      wv.removeEventListener("page-title-updated", onTitle);
    };
  }, [hasElectronWebview, readerMode]);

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
    const parsed = normalizeUserInputToUrlOrQuery(addressInput);
    if (parsed.kind === "url") {
      setSearchResults([]);
      onNavigate(parsed.value);
      if (readerMode || !hasElectronWebview) {
        await loadInReader(parsed.value);
      }
    } else {
      if (hasElectronWebview && !readerMode) {
        const ddg = `https://duckduckgo.com/?q=${encodeURIComponent(parsed.value)}`;
        setAddressInput(ddg);
        onNavigate(ddg, `Search: ${parsed.value}`);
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

  const handleSaveToWedoc = async () => {
    const target = state.url || addressInput;
    if (!target || saving) return;
    setSaving(true);
    setSavedOk(false);
    try {
      const res = await saveBrowserPageToWedoc({
        url: target,
        title: pageTitle || undefined,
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

  const handleAskAboutCurrent = async () => {
    const target = state.url || addressInput;
    if (!target) return;
    setLoading(true);
    try {
      const fetched =
        readerData && readerData.ok && readerData.url === target
          ? readerData
          : await browserFetch(target);
      onAskAiAboutPage({
        url: fetched.finalUrl || target,
        title: fetched.title || pageTitle || target,
        content: fetched.content || fetched.excerpt || "",
      });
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
          borderBottom: isDark
            ? "1px solid rgba(255,255,255,0.08)"
            : "1px solid rgba(15,23,42,0.07)",
        }}
      >
        <Group justify="space-between" align="center" wrap="nowrap" gap={6} mb={6}>
          <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
            <IconGlobe size={15} />
            <Text size="xs" fw={700} truncate>
              WeDoc AI Research Browser
            </Text>
            {state.aiActive && (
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
                AI Active
              </Badge>
            )}
          </Group>

          <Group gap={4} wrap="nowrap">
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
                {readerMode ? "Reader View" : "Live View"}
              </Button>
            )}
            <Tooltip label="Ask AI about this page" withArrow>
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
            <Tooltip label="Capture page into WeDoc" withArrow>
              <Button
                size="compact-xs"
                radius="xl"
                variant="filled"
                loading={saving}
                leftSection={savedOk ? <IconCheck size={12} /> : <IconBookmarkPlus size={12} />}
                onClick={handleSaveToWedoc}
              >
                {savedOk ? "Saved" : "Save Page"}
              </Button>
            </Tooltip>
            <Tooltip label="Close Research Browser" withArrow>
              <ActionIcon
                size="sm"
                radius="md"
                variant="subtle"
                color={isDark ? "gray" : "dark"}
                onClick={onClose}
                aria-label="Close Research Browser"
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
              onClick={() => webviewRef.current?.goBack?.()}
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
              onClick={() => webviewRef.current?.goForward?.()}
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
                  webviewRef.current?.reload?.();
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
              placeholder="Enter URL or search query..."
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

        {/* Live AI Activity Strip + Visited Source Pills */}
        {(state.aiActive || state.visited.length > 0) && (
          <Group gap={6} mt={6} wrap="wrap" align="center">
            {state.aiActive && state.aiActivityLabel && (
              <Text size="xs" c="dimmed" fw={500} truncate>
                {state.aiActivityLabel}
              </Text>
            )}
            {state.visited.slice(-5).map((item) => (
              <Button
                key={item.url}
                size="compact-xs"
                radius="xl"
                variant={state.url === item.url ? "filled" : "default"}
                onClick={() => {
                  setAddressInput(item.url);
                  onNavigate(item.url, item.title);
                }}
                style={{ maxWidth: 180 }}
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
        }}
      >
        {hasElectronWebview && !readerMode ? (
          // Native Chromium webview inside WeDoc Desktop (zero X-Frame-Options blocking!)
          React.createElement("webview", {
            ref: webviewRef,
            src: state.url || "https://en.wikipedia.org",
            allowpopups: "true",
            style: {
              width: "100%",
              height: "100%",
              flex: "1 1 0%",
              border: "none",
              background: "#ffffff",
            },
          })
        ) : (
          <Box className="wedoc-glass-scroll" p="md">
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

            {!loading && !readerData && searchResults.length === 0 && (
              <Stack gap="xs" align="center" py="xl">
                <IconGlobe size={28} opacity={0.45} />
                <Text size="sm" fw={600}>
                  Live Research Browser Ready
                </Text>
                <Text size="xs" c="dimmed" ta="center" maw={300}>
                  Ask WeDoc AI to research any topic, or type a URL or query above to browse and save pages directly into WeDoc.
                </Text>
              </Stack>
            )}
          </Box>
        )}
      </Box>
    </Box>
  );
}
