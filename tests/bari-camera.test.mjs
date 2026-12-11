import assert from 'node:assert/strict';
import {test} from 'node:test';
import {attachScene3dAnchors, attachScene3dSequence} from '../.agents/skills/motionlab/assets/scene3d-layer.mjs';
import {bakeTargetCamera, dollyZoomCrop, projectBariPoint} from '../motion-design-library/bari-camera.mjs';

test('BARI plate and camera samples share the absolute index after clamping and rewinding', async () => {
  const image = {async decode() {}};
  const options = {fps: 24, start: 48, count: 3, fov_deg: 60};
  const camera = bakeTargetCamera(time => ({position: [time, 0, 5], target: [time, 0, 0]}), options);
  const show = attachScene3dSequence(image, new URL('https://example.test/plates/'), options);
  const track = camera.tracks[0].keys;
  for (const [time, index] of [[0, 48], [2 / 24, 50], [90, 50], [1 / 24, 49], [-1, 48]]) {
    assert.equal(await show(time), index);
    assert.ok(image.src.endsWith(`frame_${String(index).padStart(6, '0')}.png`));
    assert.equal(track[index - 48].time, index / 24);
    assert.equal(camera.frames[index - 48].index, index);
  }
  assert.throws(() => bakeTargetCamera(() => ({position: [0, 2, 0], target: [0, 0, 0]}), options), /nonvertical/);
});

test('BARI projection uses vertical FOV, viewport offsets and the actual crop', () => {
  const {frames: [pose]} = bakeTargetCamera(() => ({position: [0, 0, 10], target: [0, 0, 0]}),
    {fps: 24, count: 1, fov_deg: 90, near: 0.1, far: 20});
  const viewport = {x: 20, y: 30, width: 640, height: 360, crop: 2};
  const point = projectBariPoint([2, 1, 0], pose, viewport);
  assert.ok(Math.abs(point.x - 412) < 1e-8);
  assert.ok(Math.abs(point.y - 174) < 1e-8);
  assert.equal(point.depth, 10);
  for (const clipped of [[0, 0, 10.1], [0, 0, -10.1], [20, 0, 0]]) {
    assert.equal(projectBariPoint(clipped, pose, viewport), null);
  }
});

test('compensated dolly preserves planar size and changes background scale', () => {
  const {frames} = bakeTargetCamera((_, index) => ({
    position: [0, 0, [8, 4][index]], target: [0, 0, 0],
  }), {fps: 24, count: 2, fov_deg: 60});
  const screenX = (pose, point) => projectBariPoint(point, pose, {
    width: 640, height: 360,
    crop: dollyZoomCrop({depth: pose.position[2], referenceDepth: 4, referenceFov: 60, captureFov: 60}),
  }).x;
  assert.equal(screenX(frames[0], [0.6, 0, 0]), screenX(frames[1], [0.6, 0, 0]));
  assert.ok(screenX(frames[0], [2, 0, -6]) > screenX(frames[1], [2, 0, -6]));
  assert.throws(() => dollyZoomCrop({depth: 3, referenceDepth: 4, referenceFov: 60, captureFov: 60}), /wider/);
});

test('native BARI anchors match the decoded frame and respect occlusion and crop', async () => {
  const metadata = {
    version: 1, width: 640, height: 360, start: 17, count: 3, fps: 24,
    source_sha256: 'a'.repeat(64), exe_sha256: 'e'.repeat(64),
  };
  const manifest = {
    ...metadata,
    frames: [17, 18, 19].map(index => ({
      index, time: index / 24, path: `frame_0000${index}.png`, sha256: index.toString().repeat(32),
    })),
  };
  const sidecar = {
    ...metadata, anchor_input_sha256: 'b'.repeat(64),
    frames: manifest.frames.map((frame, offset) => ({
      ...frame,
      points: {
        detail: {x: 400, y: 90, depth: 1.25, in_frame: offset !== 2, occluded: [false, true, null][offset]},
        edge: {x: 12, y: 176, depth: 12, in_frame: true, occluded: null},
      },
    })),
  };
  const show = attachScene3dSequence({async decode() {}}, new URL('https://example.test/plates/'), manifest);
  const point = attachScene3dAnchors(manifest, sidecar);
  const viewport = {x: 20, y: 40, width: 320, height: 180, crop: 1.5};
  assert.deepEqual(point(await show(0), 'detail', viewport), {x: 240, y: 62.5, depth: 1.25, occluded: false});
  assert.equal(point(await show(0), 'edge', viewport), null);
  assert.equal(point(await show(1 / 24), 'detail', viewport), null);
  assert.equal(point(await show(2 / 24), 'detail', viewport), null);
  assert.deepEqual(point(await show(0), 'detail'), {x: 400, y: 90, depth: 1.25, occluded: false});
  assert.throws(() => point(17, 'toString'), /missing/);
  assert.throws(() => attachScene3dAnchors(manifest, {...sidecar, fps: 30}), /sequence/);
  sidecar.frames[1].sha256 = 'c'.repeat(64);
  assert.throws(() => attachScene3dAnchors(manifest, sidecar), /frame 18/);
});
