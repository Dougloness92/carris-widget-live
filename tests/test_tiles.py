import json, pathlib
from builder.tiles import normalize, build_tiles, write_index

SAMPLE = json.loads((pathlib.Path(__file__).parent / "fixtures/stops_sample.json").read_text())


def test_normalize_coerces_and_filters():
    s = normalize(SAMPLE)
    assert [x[0] for x in s] == ["020429", "021007", "060001"]
    assert s[1] == ["021007", "Cacilhas (Terminal)", 38.687606, -9.147014, ["3001", "3005"]]
    assert isinstance(s[0][2], float) and s[2][4] == []


def test_normalize_skips_stops_without_coordinates():
    raw = [{"id": "1", "long_name": "A", "lat": None, "lon": None},
           {"id": "2", "long_name": "B", "lat": "", "lon": "x"},
           {"id": "3", "long_name": "C", "lat": 38.5, "lon": -9.1, "operational_status": "active"}]
    assert [x[0] for x in normalize(raw)] == ["3"]


def test_build_tiles_groups_by_tile():
    t = build_tiles(normalize(SAMPLE), "2026-12-21")
    assert set(t) == {"3868_-732", "3852_-712"}
    assert [x[0] for x in t["3868_-732"]["stops"]] == ["020429", "021007"]


def test_write_index_is_deterministic_and_prunes(tmp_path):
    t = build_tiles(normalize(SAMPLE), "2026-12-21")
    (tmp_path / "tiles").mkdir(); (tmp_path / "tiles/9999_-1.json").write_text("{}")
    write_index(t, tmp_path, "2026-12-21", "2026-12-21T04:17:00Z", 3)
    first = (tmp_path / "tiles/3868_-732.json").read_bytes()
    write_index(t, tmp_path, "2026-12-21", "2026-12-21T04:17:00Z", 3)
    assert (tmp_path / "tiles/3868_-732.json").read_bytes() == first
    assert not (tmp_path / "tiles/9999_-1.json").exists()
    meta = json.loads((tmp_path / "meta.json").read_text())
    assert meta["grid"] == {"lat": 0.01, "lon": 0.0125} and meta["tiles"] == 2 and meta["stops"] == 3
    assert meta["ids"] == sorted(t)  # the widget asks only for squares that exist: a 404 refuses the whole widget on the iPhone


def test_normalize_skips_malformed_items():
    raw = ["junk", None, {"long_name": "no id", "lat": 38.5, "lon": -9.1},
           {"id": "1", "lat": "nan", "lon": -9.1}, {"id": "2", "lat": 38.5, "lon": float("inf")},
           {"id": "3", "long_name": "ok", "lat": 38.5, "lon": -9.1}]
    assert [x[0] for x in normalize(raw)] == ["3"]
