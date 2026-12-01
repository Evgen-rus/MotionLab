"""Materialize pinned Parquet data and atomically rebuild the offline FTS5 index."""
import argparse
import hashlib
import json
import os
import re
import sqlite3
import struct
import tempfile
from functools import lru_cache
from pathlib import Path

import pyarrow.parquet as pq

from download import RELEASES
from library import ROOT, contained

EXPECTED = (4146, 3445, 3918)
DOC = re.compile(r'<(?:!doctype\s+html|html)\b.*?</html\s*>', re.I | re.S)
URL = re.compile(r'https?://[^\s"\'<>\x60)]+')
CHECKS = {
    'instruction-like': r'ignore (?:all |any )?(?:previous|prior) instructions|system prompt|developer message|send (?:your |the )?(?:credentials|secrets)|<\|(?:im_start|system)',
    'network-api': r'\b(fetch|XMLHttpRequest|WebSocket|EventSource|RTCPeerConnection|sendBeacon|WebTransport)\s*\(',
    'dynamic-code': r'\b(?-i:eval|Function|importScripts|Worker|SharedWorker)\s*\(',
    'storage-or-host': r'\b(?:localStorage|sessionStorage|indexedDB|document\.cookie|window\.opener|showOpenFilePicker|process\.env|require\s*\()',
    'navigation': r'\b(?:window\.open\s*\(|(?:window\.)?location\.(?:href|assign|replace)|parent\.postMessage)',
    'download': r'\b(?:createObjectURL|GLTFExporter)\b',
}
CHECKS = {name: re.compile(pattern, re.I) for name, pattern in CHECKS.items()}
STYLE = re.compile(r'\b(voxel|low[- ]poly|stylized|schematic|isometric|realistic|cartoon|industrial|minimalist|medieval|sci[- ]fi)\b', re.I)
MOVEMENT = re.compile(r'\b(?:oscillat\w*|animat(?:ed|ion)|rotating|spinning|pulsing|reciprocating|swinging|orbiting|turning gears?)\b', re.I)
MOTION_CODE = re.compile(r'\b(?:rotation|position|quaternion)\.[xyz]\s*(?:\+=|-=|=\s*[^;\n]{0,80}(?:time|elapsed|Math\.(?:sin|cos)))', re.I)
SCHEMA = """
create table assets(id text primary key, collection text, title text, description text, category text,
 style text, kind text, animated integer, motion text, source text, model text, preview text,
 source_hash text, model_hash text, flags text, urls text, license text, revision text);
create virtual table search using fts5(title,category,style,keywords,tokenize='porter unicode61');
"""


def rows(folder, part):
    for path in sorted((folder / part).glob('*.parquet')):
        parquet = pq.ParquetFile(path)
        for batch in parquet.iter_batches(batch_size=24):
            yield from batch.to_pylist()


def asset_id(row):
    key = row['id']
    if not re.fullmatch(r'(?:asset|scene|scene-expansion)-\d{4,6}', key):
        raise ValueError(f'Unexpected record ID {key!r}')
    return key


