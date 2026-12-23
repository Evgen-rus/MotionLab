"""Bridge to the trusted, separately installed Flash CPU Studio."""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import shutil
import sys
import time


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--prompt")
    parser.add_argument("--seconds", type=int, default=15)
    parser.add_argument("--threads", type=int, default=6)
    parser.add_argument("--seed", type=int)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    if not args.check and (not args.prompt or not args.out or args.out.suffix.lower() != ".wav"):
        parser.error("Generation requires --prompt and --out <new file.wav>")

    sibling = Path(__file__).resolve().parents[4].parent / "Flash-CPU-Studio"
    root = Path(os.environ.get("MOTIONLAB_FLASH_STUDIO", sibling))
    if not root.is_absolute() or not (root / "studio.py").is_file():
        raise ValueError("Set MOTIONLAB_FLASH_STUDIO to the trusted local Flash CPU Studio install.")
    spec = importlib.util.spec_from_file_location("flash_cpu_studio", root / "studio.py")
    flash = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(flash)
    if not flash.engine() or not flash.model():
        raise ValueError("The Flash CPU engine or verified weights are missing. No download was started.")
    if args.check:
        print(json.dumps({"engine": "Flash CPU Studio", "ready": True}))
        return

    dest = args.out.absolute()
    if not dest.parent.is_dir() or os.path.lexists(dest):
        raise ValueError("Use a new WAV name in an existing project directory.")
    flash.STARTED = time.monotonic()
    flash.generate(dict(prompt=args.prompt, seconds=args.seconds, threads=args.threads, seed=args.seed))
    result = flash.STATE["result"]
    with (flash.TRACKS / result["file"]).open("rb") as source:
        with dest.open("xb") as target:
            try:
                shutil.copyfileobj(source, target)
            except Exception:
                target.close()
                dest.unlink()
                raise
    print(json.dumps({"engine": "Flash CPU Studio", **result, "file": str(dest)}))


if __name__ == "__main__":
    # Isolated invocation must not add cache files to the Studio install.
    sys.dont_write_bytecode = True
    try:
        main()
    except (OSError, ValueError, RuntimeError, AttributeError) as exc:
        sys.exit(str(exc))
