import json
import math
import pathlib

from builder.grid import TILE_LAT, TILE_LON, tile_id

SOURCE = "https://api.carrismetropolitana.pt/v2/stops"


def _dump(obj, sort_keys: bool = False) -> str:
    return json.dumps(obj, separators=(",", ":"), ensure_ascii=False, sort_keys=sort_keys) + "\n"


def normalize(raw: list[dict]) -> list[list]:
    """API stops -> [id, nome, lat, lon, linhas], active only, sorted by id."""
    out = []
    for s in raw:
        if not isinstance(s, dict) or s.get("id") in (None, ""):
            continue
        if str(s.get("operational_status") or "").lower() == "inactive":
            continue
        try:
            lat = round(float(s["lat"]), 6)
            lon = round(float(s["lon"]), 6)
        except (KeyError, TypeError, ValueError):
            continue
        if not (math.isfinite(lat) and math.isfinite(lon)):
            continue
        lines = sorted(str(x) for x in (s.get("line_ids") or []))
        out.append([str(s["id"]), s.get("long_name") or "", lat, lon, lines])
    out.sort(key=lambda r: r[0])
    return out


def build_tiles(stops: list[list], version: str) -> dict[str, dict]:
    tiles: dict[str, dict] = {}
    for stop in stops:
        tid = tile_id(stop[2], stop[3])
        tiles.setdefault(tid, {"v": version, "id": tid, "stops": []})["stops"].append(stop)
    return tiles


def write_index(tiles: dict, out: pathlib.Path, version: str, generated_at: str, total_stops: int) -> None:
    out = pathlib.Path(out)
    tdir = out / "tiles"
    tdir.mkdir(parents=True, exist_ok=True)
    for old in tdir.glob("*.json"):
        if old.stem not in tiles:
            old.unlink()
    for tid, tile in tiles.items():
        (tdir / f"{tid}.json").write_text(_dump(tile), encoding="utf-8")
    meta = {
        "v": version,
        "generated_at": generated_at,
        "source": SOURCE,
        "grid": {"lat": TILE_LAT, "lon": TILE_LON},
        "stops": total_stops,
        "tiles": len(tiles),
        "ids": sorted(tiles),
    }
    (out / "meta.json").write_text(_dump(meta, sort_keys=True), encoding="utf-8")
