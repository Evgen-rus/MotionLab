"""Find Openverse music and fetch a selected Commons recording for MotionLab."""

import argparse
from datetime import datetime, timezone
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import tempfile
from urllib.parse import quote, unquote, urlencode, urlsplit
import wave

from openverse_audio import API, Rejected, Web, checked_url, clean, ffmpeg


COMMONS = "https://commons.wikimedia.org"
CDN = "upload.wikimedia.org"
SOURCE = "wikimedia_audio"
ID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\Z")
MEDIA = re.compile(r"/wikipedia/commons/[a-f0-9]/[a-f0-9]{2}/([^/]+\.(mp3|ogg|oga|ogx|wav|flac))\Z", re.I)
NOT_MUSIC = re.compile(r"\b(?:pronunciation|audiobook|podcast|lecture|inleiding|ai[- ]generated)\b", re.I)
LICENSE = re.compile(
    r"/(?:(publicdomain/zero/1\.0)|(licenses/by/(?:1\.0|2\.0|2\.5|3\.0|4\.0)(?:/[a-z]{2})?))"
    r"(?:/(?:deed(?:\.[a-z-]+)?|legalcode))?\Z"
)
MAX_BYTES = 40 * 1024 * 1024
MIN_SECONDS, MAX_SECONDS = 20, 480
FORMATS = {
    "mp3": ("mp3", ("audio/mpeg", "audio/mp3")),
    "ogg": ("ogg", ("audio/ogg", "application/ogg")),
    "wav": ("wav", ("audio/wav", "audio/x-wav", "audio/vnd.wave")),
    "flac": ("flac", ("audio/flac", "audio/x-flac")),
}


class CreditText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []

    def handle_data(self, data):
        self.parts.append(data)


def license_deed(value):
    parsed = urlsplit(value)
    match = LICENSE.fullmatch(parsed.path.rstrip("/"))
    if parsed.scheme not in {"https", "http"} or parsed.netloc != "creativecommons.org" or not match:
        raise Rejected("source does not report a supported CC license")
    return "cc0" if match[1] else "by", "https://creativecommons.org/" + (match[1] or match[2]) + "/"


def media_name(url):
    name = unquote(checked_url(url, CDN, MEDIA))
    if name.startswith(".") or any(c in name for c in "/\\?#:") or len(name) > 250 or not name.isprintable():
        raise Rejected("unexpected Commons filename")
    return name


def candidate(row, cc0_only):
    try:
        ref = row["id"]
        title = clean(row["title"])
        duration = row["duration"]
        filesize = row.get("filesize")
        license_code, deed = license_deed(row["license_url"])
        if (
            row["source"] != SOURCE or row["provider"] != SOURCE or not ID.fullmatch(ref)
            or license_code != row["license"] or (cc0_only and license_code != "cc0")
            or row.get("mature") or row.get("category") not in {None, "", "music"}
            or type(duration) is not int or not MIN_SECONDS * 1000 <= duration <= MAX_SECONDS * 1000
            or (type(filesize) is int and filesize > MAX_BYTES)
            or not title or NOT_MUSIC.search(title)
        ):
            return None
        url = row["url"]
        name = media_name(url)
        return {
            "id": ref, "title": title, "seconds": duration / 1000,
            "license": license_code, "license_url": deed,
            "source": COMMONS + "/wiki/File:" + quote(name),
            "media_url": url,
        }
    except (KeyError, TypeError, ValueError, AttributeError):
        return None


def search(web, query, cc0_only=False):
    params = urlencode({"q": query, "source": SOURCE, "license": "cc0" if cc0_only else "cc0,by", "page_size": 20})
    rows = json.loads(web.read(API + "?" + params, "application/json", 512 * 1024))["results"]
    matches = {}
    for row in rows:
        track = candidate(row, cc0_only)
        if track:
            matches.setdefault(track["source"], track)
    picks = sorted(matches.values(), key=lambda track: track["license"] != "cc0")[:5]
    return [{key: value for key, value in track.items() if key != "media_url"} for track in picks]


def verify(web, track):
    url = track["media_url"]
    name = media_name(url)
    params = urlencode({
        "action": "query", "prop": "imageinfo", "iiprop": "url|mime|extmetadata",
        "iiextmetadatafilter": "LicenseUrl|LicenseShortName|Artist|Restrictions",
        "titles": "File:" + name, "format": "json", "formatversion": 2,
    })
    payload = json.loads(web.read(COMMONS + "/w/api.php?" + params, "application/json", 512 * 1024))
    try:
        page, = payload["query"]["pages"]
        info, = page["imageinfo"]
        source_url = urlsplit(info["url"])
        original_url = urlsplit(url)
        if (
            page["imagerepository"] != "local" or source_url.scheme != "https"
            or source_url.netloc != CDN or unquote(source_url.path) != unquote(original_url.path)
        ):
            raise Rejected("Commons did not confirm the same audio file")
        metadata = info["extmetadata"]
        code, deed = license_deed(metadata["LicenseUrl"]["value"])
        if code != track["license"] or metadata.get("Restrictions", {}).get("value"):
            raise Rejected("source license differs or lists additional restrictions")
        # Openverse can omit the jurisdiction from an otherwise matching CC license.
        index_version = urlsplit(track["license_url"]).path.split("/")[3]
        if urlsplit(deed).path.split("/")[3] != index_version:
            raise Rejected("source license version differs from the index")
        credit = CreditText()
        credit.feed(metadata["Artist"]["value"])
        creator = clean(" ".join(credit.parts))
        label = clean(metadata["LicenseShortName"]["value"], 40)
        if not creator or not label:
            raise Rejected("Commons did not provide attribution details")
        return name, creator, label, deed, info["mime"]
    except (KeyError, TypeError, IndexError, AttributeError) as exc:
        raise Rejected("Commons did not provide verifiable license metadata") from exc


