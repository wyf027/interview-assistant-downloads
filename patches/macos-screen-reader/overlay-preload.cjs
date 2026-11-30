const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('reader', {
    onView: (callback) => ipcRenderer.on('mac-reader:view', (_event, view) => callback(view)),
    stop: () => ipcRenderer.invoke('mac-reader:stop'),
    resize: (height) => ipcRenderer.send('mac-reader:resize', height),
});
