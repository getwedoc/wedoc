import api from "@/lib/api-client";

export interface GraphSpace {
  id: string;
  name: string;
  slug: string;
}

export interface GraphNode {
  id: string;
  title: string;
  slugId: string;
  spaceId: string;
  spaceSlug: string;
  spaceName: string;
  excerpt: string;
  degree: number;
}

export interface GraphEdge {
  source: string;
  target: string;
  kind: "link" | "parent";
}

export interface WorkspaceGraphResponse {
  spaces: GraphSpace[];
  nodes: GraphNode[];
  edges: GraphEdge[];
  backlinksByPageId: Record<string, Array<{ id: string; title: string; slugId: string; spaceSlug: string }>>;
  unlinkedMentionsByPageId: Record<
    string,
    Array<{ id: string; title: string; slugId: string; spaceSlug: string; snippet: string }>
  >;
}

export interface WedocAiConfig {
  provider: "ollama" | "gemini" | "anthropic" | "openai";
  ollamaUrl: string;
  ollamaModel: string;
  geminiApiKey: string;
  geminiModel: string;
  anthropicApiKey: string;
  anthropicModel: string;
  openaiBaseUrl: string;
  openaiApiKey: string;
  openaiModel: string;
}

export type WedocSkillCategory = "research" | "writing" | "editing" | "workspace" | "custom";

export interface WedocChatWorkItem {
  id: string;
  timestamp: string;
  kind:
    | "research"
    | "page_created"
    | "page_updated"
    | "space_created"
    | "screenshot"
    | "download"
    | "workspace"
    | "tool";
  summary: string;
  url?: string;
  navigateTo?: string;
}

export interface WedocChatSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: Array<{
    role: "user" | "assistant" | "error";
    content: string;
    sources?: Array<{ id: string; title: string; slugId: string; spaceSlug: string }>;
    actions?: WedocAgentAction[];
    visitedUrls?: Array<{ url: string; title: string; excerpt?: string }>;
  }>;
  workHistory: WedocChatWorkItem[];
  visitedUrls: Array<{ url: string; title: string }>;
}

export interface WedocAiSkill {
  id: string;
  slug: string;
  name: string;
  category: WedocSkillCategory;
  description: string;
  instructions: string;
  triggers: string[];
  enabled: boolean;
  isDefault: boolean;
  sourceFile?: string;
  updatedAt: string;
}

export interface WedocAgentAction {
  id: string;
  tool: string;
  args?: Record<string, any>;
  status?: "running" | "done" | "error";
  ok?: boolean;
  summary: string;
  navigateTo?: string;
  mutated?: "space" | "page" | "workspace";
  clientAction?: {
    type: "create_workspace";
    name: string;
    parentDir?: string;
    switchImmediately?: boolean;
  };
}

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
  source: string;
}

export interface BrowsedPageResult {
  ok: boolean;
  url: string;
  finalUrl: string;
  title: string;
  description: string;
  content: string;
  excerpt: string;
  links: Array<{ text: string; url: string }>;
  fetchedAt: string;
  error?: string;
}

export const DEFAULT_WEDOC_AI_CONFIG: WedocAiConfig = {
  provider: "ollama",
  ollamaUrl: "http://localhost:11434",
  ollamaModel: "llama3.2",
  geminiApiKey: "",
  geminiModel: "gemini-2.5-flash",
  anthropicApiKey: "",
  anthropicModel: "claude-sonnet-4-5-20250929",
  openaiBaseUrl: "https://api.openai.com/v1",
  openaiApiKey: "",
  openaiModel: "gpt-4o-mini",
};

const AI_CFG_KEY = "wedoc_ai_provider_config_v1";

export function loadAiConfig(): WedocAiConfig {
  try {
    const raw = localStorage.getItem(AI_CFG_KEY);
    return { ...DEFAULT_WEDOC_AI_CONFIG, ...(raw ? JSON.parse(raw) : {}) };
  } catch {
    return { ...DEFAULT_WEDOC_AI_CONFIG };
  }
}

export function saveAiConfig(cfg: WedocAiConfig) {
  try {
    localStorage.setItem(AI_CFG_KEY, JSON.stringify(cfg));
  } catch {}
}

export async function fetchWorkspaceGraph(): Promise<WorkspaceGraphResponse> {
  const res = await api.post<WorkspaceGraphResponse>("/wedoc/graph", {});
  return res.data;
}

export async function fetchOllamaModels(
  ollamaUrl: string,
): Promise<{ ok: boolean; models: string[]; error?: string }> {
  const res = await api.post("/wedoc/ai/ollama-models", { ollamaUrl });
  return res.data;
}

