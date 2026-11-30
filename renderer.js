const $ = id => document.getElementById(id);
const api = window.workspace;
const icons = {
  wave: '<path d="M3 12h2l2-5 3 10 3-13 3 15 2-7h3"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  play: '<path d="m8 5 12 7-12 7z"/>',
  download: '<path d="M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5"/>',
  transcript: '<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 12h7m-7 4h7"/>',
  audio: '<path d="M9 18V5l11-2v13M9 18a2.5 2.5 0 1 1-2.5-2.5H9m11 .5a2.5 2.5 0 1 1-2.5-2.5H20"/>',
  video: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3z"/>',
  cancel: '<rect x="6" y="6" width="12" height="12" rx="1"/>',
  retry: '<path d="M5 10a7 7 0 1 1 1 7M5 5v5h5"/>',
  remove: '<path d="m6 6 12 12M18 6 6 18"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>'
};

function icon(name) {
  return '<svg viewBox="0 0 24 24" aria-hidden="true">' + icons[name] + '</svg>';
}

document.querySelectorAll('[data-icon]').forEach(node => { node.innerHTML = icon(node.dataset.icon); });

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

let state = { jobs: [], running: false, missing: [] };
let selected;
let resultKey;
let noticeTimer;
const statusLabels = { waiting: '等待转写', working: '转写中', done: '已完成', failed: '失败', cancelled: '已取消' };

function notify(message, error = false) {
  clearTimeout(noticeTimer);
  $('notice').hidden = !message;
  $('notice').classList.toggle('error', error);
  $('notice').textContent = message;
  if (message && !error) noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 3500);
}

function perform(action) {
  return Promise.resolve().then(action).catch(error => notify(error.message, true));
}

function shortTime(seconds) {
  const total = Math.floor(seconds);
  return [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60].map(n => String(n).padStart(2, '0')).join(':');
}

function exactTime(seconds) {
  const ms = Math.round(seconds * 1000);
  return shortTime(ms / 1000) + '.' + String(ms % 1000).padStart(3, '0');
}

function fileSize(bytes) {
  return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.ceil(bytes / 1024) + ' KB';
}

function actionButton(name, label, action, id) {
  const button = element('button');
  button.dataset.action = name;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.innerHTML = icon(name);
  button.addEventListener('click', () => perform(() => action(id)));
  return button;
}

function jobRow(job) {
  const row = element('li', 'job');
  row.dataset.id = job.id;
  const file = element('button', 'file');
  file.dataset.action = 'select';
  file.title = job.name;
  const mediaIcon = element('span', 'file-icon');
  mediaIcon.innerHTML = icon(job.kind);
  const label = element('span', 'file-label');
  label.append(element('span', 'file-name', job.name), element('span', 'file-meta',
    job.ext.toUpperCase() + ' · ' + (job.duration ? shortTime(job.duration) : fileSize(job.size))));
  file.append(mediaIcon, label);
  file.addEventListener('click', () => { selected = job.id; render(); });
  const status = element('div', 'job-status ' + job.status, job.status === 'working' ? (job.phase || statusLabels.working) : statusLabels[job.status]);
  if (job.status === 'working') {
    const progress = element('progress');
    progress.value = job.progress;
    progress.max = 100;
    progress.setAttribute('aria-label', job.name + ' 转写进度');
    status.append(progress);
  }
  const actions = element('div', 'job-actions');
  if (job.status === 'working' || job.status === 'waiting') {
    actions.append(actionButton('cancel', '取消任务', api.cancel, job.id));
  }
  if (job.status === 'failed' || job.status === 'cancelled') {
    actions.append(actionButton('retry', '重新加入队列', api.retry, job.id));
  }
  if (job.status !== 'working') actions.append(actionButton('remove', '从队列移除', api.remove, job.id));
  row.append(file, status, actions);
  return row;
}

function placeholder(title, description) {
  const empty = element('div', 'empty');
  const symbol = element('span', 'empty-icon');
  symbol.innerHTML = icon('transcript');
  empty.append(symbol, element('strong', null, title), element('p', null, description));
  $('result').replaceChildren(empty);
}