def save(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and path.read_bytes() == data:
        return
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        tmp = Path(out.name)
        out.write(data)
    os.replace(tmp, path)


def png_or_jpeg(data):
    if data.startswith(b'\x89PNG\r\n\x1a\n'):
        return '.png'
    if data.startswith(b'\xff\xd8\xff'):
        return '.jpg'
    if data.startswith(b'RIFF') and data[8:12] == b'WEBP':
        return '.webp'
    raise ValueError('Unsupported reference image')


def glb_info(data):
    if len(data) < 20 or struct.unpack_from('<4sII', data) != (b'glTF', 2, len(data)):
        raise ValueError('Invalid GLB header')
    size, tag = struct.unpack_from('<I4s', data, 12)
    if tag != b'JSON' or size > len(data)-20:
        raise ValueError('Invalid GLB metadata')
    meta = json.loads(data[20:20+size])
    external = any(x.get('uri') and not x['uri'].startswith('data:') for k in ('images', 'buffers') for x in meta.get(k, []))
    return len(meta.get('animations', [])), external


def record(db, values, keywords):
    cursor = db.execute('insert into assets values (' + ','.join('?' for _ in values) + ')', values)
    db.execute('insert into search(rowid,title,category,style,keywords) values(?,?,?,?,?)',
               (cursor.lastrowid, values[2], values[4].replace('_', ' '), values[5], keywords))


def localize(html, directory):
    # Source files are inert on double click. Original bytes remain in the pinned release.
    prefix = os.path.relpath(ROOT / 'runtime/node_modules', directory).replace('\\', '/')
    def replace(match):
        url = match[0]
        path = dependency(url)
        return prefix + '/' + path if path else url
    guard = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; form-action \'none\'; base-uri \'none\'">'
    return guard + '\n' + URL.sub(replace, html)


@lru_cache(maxsize=4096)
def dependency(url):
    cdn = re.fullmatch(r'https://cdnjs\.cloudflare\.com/ajax/libs/three\.js/(0\.160\.0|r128)/(three(?:\.module)?(?:\.min)?\.js)', url)
    if cdn:
        return ('three' if cdn[1] == '0.160.0' else 'three-r128') + '/build/' + cdn[2]
    match = re.fullmatch(r'https://(?:unpkg\.com/|cdn\.jsdelivr\.net/npm/)three@(0\.\d{3}\.\d)/(build/three(?:\.module)?(?:\.min)?\.js|examples/jsm/|examples/jsm?/[\w/-]+\.js)', url)
    if match:
        version = match[1]
        package = {'0.160.0':'three','0.128.0':'three-r128'}.get(version, 'three-' + version[2:].replace('.', '-'))
        return package + '/' + match[2]
    return None


def import_release(db, name, revision, count):
    folder = ROOT / 'releases' / name / revision
    license_path = folder / 'LICENSE'
    if 'MIT License' not in license_path.read_text(encoding='utf-8'):
        raise ValueError(f'Missing MIT notice for {name}')
    directory = ROOT / 'assets' / name
    def relative(path):
        return path.relative_to(ROOT).as_posix()
    previews, models = {}, {}
    for row in rows(folder, 'previews'):
        key, data = asset_id(row), row['image']['bytes']
        path = directory / (key + png_or_jpeg(data))
        if key in previews:
            raise ValueError('Duplicate preview ID')
        save(path, data)
        previews[key] = relative(path)
    for row in rows(folder, 'meshes'):
        key, data = asset_id(row), row['mesh']['bytes']
        path = directory / (key + '.glb')
        if key in models:
            raise ValueError('Duplicate mesh ID')
        clips, external = glb_info(data)
        save(path, data)
        models[key] = relative(path), hashlib.sha256(data).hexdigest(), clips, external
    if len(previews) != count or len(models) != (count if name.endswith('Assets') else 0):
        raise ValueError(f'Incomplete release {name}: {len(previews)} previews, {len(models)} models')
    for row in rows(folder, 'data'):
        key = asset_id(row)
        messages = row['messages']
        answer = next(m['content'] for m in reversed(messages) if m['role'] == 'assistant')
        prompt = next(m['content'] for m in messages if m['role'] == 'user')
        match = DOC.search(answer)
        if not match:
            raise ValueError(f'Missing HTML: {key}')
        html = match[0]
        urls = sorted(set(URL.findall(html)) - {'http://www.w3.org/2000/svg', 'http://www.w3.org/1999/xlink'})
        flags = [label for label, pattern in CHECKS.items() if pattern.search(prompt + '\n' + html + '\n' + row['title'])]
        if any(not dependency(url) for url in urls):
            flags.append('unmapped-url')
        for url in urls:
            dep = dependency(url)
            if dep and not (ROOT / 'runtime/node_modules' / dep).exists():
                raise ValueError(f'Missing local dependency: {dep}')
        model, model_hash, clips, external = models.pop(key, (None, None, 0, False))
        if external:
            flags.append('external-glb-uri')
        source = directory / (key + '.html')
        save(source, localize(html, directory).encode())
        styles = sorted({s.lower().replace(' ', '-') for s in STYLE.findall(row['title'] + ' ' + prompt)})
        if row.get('voxel') and 'voxel' not in styles:
            styles.append('voxel')
        motion = ('glb-clips' if clips else 'static-glb') if model else (
            'scene-likely' if MOVEMENT.search(prompt) or MOTION_CODE.search(html) else 'unconfirmed')
        description = re.sub(r'\s+', ' ', prompt).strip()
        description = re.sub(r'^.{0,220}?\b(?:that (?:shows|depicts)|depicting|showing)\s+', '', description, flags=re.I)
        record(db, (key, name, row['title'], description[:260], row['domain'], ' '.join(styles),
                    'glb' if model else 'scene', int(motion in ('glb-clips','scene-likely')), motion,
                    relative(source), model, previews.pop(key), hashlib.sha256(html.encode()).hexdigest(),
                    model_hash, ','.join(flags), json.dumps(urls), relative(license_path), revision), description[:3000])
    if previews or models:
        raise ValueError(f'Unmatched IDs in {name}')
    print(f'{name}: {count} records', flush=True)


def import_custom(db):
    for manifest in sorted((ROOT / 'custom').glob('*/asset.json')):
        m = json.loads(contained(ROOT / 'custom', manifest).read_text(encoding='utf-8-sig'))
        key = manifest.parent.name
        if not re.fullmatch(r'local-[a-z0-9][a-z0-9-]{0,63}', key):
            raise ValueError(f'Invalid local ID: {key}')
        def part(field, suffixes):
            if not m.get(field):
                return None
            p = contained(manifest.parent, manifest.parent / m[field])
            if p.suffix.lower() not in suffixes:
                raise ValueError(f'Invalid {field} in {key}')
            return p.relative_to(ROOT).as_posix()
        source = part('source', ('.html',))
        model = part('model', ('.glb',))
        preview = part('preview', ('.png','.jpg','.webp'))
        license_file = part('license', ('.txt','.md',''))
        if not (source or model) or not preview or not license_file:
            raise ValueError(f'Expected an asset, reference and license in {key}')
        flags = ['custom-unreviewed']
        animated = bool(m.get('animated', False))
        if model:
            clips, external = glb_info((ROOT / model).read_bytes())
            animated = bool(clips)
            if external:
                flags.append('external-glb-uri')
        record(db, (key, 'custom', m['title'], m['description'][:260], m['category'], m.get('style',''),
                    'glb' if model else 'scene', animated, 'custom', source, model, preview,
                    hashlib.sha256((ROOT / source).read_bytes()).hexdigest() if source else None,
                    hashlib.sha256((ROOT / model).read_bytes()).hexdigest() if model else None,
                    ','.join(flags), '[]', license_file, m.get('origin','local')),
               m['description'] + ' ' + m.get('keywords',''))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--custom', action='store_true', help='Refresh only the user collection in an existing index')
    if parser.parse_args().custom:
        db = sqlite3.connect((ROOT / 'catalog.sqlite').as_uri()+'?mode=rw',uri=True)
        try:
            with db:
                db.execute("delete from search where rowid in (select rowid from assets where collection='custom')")
                db.execute("delete from assets where collection='custom'")
                import_custom(db)
        finally:
            db.close()
        raise SystemExit(0)
    with tempfile.NamedTemporaryFile(dir=ROOT, prefix='index-', suffix='.sqlite', delete=False) as file:
        pending = Path(file.name)
    try:
        db = sqlite3.connect(pending)
        try:
            db.executescript(SCHEMA)
            for (name, revision), count in zip(RELEASES.items(), EXPECTED, strict=True):
                import_release(db, name, revision, count)
            import_custom(db)
            db.execute("insert into search(search) values('optimize')")
            db.commit()
            if db.execute('pragma integrity_check').fetchone()[0] != 'ok':
                raise ValueError('SQLite integrity check failed')
        finally:
            db.close()
        pending.replace(ROOT / 'catalog.sqlite')
    finally:
        pending.unlink(missing_ok=True)
