const { spawn } = require('node:child_process');
const { readFile, mkdtemp, rm } = require('node:fs/promises');
const { existsSync } = require('node:fs');
const { randomBytes } = require('node:crypto');
const { createServer } = require('node:net');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const local = path.join(__dirname, '.local');
const asr = process.env.YUANSHENG_ASR_DIR || path.join(__dirname, '..', '.asr');
const bins = {
  ffmpeg: path.join(local, 'ffmpeg', 'bin', 'ffmpeg.exe'),
  ffprobe: path.join(local, 'ffmpeg', 'bin', 'ffprobe.exe'),
  diarize: path.join(local, 'sherpa', 'bin', 'sherpa-onnx-offline-speaker-diarization.exe'),
  segmentation: path.join(local, 'sherpa-onnx-pyannote-segmentation-3-0', 'model.onnx'),
  embedding: path.join(local, '3dspeaker.onnx'),
  server: path.join(asr, 'runtime', 'llama-server.exe'),
  model: path.join(asr, 'models', 'Qwen3-ASR-1.7B-Q8_0.gguf'),
  encoder: path.join(asr, 'models', 'mmproj-Qwen3-ASR-1.7B-Q8_0.gguf')
};

function missingDependencies() {
  return Object.entries(bins).filter(([, file]) => !existsSync(file)).map(([name]) => name);
}

function run(file, args, signal, cwd, onProgress) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], signal });
    let stdout = '';
    let stderr = '';
    let pending = '';
    let launchError;
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => {
      stderr = (stderr + chunk).slice(-1600);
      if (onProgress) {
        const lines = (pending + chunk).split(/\r?\n/);
        pending = lines.pop();
        lines.forEach(onProgress);
      }
    });
    child.on('error', error => { launchError = error; });
    child.on('close', code => {
      if (signal.aborted || launchError) reject(signal.reason || launchError);
      else if (code !== 0) reject(new Error(stderr.trim() || '处理程序退出，代码 ' + code));
      else resolve(stdout);
    });
  });
}

async function selectDevice(signal) {
  const configured = process.env.YUANSHENG_DEVICE || 'Vulkan1';
  if (configured !== 'auto') return configured;
  const list = await run(bins.server, ['--list-devices'], signal).catch(() => '');
  signal.throwIfAborted();
  const devices = [...list.matchAll(/^\s*(Vulkan\d+): (.+?) \(\d+ MiB, (\d+) MiB free\)/gm)]
    .filter(match => Number(match[3]) >= 3800);
  return (devices.find(match => /NVIDIA|Radeon RX|Intel.*Arc/i.test(match[2])) || devices[0])?.[1] || 'none';
}
function freeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const listener = createServer();
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const { port } = listener.address();
      listener.close(error => error ? reject(error) : resolve(port));
    });
  });
}

let server;
function stopModel() {
  if (server) server.child.kill();
  server = undefined;
}

