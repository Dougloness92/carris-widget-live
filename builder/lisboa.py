"""Timetable of Carris (Lisbon city buses and trams) from its public GTFS, cut into small files for the widget.

data/lisboa/meta.json        ids of the squares, service names, and [local midnight (unix s), services] of each day
data/lisboa/tiles/<id>.json  stops of a ~1 km square, as in data/tiles, with ids "L<stop_id>"
data/lisboa/stops/<id>.json  {"r": [[line, destination]], "s": {service: [[route index, first minute, step, step, ...]]}}

Planned times only: Carris has no open real-time feed.
"""
import argparse
import csv
import datetime as dt
import io
import pathlib
import sys
import tempfile
import urllib.request
import zipfile
from collections import defaultdict
from zoneinfo import ZoneInfo

from builder.tiles import _dump, build_tiles, normalize

GTFS_URL = "https://gateway.carris.pt/gateway/gtfs/api/v2.8/GTFS"
MIN_STOPS = 2000  # the feed has about 2350
ZONE = ZoneInfo("Europe/Lisbon")
WEEK = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]


def rows(z: zipfile.ZipFile, name: str):
    if name not in z.namelist():
        return
    with z.open(name) as f:
        yield from csv.DictReader(io.TextIOWrapper(f, "utf-8-sig"))


def _day(s: str) -> dt.date:
    return dt.datetime.strptime(s, "%Y%m%d").date()


def service_days(z: zipfile.ZipFile, services: list[str]) -> list[list]:
    """[[unix time of the day's zero hour, [service indexes]]] for each day of the feed."""
    info = next(rows(z, "feed_info.txt"))
    start, end = _day(info["feed_start_date"]), _day(info["feed_end_date"])
    index = {s: i for i, s in enumerate(services)}
    calendar, extra = list(rows(z, "calendar.txt")), list(rows(z, "calendar_dates.txt"))
    out = []
    for n in range((end - start).days + 1):
        day = start + dt.timedelta(days=n)
        on = {c["service_id"] for c in calendar if c[WEEK[day.weekday()]] == "1" and _day(c["start_date"]) <= day <= _day(c["end_date"])}
        for e in extra:
            if _day(e["date"]) == day:
                (on.add if e["exception_type"] == "1" else on.discard)(e["service_id"])
        # GTFS counts from noon minus 12 hours, so that days of a clock change stay right
        noon = dt.datetime(day.year, day.month, day.day, 12, tzinfo=ZONE)
        out.append([int(noon.timestamp()) - 43200, sorted(index[s] for s in on if s in index)])
    return out


def build(path: pathlib.Path) -> tuple[list, dict, list, list]:
    with zipfile.ZipFile(path) as z:
        stops = {s["stop_id"]: s for s in rows(z, "stops.txt")}
        line = {r["route_id"]: r["route_short_name"] for r in rows(z, "routes.txt")}
        trips = {t["trip_id"]: (line[t["route_id"]], t["service_id"]) for t in rows(z, "trips.txt")}
        last: dict[str, tuple[int, str]] = {}
        for x in rows(z, "stop_times.txt"):
            seq = int(x["stop_sequence"])
            if x["trip_id"] not in last or seq > last[x["trip_id"]][0]:
                last[x["trip_id"]] = (seq, x["stop_id"])
        times = defaultdict(lambda: defaultdict(set))
        for x in rows(z, "stop_times.txt"):
            trip = x["trip_id"]
            if trip not in trips or not x["departure_time"] or int(x["stop_sequence"]) == last[trip][0]:
                continue  # at its last stop nobody boards
            h, m = x["departure_time"].split(":")[:2]
            name, service = trips[trip]
            times[x["stop_id"]][(name, stops[last[trip][1]]["stop_name"], service)].add(int(h) * 60 + int(m))
        services = sorted({s for _, s in trips.values()})
        days = service_days(z, services)
    files = {}
    for sid, groups in times.items():
        routes = sorted({(a, b) for a, b, _ in groups})
        s = defaultdict(list)
        for (a, b, service), minutes in sorted(groups.items()):
            m = sorted(minutes)
            s[str(services.index(service))].append([routes.index((a, b)), m[0], *(q - p for p, q in zip(m, m[1:]))])
        files[sid] = {"r": [list(r) for r in routes], "s": dict(s)}
    listed = normalize([
        {"id": "L" + sid, "long_name": stops[sid]["stop_name"].strip(), "lat": stops[sid]["stop_lat"], "lon": stops[sid]["stop_lon"],
         "line_ids": {r[0] for r in f["r"]}} for sid, f in files.items()])
    return listed, files, services, days


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--out", default="data/lisboa")
    p.add_argument("--gtfs", help="a local GTFS zip, in place of the download")
    p.add_argument("--min-stops", type=int, default=MIN_STOPS)
    a = p.parse_args(argv)
    with tempfile.TemporaryDirectory() as tmp:
        path = pathlib.Path(a.gtfs or pathlib.Path(tmp) / "g.zip")
        if not a.gtfs:
            req = urllib.request.Request(GTFS_URL, headers={"User-Agent": "carris-widget-live"})
            with urllib.request.urlopen(req, timeout=180) as r:
                path.write_bytes(r.read())
        listed, files, services, days = build(path)
    if len(listed) < a.min_stops or not any(s for _, s in days):
        print(f"refusing to write: {len(listed)} stops (minimum {a.min_stops}), {len(days)} days", file=sys.stderr)
        return 1
    out = pathlib.Path(a.out)
    tiles = build_tiles(listed, "")
    for folder, content in (("tiles", tiles), ("stops", files)):
        d = out / folder
        d.mkdir(parents=True, exist_ok=True)
        for old in d.glob("*.json"):
            if old.stem not in content:
                old.unlink()
        for name, c in content.items():
            (d / f"{name}.json").write_text(_dump(c), encoding="utf-8")
    meta = {"source": GTFS_URL, "stops": len(listed), "ids": sorted(tiles), "services": services, "days": days}
    (out / "meta.json").write_text(_dump(meta), encoding="utf-8")
    print(f"stops={len(listed)} tiles={len(tiles)} days={len(days)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
