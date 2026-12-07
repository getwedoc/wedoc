import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Box,
  Button,
  Checkbox,
  Code,
  Drawer,
  Group,
  Paper,
  Select,
  Stack,
  Tabs,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import {
  copyToClipboard,
  fetchOllamaModels,
  loadAiConfig,
  saveAiConfig,
  sendWedocAiChat,
  WedocAiConfig,
} from "@/features/wedoc/wedoc-api";

interface WedocAiDrawerProps {
  opened: boolean;
  onClose: () => void;
}

interface ChatMsg {
  role: "user" | "assistant" | "error";
  content: string;
  sources?: Array<{ id: string; title: string; slugId: string; spaceSlug: string }>;
}

export function WedocAiDrawer({ opened, onClose }: WedocAiDrawerProps) {
  const navigate = useNavigate();
  const [cfg, setCfg] = useState<WedocAiConfig>(() => loadAiConfig());
  const [messages, setMessages] = useState<ChatMsg[]>([
    {
      role: "assistant",
      content:
        "Ask anything across your WeDoc workspace. Supports free local Ollama or your own Gemini, Claude, or OpenAI API key.",
    },
  ]);
  const [prompt, setPrompt] = useState("");
  const [useRag, setUseRag] = useState(true);
  const [sending, setSending] = useState(false);
  const [ollamaInfo, setOllamaInfo] = useState("");
  const [saveNotice, setSaveNotice] = useState("");
  const [copiedLabel, setCopiedLabel] = useState("");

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
    try {
      const res = await sendWedocAiChat({
        prompt: clean,
        history,
        useWorkspaceRag: useRag,
        config: cfg,
      });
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
      setMessages((prev) => [
        ...prev,
        { role: "error", content: err?.message || "Could not reach WeDoc AI endpoint." },
      ]);
    } finally {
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
    setSaveNotice("Provider settings saved.");
    setTimeout(() => setSaveNotice(""), 2200);
  };

  const copyText = async (text: string, label: string) => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedLabel(label);
      setTimeout(() => setCopiedLabel(""), 2000);
    }
  };

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position="right"
      size={420}
      title="WeDoc AI & MCP Bridge"
      padding="md"
    >
      <Tabs defaultValue="chat">
        <Tabs.List grow mb="sm">
          <Tabs.Tab value="chat">Chat</Tabs.Tab>
          <Tabs.Tab value="providers">Providers</Tabs.Tab>
          <Tabs.Tab value="mcp">MCP Bridge</Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="chat">
          <Stack gap="sm" style={{ height: "calc(100vh - 150px)" }}>
            <Group gap={6} wrap="wrap">
              <Button
                size="compact-xs"
                variant="default"
                onClick={() => handleSend("Summarize the key topics across my workspace.")}
              >
                Summarize Workspace
              </Button>
              <Button
                size="compact-xs"
                variant="default"
                onClick={() => handleSend("List all open action items and tasks mentioned in my pages.")}
              >
                Extract Action Items
              </Button>
              <Button
                size="compact-xs"
                variant="default"
                onClick={() => handleSend("Suggest missing documentation pages we should write next.")}
              >
                Suggest Docs
              </Button>
            </Group>

            <Stack gap="xs" style={{ flex: 1, overflowY: "auto", paddingRight: 4 }}>
              {messages.map((m, i) => (
                <Paper
                  key={i}
                  p="sm"
                  radius="md"
                  withBorder
                  style={{
                    alignSelf: m.role === "user" ? "flex-end" : "stretch",
                    maxWidth: m.role === "user" ? "88%" : "100%",
                  }}
                >
                  <Text
                    size="sm"
                    style={{ whiteSpace: "pre-wrap" }}
                    c={m.role === "error" ? "red" : undefined}
                  >
                    {m.content}
                  </Text>
                  {m.sources && m.sources.length > 0 && (
                    <Group gap={6} mt="xs">
                      {m.sources.map((src) => (
                        <Button
                          key={src.id}
                          size="compact-xs"
                          variant="default"
                          onClick={() => {
                            navigate(`/s/${src.spaceSlug}/p/${src.slugId}`);
                            onClose();
                          }}
                        >
                          {src.title}
                        </Button>
                      ))}
                    </Group>
                  )}
                </Paper>
              ))}
            </Stack>

            <Box>
              <Checkbox
                size="xs"
                mb="xs"
                label="Search entire workspace (RAG)"
                checked={useRag}
                onChange={(e) => setUseRag(e.currentTarget.checked)}
              />
              <Group gap="xs" align="flex-end">
                <Textarea
                  style={{ flex: 1 }}
                  minRows={2}
                  maxRows={4}
                  placeholder="Ask WeDoc AI..."
                  value={prompt}
                  onChange={(e) => setPrompt(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                />
                <Button loading={sending} onClick={() => handleSend()}>
                  Send
                </Button>
              </Group>
            </Box>
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value="providers">
          <form onSubmit={handleSave}>
            <Stack gap="sm">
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

              {cfg.provider === "ollama" && (
                <>
                  <TextInput
                    label="Ollama Server URL"
                    value={cfg.ollamaUrl}
                    onChange={(e) => setCfg({ ...cfg, ollamaUrl: e.currentTarget.value })}
                  />
                  <Group align="flex-end" gap="xs">
                    <TextInput
                      style={{ flex: 1 }}
                      label="Model Name"
                      value={cfg.ollamaModel}
                      onChange={(e) => setCfg({ ...cfg, ollamaModel: e.currentTarget.value })}
                    />
                    <Button variant="default" onClick={handleDetectOllama}>
                      Detect Models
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
                    label="Gemini API Key"
                    type="password"
                    value={cfg.geminiApiKey}
                    onChange={(e) => setCfg({ ...cfg, geminiApiKey: e.currentTarget.value })}
                  />
                  <TextInput
                    label="Gemini Model"
                    value={cfg.geminiModel}
                    onChange={(e) => setCfg({ ...cfg, geminiModel: e.currentTarget.value })}
                  />
                </>
              )}

              {cfg.provider === "anthropic" && (
                <>
                  <TextInput
                    label="Anthropic API Key"
                    type="password"
                    value={cfg.anthropicApiKey}
                    onChange={(e) => setCfg({ ...cfg, anthropicApiKey: e.currentTarget.value })}
                  />
                  <TextInput
                    label="Claude Model"
                    value={cfg.anthropicModel}
                    onChange={(e) => setCfg({ ...cfg, anthropicModel: e.currentTarget.value })}
                  />
                </>
              )}

              {cfg.provider === "openai" && (
                <>
                  <TextInput
                    label="Base URL"
                    value={cfg.openaiBaseUrl}
                    onChange={(e) => setCfg({ ...cfg, openaiBaseUrl: e.currentTarget.value })}
                  />
                  <TextInput
                    label="API Key"
                    type="password"
                    value={cfg.openaiApiKey}
                    onChange={(e) => setCfg({ ...cfg, openaiApiKey: e.currentTarget.value })}
                  />
                  <TextInput
                    label="Model"
                    value={cfg.openaiModel}
                    onChange={(e) => setCfg({ ...cfg, openaiModel: e.currentTarget.value })}
                  />
                </>
              )}

              <Button type="submit" fullWidth mt="xs">
                Save Provider Settings
              </Button>
              {saveNotice && (
                <Text size="xs" c="dimmed">
                  {saveNotice}
                </Text>
              )}
            </Stack>
          </form>
        </Tabs.Panel>

        <Tabs.Panel value="mcp">
          <Stack gap="sm">
            <Paper p="sm" radius="md" withBorder>
              <Group justify="space-between" align="center">
                <Text size="sm" fw={700}>
                  WeDoc Desktop MCP
                </Text>
                <Code>wedoc · v2.6.2</Code>
              </Group>
              <Text size="xs" c="dimmed" mt={4}>
                8 live tools: workspace info, spaces, pages, search, read, knowledge graph, create space, and create page.
              </Text>
            </Paper>

            <Text size="xs" fw={700}>
              Claude Code CLI
            </Text>
            <Code block>{mcpCommand}</Code>
            <Button
              size="xs"
              variant="default"
              onClick={() => copyText(mcpCommand, "Copied Claude Code command")}
            >
              Copy Claude Code Command
            </Button>

            <Text size="xs" fw={700} mt="xs">
              Gemini CLI
            </Text>
            <Code block>{geminiCommand}</Code>
            <Button
              size="xs"
              variant="default"
              onClick={() => copyText(geminiCommand, "Copied Gemini CLI command")}
            >
              Copy Gemini CLI Command
            </Button>

            <Text size="xs" fw={700} mt="xs">
              Antigravity / Cursor / Claude Desktop JSON
            </Text>
            <Code block>{mcpJson}</Code>
            <Button
              size="xs"
              variant="default"
              onClick={() => copyText(mcpJson, "Copied MCP JSON config")}
            >
              Copy MCP JSON Config
            </Button>

            {copiedLabel && (
              <Text size="xs" c="dimmed">
                {copiedLabel}
              </Text>
            )}
          </Stack>
        </Tabs.Panel>
      </Tabs>
    </Drawer>
  );
}
