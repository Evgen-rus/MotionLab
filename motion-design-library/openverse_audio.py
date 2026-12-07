"""Bounded HTTP and FFmpeg operations for Openverse audio workflows."""

import os
import subprocess
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


API = "https://api.openverse.org/v1/audio/"
USER_AGENT = "MotionLab/1.0 (https://github.com/Evgen-rus/MotionLab; on-demand audio)"


class Rejected(ValueError):
    """An unavailable or unsuitable audio asset."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Web:
    def __init__(self):
        self.opener = build_opener(ProxyHandler({}), NoRedirect())
        self.cooldown = None

    def read(self, url, kind, limit):
        # Source-specific callers validate any URL other than the fixed Openverse endpoint.
        if isinstance(kind, str):
            kind = (kind,)
        if self.cooldown:
            raise Rejected(self.cooldown)
        request = Request(url, headers={"User-Agent": USER_AGENT, "Accept": ", ".join(kind)})
        try:
            with self.opener.open(request, timeout=9) as reply:
                if reply.headers.get_content_type() not in kind:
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
                wait = f"in {retry} seconds" if retry.isdecimal() else "later"
                self.cooldown = f"{urlsplit(url).hostname} rate limited; retry {wait}"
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


def clean(value, limit=120):
    if not isinstance(value, str):
        return ""
    return " ".join("".join(c if c.isprintable() else " " for c in value[:limit * 2]).split())[:limit]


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
