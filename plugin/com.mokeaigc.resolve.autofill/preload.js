'use strict';

// Resolve 官方 Workflow Integration 示例在沙盒预加载中使用 electron/renderer。
const { contextBridge, ipcRenderer } = require('electron/renderer');
let webUtils = null;
try {
  ({ webUtils } = require('electron'));
} catch (_error) {
  // 较旧 Electron 没有 webUtils，拖放时回退到 File.path；按钮选择不受影响。
}

contextBridge.exposeInMainWorld('resolveAPI', {
  chooseMedia: () => ipcRenderer.invoke('media:choose'),
  stagePaths: (paths) => ipcRenderer.invoke('media:stagePaths', paths),
  useSelectedMedia: () => ipcRenderer.invoke('media:useSelected'),
  clearMedia: () => ipcRenderer.invoke('media:clear'),
  chooseSpreadsheet: () => ipcRenderer.invoke('spreadsheet:choose'),
  saveSpreadsheetTemplate: () => ipcRenderer.invoke('spreadsheet:saveTemplate'),
  exportOutstandingSpreadsheet: (payload) => ipcRenderer.invoke('spreadsheet:exportOutstanding', payload),
  chooseOutputDirectory: () => ipcRenderer.invoke('output:choose'),
  getRenderPresets: () => ipcRenderer.invoke('resolve:getRenderPresets'),
  execute: (payload) => ipcRenderer.invoke('resolve:execute', payload),
  getDiagnosticLog: () => ipcRenderer.invoke('diagnostic:getLast'),
  copyDiagnosticLog: () => ipcRenderer.invoke('diagnostic:copyLast'),
  saveDiagnosticLog: () => ipcRenderer.invoke('diagnostic:saveLast'),
  cleanup: () => ipcRenderer.invoke('resolve:cleanup'),
  pathForFile: (file) => {
    if (webUtils && typeof webUtils.getPathForFile === 'function') return webUtils.getPathForFile(file);
    return file && file.path ? file.path : '';
  }
});
