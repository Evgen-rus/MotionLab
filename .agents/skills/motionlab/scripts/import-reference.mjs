import {createHash} from 'node:crypto';
import {constants, copyFileSync, createReadStream, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {basename, dirname, isAbsolute, join, relative, resolve, sep} from 'node:path';
import {args, freshOutput, json, localFile} from './lib.mjs';

function assertLocalPath(path) {
  if (typeof path !== 'string' || !path || /^[\\/]{2}/.test(path) ||
      path.replace(/^[a-z]:[\\/]/i, '').includes(':')) {
    throw Error('Expected a local reference path');
  }
}

function resolveEvidence(root, path) {
  assertLocalPath(path);
  if (isAbsolute(path) || path.split(/[\\/]/).some(part => !part || part === '.' || part === '..')) {
    throw Error(`Evidence must be relative to the manifest: ${path}`);
  }
  const file = localFile(resolve(root, path));
  const inside = relative(root, file);
  if (inside === '..' || inside.startsWith('..' + sep) || isAbsolute(inside)) {
    throw Error(`Evidence leaves the manifest directory: ${path}`);
  }
  return file;
}

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

const options = args();
for (const key of Object.keys(options)) {
  if (!['in', 'out', 'video'].includes(key)) throw Error(`Unknown option: ${key}`);
}
assertLocalPath(options.in);
const manifestPath = localFile(options.in);
const root = dirname(manifestPath);
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const {analysis, audio, brief, report, sampling, shots, videoMd} = manifest;
if (manifest.kind !== 'video' || manifest.analysisStatus !== 'visually-analyzed' ||
    !/^[a-f0-9]{64}$/i.test(manifest.sha256) || !Array.isArray(shots) || !shots.length ||
    !Array.isArray(sampling?.frames) || !sampling.frames.length) {
  throw Error('Expected a visually verified video reference with a source SHA-256, shots and frames');
}
if (shots.some(shot => !Number.isFinite(shot.startSeconds) || !Number.isFinite(shot.endSeconds) ||
    shot.endSeconds <= shot.startSeconds || !Array.isArray(shot.frames))) {
  throw Error('Invalid shot timing or frame paths in the reference manifest');
}

const sourcePath = options.video ?? manifest.source;
assertLocalPath(sourcePath);
const video = localFile(options.video ? resolve(sourcePath) : resolve(root, sourcePath));
const hash = manifest.sha256.toLowerCase();
if (await sha256(video) !== hash) throw Error('Source SHA-256 does not match the reference');

const portableSource = `media/${basename(video)}`;
const paths = new Set([analysis, brief, report, videoMd, ...sampling.frames.map(frame => frame.file),
  ...shots.flatMap(shot => shot.frames), ...Object.values(audio?.tracks ?? {})]);
if (audio?.independentMeasurements) paths.add(audio.independentMeasurements);
const assets = Array.from(paths, path => {
  const file = resolveEvidence(root, path);
  const key = path.replaceAll('\\', '/').toLowerCase();
  if (key === 'motionlab-reference.json' || key === '.motionlab-owned' || key === 'media' ||
      key.startsWith('media/')) {
    throw Error(`Reserved destination path: ${path}`);
  }
  return [path, file];
});

const out = freshOutput(options.out);
mkdirSync(join(out, 'media'));
const copiedVideo = join(out, portableSource);
copyFileSync(video, copiedVideo, constants.COPYFILE_EXCL);
if (await sha256(copiedVideo) !== hash) throw Error('Copied source SHA-256 does not match the reference');

for (const [path, file] of assets) {
  const destination = join(out, path);
  mkdirSync(dirname(destination), {recursive: true});
  if (path === report) {
    const url = portableSource.split('/').map(encodeURIComponent).join('/');
    const html = readFileSync(file, 'utf8').replace(
      /<a href="[^"]*">Исходный MP4<\/a>/, `<a href="${url}">Исходный MP4</a>`);
    writeFileSync(destination, html, {flag: 'wx'});
  } else {
    copyFileSync(file, destination, constants.COPYFILE_EXCL);
  }
}

const portableManifest = join(out, 'motionlab-reference.json');
json(portableManifest, {...manifest, source: portableSource, sha256: hash});
console.log(JSON.stringify({manifest: portableManifest, source: copiedVideo, sha256: hash,
  shots: shots.length, frames: sampling.frames.length}));
