import json, pathlib
from builder.grid import tile_id, neighbours

CASES = json.loads((pathlib.Path(__file__).parent / "fixtures/grid_cases.json").read_text())

def test_tile_id_matches_shared_cases():
    for c in CASES:
        assert tile_id(c["lat"], c["lon"]) == c["id"], c

def test_neighbours_is_3x3_in_order():
    assert neighbours("3868_-732") == [
        "3867_-733", "3867_-732", "3867_-731",
        "3868_-733", "3868_-732", "3868_-731",
        "3869_-733", "3869_-732", "3869_-731",
    ]
