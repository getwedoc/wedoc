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
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { copyToClipboard } from "@/features/wedoc/wedoc-api";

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
  }, []);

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
      flashNotice("Opened local workspace folder in Finder.");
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
              WeDoc v2.6.2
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
                  ? `You are running WeDoc Desktop v${desktopInfo?.version || "1.0.0"} connected to a server. Install WeDoc Desktop v2.6.2+ to unlock local zero-Docker workspaces and Finder folder management.`
                  : "You are viewing WeDoc in a browser. Install WeDoc Desktop v2.6.2+ to create offline local workspaces saved directly in your Mac folders."}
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
                Reveal in Finder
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
