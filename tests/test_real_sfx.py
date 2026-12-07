import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
import wave


MODULE = Path(__file__).resolve().parents[1] / "motion-design-library" / "real-sfx.py"
spec = importlib.util.spec_from_file_location("real_sfx", MODULE)
sfx = importlib.util.module_from_spec(spec)
sys.path.insert(0, str(MODULE.parent))
try:
    spec.loader.exec_module(sfx)
finally:
    sys.path.pop(0)


LANDING = "https://freesound.org/people/recordist/sounds/123/"
MEDIA = "https://cdn.freesound.org/previews/0/123_456-hq.mp3"


def result(license_code="cc0"):
    return {"id": "0199bc54-a7b6-48da-a80b-84957d2d0b4f", "foreign_landing_url": LANDING, "url": MEDIA,
            "duration": 300, "tags": [{"name": "paper"}, {"name": "rustle"}], "title": "Paper Rustle",
            "creator": "recordist", "source": "freesound", "provider": "freesound", "license": license_code,
            "license_version": "1.0" if license_code == "cc0" else "4.0"}


class FixtureWeb:
    def __init__(self, audio=b"", license_code="cc0"):
        self.audio = audio
        self.license_code = license_code
        self.calls = []

    def read(self, url, kind, limit):
        self.calls.append(url)
        if url == LANDING:
            license_url = sfx.LICENSES[self.license_code][1]
            return (f'<a title="Go to the full license text" href="{license_url}">License</a>'
                    f'<div id="share-link" data-static-file-url="{MEDIA}"></div>').encode()
        if url == MEDIA:
            return self.audio
        if url.startswith(sfx.API):
            return json.dumps({"results": [result(self.license_code)]}).encode()
        raise AssertionError(f"Unexpected request {url}")


class RealSfxTests(unittest.TestCase):
    def test_candidate_checks_material_and_expected_source(self):
        valid = result()
        self.assertEqual(sfx.candidate(valid, "cc0")["id"], "freesound:123")
        for update in ({"url": MEDIA.replace("123_", "999_")}, {"url": "http://cdn.freesound.org/previews/0/123_456-hq.mp3"},
                       {"category": "pronunciation"}, {"tags": [{"name": "GenAI"}]}, {"license_version": "4.0"}):
            with self.subTest(update=update):
                self.assertIsNone(sfx.candidate({**valid, **update}, "cc0"))
        with self.assertRaises(sfx.Rejected):
            sfx.Web().read("https://freesound.org.invalid/people/user/sounds/123/", "text/html", 1024)

    def test_specific_license_must_match(self):
        web = FixtureWeb(license_code="by")
        with self.assertRaisesRegex(sfx.Rejected, "disagrees"):
            sfx.verify_page(web, sfx.candidate(result(), "cc0"))
        self.assertEqual(web.calls, [LANDING])
        sfx.verify_page(web, sfx.candidate(result("by"), "by"))

    def test_wrong_action_can_be_excluded(self):
        cue = sfx.candidate(result(), "cc0")
        actual = sfx.score(cue, ["paper rustle"], ["paper rustle"], ["tear"], 1, "start")
        mismatched = sfx.score({**cue, "title": "Paper Rustle Tear"}, ["paper rustle"], ["paper rustle"], ["tear"], 1, "start")
        self.assertGreater(actual, 0)
        self.assertIsNone(mismatched)

    def test_resolve_and_reuse_with_no_network(self):
        previous = Path.cwd()
        with tempfile.TemporaryDirectory() as temporary:
            try:
                os.chdir(temporary)
                project = Path("projects/sample")
                project.mkdir(parents=True)
                local = project / "existing.wav"
                mp3 = project / "fixture.mp3"
                sfx.ffmpeg("-f", "lavfi", "-i", "sine=frequency=390:duration=0.3", local)
                sfx.ffmpeg("-i", local, mp3)
                web = FixtureWeb(mp3.read_bytes())
                source = project / "original.json"
                source.write_text(json.dumps({"duration": 2, "events": {"paper": 0.6}, "music": {"file": local.name},
                                              "effects": [{"event": "paper", "search": "paper rustle", "maxSeconds": 0.25}]}))
                online = sfx.resolve(source, project / "online", web=web)
                offline = sfx.resolve(source, project / "offline", offline=True, web=web)
                self.assertEqual(len(web.calls), 3)
                self.assertEqual([online["effects"][0]["status"], offline["effects"][0]["status"]], ["openverse", "library"])
                plan = json.loads(Path(offline["plan"]).read_text(encoding="utf-8"))
                self.assertEqual(plan["music"]["file"], "../existing.wav")
                self.assertEqual(plan["effects"][0]["source"]["license"], "CC0 1.0")
                self.assertIn("recordist", (project / "offline" / "credits.txt").read_text(encoding="utf-8"))
                selected = plan["effects"][0]["file"]
                offline_file = project / "offline" / selected
                self.assertEqual(offline_file.read_bytes(), (project / "online" / selected).read_bytes())
                with wave.open(str(offline_file), "rb") as wav:
                    self.assertEqual((wav.getframerate(), wav.getsampwidth(), wav.getnframes()), (48000, 3, 12000))
                for cached in Path(".motionlab/sfx/assets").glob("*.mp3"):
                    cached.write_bytes(b"corrupt")
                unresolved = sfx.resolve(source, project / "corrupt", offline=True)
                self.assertEqual(unresolved["effects"][0]["status"], "unresolved")
                self.assertNotIn("file", json.loads(Path(unresolved["plan"]).read_text())["effects"][0])
                with self.assertRaises(ValueError):
                    sfx.resolve(source, Path("projects/other/out"), offline=True)
            finally:
                os.chdir(previous)


if __name__ == "__main__":
    unittest.main()
