const { stripHtmlToText } = require("./local-store");

const DEFAULT_AI_CONFIG = {
  provider: "ollama", // "ollama" | "gemini" | "anthropic" | "openai"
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

async function listOllamaModels(ollamaUrl = "http://localhost:11434") {
  const base = String(ollamaUrl || "http://localhost:11434").replace(/\/+$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(`${base}/api/tags`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, models: [], error: `HTTP ${res.status}` };
    const data = await res.json();
    const models = (data.models || []).map((m) => m.name);
    return { ok: true, models };
  } catch (err) {
    clearTimeout(timer);
    return {
      ok: false,
      models: [],
      error: "Ollama not detected on localhost:11434 (install from ollama.com or pick Gemini/Claude/OpenAI).",
    };
  }
}

function buildWorkspaceContext(vaultStore, activePageId, userPrompt, useWorkspaceRag = true) {
  const state = vaultStore.getState();
  const activePage = state.pages.find((p) => p.id === activePageId);
  const sources = [];
  const sections = [];

  if (activePage) {
    const text = stripHtmlToText(activePage.content).slice(0, 4000);
    sections.push(`### Active Page: "${activePage.title}"\n${text}`);
    sources.push({ id: activePage.id, title: activePage.title, icon: activePage.icon });
  }

  if (useWorkspaceRag && userPrompt) {
    const matches = vaultStore.searchPages(userPrompt, 4);
    for (const m of matches) {
      if (activePage && m.id === activePage.id) continue;
      sections.push(`### Related Page: "${m.title}" (${m.spaceName})\n${m.excerpt.slice(0, 1400)}`);
      sources.push({ id: m.id, title: m.title, icon: m.icon });
    }
  }

  const systemPrompt = [
    "You are WeDoc AI, a crisp, helpful writing and knowledge-base assistant running inside WeDoc Desktop.",
    "Use the provided WeDoc workspace context to answer accurately, reference page titles using [[Page Title]] syntax when relevant, and keep responses clean and well-structured.",
    sections.length ? `\n--- WORKSPACE CONTEXT ---\n${sections.join("\n\n")}` : "",
  ].join("\n");

  return { systemPrompt, sources };
}

async function callProvider(aiConfig, systemPrompt, userPrompt, history = []) {
  const cfg = { ...DEFAULT_AI_CONFIG, ...(aiConfig || {}) };
  const provider = cfg.provider || "ollama";

  if (provider === "ollama") {
    const base = String(cfg.ollamaUrl || "http://localhost:11434").replace(/\/+$/, "");
    const model = cfg.ollamaModel || "llama3.2";
    const messages = [
      { role: "system", content: systemPrompt },
      ...history.slice(-6),
      { role: "user", content: userPrompt },
    ];
    const res = await fetch(`${base}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages, stream: false }),
    });
    if (!res.ok) {
      const errTxt = await res.text().catch(() => "");
      throw new Error(`Ollama error (${res.status}): ${errTxt || "Is Ollama running and model pulled?"}`);
    }
    const data = await res.json();
    return data.message?.content || "";
  }

  if (provider === "gemini") {
    if (!cfg.geminiApiKey) throw new Error("Add your Gemini API key in AI Settings first.");
    const model = cfg.geminiModel || "gemini-2.5-flash";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.geminiApiKey)}`;
    const contents = [
      ...history.slice(-6).map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      })),
      { role: "user", parts: [{ text: userPrompt }] },
    ];
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
      }),
    });
    if (!res.ok) {
      const errTxt = await res.text().catch(() => "");
      throw new Error(`Gemini API error (${res.status}): ${errTxt.slice(0, 220)}`);
    }
    const data = await res.json();
    return data.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || "";
  }

  if (provider === "anthropic") {
    if (!cfg.anthropicApiKey) throw new Error("Add your Anthropic Claude API key in AI Settings first.");
    const model = cfg.anthropicModel || "claude-sonnet-4-5-20250929";
    const messages = [
      ...history.slice(-6).map((m) => ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: m.content,
      })),
      { role: "user", content: userPrompt },
    ];
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": cfg.anthropicApiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: 2048,
        system: systemPrompt,
        messages,
      }),
    });
    if (!res.ok) {
      const errTxt = await res.text().catch(() => "");
      throw new Error(`Anthropic API error (${res.status}): ${errTxt.slice(0, 220)}`);
    }
    const data = await res.json();
    return (data.content || []).map((c) => c.text || "").join("");
  }

  if (provider === "openai") {
    const base = String(cfg.openaiBaseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
    if (!cfg.openaiApiKey && base.includes("openai.com")) {
      throw new Error("Add your OpenAI API key in AI Settings first.");
    }
    const model = cfg.openaiModel || "gpt-4o-mini";
    const messages = [
      { role: "system", content: systemPrompt },
      ...history.slice(-6),
      { role: "user", content: userPrompt },
    ];
    const headers = { "Content-Type": "application/json" };
    if (cfg.openaiApiKey) headers.Authorization = `Bearer ${cfg.openaiApiKey}`;
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ model, messages }),
    });
    if (!res.ok) {
      const errTxt = await res.text().catch(() => "");
      throw new Error(`OpenAI-compatible API error (${res.status}): ${errTxt.slice(0, 220)}`);
    }
    const data = await res.json();
    return data.choices?.[0]?.message?.content || "";
  }

  throw new Error(`Unsupported AI provider: ${provider}`);
}

async function runWorkspaceAi({ vaultStore, aiConfig, activePageId, prompt, history = [], useWorkspaceRag = true }) {
  const { systemPrompt, sources } = buildWorkspaceContext(
    vaultStore,
    activePageId,
    prompt,
    useWorkspaceRag,
  );
  const reply = await callProvider(aiConfig, systemPrompt, prompt, history);
  return { ok: true, reply, sources };
}

module.exports = {
  DEFAULT_AI_CONFIG,
  listOllamaModels,
  buildWorkspaceContext,
  runWorkspaceAi,
};
