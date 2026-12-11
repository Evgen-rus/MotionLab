// A BARI sequence uses absolute engine frame indices and a shot-local clock.
export function attachScene3dSequence(image, directory, {fps, start, count}) {
  if (![fps, start, count].every(Number.isSafeInteger) || fps < 1 || start < 0 || count < 1 ||
      !Number.isSafeInteger(start + count - 1)) {
    throw new Error('Invalid BARI frame sequence');
  }
  return async function showFrame(localTime) {
    if (!Number.isFinite(localTime)) throw new Error('Invalid BARI shot time');
    const offset = Math.max(0, Math.min(count - 1, Math.floor(localTime * fps + 1e-7)));
    const index = start + offset;
    const url = new URL(`frame_${String(index).padStart(6, '0')}.png`, directory).href;
    if (image.src !== url) image.src = url;
    await image.decode();
    return index;
  };
}

// Select a BARI-exported point from the same absolute index as the decoded PNG.
export function attachScene3dAnchors(manifest, sidecar) {
  const {width, height, start, count, fps} = manifest;
  if (manifest.version !== 1 || sidecar.version !== 1 ||
      ![width, height, start, count, fps].every(Number.isSafeInteger) ||
      width < 1 || height < 1 || start < 0 || count < 1 || fps < 1 ||
      !Number.isSafeInteger(start + count - 1) ||
      ![manifest, sidecar].every(value => Array.isArray(value.frames) && value.frames.length === count)) {
    throw new Error('Invalid BARI anchor sequence');
  }
  const matchingFields = ['width', 'height', 'start', 'count', 'fps', 'source_sha256', 'exe_sha256'];
  if (matchingFields.some(field => manifest[field] !== sidecar[field]) ||
      ![manifest.source_sha256, manifest.exe_sha256, sidecar.anchor_input_sha256].every(isSha256)) {
    throw new Error('BARI anchors do not match the sequence');
  }
  const points = sidecar.frames.map((frame, offset) => {
    const original = manifest.frames[offset];
    if (frame?.index !== start + offset || frame.index !== original?.index ||
        frame.time !== frame.index / fps || frame.time !== original.time ||
        frame.path !== `frame_${String(frame.index).padStart(6, '0')}.png` || frame.path !== original.path ||
        !isSha256(frame.sha256) || frame.sha256 !== original.sha256 ||
        !frame.points || typeof frame.points !== 'object' || Array.isArray(frame.points)) {
      throw new Error(`BARI anchors do not match frame ${start + offset}`);
    }
    return frame.points;
  });

  return function screenAnchor(index, name, {x = 0, y = 0, width: plateWidth = width, height: plateHeight = height, crop = 1} = {}) {
    const anchors = points[index - start];
    if (!Number.isSafeInteger(index) || !anchors || !Object.hasOwn(anchors, name)) {
      throw new Error(`BARI anchor ${name} is missing at frame ${index}`);
    }
    const point = anchors[name];
    if (!point || typeof point.in_frame !== 'boolean' || ![true, false, null].includes(point.occluded)) {
      throw new Error(`Invalid BARI anchor ${name} at frame ${index}`);
    }
    if (!point.in_frame || point.occluded === true) return null;
    if (![point.x, point.y, point.depth].every(Number.isFinite) || point.depth <= 0 ||
        point.x < 0 || point.x >= width || point.y < 0 || point.y >= height) {
      throw new Error(`Invalid visible BARI anchor ${name} at frame ${index}`);
    }
    if (![x, y, plateWidth, plateHeight, crop].every(Number.isFinite) || plateWidth <= 0 || plateHeight <= 0 || crop < 1) {
      throw new Error('Invalid BARI plate rectangle or crop');
    }
    const u = 0.5 + (point.x / width - 0.5) * crop;
    const v = 0.5 + (point.y / height - 0.5) * crop;
    if (u < 0 || u >= 1 || v < 0 || v >= 1) return null;
    return {x: x + u * plateWidth, y: y + v * plateHeight, depth: point.depth, occluded: point.occluded};
  };
}

function isSha256(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}
