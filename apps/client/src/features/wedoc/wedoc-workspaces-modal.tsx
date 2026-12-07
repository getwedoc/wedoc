import React, { useEffect, useState } from "react";
import {
  Badge,
  Box,
  Button,
  Code,
  Group,
  Modal,
  Paper,
  Stack,
  Tabs,
  Text,
  TextInput,
} from "@mantine/core";

export type WorkspacesModalTab = "create" | "local" | "remote";

interface LocalWorkspaceItem {
  id: string;
  name: string;
  folder: string;
  lastOpened?: string;
}

interface SavedServerItem {
  url: string;
  name?: string;
}

interface DesktopConfig {
  version?: string;
  mode?: "local" | "remote";
  activeServer?: string | null;
  workspaceDir?: string;
  workspaceName?: string;
  workspacesBaseDir?: string;
  localWorkspaces?: LocalWorkspaceItem[];
  savedServers?: SavedServerItem[];
  capabilities?: {
    multiWorkspace?: boolean;
    localFolders?: boolean;
  };
}

interface WedocWorkspacesModalProps {
  opened: boolean;
  initialTab?: WorkspacesModalTab;
  onClose: () => void;
}

function sanitizeFolderPreview(raw: string): string {
  const clean = String(raw || "")
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 72);
  return clean || "New Workspace";
}

