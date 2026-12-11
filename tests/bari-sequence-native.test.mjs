import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, isAbsolute, join, relative, resolve} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {writeProjectionFixture} from '../motion-design-library/demos/perspective.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const engine = process.env.MOTIONLAB_TEST_BARI;
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const run = (exe, args) => JSON.parse(execFileSync(exe, args, {
  cwd: root, encoding: 'utf8', windowsHide: true, timeout: 60_000,
}));

const native = {
  skip: !engine && 'Set MOTIONLAB_TEST_BARI to the absolute path of a trusted target/release/scene3d executable',
};

function scratch(t) {
  assert.ok(isAbsolute(engine), 'MOTIONLAB_TEST_BARI must be an absolute path');
  // A side-by-side build can live under a different Cargo target directory.
  const examples = process.env.MOTIONLAB_TEST_BARI_EXAMPLES ?? resolve(dirname(engine), '../../examples');
  assert.ok(isAbsolute(examples), 'MOTIONLAB_TEST_BARI_EXAMPLES must be an absolute path');
  const projects = join(root, 'projects');
  mkdirSync(projects, {recursive: true});
  assert.equal(realpathSync(projects), projects);
  const workspace = mkdtempSync(join(projects, 'bari-native-'));
  t.after(() => {
    assert.equal(realpathSync(workspace), workspace);
    assert.equal(dirname(workspace), projects);
    rmSync(workspace, {recursive: true, force: true});
  });
  return {workspace, examples};
}

test('BARI reuses only intact ranges and matches a fresh native render after input changes', native, t => {
  const {workspace, examples} = scratch(t);
  for (const name of ['mesh-demo.json', 'arrow.mesh.json', 'tiles.png']) {
    copyFileSync(join(examples, name), join(workspace, name));
  }
  const scene = join(workspace, 'mesh-demo.json');
  const anchors = join(workspace, 'points.json');
  const setPoint = x => writeFileSync(anchors, JSON.stringify({
    version: 1, anchors: [{name: 'probe', point: [x, 0.9, 0]}],
  }));
  const args = ['--anchors', anchors, '--fps', '24', '--start', '12', '--count', '5',
    '--threads', '2', '--width', '192', '--height', '144', '--preset', 'preview'];

  function control(name) {
    const out = join(workspace, name);
    const result = run(engine, ['frames', scene, ...args, '--anchor-occlusion', '--out', out, '--json']);
    assert.equal(result.ok, true);
    const manifest = json(join(out, 'manifest.json'));
    const sidecar = json(join(out, 'anchors.json'));
    assert.equal(sidecar.frames[0].points.probe.in_frame, true);
    assert.equal(typeof sidecar.frames[0].points.probe.occluded, 'boolean');
    return {out, manifest, sidecar};
  }

  function check(name, expected, rendered, reuse) {
    const out = join(workspace, name);
    const result = run(process.execPath, ['motion-design-library/bari-sequence.mjs',
      '--engine', engine, '--scene', scene, ...args, '--occlusion', 'yes', '--chunk', '2',
      '--out', relative(root, out), ...(reuse ? ['--reuse', relative(root, reuse)] : [])]);
    assert.equal(result.rendered, rendered, name);
    assert.equal(result.reused, 5 - rendered, name);
    const manifest = json(join(out, 'manifest.json'));
    const sidecar = json(join(out, 'anchors.json'));
    for (const field of ['start', 'count', 'fps', 'width', 'height', 'source_sha256', 'exe_sha256']) {
      assert.equal(manifest[field], expected.manifest[field], field);
      assert.equal(sidecar[field], expected.sidecar[field], field);
    }
    assert.equal(manifest.preset, 'preview');
    assert.equal(sidecar.anchor_input_sha256, sha256(readFileSync(anchors)));
    assert.deepEqual(sidecar.frames, expected.sidecar.frames);
    assert.deepEqual(manifest.frames.map(f => f.index), [12, 13, 14, 15, 16]);
    for (const [i, frame] of manifest.frames.entries()) {
      const native = expected.manifest.frames[i];
      assert.equal(frame.path, native.path);
      assert.equal(frame.time, (12 + i) / 24);
      const bytes = readFileSync(join(out, frame.path));
      assert.equal(bytes.length, frame.bytes);
      assert.equal(sha256(bytes), frame.sha256);
      assert.deepEqual(bytes, readFileSync(join(expected.out, native.path)));
    }
    return out;
  }

  setPoint(0);
  const baseline = control('native-00');
  const first = check('run-00', baseline, 5);
  const reused = check('run-01', baseline, 0, first);

  // Keep both the JSON byte length and the PNG hashes intact.
  const part = join(reused, '.parts', '000012', 'anchors.json');
  const original = readFileSync(part, 'utf8');
  const damaged = original.replace(/("probe"\s*:\s*\{[^}]*?"x"\s*:\s*)([1-9])/,
    (_, prefix, digit) => prefix + (digit === '9' ? '8' : '9'));
  assert.notEqual(JSON.parse(damaged).frames[0].points.probe.x, baseline.sidecar.frames[0].points.probe.x);
  writeFileSync(part, damaged);
  const repaired = check('run-02', baseline, 2, reused);

  setPoint(0.5);
  const moved = control('native-01');
  assert.equal(moved.manifest.source_sha256, baseline.manifest.source_sha256);
  assert.notEqual(moved.sidecar.frames[0].points.probe.x, baseline.sidecar.frames[0].points.probe.x);
  const repositioned = check('run-03', moved, 5, repaired);

  // Use a known valid RGB image as the new tile while keeping scene and mesh bytes identical.
  copyFileSync(join(baseline.out, 'frame_000012.png'), join(workspace, 'tiles.png'));
  const textured = control('native-02');
  assert.equal(textured.manifest.geometry_sha256, moved.manifest.geometry_sha256);
  assert.notEqual(textured.manifest.source_sha256, moved.manifest.source_sha256);
  assert.notEqual(textured.manifest.frames[0].sha256, moved.manifest.frames[0].sha256);
  check('run-04', textured, 5, repositioned);
});

