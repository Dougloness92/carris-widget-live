import argparse
import datetime
import hashlib
import json
import pathlib
import sys
import urllib.request

from builder.tiles import SOURCE, build_tiles, normalize, write_index

STOPS_URL = SOURCE
MIN_STOPS = 8000
MIN_RATIO = 0.9  # refuse a list that shrank by more than 10% against the last good run


def fetch_stops(url: str = STOPS_URL, timeout: int = 60):
    req = urllib.request.Request(url, headers={"User-Agent": "carris-widget-live"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.load(resp)


def _version(stops: list[list]) -> str:
    # content hash: tiles only change when the network changes, so weekly commits stay empty otherwise
    blob = json.dumps(stops, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(blob).hexdigest()[:12]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="builder.build")
    ap.add_argument("--out", default="data")
    out = pathlib.Path(ap.parse_args(argv).out)

    raw = fetch_stops()
    if not isinstance(raw, list):
        print("refusing to write: /v2/stops did not return a list", file=sys.stderr)
        return 1
    stops = normalize(raw)
    if len(stops) < MIN_STOPS:
        print(f"refusing to write: only {len(stops)} stops (minimum {MIN_STOPS})", file=sys.stderr)
        return 1

    version = _version(stops)
    meta_path = out / "meta.json"
    if meta_path.exists():
        try:
            prev = json.loads(meta_path.read_text(encoding="utf-8"))
        except ValueError:
            prev = {}  # unreadable meta: rebuild
        if prev.get("v") == version:
            print(f"unchanged v={version} stops={len(stops)}")
            return 0
        before = prev.get("stops")
        if isinstance(before, int) and len(stops) < before * MIN_RATIO:
            print(f"refusing to write: {len(stops)} stops against {before} in the last run (minimum {MIN_RATIO:.0%})", file=sys.stderr)
            return 1

    generated_at = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    tiles = build_tiles(stops, version)
    write_index(tiles, out, version, generated_at, len(stops))
    print(f"stops={len(stops)} tiles={len(tiles)} v={version}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
