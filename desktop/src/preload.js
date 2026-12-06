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

  // Local vault CRUD & graph
  getVaultState: () => ipcRenderer.invoke("wedoc:vault:get-state"),
  createSpace: (payload) => ipcRenderer.invoke("wedoc:vault:create-space", payload),
  deleteSpace: (spaceId) => ipcRenderer.invoke("wedoc:vault:delete-space", spaceId),
  createPage: (payload) => ipcRenderer.invoke("wedoc:vault:create-page", payload),
  updatePage: (payload) => ipcRenderer.invoke("wedoc:vault:update-page", payload),
  deletePage: (pageId) => ipcRenderer.invoke("wedoc:vault:delete-page", pageId),
  setLastPage: (pageId) => ipcRenderer.invoke("wedoc:vault:set-last-page", pageId),
  exportPageMarkdown: (pageId) => ipcRenderer.invoke("wedoc:vault:export-md", pageId),
  revealVaultFolder: () => ipcRenderer.invoke("wedoc:vault:reveal-folder"),

  // Menu -> Renderer shortcuts
  onMenuAction: (callback) => {
    const handler = (_event, action) => callback(action);
    ipcRenderer.on("wedoc:menu-action", handler);
    return () => ipcRenderer.removeListener("wedoc:menu-action", handler);
  },
});
