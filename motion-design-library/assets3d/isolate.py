"""Prepare or open ONE original scene in a disposable, offline Windows Sandbox guest."""
import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET

from catalog import connect, lookup
from library import ROOT, contained


def prepare(key):
    with closing(connect()) as db:
        asset = lookup(db, key)
    if not asset or not asset['source'] or asset['collection'] == 'custom':
        raise ValueError('Choose an imported HTML scene by its catalog ID')
    source = contained(ROOT / 'assets', ROOT / asset['source']).read_text('utf-8')
    guard, sep, source = source.partition('\n')
    if not sep or not guard.startswith('<meta http-equiv="Content-Security-Policy"'):
        raise ValueError('Unrecognized inert HTML format')
    packages = sorted(set(re.findall(r'\.\./\.\./runtime/node_modules/(three(?:-[a-z0-9-]+)?)/', source)))
    packages_root = ROOT / 'runtime/node_modules'
    allowed = json.loads((ROOT / 'runtime/package.json').read_text())['dependencies']
    if any(p not in allowed or not (packages_root / p).is_dir() for p in packages):
        raise ValueError('Missing offline Three.js dependency')
    node = shutil.which('node.exe')
    if not node:
        raise ValueError('Local Windows Node.js executable required for the guest')
    base = ROOT / 'isolated'
    base.mkdir(exist_ok=True)
    directory = Path(tempfile.mkdtemp(prefix=key+'-', dir=base))
    payload = directory / 'input'
    document = payload / 'assets' / 'scene' / 'index.html'
    document.parent.mkdir(parents=True)
    document.write_text(source, encoding='utf-8')
    shutil.copyfile(node,payload / 'node.exe')
    shutil.copyfile(Path(__file__).with_name('guest.cjs'),payload / 'guest.cjs')
    config = ET.Element('Configuration')
    for tag in ('Networking','ClipboardRedirection','PrinterRedirection','AudioInput','VideoInput','vGPU'):
        ET.SubElement(config,tag).text = 'Disable'
    folders = ET.SubElement(config,'MappedFolders')
    def mount(folder, guest):
        mapping = ET.SubElement(folders,'MappedFolder')
        ET.SubElement(mapping,'HostFolder').text = str(folder)
        ET.SubElement(mapping,'SandboxFolder').text = 'C:\\MotionLab\\' + guest
        ET.SubElement(mapping,'ReadOnly').text = 'true'
    mount(payload,'input')
    for package in packages:
        mount(packages_root / package,'packages\\'+package)
    logon = ET.SubElement(config,'LogonCommand')
    ET.SubElement(logon,'Command').text = r'C:\MotionLab\input\node.exe C:\MotionLab\input\guest.cjs'
    result = directory / 'preview.wsb'
    ET.ElementTree(config).write(result,encoding='utf-8',xml_declaration=True)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('id')
    parser.add_argument('--prepare',action='store_true',help='Only create the isolated guest configuration')
    args = parser.parse_args()
    sandbox = shutil.which('WindowsSandbox.exe')
    if not args.prepare and not sandbox:
        parser.exit(1,'Windows Sandbox is unavailable. Use the catalog reference or a reviewed MotionLab adaptation.\n')
    result = prepare(args.id)
    print(result)
    if not args.prepare:
        subprocess.Popen([sandbox, os.fspath(result)])
