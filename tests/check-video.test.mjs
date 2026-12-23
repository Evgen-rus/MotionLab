import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

const cli = resolve('.agents/skills/motionlab/scripts/check-video.mjs');
const run = (bin, args) => spawnSync(bin, args, {encoding:'utf8', windowsHide:true, timeout:15000});

test('video check detects a lone flash, full black, and missing evidence', t => {
  const root = mkdtempSync(join(tmpdir(), 'motionlab-check-video-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  const source = join(root, 'sequence.mp4');
  const create = run(process.env.MOTIONLAB_FFMPEG || 'ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', "color=red:s=64x64:r=10:d=0.7",
    '-vf', "drawbox=color=white:t=fill:enable='eq(n,2)',drawbox=color=black:t=fill:enable='eq(n,5)'",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', source,
  ]);
  assert.equal(create.status, 0, create.stderr);
  const check = run(process.execPath, [cli, '--in', source]);
  assert.equal(check.status, 1, check.stderr);
  const result = JSON.parse(check.stdout);
  assert.equal(result.status, 'problem');
  assert.deepEqual(result.black, [6]);
  assert.ok(result.isolated.includes(3));
  const missing = run(process.execPath, [cli, '--in', join(root, 'missing.mp4')]);
  assert.equal(missing.status, 2);
  assert.equal(JSON.parse(missing.stdout).status, 'not-run');
});

test('final MP4 preflight blocks separate subtitles, with explicit opt-in', t => {
  const root = mkdtempSync(join(tmpdir(), 'motionlab-subtitle-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  const clean = join(root, 'clean.mp4'), soft = join(root, 'with subtitles.mp4');
  const srt = join(root, 'separate.srt');
  writeFileSync(srt, '1\n00:00:00,000 --> 00:00:00,500\nOverlay\n');
  const ffmpeg = process.env.MOTIONLAB_FFMPEG || 'ffmpeg';
  const encode = run(ffmpeg, ['-v','error','-f','lavfi','-i','color=red:s=64x64:r=10:d=1','-c:v','libx264',clean]);
  assert.equal(encode.status, 0, encode.stderr);
  const mux = run(ffmpeg, ['-v','error','-i',clean,'-i',srt,'-map','0:v','-map','1:s','-c:v','copy','-c:s','mov_text','-disposition:s:0','0',soft]);
  assert.equal(mux.status, 0, mux.stderr);
  const preflight = (file, ...flags) => run(process.execPath, [cli,'--in',file,'--preflight','yes',...flags]);
  const blocked = preflight(soft);
  assert.equal(blocked.status, 1, blocked.stdout || blocked.stderr);
  assert.equal(JSON.parse(blocked.stdout).subtitles[0].codec_name, 'mov_text');
  assert.equal(run(process.execPath,[cli,'--in',soft]).status, 1);
  assert.deepEqual(JSON.parse(preflight(clean).stdout), {status:'passed',subtitles:[]});
  assert.equal(preflight(soft,'--allow-soft-subs','yes').status, 0);
  assert.equal(preflight(srt).status, 1);
});
