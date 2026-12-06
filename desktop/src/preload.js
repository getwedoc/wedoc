const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("wedocDesktop", {
  getConfig: () => ipcRenderer.invoke("wedoc:get-config"),
  testServer: (url) => ipcRenderer.invoke("wedoc:test-server", url),
  connectServer: (payload) => ipcRenderer.invoke("wedoc:connect-server", payload),
  removeServer: (url) => ipcRenderer.invoke("wedoc:remove-server", url),
  retryConnection: () => ipcRenderer.invoke("wedoc:retry-connection"),
  openServerPicker: () => ipcRenderer.invoke("wedoc:open-server-picker"),
  openExternal: (url) => ipcRenderer.invoke("wedoc:open-external", url),
});
