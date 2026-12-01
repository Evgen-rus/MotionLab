"""Fetch the three pinned public releases. Never execute dataset code or unpack paths."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha1, sha256
import argparse
import os
from pathlib import Path
import tempfile
import re
import time
import urllib.request
import json

from library import ROOT

RELEASES = {
    'ThreeJS-3D-Scenes': '57b77a19d38eee8316c8b1f9e71c772046d9f48c',
    'ThreeJS-3D-Scenes-v2': '370b2cf95727666a3ac570f7fdb3f63f4552d382',
    'ThreeJS-3D-GLB-Assets': '276821245d5714b95571465569ed5b844ac6adc7',
}


def hasher(item):
    if item.get('lfs'):
        return sha256(), item['lfs']['sha256']
    return sha1(f"blob {item['size']}\0".encode()), item['blobId']


def fetch(job):
    url, dest, item = job
    for attempt in range(5):
        digest, expected = hasher(item)
        if dest.exists():
            with dest.open('rb') as f:
                for block in iter(lambda: f.read(1024 * 1024), b''):
                    digest.update(block)
            if digest.hexdigest() != expected:
                raise ValueError(f'Existing file differs: {dest}')
            return
        tmp = None
        try:
            with urllib.request.urlopen(url, timeout=90) as src, tempfile.NamedTemporaryFile(
                dir=dest.parent, prefix=dest.name+'.', suffix='.partial', delete=False
            ) as out:
                tmp = Path(out.name)
                for block in iter(lambda: src.read(1024 * 1024), b''):
                    if out.tell() + len(block) > item['size']:
                        raise ValueError('File exceeds manifest size')
                    digest.update(block)
                    out.write(block)
            if tmp.stat().st_size != item['size'] or digest.hexdigest() != expected:
                raise ValueError('Incomplete or incorrect download')
            os.replace(tmp,dest)
            return
        except (OSError, ValueError) as err:
            if attempt == 4:
                raise RuntimeError(f'Failed to fetch {dest.name}') from err
            time.sleep(2 ** attempt)
        finally:
            if tmp is not None:
                tmp.unlink(missing_ok=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--release', choices=RELEASES)
    selected = parser.parse_args().release
    for name in ([selected] if selected else RELEASES):
        revision = RELEASES[name]
        base = f'https://huggingface.co/datasets/ccore/{name}/resolve/{revision}/'
        api = f'https://huggingface.co/api/datasets/ccore/{name}/revision/{revision}?blobs=true'
        with urllib.request.urlopen(api, timeout=45) as response:
            info = json.load(response)
        assert info['sha'] == revision
        jobs = []
        folder = ROOT / 'releases' / name / revision
        for item in info['siblings']:
            path = item['rfilename']
            if not re.fullmatch(r'(?:\.gitattributes|LICENSE|README\.md|stats/[A-Za-z0-9_-]+\.(?:csv|json)|(?:assets|data|previews|meshes)/[A-Za-z0-9_-]+\.(?:png|jpg|svg|parquet))', path):
                raise ValueError(f'Unexpected path in release: {path!r}')
            dest = folder / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            jobs.append((base + path, dest, item))
        with ThreadPoolExecutor(max_workers=5) as pool:
            for i, _ in enumerate(pool.map(fetch, jobs), 1):
                if i % 8 == 0 or i == len(jobs):
                    print(f'{name} {i}/{len(jobs)} verified', flush=True)
