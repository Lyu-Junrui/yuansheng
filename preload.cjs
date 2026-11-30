const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = async (method, ...args) => {
  const response = await ipcRenderer.invoke('queue:' + method, ...args);
  if (!response.ok) throw new Error(response.error);
  return response.value;
};

contextBridge.exposeInMainWorld('workspace', {
  state: () => invoke('state'),
  choose: () => invoke('choose'),
  add: files => invoke('add', files.map(file => webUtils.getPathForFile(file)).filter(Boolean)),
  start: () => invoke('start'),
  cancel: id => invoke('cancel', id),
  retry: id => invoke('retry', id),
  remove: id => invoke('remove', id),
  segments: id => invoke('segments', id),
  copy: id => invoke('copy', id),
  export: id => invoke('export', id),
  subscribe: callback => ipcRenderer.on('queue:state', (_event, state) => callback(state))
});