async function startModel(signal) {
  if (server && server.child.exitCode === null && !server.child.killed) return server;
  const device = await selectDevice(signal);
  const key = randomBytes(24).toString('hex');
  const port = await freeLoopbackPort();
  signal.throwIfAborted();
  const url = 'http://127.0.0.1:' + port;
  const child = spawn(bins.server, [
    '-m', bins.model, '--mmproj', bins.encoder, '--device', device,
    '-ngl', device === 'none' ? '0' : '99', '-c', '4096', '-np', '1', '--host', '127.0.0.1', '--port', String(port),
    '--api-key', key, '--no-webui', '--log-verbosity', '1'
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  server = { child, url, key };
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { errors = (errors + chunk).slice(-1000); });
  child.on('error', error => { errors = error.message; });
  try {
    for (let i = 0; i < 120; i++) {
      signal.throwIfAborted();
      if (child.exitCode !== null || errors.startsWith('spawn ')) throw new Error(errors || '模型服务启动失败。');
      const health = await fetch(url + '/health', {
        headers: { Authorization: 'Bearer ' + key },
        signal: AbortSignal.any([signal, AbortSignal.timeout(1000)])
      }).catch(() => null);
      if (health?.ok) return server;
      await delay(500, undefined, { signal });
    }
    throw new Error('模型加载超时。请检查显卡和模型文件。');
  } catch (error) {
    stopModel();
    throw error;
  }
}

async function recognize(audio, model, signal) {
  const data = (await readFile(audio, { signal })).toString('base64');
  const response = await fetch(model.url + '/v1/chat/completions', {
    method: 'POST',
    signal: AbortSignal.any([signal, AbortSignal.timeout(180000)]),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + model.key },
    body: JSON.stringify({
      model: 'local', temperature: 0, max_tokens: 1024,
      messages: [{ role: 'user', content: [
        { type: 'input_audio', input_audio: { data, format: 'wav' } },
        { type: 'text', text: 'Transcribe this audio.' }
      ] }]
    })
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message || '本地模型返回错误 ' + response.status);
  const choice = result.choices?.[0];
  if (choice?.finish_reason === 'length' || typeof choice?.message?.content !== 'string') {
    throw new Error('本地模型未返回完整转写。');
  }
  return choice.message.content.replace(/^language [^<]*<asr_text>\s*/, '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
}

function speakerTurns(output, duration) {
  const ids = new Map();
  const changes = [];
  for (const line of output.split(/\r?\n/)) {
    const match = line.trim().match(/^([\d.]+)\s*(?:--|-->|-)\s*([\d.]+)\s+speaker[_ :]+(\d+)\b/i);
    if (!match) continue;
    const start = Math.max(0, Number(match[1]));
    const end = Math.min(duration, Number(match[2]));
    if (end - start < 0.08) continue;
    if (!ids.has(match[3])) ids.set(match[3], ids.size + 1);
    const speaker = ids.get(match[3]);
    changes.push({ at: start, speaker, delta: 1 }, { at: end, speaker, delta: -1 });
  }
  changes.sort((a, b) => a.at - b.at);
  const active = new Map();
  const turns = [];
  let cursor = 0;
  for (const change of changes) {
    const speakers = [...active.keys()].sort((a, b) => a - b);
    if (change.at > cursor && speakers.length) {
      const label = speakers.map(id => '说话人 ' + id).join(' / ');
      const speaker = speakers.length === 1 ? label : label + '（重叠）';
      const last = turns.at(-1);
      if (last?.speaker === speaker && cursor - last.end <= 0.35) last.end = change.at;
      else turns.push({ start: cursor, end: change.at, speaker });
    }
    const count = (active.get(change.speaker) || 0) + change.delta;
    if (count > 0) active.set(change.speaker, count);
    else active.delete(change.speaker);
    cursor = change.at;
  }

  const pieces = [];
  for (const turn of turns) {
    for (let start = turn.start; start < turn.end; start += 24) {
      const end = Math.min(start + 24, turn.end);
      if (end - start >= 0.12) pieces.push({ ...turn, start, end });
      else if (pieces.at(-1)?.speaker === turn.speaker && start > turn.start) pieces.at(-1).end = end;
    }
  }
  return pieces;
}

async function transcribe(source, signal, update) {
  const missing = missingDependencies();
  if (missing.length) throw new Error('缺少本地组件：' + missing.join('、'));
  const dir = await mkdtemp(path.join(tmpdir(), 'yuansheng-'));
  try {
    update('提取音轨', 0);
    const metadata = JSON.parse(await run(bins.ffprobe, [
      '-v', 'error', '-protocol_whitelist', 'file', '-select_streams', 'a:0',
      '-show_entries', 'stream=index', '-of', 'json', source
    ], signal).catch(error => {
      if (signal.aborted) throw error;
      throw new Error('无法读取媒体文件。请检查文件是否已移动、损坏或格式不受支持。');
    }));
    if (!metadata.streams?.length) throw new Error('文件没有可转写的音轨。');
    await run(bins.ffmpeg, [
      '-nostdin', '-v', 'error', '-protocol_whitelist', 'file', '-i', source,
      '-map', '0:a:0', '-af', 'aresample=16000:async=1:first_pts=0', '-ac', '1', '-c:a', 'pcm_s16le',
      '-map_metadata', '-1', '-fflags', '+bitexact', 'audio.wav'
    ], signal, dir);
    const seconds = Number(await run(bins.ffprobe, [
      '-v', 'error', '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1', 'audio.wav'
    ], signal, dir));
    if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('音轨没有可处理的采样。');
    update('区分说话人', 8, seconds);
    // Keep the WAV argument relative so the Windows CLI also works with a non-ASCII temp directory.
    const diarization = await run(bins.diarize, [
      '--segmentation.pyannote-model=' + bins.segmentation, '--embedding.model=' + bins.embedding,
      '--segmentation.num-threads=4', '--embedding.num-threads=2', '--clustering.cluster-threshold=0.82',
      'audio.wav'
    ], signal, dir, line => {
      const match = line.match(/^progress ([\d.]+)%/);
      if (match) update('区分说话人', 8 + Math.min(30, Math.floor(Number(match[1]) * 0.3)));
    }).catch(error => {
      if (signal.aborted) throw error;
      throw new Error('说话人分离失败。' + error.message);
    });
    const turns = speakerTurns(diarization, seconds);
    if (!turns.length) return [];
    update('加载转写模型', 40);
    const model = await startModel(signal);
    const segments = [];
    for (const [index, turn] of turns.entries()) {
      update('转写 ' + (index + 1) + ' / ' + turns.length, 42 + Math.floor(57 * index / turns.length));
      await run(bins.ffmpeg, [
        '-y', '-nostdin', '-v', 'error', '-ss', String(turn.start), '-i', 'audio.wav',
        '-t', String(turn.end - turn.start), '-c:a', 'pcm_s16le', 'turn.wav'
      ], signal, dir);
      const text = await recognize(path.join(dir, 'turn.wav'), model, signal);
      if (text) segments.push({ ...turn, text });
    }
    return segments;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

function timestamp(seconds) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  return [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
    .map(value => String(value).padStart(2, '0')).join(':') + '.' + String(ms % 1000).padStart(3, '0');
}

function formatTranscript(segments) {
  return segments.map(row => '[' + timestamp(row.start) + ' – ' + timestamp(row.end) + '] ' +
    row.speaker + '｜' + row.text).join('\r\n');
}
module.exports = { transcribe, stopModel, missingDependencies, formatTranscript };