async function renderResult(job) {
  const key = JSON.stringify([job?.id, job?.status, job?.phase, job?.error, job?.segmentCount]);
  if (key === resultKey) return;
  resultKey = key;
  const ready = job?.status === 'done' && job.segmentCount > 0;
  $('copy').disabled = $('export-one').disabled = !ready;
  $('result-summary').textContent = job?.name || '时间 · 说话人 · 文本';
  $('result-summary').title = job?.name || '';
  if (!job) return placeholder('等待转写结果', '完成转写后，可在这里查看每个说话人的发言。');
  if (job.status === 'waiting') return placeholder('等待转写', '点击「开始转写」处理队列中的文件。');
  if (job.status === 'working') return placeholder(job.phase || '正在转写', '处理完成后会自动显示结果。');
  if (job.status === 'failed') return placeholder('转写失败', job.error);
  if (job.status === 'cancelled') return placeholder('任务已取消', '可从队列中重新加入此任务。');
  if (!ready) return placeholder('未识别到语音', '此音轨中没有检测到可转写的语音。');

  try {
    const segments = await api.segments(job.id);
    if (key !== resultKey) return;
    const list = element('ol', 'result-list');
    for (const line of segments) {
      const turn = element('li', 'turn');
      const meta = element('div', 'turn-meta');
      meta.append(element('span', 'turn-time', exactTime(line.start) + ' – ' + exactTime(line.end)),
        element('span', 'turn-speaker', line.speaker));
      turn.append(meta, element('p', null, line.text));
      list.append(turn);
    }
    $('result').replaceChildren(list);
    $('result').scrollTop = 0;
  } catch (error) {
    if (key === resultKey) placeholder('无法显示文字稿', error.message);
  }
}

function render(next = state) {
  state = next;
  const { jobs, running, missing } = state;
  if (!jobs.some(job => job.id === selected)) selected = jobs[0]?.id;
  const existing = new Map([...$('jobs').children].map(row => [row.dataset.id, row]));
  const focusedRow = document.activeElement?.closest('.job');
  const focusedAction = document.activeElement?.dataset.action;
  let restoreFocus;
  for (const [index, job] of jobs.entries()) {
    const signature = JSON.stringify(job);
    const old = existing.get(job.id);
    const row = old?.dataset.signature === signature ? old : jobRow(job);
    row.dataset.signature = signature;
    if (old && old !== row) {
      old.replaceWith(row);
      if (old === focusedRow) restoreFocus = row.querySelector('[data-action="' + focusedAction + '"]') || row.querySelector('.file');
    }
    if ($('jobs').children[index] !== row) $('jobs').insertBefore(row, $('jobs').children[index] || null);
    row.classList.toggle('selected', job.id === selected);
    row.querySelector('.file').setAttribute('aria-pressed', String(job.id === selected));
    existing.delete(job.id);
  }
  existing.forEach(row => row.remove());
  restoreFocus?.focus({ preventScroll: true });
  const complete = jobs.filter(job => job.status === 'done').length;
  $('empty-queue').hidden = jobs.length > 0;
  $('queue-summary').textContent = jobs.length + ' 个文件' + (complete ? ' · ' + complete + ' 个已完成' : '');
  $('start').disabled = running || !!missing.length || !jobs.some(job => job.status === 'waiting');
  $('start-label').textContent = running ? '转写进行中' : '开始转写';
  $('export-all').disabled = !jobs.some(job => job.status === 'done' && job.segmentCount > 0);
  $('engine-status').classList.toggle('error', !!missing.length);
  $('engine-status').title = missing.length ? '缺少组件：' + missing.join('、') : '';
  $('engine-label').textContent = missing.length ? '本地组件缺失' : '本地引擎就绪';
  renderResult(jobs.find(job => job.id === selected));
}

function importNotice(result) {
  if (!result) return;
  const messages = [];
  if (result.added) messages.push('已导入 ' + result.added + ' 个文件');
  if (result.duplicates) messages.push('跳过 ' + result.duplicates + ' 个重复文件');
  if (result.skipped) messages.push('跳过 ' + result.skipped + ' 个无效或不支持的文件');
  if (messages.length) notify(messages.join(' · '));
}

$('drop').addEventListener('click', () => perform(async () => importNotice(await api.choose())));
window.addEventListener('dragover', event => event.preventDefault());
window.addEventListener('drop', event => event.preventDefault());
$('drop').addEventListener('dragover', event => {
  if (event.dataTransfer.types.includes('Files')) {
    event.dataTransfer.dropEffect = 'copy';
    $('drop').classList.add('dragging');
  }
});
$('drop').addEventListener('dragleave', event => {
  if (!$('drop').contains(event.relatedTarget)) $('drop').classList.remove('dragging');
});
$('drop').addEventListener('drop', event => {
  event.preventDefault();
  $('drop').classList.remove('dragging');
  const files = [...event.dataTransfer.files];
  if (files.length) perform(async () => importNotice(await api.add(files)));
});
$('start').addEventListener('click', () => perform(async () => { notify(''); await api.start(); }));
$('copy').addEventListener('click', () => perform(async () => { await api.copy(selected); notify('已复制文字稿'); }));
function save(id) {
  return perform(async () => {
    const count = await api.export(id);
    if (count) notify('已导出 ' + count + ' 个 TXT 文件');
  });
}
$('export-one').addEventListener('click', () => save(selected));
$('export-all').addEventListener('click', () => save());
placeholder('等待转写结果', '完成转写后，可在这里查看每个说话人的发言。');
api.subscribe(render);
perform(async () => render(await api.state()));
