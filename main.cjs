const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { transcribe, stopModel, formatTranscript, missingDependencies } = require('./engine.cjs');
const { readQueue, writeQueue, transcriptStem, writeTranscript, exportUnique } = require('./queue-files.cjs');

const audio = 'wav mp3 m4a aac flac ogg opus wma aiff amr mka'.split(' ');
const video = 'mp4 mov mkv webm avi m4v wmv mpg mpeg mts m2ts ts 3gp flv'.split(' ');
const extensions = [...audio, ...video];
let window, store, active;
let jobs = [];
let running = false;
let closing = false;

function save() {
  writeQueue(store, jobs);
}

function getState() {
  return {
    jobs: jobs.map(({ segments, ...job }) => ({ ...job, segmentCount: segments?.length || 0 })),
    running, missing: missingDependencies()
  };
}

function publish() {
  if (window && !window.isDestroyed()) window.webContents.send('queue:state', getState());
}

function addFiles(files) {
  if (!Array.isArray(files)) throw new Error('请选择本地媒体文件。');
  let added = 0, skipped = 0, duplicates = 0;
  for (const file of files) {
    if (typeof file !== 'string' || !path.isAbsolute(file)) { skipped++; continue; }
    const ext = path.extname(file).slice(1).toLowerCase();
    const stat = extensions.includes(ext) && fs.statSync(file, { throwIfNoEntry: false });
    if (!stat || !stat.isFile()) { skipped++; continue; }
    const source = fs.realpathSync(file);
    if (jobs.some(job => job.source.toLowerCase() === source.toLowerCase())) { duplicates++; continue; }
    jobs.push({
      id: randomUUID(), source, name: path.basename(file), ext,
      kind: video.includes(ext) ? 'video' : 'audio', size: stat.size,
      status: 'waiting', phase: '', progress: 0
    });
    added++;
  }
  if (added) { save(); publish(); }
  return { added, skipped, duplicates };
}

async function processQueue() {
  if (running || closing || !jobs.some(job => job.status === 'waiting')) return;
  const missing = missingDependencies();
  if (missing.length) throw new Error('缺少本地组件：' + missing.join('、'));
  running = true;
  publish();
  try {
    let job;
    while (!closing && (job = jobs.find(item => item.status === 'waiting'))) {
      const controller = new AbortController();
      active = { id: job.id, controller };
      Object.assign(job, { status: 'working', phase: '准备中', progress: 0 });
      save();
      publish();
      try {
        const segments = await transcribe(job.source, controller.signal, (phase, progress, duration) => {
          if (phase === job.phase && progress === job.progress && duration === undefined) return;
          Object.assign(job, { phase, progress });
          if (duration !== undefined) job.duration = duration;
          publish();
        });
        controller.signal.throwIfAborted();
        Object.assign(job, { status: 'done', segments, progress: 100 });
      } catch (error) {
        stopModel();
        if (controller.signal.aborted) {
          Object.assign(job, { status: closing ? 'waiting' : 'cancelled', progress: 0 });
        } else {
          Object.assign(job, { status: 'failed', error: error.message });
        }
      } finally {
        active = undefined;
        job.phase = '';
        save();
        publish();
      }
    }
  } finally {
    stopModel();
    running = false;
    publish();
    if (closing) app.quit();
  }
}

function item(id) {
  const job = jobs.find(entry => entry.id === id);
  if (!job) throw new Error('此任务已从队列移除。');
  return job;
}

function exportable(job) {
  return job.status === 'done' && job.segments?.length;
}

function register() {
  const handle = (channel, action) => ipcMain.handle(channel, async (event, ...args) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== event.sender.mainFrame) {
      return { ok: false, error: '无法识别操作来源。' };
    }
    try { return { ok: true, value: await action(...args) }; }
    catch (error) { return { ok: false, error: error.message || '操作失败。' }; }
  });
  handle('queue:state', getState);
  handle('queue:choose', async () => {
    const picked = await dialog.showOpenDialog(window, {
      title: '导入音频或视频', properties: ['openFile', 'multiSelections'],
      filters: [{ name: '音频和视频', extensions }]
    });
    return picked.canceled ? null : addFiles(picked.filePaths);
  });
  handle('queue:add', addFiles);
  handle('queue:start', () => {
    const missing = missingDependencies();
    if (missing.length) throw new Error('缺少本地组件：' + missing.join('、'));
    processQueue().catch(error => dialog.showErrorBox('队列处理失败', error.message));
  });
  handle('queue:cancel', id => {
    const job = item(id);
    if (job.status === 'working' && active?.id === id) active.controller.abort();
    else if (job.status === 'waiting') { job.status = 'cancelled'; save(); publish(); }
  });
  handle('queue:retry', id => {
    const job = item(id);
    if (!['failed', 'cancelled'].includes(job.status)) return;
    Object.assign(job, { status: 'waiting', progress: 0, phase: '', error: '' });
    save();
    publish();
  });
  handle('queue:remove', id => {
    const job = item(id);
    if (job.status === 'working') throw new Error('请先取消正在转写的任务。');
    jobs = jobs.filter(entry => entry.id !== id);
    save();
    publish();
  });
  handle('queue:segments', id => item(id).segments || []);
  handle('queue:copy', id => {
    const job = item(id);
    if (exportable(job)) return clipboard.writeText(formatTranscript(job.segments));
  });
  handle('queue:export', async id => {
    if (id) {
      const job = item(id);
      if (!exportable(job)) return 0;
      const result = await dialog.showSaveDialog(window, {
        title: '导出转写文本', defaultPath: transcriptStem(job) + '.txt',
        filters: [{ name: '文本文件', extensions: ['txt'] }]
      });
      if (result.canceled) return 0;
      writeTranscript(result.filePath, job);
      return 1;
    }
    const ready = jobs.filter(exportable);
    if (!ready.length) return 0;
    const result = await dialog.showOpenDialog(window, { title: '选择批量导出目录', properties: ['openDirectory'] });
    if (result.canceled) return 0;
    let count = 0;
    try {
      for (const job of ready) { exportUnique(result.filePaths[0], job); count++; }
    } catch (error) {
      throw new Error('已导出 ' + count + ' 个文件，后续导出失败。' + error.message);
    }
    return count;
  });
}

if (process.env.YUANSHENG_PROFILE) {
  fs.mkdirSync(process.env.YUANSHENG_PROFILE, { recursive: true });
  app.setPath('userData', process.env.YUANSHENG_PROFILE);
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.setName('原声转写');
  app.on('second-instance', () => {
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.whenReady().then(() => {
    store = path.join(app.getPath('userData'), 'queue.json');
    jobs = readQueue(store);
    register();
    Menu.setApplicationMenu(null);
    window = new BrowserWindow({
      width: 1240, height: 850, minWidth: 820, minHeight: 640,
      title: '原声转写', backgroundColor: '#f9f9fa',
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true }
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.loadFile(path.join(__dirname, 'index.html'));
    window.on('closed', () => { window = undefined; });
  }).catch(error => {
    dialog.showErrorBox('原声转写启动失败', error.message);
    app.quit();
  });

  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', event => {
    if (running) {
      event.preventDefault();
      closing = true;
      active?.controller.abort();
    }
    stopModel();
  });
}
