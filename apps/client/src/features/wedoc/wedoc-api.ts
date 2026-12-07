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

export async function fetchOllamaModels(ollamaUrl: string): Promise<{ ok: boolean; models: string[]; error?: string }> {
  const res = await api.post("/wedoc/ai/ollama-models", { ollamaUrl });
  return res.data;
}

export async function sendWedocAiChat(
  payload: {
    prompt: string;
    history: Array<{ role: string; content: string }>;
    useWorkspaceRag: boolean;
    config: WedocAiConfig;
  },
  signal?: AbortSignal,
): Promise<{
  ok: boolean;
  reply?: string;
  error?: string;
  sources?: Array<{ id: string; title: string; slugId: string; spaceSlug: string }>;
}> {
  const res = await api.post("/wedoc/ai/chat", payload, { signal });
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
