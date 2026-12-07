// A BARI sequence uses absolute engine frame indices and a shot-local clock.
export function attachScene3dSequence(image, directory, {fps, start, count}) {
  if (![fps, start, count].every(Number.isSafeInteger) || fps < 1 || start < 0 || count < 1 ||
      !Number.isSafeInteger(start + count - 1)) {
    throw new Error('Invalid BARI frame sequence');
  }
  return async function showFrame(localTime) {
    if (!Number.isFinite(localTime)) throw new Error('Invalid BARI shot time');
    const offset = Math.max(0, Math.min(count - 1, Math.floor(localTime * fps + 1e-7)));
    const index = String(start + offset).padStart(6, '0');
    const url = new URL(`frame_${index}.png`, directory).href;
    if (image.src !== url) image.src = url;
    await image.decode();
  };
}
