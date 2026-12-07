import React, { useState } from "react";
import {
  Badge,
  Box,
  Button,
  Code,
  Container,
  Divider,
  Group,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Tabs,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import {
  copyToClipboard,
  fetchOllamaModels,
  loadAiConfig,
  saveAiConfig,
  sendWedocAiChat,
  WedocAiConfig,
} from "@/features/wedoc/wedoc-api";

const WEDOC_APP_VERSION = "2.6.2";

const MCP_TOOLS = [
  {
    name: "get_workspace_info",
    desc: "Returns WeDoc version, workspace name, save folder, and live counts.",
  },
  {
    name: "list_spaces",
    desc: "Lists every folder (Space) in your WeDoc workspace.",
  },
  {
    name: "list_pages",
    desc: "Lists pages across all folders or inside a specific Space.",
  },
  {
    name: "search_pages",
    desc: "Full-text search across page titles and document content.",
  },
  {
    name: "read_page",
    desc: "Reads complete page text, metadata, and incoming backlinks.",
  },
  {
    name: "get_knowledge_graph",
    desc: "Returns workspace nodes, explicit backlinks, and parent links.",
  },
  {
    name: "create_space",
    desc: "Creates a new Space folder live inside WeDoc.",
  },
  {
    name: "create_page",
    desc: "Creates a new page live inside any WeDoc Space.",
  },
];

export default function WedocAiSettingsPage() {
  const [cfg, setCfg] = useState<WedocAiConfig>(() => loadAiConfig());
  const [ollamaInfo, setOllamaInfo] = useState("");
  const [saveNotice, setSaveNotice] = useState("");
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [copiedLabel, setCopiedLabel] = useState("");

  const claudeCliCommand =
    "claude mcp add wedoc -- node ~/Library/Application\\ Support/WeDoc/mcp-server.js";

  const geminiCliCommand =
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

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    saveAiConfig(cfg);
    setSaveNotice("AI provider settings saved locally.");
    setTimeout(() => setSaveNotice(""), 2500);
  };

  const handleDetectOllama = async () => {
    setOllamaInfo("Checking local Ollama server...");
    const res = await fetchOllamaModels(cfg.ollamaUrl);
    if (res.ok && res.models.length > 0) {
      const updated = { ...cfg, ollamaModel: res.models[0] };
      setCfg(updated);
      saveAiConfig(updated);
      setOllamaInfo(`Detected local models: ${res.models.join(", ")}`);
    } else {
      setOllamaInfo(
        res.error ||
          "No Ollama models found yet. Run `ollama pull llama3.2` in Terminal or switch to Gemini, Claude, or OpenAI.",
      );
    }
  };

  const handleTest = async () => {
    saveAiConfig(cfg);
    setTesting(true);
    setTestResult(null);
    try {
      const res = await sendWedocAiChat({
        prompt: "Reply with exactly: WeDoc AI connection successful.",
        history: [],
        useWorkspaceRag: false,
        config: cfg,
      });
      if (res.ok) {
        setTestResult({ ok: true, text: res.reply || "Connection succeeded." });
      } else {
        setTestResult({ ok: false, text: res.error || "Connection test failed." });
      }
    } catch (err: any) {
      setTestResult({
        ok: false,
        text: err?.message || "Could not reach configured AI provider.",
      });
    } finally {
      setTesting(false);
    }
  };

  const copyText = async (text: string, label: string) => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedLabel(label);
      setTimeout(() => setCopiedLabel(""), 2200);
    }
  };

  return (
    <Container size="md" py="xl">
      <Stack gap="lg">
        <Box>
          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <Title order={2} fw={700}>
              AI &amp; MCP
            </Title>
            <Badge variant="outline" size="md">
              WeDoc v{WEDOC_APP_VERSION} · Free Open-Source
            </Badge>
          </Group>
          <Text size="sm" c="dimmed" mt={6}>
            Run free local AI models via Ollama, connect your own Gemini, Claude, or OpenAI keys, and call WeDoc directly from external coding agents via MCP — just like Blender MCP.
          </Text>
        </Box>

        <Tabs defaultValue="mcp">
          <Tabs.List mb="md">
            <Tabs.Tab value="mcp">WeDoc MCP Server</Tabs.Tab>
            <Tabs.Tab value="providers">Local &amp; BYOK AI Providers</Tabs.Tab>
          </Tabs.List>

          <Tabs.Panel value="mcp">
            <Stack gap="md">
              {/* Clean Blender-MCP-style Server Banner */}
              <Paper p="lg" radius="md" withBorder>
                <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
                  <Box>
                    <Group gap="xs" align="center">
                      <Text fw={700} size="lg">
                        WeDoc Desktop MCP
                      </Text>
                      <Badge variant="filled" size="sm">
                        v{WEDOC_APP_VERSION}
                      </Badge>
                      <Badge variant="outline" size="sm">
                        Ready
                      </Badge>
                    </Group>
                    <Text size="xs" c="dimmed" mt={4}>
                      Server ID: <Code>wedoc</Code> · Transport: <Code>stdio (JSON-RPC 2.0)</Code> · Live Endpoint: <Code>{window.location.origin}</Code>
                    </Text>
                  </Box>
                </Group>

                <Divider my="md" />

                <Text size="xs" fw={700} tt="uppercase" c="dimmed" mb="xs">
                  Connect Your AI Client
                </Text>

                <Tabs defaultValue="claude" variant="outline">
                  <Tabs.List mb="sm">
                    <Tabs.Tab value="claude">Claude Code</Tabs.Tab>
                    <Tabs.Tab value="gemini">Gemini CLI</Tabs.Tab>
                    <Tabs.Tab value="json">Antigravity / Cursor / Desktop JSON</Tabs.Tab>
                  </Tabs.List>

                  <Tabs.Panel value="claude">
                    <Code block>{claudeCliCommand}</Code>
                    <Button
                      mt="xs"
                      size="xs"
                      variant="default"
                      onClick={() => copyText(claudeCliCommand, "Copied Claude Code command.")}
                    >
                      Copy Claude Code Command
                    </Button>
                  </Tabs.Panel>

                  <Tabs.Panel value="gemini">
                    <Code block>{geminiCliCommand}</Code>
                    <Button
                      mt="xs"
                      size="xs"
                      variant="default"
                      onClick={() => copyText(geminiCliCommand, "Copied Gemini CLI command.")}
                    >
                      Copy Gemini CLI Command
                    </Button>
                  </Tabs.Panel>

                  <Tabs.Panel value="json">
                    <Code block>{mcpJson}</Code>
                    <Button
                      mt="xs"
                      size="xs"
                      variant="default"
                      onClick={() => copyText(mcpJson, "Copied MCP JSON config.")}
                    >
                      Copy MCP JSON Config
                    </Button>
                  </Tabs.Panel>
                </Tabs>

                {copiedLabel && (
                  <Text size="xs" c="dimmed" mt="xs">
                    {copiedLabel}
                  </Text>
                )}
              </Paper>

              {/* Callable Tools Directory */}
              <Paper p="lg" radius="md" withBorder>
                <Group justify="space-between" align="center" mb="sm">
                  <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                    Callable WeDoc MCP Tools ({MCP_TOOLS.length})
                  </Text>
                  <Text size="xs" c="dimmed">
                    Example: "WeDoc, show workspace info and create a Release Notes page"
                  </Text>
                </Group>
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                  {MCP_TOOLS.map((tool) => (
                    <Paper key={tool.name} p="sm" radius="sm" withBorder>
                      <Text size="xs" fw={700} ff="monospace">
                        wedoc.{tool.name}
                      </Text>
                      <Text size="xs" c="dimmed" mt={2}>
                        {tool.desc}
                      </Text>
                    </Paper>
                  ))}
                </SimpleGrid>
              </Paper>
            </Stack>
          </Tabs.Panel>

          <Tabs.Panel value="providers">
            <Paper p="lg" radius="md" withBorder>
              <form onSubmit={handleSave}>
                <Stack gap="md">
                  <Select
                    label="Active AI Provider"
                    description="Choose a free local model runner or your own API key."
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
                      {
                        value: "openai",
                        label: "OpenAI / LM Studio / Local OpenAI-Compatible",
                      },
                    ]}
                  />

                  {cfg.provider === "ollama" && (
                    <>
                      <TextInput
                        label="Ollama Server URL"
                        value={cfg.ollamaUrl}
                        onChange={(e) =>
                          setCfg({ ...cfg, ollamaUrl: e.currentTarget.value })
                        }
                      />
                      <Group align="flex-end" gap="sm">
                        <TextInput
                          style={{ flex: 1 }}
                          label="Local Model Name"
                          placeholder="llama3.2"
                          value={cfg.ollamaModel}
                          onChange={(e) =>
                            setCfg({ ...cfg, ollamaModel: e.currentTarget.value })
                          }
                        />
                        <Button variant="default" onClick={handleDetectOllama}>
                          Detect Local Models
                        </Button>
                      </Group>
                      {ollamaInfo && (
                        <Text size="xs" c="dimmed">
                          {ollamaInfo}
                        </Text>
                      )}
                    </>
                  )}

                  {cfg.provider === "gemini" && (
                    <>
                      <TextInput
                        label="Google Gemini API Key"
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
                    </>
                  )}

                  {cfg.provider === "anthropic" && (
                    <>
                      <TextInput
                        label="Anthropic Claude API Key"
                        type="password"
                        value={cfg.anthropicApiKey}
                        onChange={(e) =>
                          setCfg({
                            ...cfg,
                            anthropicApiKey: e.currentTarget.value,
                          })
                        }
                      />
                      <TextInput
                        label="Claude Model"
                        value={cfg.anthropicModel}
                        onChange={(e) =>
                          setCfg({
                            ...cfg,
                            anthropicModel: e.currentTarget.value,
                          })
                        }
                      />
                    </>
                  )}

                  {cfg.provider === "openai" && (
                    <>
                      <TextInput
                        label="Base URL (OpenAI, LM Studio, or vLLM)"
                        value={cfg.openaiBaseUrl}
                        onChange={(e) =>
                          setCfg({
                            ...cfg,
                            openaiBaseUrl: e.currentTarget.value,
                          })
                        }
                      />
                      <TextInput
                        label="API Key (optional for local LM Studio)"
                        type="password"
                        value={cfg.openaiApiKey}
                        onChange={(e) =>
                          setCfg({
                            ...cfg,
                            openaiApiKey: e.currentTarget.value,
                          })
                        }
                      />
                      <TextInput
                        label="Model Name"
                        value={cfg.openaiModel}
                        onChange={(e) =>
                          setCfg({ ...cfg, openaiModel: e.currentTarget.value })
                        }
                      />
                    </>
                  )}

                  <Divider />

                  <Group justify="space-between" align="center">
                    <Group gap="sm">
                      <Button type="submit">Save Provider Settings</Button>
                      <Button
                        variant="default"
                        loading={testing}
                        onClick={handleTest}
                      >
                        Test Connection
                      </Button>
                    </Group>
                    {saveNotice && (
                      <Text size="xs" c="dimmed">
                        {saveNotice}
                      </Text>
                    )}
                  </Group>

                  {testResult && (
                    <Paper p="sm" radius="md" withBorder>
                      <Text size="xs" fw={700} mb={4}>
                        {testResult.ok ? "Connection Verified" : "Connection Failed"}
                      </Text>
                      <Text
                        size="xs"
                        c={testResult.ok ? "dimmed" : "red"}
                        style={{ whiteSpace: "pre-wrap" }}
                      >
                        {testResult.text}
                      </Text>
                    </Paper>
                  )}
                </Stack>
              </form>
            </Paper>
          </Tabs.Panel>
        </Tabs>
      </Stack>
    </Container>
  );
}
