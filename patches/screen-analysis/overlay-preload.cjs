const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('reader', {
    onView: (callback) => ipcRenderer.on('screen-reader:view', (_event, view) => callback(view)),
    stop: () => ipcRenderer.invoke('screen-reader:stop'),
    resize: (height) => ipcRenderer.send('screen-reader:resize', height),
});
