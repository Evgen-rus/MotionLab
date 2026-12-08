import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

const skill = resolve('.agents/skills/music-production');
const python = join(skill, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
const studio = join(skill, 'scripts/studio.py');
const score = {
  version: 2, title: 'Arrival', cps: 2, cycles: 1, seconds: 0.5, loop: false, tail: 0.3,
  tracks: [{ name: 'Chime' }], orbits: [{}],
  events: [
    { t: 0, d: 0.15, track: 0, src: { wave: 'sine' }, note: 72, p: { gain: 0.65, release: 0.17 } },
  ],
};

test('Studio renders Walzer Score v2 as a movable 24-bit WAV and protects existing output', {
  skip: !existsSync(python) && 'Music Production Python is not installed',
}, () => {
  const directory = mkdtempSync(join(tmpdir(), 'motionlab-walzer-'));
  const env = { ...process.env, TEMP: directory, TMP: directory, PYTHONIOENCODING: 'utf-8' };
  const cli = (...args) => spawnSync(python, ['-B', studio, ...args], {
    encoding: 'utf8', env, timeout: 30_000, windowsHide: true,
  });
  try {
    const source = join(directory, 'arrival.json');
    const out = join(directory, 'render');
    writeFileSync(source, JSON.stringify(score));
    const validation = cli('validate', source);
    assert.equal(validation.status, 0, validation.stderr);
    assert.equal(JSON.parse(validation.stdout).events, 1);
    const render = cli('render', source, '--output', out, '--json');
    assert.equal(render.status, 0, render.stderr);
    const report = JSON.parse(render.stdout);
    assert.equal(report.engine, 'walzer');
    assert.equal(report.frames, 38_400);
    assert.ok(report.peak_dbfs < 0);
    const wav = readFileSync(join(out, 'master.wav'));
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
    assert.equal(wav.readUInt16LE(22), 2);
    assert.equal(wav.readUInt32LE(24), 48_000);
    assert.equal(wav.readUInt16LE(34), 24);
    assert.equal(wav.readUInt32LE(40), report.frames * 6);
    assert.notEqual(cli('render', source, '--output', out).status, 0);
    assert.deepEqual(readFileSync(join(out, 'master.wav')), wav);

    score.events[0].src = { sample: 'recording' };
    writeFileSync(source, JSON.stringify(score));
    const rejected = cli('validate', source);
    assert.equal(rejected.status, 2, rejected.stderr);
    assert.match(rejected.stderr, /use built-in synthesis only/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