function renderFixture(t, name, count, fps) {
  const {workspace, examples} = scratch(t);
  const out = join(workspace, 'frames');
  const result = run(engine, ['frames', join(examples, name + '.json'), '--preset', 'preview',
    '--width', '640', '--height', '360', '--fps', String(fps), '--threads', '6',
    '--start', '0', '--count', String(count), '--out', out, '--json']);
  assert.equal(result.ok, true);
  const rgb = execFileSync(process.env.MOTIONLAB_FFMPEG || 'ffmpeg',
    ['-v', 'error', '-xerror', '-nostdin', '-protocol_whitelist', 'file,pipe', '-start_number', '0',
      '-i', join(out.replaceAll('%', '%%'), 'frame_%06d.png'), '-frames:v', String(count),
      '-fps_mode', 'passthrough', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'],
    {windowsHide: true, timeout: 30_000, maxBuffer: 8 << 20});
  const stride = 640 * 360 * 3;
  assert.equal(rgb.length, count * stride);
  return Array.from({length: count}, (_, i) => rgb.subarray(i * stride, (i + 1) * stride));
}

test('BARI dolly zoom holds a 124 by 82 px subject as the distant ring expands', native, t => {
  const frames = renderFixture(t, 'dolly-zoom', 5, 2);
  const ringWidths = [192, 226, 252, 272, 290];
  for (const [index, rgb] of frames.entries()) {
    let left=640, right=-1, top=360, bottom=-1, lo=640, hi=-1;
    for (let i=0; i<rgb.length; i+=3) {
      const x=i/3%640, y=Math.floor(i/1920);
      if (rgb[i]>180 && rgb[i+1]<120 && rgb[i+2]<65) {
        left=Math.min(left,x); right=Math.max(right,x);
        top=Math.min(top,y); bottom=Math.max(bottom,y);
      }
      if (rgb[i]<75 && rgb[i+1]>130 && rgb[i+2]>140) {
        lo=Math.min(lo,x); hi=Math.max(hi,x);
      }
    }
    assert.ok(Math.abs(right-left+1-124)<=1 && Math.abs(bottom-top+1-82)<=1, 'subject scale at '+index);
    assert.ok(Math.abs(left+right-639)<=2 && Math.abs(top+bottom-359)<=2, 'centering at '+index);
    assert.ok(Math.abs(hi-lo+1-ringWidths[index])<=2, 'background extent at '+index);
  }
});

test('BARI window light preserves six illuminated panes, central shutter and independent fill', native, t => {
  const [first, second] = renderFixture(t, 'local-light', 2, 1);
  assert.equal(sha256(first), sha256(second));
  const red = (x,y) => first[3*(x+y*640)];
  for (const [x,y] of [[230,120],[320,90],[420,120],[230,235],[320,270],[420,235]]) {
    assert.ok(red(x,y)>75, 'missing lit pane at '+[x,y]);
  }
  for (const [x,y] of [[320,120],[320,225],[270,125],[220,180]]) {
    assert.ok(red(x,y)<55, 'shutter or frame leaked at '+[x,y]);
  }
  assert.ok(red(460,180)-red(100,180)>20, 'missing independent fill');
});

test('BARI projects offset front-facing disks by axial depth and repeats the initial pose', native, t => {
  const {workspace}=scratch(t);
  writeProjectionFixture(workspace);
  const out=join(workspace,'frames');
  const status=run(engine,['frames',join(workspace,'discs.json'),'--anchors',join(workspace,'points.json'),
    '--width','1920','--height','1080','--preset','preview','--threads','6',
    '--start','0','--count','4','--fps','1','--out',out,'--json']);
  assert.equal(status.ok,true);
  const {frames}=json(join(out,'anchors.json'));
  assert.equal(frames.length,4);
  const rows=execFileSync(process.env.MOTIONLAB_FFMPEG||'ffmpeg',[
    '-v','error','-nostdin','-xerror','-protocol_whitelist','file,pipe','-start_number','0',
    '-i',join(out.replaceAll('%','%%'),'frame_%06d.png'),'-frames:v','4','-vf','crop=1920:1:0:540',
    '-fps_mode','passthrough','-pix_fmt','rgb24','-f','rawvideo','pipe:1'
  ],{windowsHide:true,timeout:30000,maxBuffer:1<<20});
  assert.equal(rows.length,1920*4*3);
  for (const [i,depth] of [4,8,12,4].entries()) {
    const {points,time}=frames[i];
    assert.equal(time,i);
    const expectedFile='frame_'+String(i).padStart(6,'0')+'.png';
    assert.equal(frames[i].path,expectedFile);
    assert.equal(frames[i].sha256,sha256(readFileSync(join(out,expectedFile))));
    for (const [id,x,diameter,z] of [['small',-1.1,1,4],['large',1.25,2,depth]]) {
      const center=960+1440*x/z, half=720*diameter/z;
      const inside=[];
      for(let col=0;col<1920;col++) {
        const offset=3*(i*1920+col), delta=rows[offset]-rows[offset+2];
        if(id==='small'?delta>120:delta< -120) inside.push(col);
      }
      assert.ok(inside.length>0);
      assert.equal(inside.at(-1)-inside[0]+1,inside.length,'silhouette must be continuous');
      for(const [side,pixel,expected] of [['Left',inside[0],center-half],['Right',inside.at(-1)+1,center+half]]) {
        const anchor=points[id+side];
        assert.equal(anchor.in_frame,true);
        assert.equal(anchor.depth,z,'axial depth of '+id);
        assert.ok(Math.abs(anchor.x-expected)<0.01 && Math.abs(anchor.y-540)<0.01,'analytic projection');
        assert.ok(Math.abs(pixel-expected)<=1,'raster edge at '+[id,depth,side]);
      }
      assert.ok(Math.abs(inside.length-2*half)<=1,'visible diameter');
    }
  }
  assert.equal(sha256(readFileSync(join(out,'frame_000000.png'))),
    sha256(readFileSync(join(out,'frame_000003.png'))));
});
