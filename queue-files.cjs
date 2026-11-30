const fs = require('node:fs');
const path = require('node:path');
const { formatTranscript } = require('./engine.cjs');

function readQueue(filename) {
  if (!fs.existsSync(filename)) return [];
  try {
    const jobs = JSON.parse(fs.readFileSync(filename, 'utf8'));
    if (!Array.isArray(jobs)) throw new Error('Invalid queue');
    for (const job of jobs) {
      if (job.status === 'working') Object.assign(job, { status: 'waiting', progress: 0, phase: '' });
    }
    return jobs;
  } catch {
    fs.renameSync(filename, filename + '.invalid-' + Date.now());
    return [];
  }
}

function writeQueue(filename, jobs) {
  const temporary = filename + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(jobs), 'utf8');
  fs.renameSync(temporary, filename);
}

function transcriptStem(job) {
  return path.basename(job.name, path.extname(job.name));
}

function writeTranscript(filename, job, flag = 'w') {
  fs.writeFileSync(filename, formatTranscript(job.segments) + '\r\n', { encoding: 'utf8', flag });
}

function exportUnique(folder, job) {
  const stem = transcriptStem(job);
  for (let n = 1; ; n++) {
    const filename = path.join(folder, stem + (n === 1 ? '' : ' (' + n + ')') + '.txt');
    try {
      writeTranscript(filename, job, 'wx');
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
}

module.exports = { readQueue, writeQueue, transcriptStem, writeTranscript, exportUnique };