export interface AttachedChatImage {
  viewUrl?: string;
  dataUrl?: string;
  mimeType?: string;
  name?: string;
}

export async function sendWedocAiChat(
  payload: {
    prompt: string;
    activePageSlug?: string;
    history: Array<{ role: string; content: string }>;
    workMemory?: string;
    useWorkspaceRag: boolean;
    allowBrowser?: boolean;
    enableTools?: boolean;
    browserContext?: { url?: string; title?: string; content?: string };
    attachedImages?: AttachedChatImage[];
    config: WedocAiConfig;
  },
  signal?: AbortSignal,
): Promise<{
  ok: boolean;
  reply?: string;
  error?: string;
  sources?: Array<{ id: string; title: string; slugId: string; spaceSlug: string }>;
  actions?: WedocAgentAction[];
  visitedUrls?: Array<{ url: string; title: string; excerpt?: string }>;
  skillsUsed?: string[];
}> {
  const res = await api.post("/wedoc/ai/chat", payload, { signal });
  return res.data;
}

export interface BrowserBridgeCommand {
  commandId: string;
  sessionId: string;
  action:
    | "navigate"
    | "click"
    | "type"
    | "scroll"
    | "press_key"
    | "back"
    | "forward"
    | "inspect"
    | "extract"
    | "screenshot";
  args: Record<string, any>;
}

export interface WedocStreamHandlers {
  onStatus?: (data: { stage: string; message: string }) => void;
  onBrowser?: (data: {
    action: "search" | "navigate" | "reading" | "done";
    url?: string;
    query?: string;
    title?: string;
    excerpt?: string;
  }) => void;
  onBrowserCommand?: (cmd: BrowserBridgeCommand) => void;
  onBrowserFrame?: (data: { url?: string; title?: string; image?: string }) => void;
  onBrowserLog?: (data: { message: string }) => void;
  onToolStart?: (data: WedocAgentAction) => void;
  onToolResult?: (data: WedocAgentAction) => void;
  onDone?: (data: {
    ok: boolean;
    reply: string;
    sources?: Array<{ id: string; title: string; slugId: string; spaceSlug: string }>;
    actions?: WedocAgentAction[];
    visitedUrls?: Array<{ url: string; title: string; excerpt?: string }>;
    skillsUsed?: string[];
  }) => void;
  onError?: (error: string) => void;
}

export async function streamWedocAiChat(
  payload: {
    prompt: string;
    sessionId?: string;
    activePageSlug?: string;
    history: Array<{ role: string; content: string }>;
    workMemory?: string;
    useWorkspaceRag: boolean;
    allowBrowser?: boolean;
    liveBrowserAvailable?: boolean;
    enableTools?: boolean;
    browserContext?: { url?: string; title?: string; content?: string };
    attachedImages?: AttachedChatImage[];
    config: WedocAiConfig;
  },
  handlers: WedocStreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch("/api/wedoc/ai/chat-stream", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => "");
    handlers.onError?.(errText || `HTTP ${res.status}`);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const processBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) return;
    let parsed: any;
    try {
      parsed = JSON.parse(dataLines.join("\n"));
    } catch {
      return;
    }

    if (eventName === "status") handlers.onStatus?.(parsed);
    else if (eventName === "browser") handlers.onBrowser?.(parsed);
    else if (eventName === "browser_command") handlers.onBrowserCommand?.(parsed);
    else if (eventName === "browser_frame") handlers.onBrowserFrame?.(parsed);
    else if (eventName === "browser_log") handlers.onBrowserLog?.(parsed);
    else if (eventName === "tool_start") handlers.onToolStart?.({ ...parsed, status: "running" });
    else if (eventName === "tool_result")
      handlers.onToolResult?.({ ...parsed, status: parsed.ok ? "done" : "error" });
    else if (eventName === "done") handlers.onDone?.(parsed);
    else if (eventName === "error") handlers.onError?.(parsed?.error || "AI request failed.");
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sepIdx: number;
    while ((sepIdx = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, sepIdx).trim();
      buffer = buffer.slice(sepIdx + 2);
      if (block) processBlock(block);
    }
  }
  if (buffer.trim()) {
    processBlock(buffer.trim());
  }
}

export async function browserSearch(
  query: string,
  maxResults = 6,
): Promise<{ ok: boolean; query: string; results: WebSearchResultItem[]; error?: string }> {
  const res = await api.post("/wedoc/browser/search", { query, maxResults });
  return res.data;
}

export async function browserFetch(url: string): Promise<BrowsedPageResult> {
  const res = await api.post("/wedoc/browser/fetch", { url });
  return res.data;
}