export function WedocWorkspacesModal({
  opened,
  initialTab = "create",
  onClose,
}: WedocWorkspacesModalProps) {
  const [activeTab, setActiveTab] = useState<string>(initialTab);
  const [cfg, setCfg] = useState<DesktopConfig | null>(null);
  const [workspaceName, setWorkspaceName] = useState("");
  const [parentDir, setParentDir] = useState("");
  const [serverUrl, setServerUrl] = useState("");
  const [serverLabel, setServerLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: "info" | "error"; text: string } | null>(
    null,
  );

  const desktop: any =
    typeof window !== "undefined" ? (window as any).wedocDesktop : null;
  const supportsMultiWorkspace = Boolean(
    desktop && typeof desktop.createWorkspace === "function",
  );
  const supportsLegacyServerPicker = Boolean(
    desktop &&
      (typeof desktop.switchServer === "function" ||
        typeof desktop.openServerPicker === "function"),
  );

  const loadDesktopConfig = async () => {
    if (!desktop?.getConfig) return;
    try {
      const next = await desktop.getConfig();
      setCfg(next || null);
      if (next?.workspacesBaseDir) {
        setParentDir(next.workspacesBaseDir);
      }
    } catch {}
  };

  useEffect(() => {
    if (!opened) return;
    setActiveTab(initialTab);
    setStatusMsg(null);
    loadDesktopConfig();
  }, [opened, initialTab]);

  const previewFolder = `${(parentDir || "~/Documents/WeDoc Workspaces").replace(/\/+$/, "")}/${sanitizeFolderPreview(workspaceName)}`;

  const handleChooseParent = async () => {
    if (!desktop?.chooseParentFolder) return;
    const res = await desktop.chooseParentFolder();
    if (res?.ok && res.parentDir) {
      setParentDir(res.parentDir);
    }
  };

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = workspaceName.trim();
    if (!clean) {
      setStatusMsg({ type: "error", text: "Enter a workspace name first." });
      return;
    }
    if (!supportsMultiWorkspace) {
      setStatusMsg({
        type: "error",
        text: "Install WeDoc Desktop v2.6.2+ to create local workspaces.",
      });
      return;
    }
    setBusy(true);
    setStatusMsg({
      type: "info",
      text: `Creating "${clean}" and starting a fresh local workspace...`,
    });
    try {
      const res = await desktop.createWorkspace({
        name: clean,
        parentDir: parentDir || undefined,
      });
      if (!res?.ok) {
        setStatusMsg({
          type: "error",
          text: res?.error || "Could not create local workspace.",
        });
        setBusy(false);
      } else {
        onClose();
      }
    } catch (err: any) {
      setStatusMsg({
        type: "error",
        text: err?.message || "Failed to create local workspace.",
      });
      setBusy(false);
    }
  };

  const handleSwitchWorkspace = async (folder: string) => {
    if (!desktop?.switchWorkspace) return;
    setBusy(true);
    setStatusMsg({ type: "info", text: "Switching workspace..." });
    try {
      const res = await desktop.switchWorkspace(folder);
      if (!res?.ok) {
        setStatusMsg({ type: "error", text: res?.error || "Could not switch workspace." });
        setBusy(false);
      } else {
        onClose();
      }
    } catch (err: any) {
      setStatusMsg({ type: "error", text: err?.message || "Could not switch workspace." });
      setBusy(false);
    }
  };

  const handleOpenExistingFolder = async () => {
    if (!desktop?.openExistingWorkspaceFolder) return;
    setBusy(true);
    const res = await desktop.openExistingWorkspaceFolder();
    setBusy(false);
    if (res?.ok) onClose();
  };

  const handleRevealFolder = async (folder?: string) => {
    if (!desktop?.revealWorkspaceFolder) return;
    await desktop.revealWorkspaceFolder(folder);
  };

  const handleRemoveLocal = async (folder: string) => {
    if (!desktop?.removeLocalWorkspace) return;
    await desktop.removeLocalWorkspace(folder);
    await loadDesktopConfig();
  };

  const handleConnectRemote = async (urlToConnect: string, label?: string) => {
    if (!desktop?.connectServer) {
      if (supportsLegacyServerPicker) {
        (desktop.switchServer || desktop.openServerPicker)();
      }
      return;
    }
    setBusy(true);
    setStatusMsg({ type: "info", text: "Checking server connection..." });
    try {
      const res = await desktop.connectServer({ url: urlToConnect, name: label });
      if (!res?.ok) {
        setStatusMsg({ type: "error", text: res?.error || "Could not connect to server." });
        setBusy(false);
      } else {
        onClose();
      }
    } catch (err: any) {
      setStatusMsg({ type: "error", text: err?.message || "Connection failed." });
      setBusy(false);
    }
  };

  const handleRemoveServer = async (url: string) => {
    if (!desktop?.removeServer) return;
    await desktop.removeServer(url);
    await loadDesktopConfig();
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title="WeDoc Workspaces"
      centered
      size="lg"
    >
      <Stack gap="md">
        {!supportsMultiWorkspace && (
          <Paper p="md" radius="md" withBorder>
            <Stack gap="xs">
              <Text size="sm" fw={700}>
                {desktop
                  ? `Older WeDoc Desktop Detected (v${cfg?.version || "1.0"})`
                  : "Web Browser Session"}
              </Text>
              <Text size="xs" c="dimmed">
                Local multi-workspace creation and macOS Finder folders require WeDoc Desktop v2.6.2 or newer. Install the latest desktop release from GitHub to create unlimited offline workspaces automatically saved to your local folders.
              </Text>
              <Group gap="xs" mt={4}>
                <Button
                  size="xs"
                  component="a"
                  href="https://github.com/getwedoc/wedoc/releases/latest"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Download WeDoc Desktop v2.6.2
                </Button>
                {supportsLegacyServerPicker && (
                  <Button
                    size="xs"
                    variant="default"
                    onClick={() => (desktop.switchServer || desktop.openServerPicker)()}
                  >
                    Open Server Picker
                  </Button>
                )}
              </Group>
            </Stack>
          </Paper>
        )}

        <Tabs value={activeTab} onChange={(v) => setActiveTab(v || "create")}>
          <Tabs.List grow mb="md">
            <Tabs.Tab value="create">Create New Workspace</Tabs.Tab>
            <Tabs.Tab value="local">Local Workspaces</Tabs.Tab>
            <Tabs.Tab value="remote">Docker / Remote Server</Tabs.Tab>
          </Tabs.List>

          <Tabs.Panel value="create">
            <form onSubmit={handleCreateWorkspace}>
              <Stack gap="sm">
                <Text size="xs" c="dimmed">
                  Creates a completely fresh, independent WeDoc workspace (its own folders, pages, knowledge graph, and attachments) saved automatically into a local folder named after your workspace.
                </Text>

                <TextInput
                  label="Workspace Name"
                  placeholder="e.g. Client Projects, Personal Study, Startup Docs"
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.currentTarget.value)}
                  disabled={!supportsMultiWorkspace || busy}
                  required
                />

                <Box>
                  <Text size="xs" fw={600} mb={4}>
                    Save Inside Local Folder
                  </Text>
                  <Group gap="xs" align="center" wrap="nowrap">
                    <Code style={{ flex: 1, padding: "8px 10px", wordBreak: "break-all" }}>
                      {parentDir || "~/Documents/WeDoc Workspaces"}
                    </Code>
                    <Button
                      size="xs"
                      variant="default"
                      onClick={handleChooseParent}
                      disabled={!supportsMultiWorkspace || busy}
                    >
                      Choose Location
                    </Button>
                  </Group>
                </Box>

                <Paper p="sm" radius="md" withBorder>
                  <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                    Auto-Created Workspace Folder
                  </Text>
                  <Code mt={4} style={{ display: "block", wordBreak: "break-all" }}>
                    {previewFolder}
                  </Code>
                  <Text size="xs" c="dimmed" mt={4}>
                    Readable Markdown copies of every page are automatically saved inside Pages/.
                  </Text>
                </Paper>

                <Button
                  type="submit"
                  fullWidth
                  loading={busy}
                  disabled={!supportsMultiWorkspace}
                >
                  Create &amp; Open Workspace
                </Button>
              </Stack>
            </form>
          </Tabs.Panel>

          <Tabs.Panel value="local">
            <Stack gap="sm">
              {(cfg?.localWorkspaces || []).length === 0 ? (
                <Text size="sm" c="dimmed">
                  No local workspaces recorded yet.
                </Text>
              ) : (
                (cfg?.localWorkspaces || []).map((ws) => {
                  const isActive =
                    cfg?.mode !== "remote" && cfg?.workspaceDir === ws.folder;
                  return (
                    <Paper key={ws.folder} p="sm" radius="md" withBorder>
                      <Group justify="space-between" align="center" gap="sm" wrap="nowrap">
                        <Box style={{ minWidth: 0, flex: 1 }}>
                          <Group gap="xs" align="center">
                            <Text size="sm" fw={600} lineClamp={1}>
                              {ws.name}
                            </Text>
                            {isActive && (
                              <Badge size="xs" variant="filled">
                                Active
                              </Badge>
                            )}
                          </Group>
                          <Text size="xs" c="dimmed" lineClamp={1}>
                            {ws.folder}
                          </Text>
                        </Box>
                        <Group gap={6} wrap="nowrap">
                          {!isActive && (
                            <Button
                              size="compact-xs"
                              loading={busy}
                              disabled={!supportsMultiWorkspace}
                              onClick={() => handleSwitchWorkspace(ws.folder)}
                            >
                              Open
                            </Button>
                          )}
                          <Button
                            size="compact-xs"
                            variant="default"
                            disabled={!supportsMultiWorkspace}
                            onClick={() => handleRevealFolder(ws.folder)}
                          >
                            Finder
                          </Button>
                          {!isActive && (
                            <Button
                              size="compact-xs"
                              variant="default"
                              disabled={!supportsMultiWorkspace}
                              onClick={() => handleRemoveLocal(ws.folder)}
                            >
                              Remove
                            </Button>
                          )}
                        </Group>
                      </Group>
                    </Paper>
                  );
                })
              )}

              <Button
                variant="default"
                fullWidth
                disabled={!supportsMultiWorkspace || busy}
                onClick={handleOpenExistingFolder}
              >
                Open Existing Local Workspace Folder...
              </Button>
            </Stack>
          </Tabs.Panel>

          <Tabs.Panel value="remote">
            <Stack gap="sm">
              <Text size="xs" c="dimmed">
                Connect WeDoc Desktop to a self-hosted Docker server (for example http://localhost:3000) or a teammate's Wi-Fi workspace.
              </Text>
              <TextInput
                label="Server URL"
                placeholder="https://docs.company.com or http://localhost:3000"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.currentTarget.value)}
                disabled={!desktop || busy}
              />
              <TextInput
                label="Label (optional)"
                placeholder="Team Docker Server"
                value={serverLabel}
                onChange={(e) => setServerLabel(e.currentTarget.value)}
                disabled={!desktop || busy}
              />
              <Button
                loading={busy}
                disabled={!desktop || !serverUrl.trim()}
                onClick={() => handleConnectRemote(serverUrl, serverLabel)}
              >
                Connect Server
              </Button>

              {(cfg?.savedServers || []).length > 0 && (
                <Stack gap="xs" mt="xs">
                  <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                    Saved Servers
                  </Text>
                  {(cfg?.savedServers || []).map((srv) => (
                    <Paper key={srv.url} p="xs" radius="md" withBorder>
                      <Group justify="space-between" gap="xs" wrap="nowrap">
                        <Box style={{ minWidth: 0, flex: 1 }}>
                          <Text size="xs" fw={600} lineClamp={1}>
                            {srv.name || srv.url}
                          </Text>
                          <Text size="xs" c="dimmed" lineClamp={1}>
                            {srv.url}
                          </Text>
                        </Box>
                        <Group gap={6} wrap="nowrap">
                          <Button
                            size="compact-xs"
                            variant="default"
                            onClick={() => handleConnectRemote(srv.url, srv.name)}
                          >
                            Connect
                          </Button>
                          <Button
                            size="compact-xs"
                            variant="default"
                            onClick={() => handleRemoveServer(srv.url)}
                          >
                            Remove
                          </Button>
                        </Group>
                      </Group>
                    </Paper>
                  ))}
                </Stack>
              )}
            </Stack>
          </Tabs.Panel>
        </Tabs>

        {statusMsg && (
          <Text size="xs" c={statusMsg.type === "error" ? "red" : "dimmed"}>
            {statusMsg.text}
          </Text>
        )}
      </Stack>
    </Modal>
  );
}
