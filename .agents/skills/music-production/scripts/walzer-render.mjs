import { createHash } from 'node:crypto';
import { closeSync, openSync, readFileSync, writeFileSync } from 'node:fs';

const rate = 48_000;
const blockFrames = 4096;
const engine = new URL('../assets/walzer/', import.meta.url);
const synth = new Set([
  'sine', 'triangle', 'sawtooth', 'square', 'pulse', 'supersaw', 'user',
  'white', 'pink', 'brown', 'crackle', 'kick', 'snare', 'hat', 'clap',
  'z_sine', 'z_sawtooth', 'z_square', 'z_tan', 'z_noise', 'zzfx',
]);

function loadScore(wasm, bytes) {
  const handle = wasm.music_new();
  const pointer = wasm.music_alloc(bytes.length);
  let success = false;
  try {
    new Uint8Array(wasm.memory.buffer, pointer, bytes.length).set(bytes);
    if (wasm.music_load(handle, pointer, bytes.length, rate)) {
      const error = new Uint8Array(
        wasm.memory.buffer, wasm.music_error_ptr(handle), wasm.music_error_len(handle),
      );
      throw new Error(new TextDecoder().decode(error));
    }
    success = true;
    return handle;
  } finally {
    wasm.music_free(pointer, bytes.length);
    if (!success) wasm.music_destroy(handle);
  }
}

function writeWav(path, samples, frames, gain) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + frames * 6, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 6, 28);
  header.writeUInt16LE(6, 32);
  header.writeUInt16LE(24, 34);
  header.write('data', 36);
  header.writeUInt32LE(frames * 6, 40);
  const fd = openSync(path, 'wx');
  try {
    writeFileSync(fd, header);
    const pcm = Buffer.alloc(blockFrames * 6);
    const fadeFrames = Math.min(0.04 * rate, frames / 4);
    for (let at = 0; at < frames; at += blockFrames) {
      const count = Math.min(blockFrames, frames - at);
      for (let i = 0; i < count; i++) {
        const scale = 0x7fffff * gain * Math.min(1, (frames - at - i - 1) / fadeFrames);
        pcm.writeIntLE(Math.round(samples[2 * (at + i)] * scale), i * 6, 3);
        pcm.writeIntLE(Math.round(samples[2 * (at + i) + 1] * scale), i * 6 + 3, 3);
      }
      writeFileSync(fd, pcm.subarray(0, count * 6));
    }
  } finally {
    closeSync(fd);
  }
}

try {
  const destination = process.argv[2];
  const data = readFileSync(0);
  const score = JSON.parse(data.toString('utf8'));
  const tail = score.tail ?? 0;
  if (score.version !== 2 || !Number.isFinite(score.seconds) || score.seconds <= 0 ||
      !Number.isFinite(tail) || tail < 0 || tail > 15 || score.seconds + tail > 120 ||
      !Array.isArray(score.events) || score.events.length === 0 ||
      !Array.isArray(score.tracks) || !Array.isArray(score.orbits)) {
    throw new Error('Expected a nonempty Walzer Score v2 with total duration at most 120 seconds');
  }
  if (Object.keys(score.assets ?? {}).length ||
      score.events.some(event => !event?.src || Object.keys(event.src).length !== 1 || !synth.has(event.src.wave)) ||
      score.orbits.some(orbit => orbit?.ir || orbit?.changes?.some(change => change?.ir))) {
    throw new Error('Walzer scores for MotionLab use built-in synthesis only; use a standard Music Production project for sample banks');
  }
  const manifest = JSON.parse(readFileSync(new URL('build.json', engine), 'utf8'));
  const bytes = readFileSync(new URL('music-engine.wasm', engine));
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (manifest.sha256 !== digest) throw new Error('Walzer WASM checksum mismatch');
  const module = await WebAssembly.compile(bytes);
  if (WebAssembly.Module.imports(module).length) throw new Error('Walzer WASM must have no host imports');
  const { exports: wasm } = await WebAssembly.instantiate(module, {});
  const handle = loadScore(wasm, data);
  try {
    const frames = Math.max(1, Math.round(score.seconds * rate) + Math.floor(tail * rate));
    const report = {
      engine: 'walzer', engine_commit: manifest.upstream_commit, wasm_sha256: digest,
      sample_rate: rate, channels: 2, bits_per_sample: 24,
      frames, duration: frames / rate, events: score.events.length, tracks: score.tracks.length,
    };
    if (destination) {
      const samples = new Float32Array(frames * 2);
      wasm.music_intensity(handle, 1);
      wasm.music_finish_after(handle, 1, tail);
      for (let at = 0; at < frames; at += blockFrames) {
        const count = Math.min(blockFrames, frames - at);
        const pointer = wasm.music_render(handle, count);
        samples.set(new Float32Array(wasm.memory.buffer, pointer, count * 2), at * 2);
      }
      let peak = 0;
      for (const sample of samples) {
        if (!Number.isFinite(sample)) throw new Error('Invalid audio samples');
        peak = Math.max(peak, Math.abs(sample));
      }
      if (!peak) throw new Error('Walzer score rendered silence');
      const gain = Math.min(1, 0.88 / peak);
      writeWav(destination, samples, frames, gain);
      report.status = 'TECHNICAL_PASS_AUDITION_PENDING';
      report.peak_dbfs = 20 * Math.log10(peak * gain);
      report.master_gain_db = 20 * Math.log10(gain);
    }
    console.log(JSON.stringify(report));
  } finally {
    wasm.music_destroy(handle);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
