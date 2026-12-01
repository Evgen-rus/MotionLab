"""Local library location, shared by the importer and its read-only clients."""
import os
from pathlib import Path

ROOT = Path(os.environ.get('MOTIONLAB_ASSETS', Path(__file__).resolve().parents[3] / 'MotionLab-Assets')).resolve()


def contained(directory, file):
    path = file.resolve(strict=True)
    if not path.is_relative_to(directory.resolve()) or not path.is_file():
        raise ValueError('File outside collection')
    return path
