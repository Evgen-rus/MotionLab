const subtract = (a, b) => a.map((value, i) => value - b[i]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const triple = point => Array.isArray(point) && point.length === 3 && point.every(Number.isFinite);
const lens = fov => Math.tan(fov * Math.PI / 360);

function unit(vector) {
  const length = Math.hypot(...vector);
  if (!Number.isFinite(length) || length < 1e-7) {
    throw new Error('BARI target camera needs a nonzero, nonvertical look direction');
  }
  return vector.map(value => value / length);
}

function cameraAxes(position, target) {
  const forward = unit(subtract(target, position));
  const right = unit(cross(forward, [0, 1, 0]));
  return {forward, right, up: cross(right, forward)};
}

// Write the exact poses that will be sampled by BARI frames. This does not
// evaluate BARI interpolation between keys or implement its rotation tracks.
export function bakeTargetCamera(poseAt, {fps, start = 0, count, fov_deg = 49, near = 0.1, far = 500}) {
  if (!Number.isInteger(fps) || fps < 1 || fps > 240 || !Number.isInteger(start) || start < 0 ||
      !Number.isInteger(count) || count < 1 || count > 4096 || start + count - 1 > 0xffffffff ||
      (start + count - 1) / fps > 1e7) {
    throw new Error('Invalid BARI frame range');
  }
  if (!(fov_deg >= 10 && fov_deg <= 145 && near >= 0.001 && near <= 1000 && far >= near + 0.001 && far <= 1e5)) {
    throw new Error('Invalid BARI lens or clipping range');
  }
  const frames = Array.from({length: count}, (_, offset) => {
    const index = start + offset;
    const time = index / fps;
    const {position, target} = poseAt(time, index);
    if (!triple(position) || !triple(target) || [...position, ...target].some(value => Math.abs(value) > 1e5)) {
      throw new Error(`Invalid camera pose at frame ${index}`);
    }
    const pose = {position: position.map(Math.fround), target: target.map(Math.fround)};
    cameraAxes(pose.position, pose.target);
    return {index, time, ...pose, fov_deg, near, far};
  });
  const {position, target} = frames[0];
  const tracks = ['position', 'target'].map(property => ({
    target: '$camera',
    property,
    keys: frames.map(frame => ({time: frame.time, value: frame[property]})),
  }));
  return {camera: {position, target, fov_deg, near, far}, tracks, frames};
}

// Viewport is the actual plate rectangle in CSS pixels, before applying a
// centered crop scale. The point must already be in world coordinates.
// Returns null for frustum clipping. Scene geometry occlusion is separate.
export function projectBariPoint(point, pose, {x = 0, y = 0, width, height, crop = 1}) {
  if (!triple(point) || ![x, y, width, height, crop].every(Number.isFinite) || width <= 0 || height <= 0 || crop < 1) {
    throw new Error('Projection needs a finite world point and a valid plate rectangle and crop');
  }
  const {position, target, fov_deg, near, far} = pose;
  const {forward, right, up} = cameraAxes(position, target);
  const relative = subtract(point, position);
  const depth = dot(relative, forward);
  if (depth < near || depth > far) return null;
  const focal = height * crop / (2 * lens(fov_deg));
  const dx = dot(relative, right) * focal / depth;
  const dy = -dot(relative, up) * focal / depth;
  if (Math.abs(dx) > width / 2 || Math.abs(dy) > height / 2) return null;
  return {x: x + width / 2 + dx, y: y + height / 2 + dy, depth};
}

// Keep the scale of a camera-facing subject plane at the given axial depth.
// Capture with the widest required lens. A centered crop cannot widen it.
export function dollyZoomCrop({depth, referenceDepth, referenceFov, captureFov}) {
  if (![depth, referenceDepth].every(value => Number.isFinite(value) && value > 0) ||
      ![referenceFov, captureFov].every(value => value > 0 && value < 180)) {
    throw new Error('Dolly zoom needs positive depths and valid vertical angles');
  }
  const scale = depth * lens(captureFov) / (referenceDepth * lens(referenceFov));
  if (!Number.isFinite(scale) || scale < 1 - 1e-9) throw new Error('Dolly zoom needs a wider source plate');
  return Math.max(1, scale);
}