export async function fetchBrowserUseStatus(): Promise<{
  ok: boolean;
  ready: boolean;
  version?: string;
  python?: string;
  chromeAvailable?: boolean;
  error?: string;
}> {
  const res = await api.post("/wedoc/browser-use/status", {});
  return res.data;
}

export async function streamDeepWebResearch(
  payload: {
    task: string;
    startUrl?: string;
    maxSteps?: number;
    history?: Array<{ role: string; content: string }>;
    workMemory?: string;
    visitedUrls?: Array<{ url: string; title?: string }>;
    activePageSlug?: string;
    config: WedocAiConfig;
  },
  handlers: {
    onStatus?: (message: string) => void;
    onLog?: (message: string) => void;
    onFrame?: (frame: { url?: string; title?: string; image?: string }) => void;
    onDone?: (res: {
      ok: boolean;
      finalResult: string;
      steps?: number;
      durationSeconds?: number;
      visitedUrls?: Array<{ url: string; title: string }>;
    }) => void;
    onError?: (error: string) => void;
  },
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch("/api/wedoc/browser-use/run-stream", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => "");
    handlers.onError?.(errText || `HTTP ${res.status}`);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const processBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith("event:")) eventName = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    if (!dataLines.length) return;
    let parsed: any;
    try {
      parsed = JSON.parse(dataLines.join("\n"));
    } catch {
      return;
    }
    if (eventName === "status") handlers.onStatus?.(parsed.message || "");
    else if (eventName === "log") handlers.onLog?.(parsed.message || "");
    else if (eventName === "frame") handlers.onFrame?.(parsed);
    else if (eventName === "done") handlers.onDone?.(parsed);
    else if (eventName === "error") handlers.onError?.(parsed.error || "Deep research failed.");
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sepIdx: number;
    while ((sepIdx = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, sepIdx).trim();
      buffer = buffer.slice(sepIdx + 2);
      if (block) processBlock(block);
    }
  }
  if (buffer.trim()) processBlock(buffer.trim());
}

export async function sendBrowserCommandResult(payload: {
  commandId: string;
  ok: boolean;
  data?: any;
  error?: string;
}): Promise<{ ok: boolean }> {
  const res = await api.post("/wedoc/browser/command-result", payload);
  return res.data;
}

export async function downloadWebFileToWorkspace(payload: {
  url: string;
  fileName?: string;
  subfolder?: string;
}): Promise<{
  ok: boolean;
  fileName?: string;
  localPath?: string;
  viewUrl?: string;
  sourceUrl?: string;
  sizeBytes?: number;
  error?: string;
}> {
  const res = await api.post("/wedoc/browser/download", payload);
  return res.data;
}

export async function captureWebScreenshot(payload: {
  imageDataUrl?: string;
  url?: string;
  caption?: string;
}): Promise<{
  ok: boolean;
  fileName?: string;
  localPath?: string;
  viewUrl?: string;
  sourceUrl?: string;
  sizeBytes?: number;
  error?: string;
}> {
  const res = await api.post("/wedoc/browser/screenshot", payload);
  return res.data;
}

export async function saveBrowserPageToWedoc(payload: {
  url: string;
  title?: string;
  content?: string;
  spaceSlug?: string;
}): Promise<{
  ok: boolean;
  page?: { id: string; slugId: string; title: string; spaceSlug: string; spaceName: string; navigateTo: string };
  error?: string;
}> {
  const res = await api.post("/wedoc/browser/save-page", payload);
  return res.data;
}

export async function uploadWorkspaceImage(payload: {
  imageDataUrl: string;
  caption?: string;
  sourceUrl?: string;
  subfolder?: string;
}): Promise<{
  ok: boolean;
  fileName?: string;
  viewUrl?: string;
  width?: number;
  height?: number;
  error?: string;
}> {
  const res = await api.post("/wedoc/media/upload", payload);
  return res.data;
}

export async function cropFitWorkspaceImage(payload: {
  src: string;
  aspectRatio?: string;
  crop?: { xPct?: number; yPct?: number; widthPct?: number; heightPct?: number };
  fitWidth?: number | "full" | "medium" | "compact";
  caption?: string;
}): Promise<{
  ok: boolean;
  fileName?: string;
  viewUrl?: string;
  width?: number;
  height?: number;
  error?: string;
}> {
  const res = await api.post("/wedoc/media/crop-fit", payload);
  return res.data;
}

