import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
import wave


sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "motion-design-library"))
try:
    import openverse_music as music
finally:
    sys.path.pop(0)


REF = "a92118f9-704a-41d9-b7ec-3d411d853201"
MEDIA = "https://upload.wikimedia.org/wikipedia/commons/e/e0/Example.ogg"
BY = "https://creativecommons.org/licenses/by/3.0/"
BY_US = "https://creativecommons.org/licenses/by/3.0/us/"
CC0 = "https://creativecommons.org/publicdomain/zero/1.0/"


def row(**overrides):
    return {
        "id": REF, "title": "Solo piano", "category": None, "duration": 21000,
        "source": music.SOURCE, "provider": music.SOURCE, "url": MEDIA,
        "license": "by", "license_url": BY, "mature": False, **overrides,
    }


class FixtureWeb:
    def __init__(self, *, deed=BY_US, rows=None, audio=b""):
        self.deed = deed
        self.rows = rows
        self.audio = audio
        self.urls = []

    def read(self, url, kind, limit):
        self.urls.append(url)
        if url.startswith(music.API + "?"):
            return json.dumps({"results": self.rows}).encode()
        if url == music.API + REF + "/":
            return json.dumps(row()).encode()
        if url.startswith(music.COMMONS + "/w/api.php?"):
            info = {
                "url": MEDIA + "?utm_source=commons.wikimedia.org",
                "mime": "application/ogg",
                "extmetadata": {key: {"value": value} for key, value in {
                    "Artist": '<a href="https://example.org/">Composer</a>',
                    "LicenseShortName": "CC BY 3.0 US", "LicenseUrl": self.deed, "Restrictions": "",
                }.items()},
            }
            return json.dumps({"query": {"pages": [{"imagerepository": "local", "imageinfo": [info]}]}}).encode()
        if url == MEDIA:
            return self.audio
        raise AssertionError(f"Unexpected URL: {url}")


class OpenverseMusicTests(unittest.TestCase):
    def test_search_prioritizes_cc0_and_returns_only_shortlist_metadata(self):
        cc0 = row(id="5c43cdae-36ac-4ecc-b349-40e0466578c3", url=MEDIA.replace("Example", "Another"),
                  license="cc0", license_url=CC0 + "deed.en/")
        for cc0_only, expected in ((False, ["cc0", "by"]), (True, ["cc0"])):
            web = FixtureWeb(rows=[row(), cc0, cc0, row(category="pronunciation"), row(duration=820)])
            tracks = music.search(web, "piano & atmospheric", cc0_only)
            self.assertEqual([track["license"] for track in tracks], expected)
            self.assertNotIn("media_url", tracks[0])
            self.assertEqual(len(web.urls), 1)
            self.assertIn("q=piano+%26+atmospheric", web.urls[0])

    def test_candidate_rejects_unsafe_urls_and_restricted_licenses(self):
        for override in (
            {"url": MEDIA.replace("upload.wikimedia.org", "upload.wikimedia.org.example.com")},
            {"url": MEDIA.replace("Example", "Bad%2FFilename")},
            {"url": MEDIA + "?other=1"},
            {"provider": "jamendo"},
            {"license_url": "https://creativecommons.org/licenses/by-nd/4.0/"},
        ):
            with self.subTest(override=override):
                self.assertIsNone(music.candidate(row(**override), False))

    def test_fetch_checks_license_before_downloading_and_preserves_a_selected_revision(self):
        previous = Path.cwd()
        with tempfile.TemporaryDirectory() as temporary:
            try:
                os.chdir(temporary)
                out = Path("projects/demo/audio-01")
                web = FixtureWeb(deed=CC0)
                with self.assertRaisesRegex(music.Rejected, "license differs"):
                    music.fetch(web, REF, out)
                self.assertNotIn(MEDIA, web.urls)
                self.assertFalse(out.exists())

                fixture = Path("fixture.ogg")
                music.ffmpeg("-f", "lavfi", "-i", "sine=frequency=440:duration=21", "-c:a", "libvorbis", fixture)
                web = FixtureWeb(audio=fixture.read_bytes())
                result = music.fetch(web, REF, out)
                self.assertEqual(len(web.urls), 3)
                self.assertAlmostEqual(result["seconds"], 21, places=2)
                with wave.open(str(out / "track.wav"), "rb") as wav:
                    self.assertEqual((wav.getframerate(), wav.getsampwidth(), wav.getnchannels()), (48000, 3, 2))
                provenance = json.loads((out / "source.json").read_text(encoding="utf-8"))
                self.assertEqual((provenance["creator"], provenance["license_url"]), ("Composer", BY_US))
                self.assertIn(BY_US, (out / "credits.txt").read_text(encoding="utf-8"))
                with self.assertRaisesRegex(music.Rejected, "output already exists"):
                    music.fetch(web, REF, out)
                self.assertEqual(len(web.urls), 3)
            finally:
                os.chdir(previous)


if __name__ == "__main__":
    unittest.main()
