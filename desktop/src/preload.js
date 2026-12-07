const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("wedocDesktop", {
  // Server & hybrid mode
  getConfig: () => ipcRenderer.invoke("wedoc:get-config"),
  testServer: (url) => ipcRenderer.invoke("wedoc:test-server", url),
  connectServer: (payload) => ipcRenderer.invoke("wedoc:connect-server", payload),
  removeServer: (url) => ipcRenderer.invoke("wedoc:remove-server", url),
  retryConnection: () => ipcRenderer.invoke("wedoc:retry-connection"),
  openServerPicker: () => ipcRenderer.invoke("wedoc:open-server-picker"),
  openLocalWorkspace: () => ipcRenderer.invoke("wedoc:open-local-workspace"),
  openExternal: (url) => ipcRenderer.invoke("wedoc:open-external", url),

  // Local vault CRUD, graph, templates, daily note, media & exports
  getVaultState: () => ipcRenderer.invoke("wedoc:vault:get-state"),
  createSpace: (payload) => ipcRenderer.invoke("wedoc:vault:create-space", payload),
  deleteSpace: (spaceId) => ipcRenderer.invoke("wedoc:vault:delete-space", spaceId),
  createPage: (payload) => ipcRenderer.invoke("wedoc:vault:create-page", payload),
  updatePage: (payload) => ipcRenderer.invoke("wedoc:vault:update-page", payload),
  deletePage: (pageId) => ipcRenderer.invoke("wedoc:vault:delete-page", pageId),
  setLastPage: (pageId) => ipcRenderer.invoke("wedoc:vault:set-last-page", pageId),
  linkUnlinkedMention: (payload) => ipcRenderer.invoke("wedoc:vault:link-mention", payload),
  openDailyNote: () => ipcRenderer.invoke("wedoc:vault:daily-note"),
  saveMediaAsset: (payload) => ipcRenderer.invoke("wedoc:vault:save-media", payload),
  exportPageMarkdown: (pageId) => ipcRenderer.invoke("wedoc:vault:export-md", pageId),
  exportPageHtml: (pageId) => ipcRenderer.invoke("wedoc:vault:export-html", pageId),
  exportPagePdf: (pageId) => ipcRenderer.invoke("wedoc:vault:export-pdf", pageId),
  exportSpaceFolder: (spaceId) => ipcRenderer.invoke("wedoc:vault:export-space", spaceId),
  revealVaultFolder: () => ipcRenderer.invoke("wedoc:vault:reveal-folder"),

  // Quick Capture
  submitQuickCapture: (payload) => ipcRenderer.invoke("wedoc:quick-capture:submit", payload),
  closeQuickCapture: () => ipcRenderer.invoke("wedoc:quick-capture:close"),

  // LAN Wi-Fi Live Collaboration
  lanStatus: () => ipcRenderer.invoke("wedoc:lan:status"),
  lanStart: (opts) => ipcRenderer.invoke("wedoc:lan:start", opts),
  lanStop: () => ipcRenderer.invoke("wedoc:lan:stop"),
  lanSetReadOnly: (readOnly) => ipcRenderer.invoke("wedoc:lan:set-readonly", readOnly),

  // Private AI (Ollama + Gemini + Claude + OpenAI) & MCP Server
  aiGetConfig: () => ipcRenderer.invoke("wedoc:ai:get-config"),
  aiSaveConfig: (cfg) => ipcRenderer.invoke("wedoc:ai:save-config", cfg),
  aiListOllama: (url) => ipcRenderer.invoke("wedoc:ai:list-ollama", url),
  aiChat: (payload) => ipcRenderer.invoke("wedoc:ai:chat", payload),
  mcpGetSetup: () => ipcRenderer.invoke("wedoc:mcp:get-setup"),

  // Push events from Main -> Renderer
  onMenuAction: (callback) => {
    const handler = (_e, action) => callback(action);
    ipcRenderer.on("wedoc:menu-action", handler);
    return () => ipcRenderer.removeListener("wedoc:menu-action", handler);
  },
  onVaultUpdated: (callback) => {
    const handler = (_e, payload) => callback(payload);
    ipcRenderer.on("wedoc:vault-updated", handler);
    return () => ipcRenderer.removeListener("wedoc:vault-updated", handler);
  },
  onLanStatus: (callback) => {
    const handler = (_e, status) => callback(status);
    ipcRenderer.on("wedoc:lan-status", handler);
    return () => ipcRenderer.removeListener("wedoc:lan-status", handler);
  },
});
