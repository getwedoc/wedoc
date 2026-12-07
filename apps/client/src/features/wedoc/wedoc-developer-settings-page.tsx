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

const DOCKER_COMMANDS = `git clone https://github.com/getwedoc/wedoc.git
cd wedoc
cp .env.example .env
# Set APP_SECRET (32+ random chars) and POSTGRES_PASSWORD in .env
docker compose up -d --build`;

export default function WedocDeveloperSettingsPage() {
  const [copied, setCopied] = useState(false);
  const [desktopInfo, setDesktopInfo] = useState<{
    version?: string;
    workspaceDir?: string;
    mode?: string;
  } | null>(null);

  const isDesktop =
    typeof window !== "undefined" && Boolean((window as any).wedocDesktop);

  useEffect(() => {
    if (!isDesktop) return;
    (window as any).wedocDesktop
      .getConfig?.()
      .then((cfg: any) => setDesktopInfo(cfg))
      .catch(() => {});
  }, [isDesktop]);

  const copyDocker = async () => {
    try {
      await navigator.clipboard.writeText(DOCKER_COMMANDS);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {}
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
              WeDoc v2.6.1
            </Badge>
          </Group>
          <Text size="sm" c="dimmed" mt={6}>
            Everyday users never need Docker — WeDoc Desktop runs completely locally out of the box. Developers and teams who want a dedicated always-on server can deploy WeDoc with Docker or connect to any remote instance here.
          </Text>
        </Box>

        {isDesktop && (
          <Paper p="lg" radius="md" withBorder>
            <Stack gap="sm">
              <Group justify="space-between" align="center">
                <Text fw={700} size="md">
                  Desktop Runtime &amp; Local Storage
                </Text>
                <Badge variant="filled" size="sm">
                  {desktopInfo?.mode === "remote" ? "Remote Server" : "Built-In Local"}
                </Badge>
              </Group>
              <Text size="xs" c="dimmed">
                Local Workspace Folder:{" "}
                <Code>{desktopInfo?.workspaceDir || "~/Documents/WeDoc"}</Code>
              </Text>
              <Group gap="sm" mt={4} wrap="wrap">
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => (window as any).wedocDesktop?.chooseWorkspaceFolder?.()}
                >
                  Choose Local Folder
                </Button>
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => (window as any).wedocDesktop?.revealWorkspaceFolder?.()}
                >
                  Reveal in Finder
                </Button>
                <Button
                  size="xs"
                  onClick={() => (window as any).wedocDesktop?.switchServer?.()}
                >
                  Connect Docker / Remote Server
                </Button>
              </Group>
            </Stack>
          </Paper>
        )}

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
