"""Resolve recording requests in a MotionLab cue plan into local audio files."""

import argparse
from contextlib import closing
from datetime import datetime, timezone
from hashlib import sha256
from html.parser import HTMLParser
import json
import math
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


API = "https://api.openverse.org/v1/audio/"
SOURCE = "freesound.org"
CDN = "cdn.freesound.org"
MAX_BYTES = 8 * 1024 * 1024
MAX_SECONDS = 30
RATE = 48000
STEP = RATE // 50
LICENSES = {
    "cc0": ("CC0 1.0", "https://creativecommons.org/publicdomain/zero/1.0/"),
    "by": ("CC BY 4.0", "https://creativecommons.org/licenses/by/4.0/"),
}
EVENT = re.compile(r"[A-Za-z][A-Za-z0-9_-]*\Z")
SOURCE_PATH = re.compile(r"/people/[^/?#]+/sounds/([1-9][0-9]*)/?\Z")
MEDIA_PATH = re.compile(r"/previews/[0-9]+/([1-9][0-9]*)_[0-9]+-hq\.mp3\Z")
NON_RECORDING = {"genai", "ai generated", "speech", "pronunciation", "podcast", "music", "synthesized", "synthesised", "synth", "synthetic", "synthesis", "text to speech"}


class Rejected(ValueError):
    """An unavailable or unsuitable recording."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Web:
    def __init__(self):
        self.opener = build_opener(ProxyHandler({}), NoRedirect())
        self.cooldown = None

    def read(self, url, kind, limit):
        if self.cooldown:
            raise Rejected(self.cooldown)
        if kind == "text/html":
            checked_url(url, SOURCE, SOURCE_PATH)
        elif kind == "audio/mpeg":
            checked_url(url, CDN, MEDIA_PATH)
        else:
            parsed = urlsplit(url)
            if (parsed.scheme, parsed.netloc, parsed.path, parsed.fragment) != ("https", "api.openverse.org", "/v1/audio/", ""):
                raise Rejected("unexpected Openverse URL")
        request = Request(url, headers={"User-Agent": "MotionLab/1.0 (on-demand sound effects)", "Accept": kind})
        try:
            with self.opener.open(request, timeout=9) as reply:
                if reply.headers.get_content_type() != kind:
                    raise Rejected("unexpected response format")
                content_length = reply.headers.get("Content-Length", "")
                if content_length.isdecimal() and int(content_length) > limit:
                    raise Rejected("response exceeds size limit")
                chunks = bytearray()
                deadline = time.monotonic() + 15
                while len(chunks) <= limit and time.monotonic() < deadline:
                    chunk = reply.read1(min(65536, limit + 1 - len(chunks)))
                    if not chunk:
                        return bytes(chunks)
                    chunks.extend(chunk)
                raise Rejected("response exceeded time or size limit")
        except HTTPError as exc:
            if exc.code == 429:
                retry = exc.headers.get("Retry-After", "")
                self.cooldown = f"rate limited; retry in {retry} seconds" if retry.isdecimal() else "rate limited; retry later"
                raise Rejected(self.cooldown) from exc
            raise Rejected(f"source returned HTTP {exc.code}") from exc
        except (URLError, OSError) as exc:
            raise Rejected("network unavailable") from exc


def checked_url(raw, host, pattern):
    parsed = urlsplit(raw)
    match = pattern.fullmatch(parsed.path)
    if parsed.scheme != "https" or parsed.netloc != host or parsed.query or parsed.fragment or not match:
        raise Rejected("unexpected source URL")
    return match[1]


class SoundPage(HTMLParser):
    def __init__(self):
        super().__init__()
        self.licenses = set()
        self.preview = None
        self.tags = set()

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        href = attrs.get("href") or ""
        if tag == "a" and attrs.get("title") == "Go to the full license text":
            self.licenses.add(href.replace("http://", "https://", 1).rstrip("/"))
        if attrs.get("id") == "share-link":
            self.preview = attrs.get("data-static-file-url")
        if tag == "a" and href.startswith("/browse/tags/"):
            self.tags.add(href.removeprefix("/browse/tags/").strip("/"))


def clean(value, limit=120):
    if not isinstance(value, str):
        return ""
    return " ".join("".join(c if c.isprintable() else " " for c in value[:limit * 2]).split())[:limit]


def words(value):
    return set(re.findall(r"[a-z0-9]+", value.lower()))


def is_recording(tags):
    return not any(re.sub(r"[^a-z0-9]+", " ", tag.lower()).strip() in NON_RECORDING for tag in tags)


def candidate(row, license_code):
    try:
        landing = row["foreign_landing_url"]
        preview = row["url"]
        sound_id = checked_url(landing, SOURCE, SOURCE_PATH)
        remote_id = row["id"]
        duration = row["duration"]
        tags = [clean(tag.get("name"), 50) for tag in (row.get("tags") or [])[:60] if isinstance(tag, dict)]
        if (
            row["source"] != "freesound" or row["provider"] != "freesound"
            or row["license"] != license_code or row["license_version"] != LICENSES[license_code][1].split("/")[-2]
            or row.get("mature") or row.get("category") in {"music", "podcast", "pronunciation", "audiobook", "news"}
            or checked_url(preview, CDN, MEDIA_PATH) != sound_id or not is_recording(tags)
            or not re.fullmatch(r"[0-9a-f-]{36}", remote_id)
            or type(duration) is not int or not 0 < duration <= MAX_SECONDS * 1000
        ):
            return None
        title, creator = clean(row.get("title")), clean(row.get("creator"))
        if not title or not creator:
            return None
        return {
            "id": f"freesound:{sound_id}", "openverse_id": remote_id, "title": title, "creator": creator,
            "landing_url": landing.rstrip("/") + "/", "media_url": preview, "license": license_code,
            "tags": tags, "duration": duration / 1000,
        }
    except (KeyError, TypeError, ValueError, AttributeError):
        return None


def verify_page(web, sound):
    sound_id = checked_url(sound["landing_url"], SOURCE, SOURCE_PATH)
    if checked_url(sound["media_url"], CDN, MEDIA_PATH) != sound_id or sound["id"] != f"freesound:{sound_id}":
        raise Rejected("preview does not match the recording")
    page = SoundPage()
    page.feed(web.read(sound["landing_url"], "text/html", 1024 * 1024).decode("utf-8", errors="replace"))
    if page.licenses != {LICENSES[sound["license"]][1].rstrip("/")} or page.preview != sound["media_url"]:
        raise Rejected("license or preview disagrees with source")
    if not is_recording(page.tags):
        raise Rejected("source does not label this as a recording")


def ffmpeg(*args):
    try:
        result = subprocess.run(
            [os.environ.get("MOTIONLAB_FFMPEG", "ffmpeg"), "-hide_banner", "-nostdin", "-v", "error",
             "-protocol_whitelist", "file,pipe", *map(str, args)],
            capture_output=True, timeout=35, check=False,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise Rejected("could not run FFmpeg") from exc
    if result.returncode:
        raise Rejected("FFmpeg could not process audio")
    return result.stdout


def measure(path):
    keys = ("Peak_level", "RMS_level", "Peak_count", "Number_of_samples")
    filters = (f"aresample={RATE},aformat=sample_fmts=s16:channel_layouts=stereo,asetnsamples=n={STEP}:p=0,"
               f"astats=metadata=1:reset=1:measure_perchannel=none:measure_overall={'+'.join(keys)},"
               "ametadata=mode=print:file=-")
    stats = ffmpeg("-f", "mp3", "-i", path, "-map", "0:a:0", "-t", MAX_SECONDS + 1, "-af", filters,
                   "-f", "null", os.devnull).decode("ascii")
    peaks, levels, counts, sizes = ([float(value) for value in re.findall(rf"lavfi\.astats\.Overall\.{key}=(\S+)", stats)]
                                   for key in keys)
    frames = sum(sizes)
    if not RATE // 100 <= frames <= MAX_SECONDS * RATE:
        raise Rejected("invalid decoded duration")
    if not len(peaks) == len(levels) == len(counts) == len(sizes):
        raise Rejected("incomplete audio measurements")
    loudest = max(levels)
    if loudest < -55:
        raise Rejected("recording is effectively silent")
    saturated = sum(count for peak, count in zip(peaks, counts) if peak >= -0.001)
    if saturated >= 48 and saturated / (2 * frames) > 0.003:
        raise Rejected("recording has sustained full-scale samples")
    active = [index for index, value in enumerate(levels) if value >= max(loudest - 22.5, -62)]
    peak_block = levels.index(loudest)
    return {
        "duration": frames / RATE, "active_start": active[0] / 50,
        "active_end": min(frames / RATE, (active[-1] + 1) / 50),
        "peak_time": min(frames / RATE, (peak_block + 0.5) / 50),
        "peak_dbfs": round(max(peaks), 1),
    }


class Library:
    def __init__(self, path):
        self.assets = path / "assets"
        self.assets.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path / "catalog.sqlite", timeout=10)
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS sound (id TEXT PRIMARY KEY, data TEXT NOT NULL);
            CREATE VIRTUAL TABLE IF NOT EXISTS sound_fts USING fts5(id UNINDEXED, title, tags);
            CREATE TABLE IF NOT EXISTS query_cache (key TEXT PRIMARY KEY, expires REAL, data TEXT NOT NULL);
        """)

    def local(self, queries):
        terms = sorted(set.union(*(words(query) for query in queries)))
        if not terms:
            return []
        result = self.db.execute(
            "SELECT sound.data FROM sound_fts JOIN sound USING (id) WHERE sound_fts MATCH ? ORDER BY rank LIMIT 100",
            (" OR ".join(f'"{term}"' for term in terms),),
        )
        return [json.loads(row[0]) for row in result]

    def search(self, web, query, license_code):
        key = f"freesound:{license_code}:{query.lower()}"
        row = self.db.execute("SELECT data FROM query_cache WHERE key=? AND expires>?", (key, time.time())).fetchone()
        if row:
            return json.loads(row[0])
        params = urlencode({"q": query, "source": "freesound", "license": license_code, "length": "shortest", "page_size": 10})
        payload = json.loads(web.read(API + "?" + params, "application/json", 512 * 1024))
        results = [sound for row in payload["results"] if (sound := candidate(row, license_code))]
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO query_cache VALUES (?, ?, ?)",
                            (key, time.time() + (86400 if results else 1800), json.dumps(results)))
        return results

    def path(self, sound):
        digest = sound["sha256"]
        if not re.fullmatch(r"[0-9a-f]{64}", digest):
            raise Rejected("invalid cached digest")
        path = self.assets / f"{digest}.mp3"
        try:
            if path.is_symlink() or path.stat().st_size > MAX_BYTES or sha256(path.read_bytes()).hexdigest() != digest:
                raise Rejected("cached audio does not match its digest")
        except OSError as exc:
            raise Rejected("cached audio is missing") from exc
        return path

    def fetch(self, web, sound):
        data = web.read(sound["media_url"], "audio/mpeg", MAX_BYTES)
        digest = sha256(data).hexdigest()
        with tempfile.NamedTemporaryFile(dir=self.assets, suffix=".mp3", delete=False) as handle:
            temporary = Path(handle.name)
        try:
            temporary.write_bytes(data)
            metrics = measure(temporary)
            sound = {**sound, **metrics, "sha256": digest, "verified_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
            destination = self.assets / f"{digest}.mp3"
            try:
                self.path(sound)
            except Rejected:
                temporary.replace(destination)
            with self.db:
                self.db.execute("INSERT OR REPLACE INTO sound VALUES (?, ?)", (sound["id"], json.dumps(sound)))
                self.db.execute("DELETE FROM sound_fts WHERE id=?", (sound["id"],))
                self.db.execute("INSERT INTO sound_fts VALUES (?, ?, ?)", (sound["id"], sound["title"], " ".join(sound["tags"])))
        finally:
            temporary.unlink(missing_ok=True)
        return sound


def score(sound, queries, matches, exclusions, limit, anchor):
    title = words(sound["title"])
    tags = words(" ".join(sound["tags"]))
    if (not is_recording(sound["tags"]) or not any(words(match) <= title | tags for match in matches)
            or any(words(exclusion) <= title | tags for exclusion in exclusions)):
        return None
    relevance = max((2 * len(words(query) & title) + len(words(query) & tags)) / len(words(query)) for query in queries)
    if any(words(query) == words(Path(sound["title"]).stem) for query in queries):
        relevance += 0.3
    duration = sound.get("active_end", sound["duration"]) - sound.get("active_start", 0)
    if anchor == "peak" and "peak_time" in sound:
        relevance -= min(0.35, (sound["peak_time"] - sound["active_start"]) / limit * 0.2)
    return relevance - 1.5 * max(0, math.log2(duration / limit))


def choose(library, web, spec, allow_cc_by, used):
    queries, matches, exclusions, limit, anchor = spec

    def ranked(sounds):
        scored = [(quality - 0.7 * used.get(sound["id"], 0), sound) for sound in sounds
                  if (quality := score(sound, queries, matches, exclusions, limit, anchor)) is not None]
        return [sound for _, sound in sorted(scored, key=lambda pair: (-pair[0], pair[1]["id"]))]

    local = library.local([*queries, *matches])
    reason = "no matching verified recording"
    remaining = 3
    for license_code in ("cc0", "by") if allow_cc_by else ("cc0",):
        for sound in ranked(sound for sound in local if sound["license"] == license_code):
            try:
                library.path(sound)
                return sound, "library"
            except Rejected as exc:
                reason = str(exc)
        reserve = int(allow_cc_by and license_code == "cc0")
        if web is None or remaining <= reserve:
            continue
        checked = set()
        prepared = []
        for query in queries:
            try:
                results = library.search(web, query, license_code)
            except (Rejected, KeyError, ValueError, TypeError) as exc:
                reason = str(exc) if isinstance(exc, Rejected) else "invalid Openverse response"
                break
            for sound in ranked(results):
                if remaining <= reserve or len(checked) >= 6:
                    break
                if sound["id"] in checked:
                    continue
                checked.add(sound["id"])
                try:
                    verify_page(web, sound)
                    remaining -= 1
                    prepared.append(library.fetch(web, sound))
                except Rejected as exc:
                    reason = str(exc)
            if prepared or remaining <= reserve or len(checked) >= 6:
                break
        if prepared:
            return ranked(prepared)[0], "openverse"
    raise Rejected(reason)


def trim(sound, limit, anchor):
    start = max(0, sound["active_start"] - 0.014)
    end = min(sound["duration"], sound["active_end"] + 0.08)
    if end - start > limit:
        if anchor == "end":
            start = end - limit
        elif anchor == "peak":
            start = max(start, min(end - limit, sound["peak_time"] - 0.33 * limit))
        end = start + limit
    return round(start, 6), round(end, 6)


def materialize(library, sound, output, folder, event, index, anchor, limit):
    start, end = trim(sound, limit, anchor)
    length = end - start
    fade_in = min(0.005, length / 4)
    fade_out = min(0.022, length / 3)
    filters = (f"atrim=start={start}:end={end},asetpts=PTS-STARTPTS,afade=t=in:d={fade_in},"
               f"afade=t=out:st={length - fade_out}:d={fade_out}")
    target = folder / f"{index + 1:02d}-{event}.wav"
    ffmpeg("-n", "-f", "mp3", "-i", library.path(sound), "-map", "0:a:0", "-af", filters,
           "-map_metadata", -1, "-ar", RATE, "-c:a", "pcm_s24le", target)
    label, license_url = LICENSES[sound["license"]]
    provenance = {key: sound[key] for key in ("id", "openverse_id", "title", "creator", "landing_url", "media_url", "verified_at", "sha256")}
    provenance.update({"provider": "Freesound", "index": "Openverse", "variant": "HQ MP3 preview", "license": label,
                       "license_url": license_url, "trim_seconds": [start, end], "fades_seconds": [fade_in, fade_out],
                       "source_peak_dbfs": sound["peak_dbfs"]})
    return os.path.relpath(target, output).replace(os.sep, "/"), provenance, length


def request_spec(effect, duration):
    query = effect["search"]
    alternate = effect.get("alternate")
    queries = [query] if alternate is None else [query, alternate]
    matches = effect.get("match", queries)
    exclusions = effect.get("exclude", [])
    if not isinstance(matches, list) or not 1 <= len(matches) <= 5 or not isinstance(exclusions, list) or len(exclusions) > 5 or any(
        not isinstance(text, str) or not 1 <= len(text) <= 100 or not words(text) for text in [*queries, *matches, *exclusions]
    ):
        raise ValueError("use short English search phrases and optional match and exclude arrays")
    limit = effect.get("maxSeconds", min(2, duration))
    anchor = effect.get("anchor", "start")
    if type(limit) not in (int, float) or not 0.05 <= limit <= MAX_SECONDS or anchor not in ("start", "peak", "end"):
        raise ValueError("invalid maxSeconds or anchor in recording request")
    return queries, matches, exclusions, min(limit, duration), anchor


def checked_plan(plan_path, output):
    root = Path.cwd() / "projects"
    path = plan_path.resolve(strict=True)
    project = root / path.relative_to(root).parts[0]
    destination = output.absolute()
    if destination.resolve() != destination or not destination.is_relative_to(project) or destination == project:
        raise ValueError("output must be a new directory in the same project")
    plan = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(plan, dict):
        raise ValueError("expected a MotionLab cue plan object")
    duration = plan.get("duration")
    events = plan.get("events")
    effects = plan.get("effects")
    if (type(duration) not in (int, float) or not 0.1 <= duration <= 120 or not isinstance(events, dict)
            or not isinstance(effects, list) or any(not isinstance(effect, dict) for effect in effects)):
        raise ValueError("expected a MotionLab cue plan with duration, events and effects")
    for name, value in events.items():
        if not EVENT.fullmatch(name) or type(value) not in (int, float) or not 0 <= value <= duration:
            raise ValueError("invalid scene event or time")
    for key in ("music", "narration"):
        if plan.get(key) is not None and not isinstance(plan[key], dict):
            raise ValueError(f"expected an object for {key}")
    for effect in effects:
        if "search" in effect and effect.get("enabled") is not False and "file" not in effect:
            event = effect.get("event")
            if not isinstance(event, str) or event not in events:
                raise ValueError("recording request must reference an existing event")
            gain = effect.get("gain", 1)
            if type(gain) not in (int, float) or not 0 <= gain <= 1:
                raise ValueError("invalid recording request gain")
            request_spec(effect, duration)
    return path, destination, plan


def resolve(plan_path, output, offline=False, allow_cc_by=False, web=None):
    path, output, plan = checked_plan(plan_path, output)
    for track in [plan.get("music"), plan.get("narration"), *plan["effects"]]:
        if track and track.get("enabled") is not False and "file" in track:
            file = (path.parent / track["file"]).resolve(strict=True)
            if not file.is_file():
                raise ValueError("expected local audio file")
            track["file"] = os.path.relpath(file, output).replace(os.sep, "/")
    output.mkdir(parents=True, exist_ok=False)
    recordings = output / "recordings"
    recordings.mkdir()
    cache = Library(Path.cwd() / ".motionlab" / "sfx")
    web = None if offline else web or Web()
    results = []
    credits = {}
    used = {}
    with closing(cache.db):
        for index, effect in enumerate(plan["effects"]):
            if effect.get("enabled") is False or "file" in effect or "search" not in effect:
                continue
            event = effect["event"]
            spec = request_spec(effect, plan["duration"])
            limit, anchor = spec[-2:]
            try:
                sound, origin = choose(cache, web, spec, allow_cc_by, used)
                file, source, length = materialize(cache, sound, output, recordings, event, index, anchor, limit)
            except Rejected as exc:
                results.append({"event": event, "status": "unresolved", "reason": str(exc)})
                continue
            used[sound["id"]] = used.get(sound["id"], 0) + 1
            for key in ("search", "alternate", "match", "exclude", "maxSeconds"):
                effect.pop(key, None)
            effect.update({"file": file, "anchor": anchor, "source": source})
            credits[sound["id"]] = (f'{source["title"]} — {source["creator"]}\n{source["landing_url"]}\n'
                                    f'{source["license"]} — {source["license_url"]}\nChanges: excerpt, fades, resampling, mixing.')
            results.append({"event": event, "status": origin, "id": sound["id"], "file": file, "seconds": round(length, 3)})
    plan_out = output / "plan.json"
    plan_out.write_text(json.dumps(plan, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if credits:
        (output / "credits.txt").write_text(
            "Sound search uses Openverse. Openverse does not endorse or certify MotionLab.\n\n" + "\n\n".join(credits.values()) + "\n",
            encoding="utf-8",
        )
    return {"plan": str(plan_out), "effects": results}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plan", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--offline", action="store_true", help="use verified local recordings only")
    parser.add_argument("--allow-cc-by", action="store_true", help="permit CC BY 4.0 after CC0")
    args = parser.parse_args()
    try:
        result = resolve(args.plan, args.out, args.offline, args.allow_cc_by)
        print(json.dumps(result, ensure_ascii=True, separators=(",", ":")))
        return 2 if any(effect["status"] == "unresolved" for effect in result["effects"]) else 0
    except (OSError, ValueError, TypeError, sqlite3.Error) as exc:
        print(str(exc), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
