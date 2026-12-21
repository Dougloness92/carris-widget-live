import json, pathlib
from builder import build

SAMPLE = json.loads((pathlib.Path(__file__).parent / "fixtures/stops_sample.json").read_text())


def test_build_refuses_small_payload(tmp_path, monkeypatch):
    monkeypatch.setattr(build, "fetch_stops", lambda *a, **k: SAMPLE)
    assert build.main(["--out", str(tmp_path)]) == 1
    assert not (tmp_path / "meta.json").exists()


def test_build_refuses_non_list(tmp_path, monkeypatch):
    monkeypatch.setattr(build, "fetch_stops", lambda *a, **k: {"error": "x"})
    assert build.main(["--out", str(tmp_path)]) == 1


def test_build_writes_when_enough(tmp_path, monkeypatch):
    monkeypatch.setattr(build, "MIN_STOPS", 3)
    monkeypatch.setattr(build, "fetch_stops", lambda *a, **k: SAMPLE)
    assert build.main(["--out", str(tmp_path)]) == 0
    assert json.loads((tmp_path / "meta.json").read_text())["stops"] == 3


def test_build_leaves_files_untouched_when_data_unchanged(tmp_path, monkeypatch):
    monkeypatch.setattr(build, "MIN_STOPS", 3)
    monkeypatch.setattr(build, "fetch_stops", lambda *a, **k: SAMPLE)
    assert build.main(["--out", str(tmp_path)]) == 0
    meta = json.loads((tmp_path / "meta.json").read_text())
    meta["generated_at"] = "SENTINEL"
    (tmp_path / "meta.json").write_text(json.dumps(meta))
    before = (tmp_path / "tiles/3868_-732.json").read_bytes()
    assert build.main(["--out", str(tmp_path)]) == 0
    assert json.loads((tmp_path / "meta.json").read_text())["generated_at"] == "SENTINEL"
    assert (tmp_path / "tiles/3868_-732.json").read_bytes() == before


def test_build_rewrites_when_data_changes(tmp_path, monkeypatch):
    monkeypatch.setattr(build, "MIN_STOPS", 3)
    monkeypatch.setattr(build, "fetch_stops", lambda *a, **k: SAMPLE)
    build.main(["--out", str(tmp_path)])
    changed = [dict(s) for s in SAMPLE]
    changed[0]["long_name"] = "Cacilhas (Terminal) renomeado"
    monkeypatch.setattr(build, "fetch_stops", lambda *a, **k: changed)
    assert build.main(["--out", str(tmp_path)]) == 0
    assert "renomeado" in (tmp_path / "tiles/3868_-732.json").read_text()


def test_build_refuses_a_big_drop_against_the_previous_run(tmp_path, monkeypatch):
    monkeypatch.setattr(build, "MIN_STOPS", 1)
    monkeypatch.setattr(build, "fetch_stops", lambda *a, **k: SAMPLE)
    assert build.main(["--out", str(tmp_path)]) == 0
    meta = json.loads((tmp_path / "meta.json").read_text())
    meta["stops"], meta["v"] = 100, "previous"  # the last good run had 100 stops; 3 is a partial list
    (tmp_path / "meta.json").write_text(json.dumps(meta))
    before = (tmp_path / "tiles/3868_-732.json").read_bytes()
    assert build.main(["--out", str(tmp_path)]) == 1
    assert (tmp_path / "tiles/3868_-732.json").read_bytes() == before
