import React, { useEffect, useRef, useState } from "react";
import {
  Badge,
  Box,
  Button,
  Code,
  Container,
  Divider,
  Group,
  Modal,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Tabs,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import {
  IconDownload,
  IconEdit,
  IconPlus,
  IconTrash,
  IconUpload,
  IconWand,
} from "@tabler/icons-react";
import {
  copyToClipboard,
  deleteAiSkill,
  fetchAiSkills,
  fetchOllamaModels,
  importAiSkills,
  loadAiConfig,
  saveAiConfig,
  sendWedocAiChat,
  toggleAiSkill,
  upsertAiSkill,
  WedocAiConfig,
  WedocAiSkill,
  WedocSkillCategory,
} from "@/features/wedoc/wedoc-api";
import { buildMcpSnippets } from "@/features/wedoc/wedoc-platform";

const WEDOC_APP_VERSION = "2.6.5";

const MCP_TOOLS = [
  { name: "get_workspace_info", desc: "Returns WeDoc version, workspace name, save folder, and live counts." },
  { name: "list_workspaces", desc: "Lists all local WeDoc workspaces saved on your computer." },
  { name: "create_workspace", desc: "Creates a new isolated local WeDoc workspace in your chosen folder." },
  { name: "list_spaces", desc: "Lists every folder (Space) in your active WeDoc workspace." },
  { name: "create_space", desc: "Creates a new Space folder live inside WeDoc." },
  { name: "update_space", desc: "Renames or updates the description of an existing Space." },
  { name: "delete_space", desc: "Moves an existing Space to Trash (recoverable)." },
  { name: "list_pages", desc: "Lists pages across all folders or inside a specific Space." },
  { name: "search_pages", desc: "Full-text search across page titles and document content." },
  { name: "read_page", desc: "Reads complete page text, metadata, and incoming backlinks." },
  { name: "create_page", desc: "Creates a rich Markdown page live inside any WeDoc Space." },
  { name: "update_page", desc: "Edits, replaces, appends, or prepends rich Markdown live on any page." },
  { name: "move_page", desc: "Moves an existing page into a different Space." },
  { name: "delete_page", desc: "Soft-deletes a page into Trash (recoverable)." },
  { name: "get_knowledge_graph", desc: "Returns workspace nodes, explicit backlinks, and parent links." },
  { name: "deep_web_research", desc: "Runs autonomous browser-use Chromium deep web research with local or cloud models." },
  { name: "web_search", desc: "Runs live web search for up-to-date research sources and docs." },
  { name: "browser_navigate", desc: "Opens ANY live website inside WeDoc's Chromium browser and indexes elements [1..65]." },
  { name: "browser_click", desc: "Clicks an indexed element [1..65] on the live webpage with animated AI cursor." },
  { name: "browser_type", desc: "Types into search/form inputs on the live webpage and optionally submits." },
  { name: "browser_scroll", desc: "Scrolls live webpages down or up like a human." },
  { name: "browser_press_key", desc: "Presses Enter, Escape, Tab, or Arrow keys on the live webpage." },
  { name: "browser_back", desc: "Navigates back in WeDoc's live browser history." },
  { name: "browser_inspect", desc: "Re-scans live DOM interactive elements and visible viewport text." },
  { name: "browser_extract", desc: "Extracts complete JS-rendered text, headings, and links from the active page." },
  { name: "take_web_screenshot", desc: "Captures viewable PNG webpage screenshots into your workspace Screenshots folder." },
  { name: "download_web_file", desc: "Downloads PDFs, images, datasets, and files straight into your workspace Downloads." },
  { name: "extract_page_media", desc: "Extracts viewable images with source URLs and downloadable files from any webpage." },
  { name: "browse_url", desc: "Fetches and extracts readable content and links from any webpage URL." },
  { name: "list_skills", desc: "Lists active built-in and imported WeDoc AI Skills." },
];

const CATEGORY_LABELS: Record<WedocSkillCategory, string> = {
  research: "Research",
  writing: "Writing",
  editing: "Editing",
  workspace: "Workspace",
  custom: "Custom",
};

interface SkillDraft {
  id?: string;
  name: string;
  category: WedocSkillCategory;
  description: string;
  triggersText: string;
  instructions: string;
}

const EMPTY_DRAFT: SkillDraft = {
  name: "",
  category: "research",
  description: "",
  triggersText: "",
  instructions: "",
};

export default function WedocAiSettingsPage() {
  const [cfg, setCfg] = useState<WedocAiConfig>(() => loadAiConfig());
  const [ollamaInfo, setOllamaInfo] = useState("");
  const [saveNotice, setSaveNotice] = useState("");
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [copiedLabel, setCopiedLabel] = useState("");

  // Skills state
  const [skills, setSkills] = useState<WedocAiSkill[]>([]);
  const [skillFilter, setSkillFilter] = useState<string>("all");
  const [skillNotice, setSkillNotice] = useState("");
  const [importingSkill, setImportingSkill] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [draft, setDraft] = useState<SkillDraft>(EMPTY_DRAFT);
  const [savingSkill, setSavingSkill] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    fetchAiSkills()
      .then((res) => {
        if (res?.ok && Array.isArray(res.skills)) {
          setSkills(res.skills);
        }
      })
      .catch(() => {});
  }, []);

  const [mcpMeta, setMcpMeta] = useState<{ path?: string; platform?: string }>({});

  useEffect(() => {
    const desktop = (window as any).wedocDesktop;
    if (desktop && typeof desktop.getConfig === "function") {
      desktop
        .getConfig()
        .then((info: any) => {
          if (info?.mcpServerPath || info?.platform) {
            setMcpMeta({ path: info.mcpServerPath, platform: info.platform });
          }
        })
        .catch(() => {});
    }
  }, []);

  const { claudeCliCommand, geminiCliCommand, mcpJson } = buildMcpSnippets(
    mcpMeta.path,
    mcpMeta.platform,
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
        enableTools: false,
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

  // Skills handlers
  const handleFilesImport = async (files: FileList | File[]) => {
    const arr = Array.from(files || []);
    if (arr.length === 0) return;
    setImportingSkill(true);
    setSkillNotice("");
    let totalImported = 0;
    try {
      for (const file of arr) {
        const text = await file.text();
        const res = await importAiSkills(text, file.name);
        if (res?.ok) {
          totalImported += res.imported?.length || 0;
          if (Array.isArray(res.skills)) setSkills(res.skills);
        }
      }
      setSkillNotice(
        totalImported > 0
          ? `Imported ${totalImported} AI skill${totalImported === 1 ? "" : "s"} and activated immediately.`
          : "No valid skills found in selected file(s).",
      );
    } catch (err: any) {
      setSkillNotice(err?.message || "Failed to import skill file.");
    } finally {
      setImportingSkill(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleToggleSkill = async (skill: WedocAiSkill, enabled: boolean) => {
    setSkills((prev) => prev.map((s) => (s.id === skill.id ? { ...s, enabled } : s)));
    try {
      const res = await toggleAiSkill(skill.id, enabled);
      if (res?.skills) setSkills(res.skills);
    } catch {}
  };

  const handleDeleteSkill = async (skill: WedocAiSkill) => {
    try {
      const res = await deleteAiSkill(skill.id);
      if (res?.skills) setSkills(res.skills);
      setSkillNotice(
        skill.isDefault ? `Disabled built-in skill "${skill.name}".` : `Deleted skill "${skill.name}".`,
      );
    } catch {}
  };

  const handleExportSkill = (skill: WedocAiSkill) => {
    const md = [
      "---",
      `name: ${skill.name}`,
      `category: ${skill.category}`,
      `description: ${skill.description}`,
      skill.triggers.length ? `triggers: [${skill.triggers.join(", ")}]` : "",
      "---",
      "",
      skill.instructions,
      "",
    ]
      .filter((line, idx, arr) => !(line === "" && arr[idx - 1] === "---"))
      .join("\n");
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${skill.slug || "skill"}.SKILL.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const openCreateSkill = () => {
    setDraft(EMPTY_DRAFT);
    setEditorOpen(true);
  };

  const openEditSkill = (skill: WedocAiSkill) => {
    setDraft({
      id: skill.id,
      name: skill.name,
      category: skill.category,
      description: skill.description,
      triggersText: skill.triggers.join(", "),
      instructions: skill.instructions,
    });
    setEditorOpen(true);
  };

  const handleSaveSkillDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim() || !draft.instructions.trim()) return;
    setSavingSkill(true);
    try {
      const triggers = draft.triggersText
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await upsertAiSkill({
        id: draft.id,
        name: draft.name.trim(),
        category: draft.category,
        description: draft.description.trim(),
        triggers,
        instructions: draft.instructions.trim(),
        enabled: true,
      });
      if (res?.skills) setSkills(res.skills);
      setEditorOpen(false);
      setSkillNotice(`Saved skill "${draft.name.trim()}".`);
    } finally {
      setSavingSkill(false);
    }
  };

  const filteredSkills =
    skillFilter === "all" ? skills : skills.filter((s) => s.category === skillFilter);
  const enabledCount = skills.filter((s) => s.enabled).length;

  return (
    <Container size="md" py="xl">
      <Stack gap="lg">
        <Box>
          <Group justify="space-between" align="center" wrap="wrap" gap="xs">
            <Title order={2} fw={700}>
              AI, Skills &amp; MCP
            </Title>
            <Badge variant="outline" size="md">
              WeDoc v{WEDOC_APP_VERSION} · Free Open-Source
            </Badge>
          </Group>
          <Text size="sm" c="dimmed" mt={6}>
            Import custom AI skills for research, writing, and editing, configure free local Ollama or BYOK providers, and connect external coding agents via WeDoc Desktop MCP.
          </Text>
        </Box>

        <Tabs defaultValue="skills">
          <Tabs.List mb="md">
            <Tabs.Tab value="skills">AI Skills ({enabledCount} active)</Tabs.Tab>
            <Tabs.Tab value="mcp">WeDoc MCP Server ({MCP_TOOLS.length} tools)</Tabs.Tab>
            <Tabs.Tab value="providers">Local &amp; BYOK AI Providers</Tabs.Tab>
          </Tabs.List>

          {/* AI SKILLS MANAGER TAB */}
          <Tabs.Panel value="skills">
            <Stack gap="md">
              {/* Drag & Drop / File Importer */}
              <Paper
                p="lg"
                radius="md"
                withBorder
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  if (e.dataTransfer?.files?.length) {
                    handleFilesImport(e.dataTransfer.files);
                  }
                }}
                style={{
                  borderStyle: "dashed",
                  borderWidth: dragActive ? 2 : 1,
                }}
              >
                <Group justify="space-between" align="center" wrap="wrap" gap="sm">
                  <Box style={{ flex: 1, minWidth: 220 }}>
                    <Group gap="xs" align="center">
                      <IconWand size={18} />
                      <Text fw={700} size="md">
                        Import AI Skills
                      </Text>
                      <Badge size="xs" variant="default">
                        SKILL.md · .md · .txt · .json
                      </Badge>
                    </Group>
                    <Text size="xs" c="dimmed" mt={4}>
                      Drop any Agent Skill file (`SKILL.md` with YAML frontmatter, Markdown guide, or JSON skill pack) here to teach WeDoc AI specialized research, writing, or domain workflows.
                    </Text>
                  </Box>

                  <Group gap="xs">
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept=".md,.markdown,.txt,.json"
                      style={{ display: "none" }}
                      onChange={(e) => {
                        if (e.target.files?.length) {
                          handleFilesImport(e.target.files);
                        }
                      }}
                    />
                    <Button
                      size="xs"
                      variant="filled"
                      loading={importingSkill}
                      leftSection={<IconUpload size={14} />}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Import Skill File
                    </Button>
                    <Button
                      size="xs"
                      variant="default"
                      leftSection={<IconPlus size={14} />}
                      onClick={openCreateSkill}
                    >
                      New Skill
                    </Button>
                  </Group>
                </Group>

                {skillNotice && (
                  <Text size="xs" fw={600} mt="sm">
                    {skillNotice}
                  </Text>
                )}
              </Paper>

              {/* Category Filter Pills */}
              <Group gap={6} wrap="wrap">
                {["all", "research", "writing", "editing", "workspace", "custom"].map((cat) => (
                  <Button
                    key={cat}
                    size="compact-xs"
                    radius="xl"
                    variant={skillFilter === cat ? "filled" : "default"}
                    onClick={() => setSkillFilter(cat)}
                  >
                    {cat === "all"
                      ? `All (${skills.length})`
                      : CATEGORY_LABELS[cat as WedocSkillCategory]}
                  </Button>
                ))}
              </Group>

              {/* Skill Cards Grid */}
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                {filteredSkills.map((skill) => (
                  <Paper key={skill.id} p="md" radius="md" withBorder>
                    <Stack gap="xs" justify="space-between" style={{ height: "100%" }}>
                      <Box>
                        <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                          <Box style={{ minWidth: 0 }}>
                            <Text size="sm" fw={700} lh={1.3}>
                              {skill.name}
                            </Text>
                            <Group gap={5} mt={4}>
                              <Badge size="xs" variant="default">
                                {CATEGORY_LABELS[skill.category] || "Custom"}
                              </Badge>
                              {skill.isDefault ? (
                                <Badge size="xs" variant="outline">
                                  Built-in
                                </Badge>
                              ) : (
                                <Badge size="xs" variant="outline">
                                  Imported
                                </Badge>
                              )}
                            </Group>
                          </Box>

                          <Switch
                            size="sm"
                            checked={skill.enabled}
                            onChange={(e) => handleToggleSkill(skill, e.currentTarget.checked)}
                            aria-label={`Toggle ${skill.name}`}
                          />
                        </Group>

                        <Text size="xs" c="dimmed" mt="xs" style={{ lineHeight: 1.45 }}>
                          {skill.description}
                        </Text>

                        {skill.triggers.length > 0 && (
                          <Text size="xs" c="dimmed" mt={6} truncate>
                            Triggers: {skill.triggers.join(", ")}
                          </Text>
                        )}
                      </Box>

                      <Group gap={6} mt="xs">
                        <Button
                          size="compact-xs"
                          variant="default"
                          leftSection={<IconEdit size={12} />}
                          onClick={() => openEditSkill(skill)}
                        >
                          Edit
                        </Button>
                        <Button
                          size="compact-xs"
                          variant="default"
                          leftSection={<IconDownload size={12} />}
                          onClick={() => handleExportSkill(skill)}
                        >
                          Export .md
                        </Button>
                        {!skill.isDefault && (
                          <Button
                            size="compact-xs"
                            variant="subtle"
                            color="red"
                            leftSection={<IconTrash size={12} />}
                            onClick={() => handleDeleteSkill(skill)}
                          >
                            Delete
                          </Button>
                        )}
                      </Group>
                    </Stack>
                  </Paper>
                ))}
              </SimpleGrid>
            </Stack>
          </Tabs.Panel>

          {/* MCP SERVER TAB */}
          <Tabs.Panel value="mcp">
            <Stack gap="md">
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

              <Paper p="lg" radius="md" withBorder>
                <Group justify="space-between" align="center" mb="sm">
                  <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                    Callable WeDoc MCP Tools ({MCP_TOOLS.length})
                  </Text>
                  <Text size="xs" c="dimmed">
                    Full workspace, space, live page edit, research, and skill tools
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

          {/* PROVIDERS TAB */}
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

      {/* Create / Edit Skill Modal */}
      <Modal
        opened={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={draft.id ? "Edit AI Skill" : "Create New AI Skill"}
        size="lg"
      >
        <form onSubmit={handleSaveSkillDraft}>
          <Stack gap="sm">
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <TextInput
                label="Skill Name"
                placeholder="Medical Literature Reviewer"
                required
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.currentTarget.value })}
              />
              <Select
                label="Category"
                value={draft.category}
                onChange={(v) =>
                  setDraft({ ...draft, category: (v as WedocSkillCategory) || "custom" })
                }
                data={[
                  { value: "research", label: "Research" },
                  { value: "writing", label: "Writing" },
                  { value: "editing", label: "Editing" },
                  { value: "workspace", label: "Workspace" },
                  { value: "custom", label: "Custom" },
                ]}
              />
            </SimpleGrid>

            <TextInput
              label="Short Description"
              placeholder="What this skill helps WeDoc AI excel at..."
              value={draft.description}
              onChange={(e) => setDraft({ ...draft, description: e.currentTarget.value })}
            />

            <TextInput
              label="Trigger Keywords (comma-separated)"
              placeholder="research, citations, paper, summarize"
              value={draft.triggersText}
              onChange={(e) => setDraft({ ...draft, triggersText: e.currentTarget.value })}
            />

            <Textarea
              label="Skill Instructions"
              description="Step-by-step workflow and quality rules WeDoc AI follows when this skill is enabled."
              minRows={7}
              autosize
              required
              placeholder="1. Search authoritative sources with web_search and browse_url..."
              value={draft.instructions}
              onChange={(e) => setDraft({ ...draft, instructions: e.currentTarget.value })}
            />

            <Group justify="flex-end" mt="xs">
              <Button variant="default" onClick={() => setEditorOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={savingSkill}>
                Save Skill
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </Container>
  );
}
