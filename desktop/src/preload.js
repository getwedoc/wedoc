const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("wedocDesktop", {
  getConfig: () => ipcRenderer.invoke("wedoc:get-config"),
  openLocalWorkspace: () => ipcRenderer.invoke("wedoc:open-local"),
  connectServer: (payload) => ipcRenderer.invoke("wedoc:connect-server", payload),
  removeServer: (url) => ipcRenderer.invoke("wedoc:remove-server", url),
  switchServer: () => ipcRenderer.invoke("wedoc:switch-server"),
  openServerPicker: () => ipcRenderer.invoke("wedoc:switch-server"),
  retryConnection: () => ipcRenderer.invoke("wedoc:retry-connection"),
  chooseWorkspaceFolder: () => ipcRenderer.invoke("wedoc:choose-workspace-folder"),
  revealWorkspaceFolder: () => ipcRenderer.invoke("wedoc:reveal-workspace-folder"),
  onBootStatus: (callback) => {
    ipcRenderer.removeAllListeners("wedoc:boot-status");
    ipcRenderer.on("wedoc:boot-status", (_event, payload) => callback(payload));
  },
});