def fetch(web, ref, destination, cc0_only=False):
    if not ID.fullmatch(ref):
        raise Rejected("expected an Openverse audio ID")
    projects = (Path.cwd() / "projects").resolve()
    destination = destination.resolve()
    if not destination.is_relative_to(projects) or len(destination.relative_to(projects).parts) < 2:
        raise Rejected("output must be inside a named MotionLab project")
    if destination.exists():
        raise Rejected("output already exists, use a new audio revision")

    detail = json.loads(web.read(API + ref + "/", "application/json", 512 * 1024))
    track = candidate(detail, cc0_only)
    if not track or track["id"] != ref:
        raise Rejected("track is outside the supported sources, licenses or durations")
    name, creator, label, deed, mime = verify(web, track)
    suffix = Path(name).suffix.lower()
    format_key = "ogg" if suffix in {".oga", ".ogx"} else suffix[1:]
    demuxer, types = FORMATS[format_key]
    if mime not in types:
        raise Rejected("Commons reported an unexpected audio format")
    content = web.read(track["media_url"], types, MAX_BYTES)
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".music-", dir=destination.parent) as temp:
        stage = Path(temp)
        original = stage / ("source" + suffix)
        original.write_bytes(content)
        wav = stage / "track.wav"
        peak = "lavfi.astats.Overall.Peak_level"
        stats = ffmpeg(
            "-xerror", "-f", demuxer, "-i", original, "-map", "0:a:0", "-map_metadata", "-1",
            "-t", MAX_SECONDS + 1, "-ac", 2, "-ar", 48000, "-c:a", "pcm_s24le",
            "-af", f"astats=metadata=1:measure_perchannel=none:measure_overall=Peak_level,ametadata=mode=print:key={peak}:file=-",
            wav,
        )
        peaks = re.findall(rb"lavfi\.astats\.Overall\.Peak_level=(\S+)", stats)
        with wave.open(str(wav), "rb") as audio:
            seconds = audio.getnframes() / audio.getframerate()
        if not peaks or not float(peaks[-1]) >= -55 or not MIN_SECONDS <= seconds <= MAX_SECONDS:
            raise Rejected("decoded audio is silent or outside the supported duration")
        if abs(seconds - track["seconds"]) > max(2, 0.03 * track["seconds"]):
            raise Rejected("decoded duration does not match the indexed audio")
        provenance = {
            **track, "creator": creator, "license": label, "license_url": deed,
            "seconds": round(seconds, 3), "file": "track.wav",
            "original_sha256": sha256(content).hexdigest(),
            "verified_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }
        (stage / "source.json").write_text(json.dumps(provenance, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        (stage / "credits.txt").write_text(
            f'{track["title"]} — {creator}\n{track["source"]}\n{label} — {deed}\n'
            "Source found through Openverse. WAV conversion by MotionLab.\n",
            encoding="utf-8",
        )
        original.unlink()
        stage.rename(destination)
    return {"file": str(destination / "track.wav"), "source": str(destination / "source.json"),
            "credits": str(destination / "credits.txt"), "seconds": provenance["seconds"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    find = commands.add_parser("search", help="list up to five Openverse candidates")
    find.add_argument("query", help="short public music terms or artist and title")
    get = commands.add_parser("fetch", help="check the source and save a selected track as WAV")
    get.add_argument("id", help="Openverse audio ID from search")
    get.add_argument("--out", type=Path, required=True, help="new directory inside projects/<title>")
    for command in (find, get):
        command.add_argument("--cc0-only", action="store_true", help="skip tracks requiring attribution")
    args = parser.parse_args()
    try:
        web = Web()
        if args.action == "search":
            query = args.query.strip()
            if not query or len(query) > 120 or not query.isprintable():
                raise Rejected("use a short public music query (up to 120 characters)")
            tracks = search(web, query, args.cc0_only)
            result = {"status": "candidates" if tracks else "no_match", "tracks": tracks}
        else:
            result = fetch(web, args.id, args.out, args.cc0_only)
        print(json.dumps(result, ensure_ascii=True, separators=(",", ":")))
        return 0
    except (OSError, ValueError, TypeError, KeyError, wave.Error) as exc:
        parser.exit(2, f"{exc if isinstance(exc, Rejected) else 'could not process response or audio'}\n")


if __name__ == "__main__":
    raise SystemExit(main())
