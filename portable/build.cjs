const { createReadStream, createWriteStream } = require('node:fs');
const { stat, readdir, mkdir, rename, rm } = require('node:fs/promises');
const { once } = require('node:events');
const { finished } = require('node:stream/promises');
const { randomBytes } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { version } = require('../package.json');

const project = path.resolve(__dirname, '..');
const local = path.join(project, '.local');
const asr = path.resolve(project, '..', '.asr');
const installer = process.argv[2] === '--installer';
const stub = path.join(local, installer ? 'installer-setup.exe' : 'portable-launcher.exe');
const installedLauncher = path.join(local, 'installed-launcher.exe');
const output = path.join(project, 'dist', installer
  ? 'Yuansheng-Setup-' + version + '-x64.exe'
  : '原声转写-便携版.exe');
const entries = [];

function compile(output, sources) {
  const compiler = path.join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  execFileSync(compiler, [
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001',
    '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/r:Microsoft.CSharp.dll',
    '/out:' + output, ...['portable/Desktop.cs', ...sources].map(file => path.resolve(project, file))
  ], { cwd: project, stdio: 'inherit' });
}

function add(source, target) {
  entries.push({ source, target });
}

async function addTree(root, target) {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const source = path.join(root, entry.name);
    const destination = target + '/' + entry.name;
    if (entry.isDirectory()) await addTree(source, destination);
    else if (entry.isFile()) add(source, destination);
  }
}

async function pack() {
  if (installer) {
    compile(stub, ['portable/Bundle.cs', 'installer/Setup.cs', 'installer/Registration.cs']);
    compile(installedLauncher, ['installer/Installed.cs', 'installer/Registration.cs']);
    add(installedLauncher, 'Yuansheng.exe');
  } else {
    compile(stub, ['portable/Bundle.cs', 'portable/Launcher.cs']);
  }
  await addTree(path.join(local, 'electron'), 'electron');
  for (const file of ['package.json', 'main.cjs', 'queue-files.cjs', 'engine.cjs', 'preload.cjs', 'index.html', 'renderer.js', 'style.css']) {
    add(path.join(project, file), 'app/' + file);
  }
  await addTree(path.join(local, 'ffmpeg'), 'app/.local/ffmpeg');
  const sherpa = path.join(local, 'portable-sherpa', 'bin');
  for (const file of await readdir(sherpa)) {
    if (file.endsWith('.dll') || file === 'sherpa-onnx-offline-speaker-diarization.exe') {
      add(path.join(sherpa, file), 'app/.local/sherpa/bin/' + file);
    }
  }
  for (const file of ['3dspeaker.onnx', 'sherpa-onnx-pyannote-segmentation-3-0/model.onnx', 'sherpa-onnx-pyannote-segmentation-3-0/LICENSE']) {
    add(path.join(local, file), 'app/.local/' + file);
  }
  for (const file of await readdir(path.join(asr, 'runtime'))) {
    if (file.endsWith('.dll') || file === 'llama-server.exe' || file.startsWith('LICENSE')) {
      add(path.join(asr, 'runtime', file), 'app/.asr/runtime/' + file);
    }
  }
  for (const file of ['Qwen3-ASR-1.7B-Q8_0.gguf', 'mmproj-Qwen3-ASR-1.7B-Q8_0.gguf']) {
    add(path.join(asr, 'models', file), 'app/.asr/models/' + file);
  }
  await addTree(path.join(local, 'portable-licenses'), 'app/licenses');
  const sizes = await Promise.all(entries.map(entry => stat(entry.source).then(value => value.size)));
  const start = (await stat(stub)).size;
  await mkdir(path.dirname(output), { recursive: true });
  const temporary = output + '.' + process.pid + '.building';
  const stream = createWriteStream(temporary);
  const complete = finished(stream);
  complete.catch(() => {});
  async function write(chunk) {
    if (!stream.write(chunk)) await once(stream, 'drain');
  }
  async function copy(file) {
    for await (const chunk of createReadStream(file, { highWaterMark: 1024 * 1024 })) await write(chunk);
  }
  try {
    await copy(stub);
    const count = Buffer.alloc(4);
    count.writeUInt32LE(entries.length);
    await write(count);
    for (const [index, entry] of entries.entries()) {
      const filename = Buffer.from(entry.target, 'utf8');
      const header = Buffer.alloc(10);
      header.writeUInt16LE(filename.length);
      header.writeBigUInt64LE(BigInt(sizes[index]), 2);
      await write(header);
      await write(filename);
      await copy(entry.source);
    }
    const footer = Buffer.alloc(32);
    footer.write('YSBNDL01');
    footer.writeBigUInt64LE(BigInt(start), 8);
    randomBytes(16).copy(footer, 16);
    stream.end(footer);
    await complete;
    await rename(temporary, output);
    console.log(output, (await stat(output)).size, 'bytes');
  } catch (error) {
    stream.destroy();
    await complete.catch(() => {});
    await rm(temporary, { force: true });
    throw error;
  }
}

pack().catch(error => { console.error(error); process.exitCode = 1; });
