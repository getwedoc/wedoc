const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("wedocDesktop", {
  isDesktop: true,
  hasWebview: true,
  getConfig: () => ipcRenderer.invoke("wedoc:get-config"),
  checkUpdates: (force = false) => ipcRenderer.invoke("wedoc:check-updates", force),
  chooseSyncFolder: (defaultPath) => ipcRenderer.invoke("wedoc:choose-sync-folder", defaultPath),
  openExternal: (url) => ipcRenderer.invoke("wedoc:open-external", url),
  openLocalWorkspace: () => ipcRenderer.invoke("wedoc:open-local"),
  createWorkspace: (payload) => ipcRenderer.invoke("wedoc:create-workspace", payload),
  switchWorkspace: (folder) => ipcRenderer.invoke("wedoc:switch-workspace", folder),
  openExistingWorkspaceFolder: () => ipcRenderer.invoke("wedoc:open-existing-workspace"),
  chooseParentFolder: () => ipcRenderer.invoke("wedoc:choose-parent-folder"),
  removeLocalWorkspace: (folder) => ipcRenderer.invoke("wedoc:remove-local-workspace", folder),
  chooseWorkspaceFolder: () => ipcRenderer.invoke("wedoc:choose-workspace-folder"),
  revealWorkspaceFolder: (folder) => ipcRenderer.invoke("wedoc:reveal-workspace-folder", folder),
  connectServer: (payload) => ipcRenderer.invoke("wedoc:connect-server", payload),
  removeServer: (url) => ipcRenderer.invoke("wedoc:remove-server", url),
  switchServer: () => ipcRenderer.invoke("wedoc:switch-server"),
  openServerPicker: () => ipcRenderer.invoke("wedoc:switch-server"),
  retryConnection: () => ipcRenderer.invoke("wedoc:retry-connection"),
  onBootStatus: (callback) => {
    ipcRenderer.removeAllListeners("wedoc:boot-status");
    ipcRenderer.on("wedoc:boot-status", (_event, payload) => callback(payload));
  },
});