export async function insertImageToWedocPage(payload: {
  pageSlugOrId?: string;
  imageUrl: string;
  alt?: string;
  width?: number | string;
  align?: "left" | "center" | "right";
  caption?: string;
  spaceSlug?: string;
  pageTitle?: string;
}): Promise<{
  ok: boolean;
  viewUrl?: string;
  page?: { id: string; slugId: string; title: string; spaceSlug: string; spaceName: string; navigateTo?: string };
  error?: string;
}> {
  const res = await api.post("/wedoc/media/insert-to-page", payload);
  return res.data;
}

export async function fetchAiChats(): Promise<{ ok: boolean; sessions: WedocChatSession[] }> {
  const res = await api.post("/wedoc/chats/list", {});
  return res.data;
}

export async function saveAiChatSession(
  session: WedocChatSession,
): Promise<{ ok: boolean; sessions: WedocChatSession[] }> {
  const res = await api.post("/wedoc/chats/save", { session });
  return res.data;
}

export async function deleteAiChatSession(
  id: string,
): Promise<{ ok: boolean; sessions: WedocChatSession[] }> {
  const res = await api.post("/wedoc/chats/delete", { id });
  return res.data;
}

export async function fetchAiSkills(): Promise<{ ok: boolean; skills: WedocAiSkill[] }> {
  const res = await api.post("/wedoc/skills/list", {});
  return res.data;
}

export async function upsertAiSkill(
  skill: Partial<WedocAiSkill>,
): Promise<{ ok: boolean; skill: WedocAiSkill; skills: WedocAiSkill[] }> {
  const res = await api.post("/wedoc/skills/upsert", skill);
  return res.data;
}

export async function importAiSkills(
  content: string,
  fileName: string,
): Promise<{ ok: boolean; imported: WedocAiSkill[]; skills: WedocAiSkill[]; error?: string }> {
  const res = await api.post("/wedoc/skills/import", { content, fileName });
  return res.data;
}

export async function toggleAiSkill(
  id: string,
  enabled?: boolean,
): Promise<{ ok: boolean; skill: WedocAiSkill; skills: WedocAiSkill[] }> {
  const res = await api.post("/wedoc/skills/toggle", { id, enabled });
  return res.data;
}

export async function deleteAiSkill(
  id: string,
): Promise<{ ok: boolean; skills: WedocAiSkill[]; error?: string }> {
  const res = await api.post("/wedoc/skills/delete", { id });
  return res.data;
}

export async function fetchLanInfo(): Promise<{
  ip: string;
  port: number;
  url: string;
  qrDataUrl: string;
}> {
  const res = await api.post("/wedoc/lan-info", {});
  return res.data;
}

export type WedocSyncMode = "off" | "folder" | "git";

export interface WedocSyncConfig {
  mode: WedocSyncMode;
  syncFolderPath: string;
  gitRemoteUrl: string;
  gitBranch: string;
  lastSyncAt: string | null;
  lastSyncOk: boolean | null;
  lastSyncSummary: string;
  lastSyncedPages: number;
}

export async function fetchWorkspaceSyncStatus(): Promise<{
  ok: boolean;
  config: WedocSyncConfig;
}> {
  const res = await api.get("/wedoc/sync/status");
  return res.data;
}

export async function saveWorkspaceSyncConfig(
  patch: Partial<WedocSyncConfig>,
): Promise<{ ok: boolean; config: WedocSyncConfig }> {
  const res = await api.post("/wedoc/sync/config", patch);
  return res.data;
}

export async function runWorkspaceSync(): Promise<{
  ok: boolean;
  config: WedocSyncConfig;
  summary: string;
  error?: string;
}> {
  const res = await api.post("/wedoc/sync/run", {});
  return res.data;
}

export interface SemanticSearchHit {
  id: string;
  slugId: string;
  title: string;
  spaceName: string;
  spaceSlug: string;
  score: number;
  mode: "ollama" | "hybrid-local";
  excerpt: string;
}

export async function semanticSearchWorkspace(
  query: string,
  limit = 8,
  ollamaUrl?: string,
): Promise<{
  ok: boolean;
  mode: "ollama" | "hybrid-local";
  ollamaModel: string | null;
  indexedCount: number;
  results: SemanticSearchHit[];
}> {
  const res = await api.post("/wedoc/semantic/search", { query, limit, ollamaUrl });
  return res.data;
}

export async function reindexWorkspaceSemantic(ollamaUrl?: string): Promise<{
  ok: boolean;
  indexedCount: number;
  updatedCount: number;
  ollamaModel: string | null;
  mode: "ollama" | "hybrid-local";
}> {
  const res = await api.post("/wedoc/semantic/reindex", { ollamaUrl });
  return res.data;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
