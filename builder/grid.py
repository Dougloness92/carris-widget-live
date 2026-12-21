import math

TILE_LAT: float = 0.01
TILE_LON: float = 0.0125


def tile_id(lat: float, lon: float) -> str:
    # round(..., 9) absorbs float noise so 38.70/0.01 is 3870, not 3869.9999999
    y = math.floor(round(lat / TILE_LAT, 9))
    x = math.floor(round(lon / TILE_LON, 9))
    return f"{y}_{x}"


def neighbours(tid: str) -> list[str]:
    y, x = (int(p) for p in tid.split("_"))
    return [f"{y + dy}_{x + dx}" for dy in (-1, 0, 1) for dx in (-1, 0, 1)]
