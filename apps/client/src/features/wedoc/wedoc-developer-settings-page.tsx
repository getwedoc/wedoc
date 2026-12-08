import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Badge,
  Box,
  Button,
  Code,
  Container,
  Divider,
  Group,
  Paper,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import {
  copyToClipboard,
  fetchWorkspaceSyncStatus,
  loadAiConfig,
  reindexWorkspaceSemantic,
  runWorkspaceSync,
  saveWorkspaceSyncConfig,
  SemanticSearchHit,
  semanticSearchWorkspace,
  WedocSyncConfig,
  WedocSyncMode,
} from "@/features/wedoc/wedoc-api";

const DOCKER_COMMANDS = `git clone https://github.com/getwedoc/wedoc.git
cd wedoc
cp .env.example .env
# Set APP_SECRET (32+ random chars) and POSTGRES_PASSWORD in .env
docker compose up -d --build`;

export default function WedocDeveloperSettingsPage() {
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState("");
  const [desktopInfo, setDesktopInfo] = useState<{
    version?: string;
    workspaceDir?: string;
    workspaceName?: string;
    mode?: string;
  } | null>(null);

  const [syncCfg, setSyncCfg] = useState<WedocSyncConfig>({
    mode: "off",
    syncFolderPath: "",
    gitRemoteUrl: "",
    gitBranch: "main",
    lastSyncAt: null,
    lastSyncOk: null,
    lastSyncSummary: "",
    lastSyncedPages: 0,
  });
  const [syncing, setSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState("");

  const [semanticQuery, setSemanticQuery] = useState("");
  const [semanticLoading, setSemanticLoading] = useState(false);
  const [semanticMeta, setSemanticMeta] = useState("");
  const [semanticHits, setSemanticHits] = useState<SemanticSearchHit[]>([]);

  const desktop: any =
    typeof window !== "undefined" ? (window as any).wedocDesktop : null;
  const supportsLocalFolders = Boolean(
    desktop && typeof desktop.chooseWorkspaceFolder === "function",
  );
  const supportsMultiWorkspace = Boolean(
    desktop && typeof desktop.createWorkspace === "function",
  );

  const loadConfig = () => {
    if (!desktop?.getConfig) return;
    desktop
      .getConfig()
      .then((cfg: any) => setDesktopInfo(cfg))
      .catch(() => {});
  };

  useEffect(() => {
    loadConfig();
    fetchWorkspaceSyncStatus()
      .then((res) => {
        if (res?.ok && res.config) setSyncCfg(res.config);
      })
      .catch(() => {});
  }, []);

  const handleChooseSyncFolder = async () => {
    if (desktop && typeof desktop.chooseSyncFolder === "function") {
      const res = await desktop.chooseSyncFolder(syncCfg.syncFolderPath || undefined);
      if (res?.ok && res.folder) {
        const next = { ...syncCfg, mode: "folder" as WedocSyncMode, syncFolderPath: res.folder };
        setSyncCfg(next);
        await saveWorkspaceSyncConfig(next).catch(() => {});
        setSyncNotice(`Sync folder set to ${res.folder}`);
      }
    }
  };

  const handleSaveAndRunSync = async () => {
    setSyncing(true);
    setSyncNotice("");
    try {
      await saveWorkspaceSyncConfig({
        mode: syncCfg.mode,
        syncFolderPath: syncCfg.syncFolderPath,
        gitRemoteUrl: syncCfg.gitRemoteUrl,
        gitBranch: syncCfg.gitBranch || "main",
      });
      const res = await runWorkspaceSync();
      if (res?.config) setSyncCfg(res.config);
      setSyncNotice(res?.summary || (res?.ok ? "Sync completed." : res?.error || "Sync failed."));
    } catch (err: any) {
      setSyncNotice(err?.message || "Sync failed.");
    } finally {
      setSyncing(false);
    }
  };

  const handleReindexSemantic = async () => {
    setSemanticLoading(true);
    try {
      const aiCfg = loadAiConfig();
      const res = await reindexWorkspaceSemantic(aiCfg.ollamaUrl);
      setSemanticMeta(
        `Indexed ${res.indexedCount} page(s) using ${
          res.ollamaModel ? `Ollama (${res.ollamaModel})` : "Offline Hybrid Vector Engine"
        }.`,
      );
    } catch (err: any) {
      setSemanticMeta(err?.message || "Semantic reindex failed.");
    } finally {
      setSemanticLoading(false);
    }
  };

  const handleSemanticSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!semanticQuery.trim()) return;
    setSemanticLoading(true);
    try {
      const aiCfg = loadAiConfig();
      const res = await semanticSearchWorkspace(semanticQuery.trim(), 8, aiCfg.ollamaUrl);
      setSemanticHits(res.results || []);
      setSemanticMeta(
        `${res.results.length} semantic match(es) across ${res.indexedCount} indexed page(s) · Engine: ${
          res.ollamaModel ? `Ollama (${res.ollamaModel})` : "Offline Hybrid Vectors"
        }`,
      );
    } catch (err: any) {
      setSemanticMeta(err?.message || "Semantic search failed.");
    } finally {
      setSemanticLoading(false);
    }
  };

  const flashNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(""), 3500);
  };

  const handleChooseFolder = async () => {
    if (supportsLocalFolders) {
      await desktop.chooseWorkspaceFolder();
      loadConfig();
    } else {
      window.dispatchEvent(new Event("wedoc:open-workspaces"));
    }
  };

  const handleRevealFinder = async () => {
    if (desktop && typeof desktop.revealWorkspaceFolder === "function") {
      await desktop.revealWorkspaceFolder();
      flashNotice("Opened local workspace folder.");
    } else {
      window.dispatchEvent(new Event("wedoc:open-workspaces"));
    }
  };

  const handleNewWorkspace = () => {
    window.dispatchEvent(new Event("wedoc:open-new-workspace"));
  };

  const handleConnectServer = () => {
    window.dispatchEvent(new Event("wedoc:open-remote-servers"));
  };

  const copyDocker = async () => {
    const ok = await copyToClipboard(DOCKER_COMMANDS);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    }
  };

  return (
    <Container size="md" py="xl">
      <Stack gap="lg">
        <Box>
          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <Title order={2} fw={700}>
              Developer &amp; Docker (Optional)
            </Title>
            <Badge variant="outline" size="md">
              WeDoc v2.7.0
            </Badge>
          </Group>
          <Text size="sm" c="dimmed" mt={6}>
            Everyday users never need Docker — WeDoc Desktop runs completely locally out of the box with multi-workspace folders. Developers and teams who want an always-on server can self-host with Docker or connect any remote instance here.
          </Text>
        </Box>

        <Paper p="lg" radius="md" withBorder>
          <Stack gap="sm">
            <Group justify="space-between" align="center">
              <Text fw={700} size="md">
                Local Workspaces &amp; Storage Folder
              </Text>
              <Badge variant="filled" size="sm">
                {!supportsMultiWorkspace
                  ? desktop
                    ? `Legacy Desktop v${desktopInfo?.version || "1.0"}`
                    : "Web / Docker Session"
                  : desktopInfo?.mode === "remote"
                    ? "Remote Server"
                    : "Built-In Local"}
              </Badge>
            </Group>

            {supportsLocalFolders ? (
              <Text size="xs" c="dimmed">
                Active Local Folder:{" "}
                <Code>{desktopInfo?.workspaceDir || "~/Documents/WeDoc Workspaces/My WeDoc"}</Code>
              </Text>
            ) : (
              <Text size="xs" c="dimmed">
                {desktop
                  ? `You are running WeDoc Desktop v${desktopInfo?.version || "1.0.0"} connected to a server. Install WeDoc Desktop v2.6.2+ to unlock local zero-Docker workspaces and local folder management.`
                  : "You are viewing WeDoc in a browser. Install WeDoc Desktop v2.6.2+ to create offline local workspaces saved directly in your local folders."}
              </Text>
            )}

            <Group gap="sm" mt={4} wrap="wrap">
              <Button size="xs" onClick={handleNewWorkspace}>
                New Local Workspace
              </Button>
              <Button size="xs" variant="default" onClick={handleChooseFolder}>
                Choose Local Folder
              </Button>
              <Button size="xs" variant="default" onClick={handleRevealFinder}>
                Open Folder
              </Button>
              <Button size="xs" variant="default" onClick={handleConnectServer}>
                Connect Docker / Remote Server
              </Button>
            </Group>

            {notice && (
              <Text size="xs" c="dimmed">
                {notice}
              </Text>
            )}
          </Stack>
        </Paper>

        <Paper p="lg" radius="md" withBorder>
          <Stack gap="sm">
            <Group justify="space-between" align="center" wrap="wrap">
              <Text fw={700} size="md">
                Cross-Device Workspace Sync (Folder &amp; Git)
              </Text>
              <Badge variant="outline" size="sm">
                {syncCfg.mode === "folder"
                  ? "Folder Sync"
                  : syncCfg.mode === "git"
                    ? "Git Remote Sync"
                    : "Local Mirror Only"}
              </Badge>
            </Group>
            <Text size="xs" c="dimmed">
              Keep your workspace Markdown pages synced across macOS, Windows, and Linux via iCloud Drive, OneDrive, Dropbox, Syncthing, or any private Git repository.
            </Text>
            <SegmentedControl
              size="xs"
              value={syncCfg.mode}
              onChange={(val) =>
                setSyncCfg((prev) => ({ ...prev, mode: val as WedocSyncMode }))
              }
              data={[
                { label: "Local Mirror", value: "off" },
                { label: "Folder Sync (iCloud / OneDrive / Dropbox)", value: "folder" },
                { label: "Git Remote Sync", value: "git" },
              ]}
            />

            {syncCfg.mode === "folder" && (
              <Group align="flex-end" gap="xs" wrap="nowrap">
                <TextInput
                  style={{ flex: 1 }}
                  size="xs"
                  label="Shared Sync Folder"
                  placeholder="Select an iCloud Drive, OneDrive, Dropbox, or Syncthing folder..."
                  value={syncCfg.syncFolderPath}
                  onChange={(e) =>
                    setSyncCfg((prev) => ({ ...prev, syncFolderPath: e.currentTarget.value }))
                  }
                />
                {desktop && typeof desktop.chooseSyncFolder === "function" && (
                  <Button size="xs" variant="default" onClick={handleChooseSyncFolder}>
                    Browse...
                  </Button>
                )}
              </Group>
            )}

            {syncCfg.mode === "git" && (
              <Group grow gap="xs">
                <TextInput
                  size="xs"
                  label="Git Remote URL (Optional)"
                  placeholder="https://github.com/you/my-wedoc-notes.git"
                  value={syncCfg.gitRemoteUrl}
                  onChange={(e) =>
                    setSyncCfg((prev) => ({ ...prev, gitRemoteUrl: e.currentTarget.value }))
                  }
                />
                <TextInput
                  size="xs"
                  label="Branch"
                  placeholder="main"
                  value={syncCfg.gitBranch}
                  onChange={(e) =>
                    setSyncCfg((prev) => ({ ...prev, gitBranch: e.currentTarget.value }))
                  }
                />
              </Group>
            )}

            <Group justify="space-between" align="center" mt={4}>
              <Text size="xs" c="dimmed">
                {syncCfg.lastSyncAt
                  ? `Last synced: ${new Date(syncCfg.lastSyncAt).toLocaleString()} (${syncCfg.lastSyncedPages} pages)`
                  : "Not synced yet."}
              </Text>
              <Button size="xs" loading={syncing} onClick={handleSaveAndRunSync}>
                Save &amp; Sync Now
              </Button>
            </Group>

            {(syncNotice || syncCfg.lastSyncSummary) && (
              <Text size="xs" c={syncCfg.lastSyncOk === false ? "red" : "dimmed"}>
                {syncNotice || syncCfg.lastSyncSummary}
              </Text>
            )}
          </Stack>
        </Paper>

        <Paper p="lg" radius="md" withBorder>
          <Stack gap="sm">
            <Group justify="space-between" align="center" wrap="wrap">
              <Text fw={700} size="md">
                Offline Local Semantic Search (RAG)
              </Text>
              <Button size="xs" variant="default" loading={semanticLoading} onClick={handleReindexSemantic}>
                Reindex Workspace
              </Button>
            </Group>
            <Text size="xs" c="dimmed">
              Automatically uses local Ollama embedding models (e.g. nomic-embed-text) when installed, or falls back to WeDoc&apos;s zero-setup offline hybrid semantic vector engine.
            </Text>
            <form onSubmit={handleSemanticSearch}>
              <Group gap="xs">
                <TextInput
                  style={{ flex: 1 }}
                  size="xs"
                  placeholder="Search by concept or topic across your workspace..."
                  value={semanticQuery}
                  onChange={(e) => setSemanticQuery(e.currentTarget.value)}
                />
                <Button size="xs" type="submit" loading={semanticLoading}>
                  Semantic Search
                </Button>
              </Group>
            </form>
            {semanticMeta && (
              <Text size="xs" c="dimmed">
                {semanticMeta}
              </Text>
            )}
            {semanticHits.length > 0 && (
              <Stack gap={6}>
                {semanticHits.map((hit) => (
                  <Paper key={hit.id} p="xs" withBorder radius="sm">
                    <Group justify="space-between" align="center">
                      <Text
                        size="sm"
                        fw={600}
                        component={Link}
                        to={hit.spaceSlug ? `/s/${hit.spaceSlug}/p/${hit.slugId}` : `/p/${hit.slugId}`}
                        style={{ textDecoration: "none", color: "inherit" }}
                      >
                        {hit.title}
                      </Text>
                      <Badge size="xs" variant="light">
                        {Math.round(hit.score * 100)}% · {hit.spaceName || "Page"}
                      </Badge>
                    </Group>
                    {hit.excerpt && (
                      <Text size="xs" c="dimmed" lineClamp={2} mt={2}>
                        {hit.excerpt}
                      </Text>
                    )}
                  </Paper>
                ))}
              </Stack>
            )}
          </Stack>
        </Paper>

        <Paper p="lg" radius="md" withBorder>
          <Stack gap="sm">
            <Text fw={700} size="md">
              Self-Host WeDoc Server with Docker Compose
            </Text>
            <Text size="sm" c="dimmed">
              Run the exact same WeDoc application (Pro Black/White theme, full-fill colored folders, Knowledge Graph, AI &amp; MCP) on any Linux host, VPS, or local developer machine using Docker.
            </Text>
            <Code block>{DOCKER_COMMANDS}</Code>
            <Group gap="sm" mt={4}>
              <Button size="xs" variant="default" onClick={copyDocker}>
                {copied ? "Copied Docker Commands" : "Copy Docker Commands"}
              </Button>
              <Button
                size="xs"
                variant="default"
                component="a"
                href="https://github.com/getwedoc/wedoc"
                target="_blank"
                rel="noopener noreferrer"
              >
                Open GitHub Repository
              </Button>
            </Group>
            <Divider my="xs" />
            <Text size="xs" c="dimmed">
              Once running on <Code>http://localhost:3000</Code> or your custom domain, press{" "}
              <Code>Cmd+Shift+S</Code> in WeDoc Desktop to connect your team server anytime.
            </Text>
          </Stack>
        </Paper>

        <Paper p="lg" radius="md" withBorder>
          <Group justify="space-between" align="center" wrap="wrap" gap="sm">
            <Box>
              <Text fw={700} size="md">
                WeDoc MCP Server
              </Text>
              <Text size="xs" c="dimmed" mt={2}>
                Connect Claude Code, Gemini CLI, Antigravity, or Cursor directly to WeDoc.
              </Text>
            </Box>
            <Button size="xs" component={Link} to="/settings/ai">
              Open AI &amp; MCP Settings
            </Button>
          </Group>
        </Paper>
      </Stack>
    </Container>
  );
}
