"""Run the bundled Walzer WASM renderer for synthesized Score v2 projects."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

from . import files
from .model import save_json

SCRIPT = Path(__file__).resolve().parents[1] / 'walzer-render.mjs'
ENGINE = SCRIPT.parents[1] / 'assets' / 'walzer'


def run(score, destination=None):
    node = shutil.which('node')
    if not node:
        raise ValueError('Walzer requires the Node.js runtime used by MotionLab')
    command = [
        node, '--permission', f'--allow-fs-read={SCRIPT}', f'--allow-fs-read={ENGINE}', '--max-old-space-size=128',
    ]
    if destination is not None:
        command.append(f'--allow-fs-write={destination.parent}')
    command.append(str(SCRIPT))
    if destination is not None:
        command.append(str(destination))
    env = os.environ.copy()
    env.pop('NODE_OPTIONS', None)
    data = json.dumps(score, ensure_ascii=True, allow_nan=False).encode('utf-8')
    try:
        result = subprocess.run(command, input=data, capture_output=True, timeout=120, env=env)
    except subprocess.TimeoutExpired as error:
        raise TimeoutError('Walzer did not finish within 120 seconds') from error
    if result.returncode:
        details = result.stderr.decode('utf-8', errors='replace').strip()
        raise ValueError(f'Walzer rejected the score or render: {details}')
    return json.loads(result.stdout)


def render(score, output):
    output = Path(output).absolute()
    files.fresh(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.walzer-', dir=output.parent) as staging:
        master = Path(staging) / 'master.wav'
        report = run(score, master)
        output.mkdir()
        with files.working(output):
            save_json(output / 'project.json', score, new=True)
            save_json(output / 'report.json', report, new=True)
            files.publish_new(master, output / 'master.wav')
            files.register_tree(output)
    return report
