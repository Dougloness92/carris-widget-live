import json
import zipfile

import pytest

from builder import lisboa

FILES = {
    "stops.txt": "stop_id,stop_name,stop_lat,stop_lon\n1,Pc. Sardinha,38.7265,-9.1310\n2,R. Penha,38.7280,-9.1310\n3,Pç. Fim,38.7300,-9.1310\n",
    "routes.txt": "route_id,route_short_name,route_long_name\nR,730,Picheleira - Fim\n",
    "trips.txt": "route_id,service_id,trip_id\nR,UTIL,a\nR,UTIL,b\nR,SAB,c\n",
    # rows out of order, as in the real file; one trip runs past midnight
    "stop_times.txt": "trip_id,departure_time,stop_id,stop_sequence\n"
    "a,08:10:59,2,2\na,08:05:30,1,1\na,08:20:00,3,3\nb,24:15:00,1,1\nb,24:20:00,2,2\nb,24:30:00,3,3\nc,09:00:00,1,1\nc,09:09:00,3,3\n",
    "calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n"
    "UTIL,1,1,1,1,1,0,0,20261201,20271231\nSAB,0,0,0,0,0,1,0,20261201,20271231\n",
    "calendar_dates.txt": "service_id,date,exception_type\nUTIL,20261225,2\nSAB,20261225,1\n",
    "feed_info.txt": "feed_publisher_name,feed_start_date,feed_end_date\nCarris,20261224,20261227\n",
}


@pytest.fixture
def feed(tmp_path):
    p = tmp_path / "g.zip"
    with zipfile.ZipFile(p, "w") as z:
        for n, t in FILES.items():
            z.writestr(n, t)
    return p


def test_writes_stop_schedules_without_the_last_stop(feed, tmp_path):
    out = tmp_path / "out"
    assert lisboa.main(["--gtfs", str(feed), "--out", str(out), "--min-stops", "1"]) == 0
    one = json.loads((out / "stops/1.json").read_text())
    assert one["r"] == [["730", "Pç. Fim"]]
    meta = json.loads((out / "meta.json").read_text())
    util, sab = str(meta["services"].index("UTIL")), str(meta["services"].index("SAB"))
    assert one["s"] == {util: [[0, 485, 970]], sab: [[0, 540]]}  # first minute, then the steps: 08:05 and 24:15
    assert not (out / "stops/3.json").exists()  # buses only end there: nobody waits for them


def test_meta_has_the_services_of_each_day_and_its_midnight(feed, tmp_path):
    out = tmp_path / "out"
    lisboa.main(["--gtfs", str(feed), "--out", str(out), "--min-stops", "1"])
    meta = json.loads((out / "meta.json").read_text())
    names = [[meta["services"][i] for i in s] for _, s in meta["days"]]
    assert names == [["UTIL"], ["SAB"], ["SAB"], []]  # 24 Thu, 25 holiday runs as Saturday, 26 Sat, 27 Sun
    assert meta["days"][0][0] == 1798070400  # 2026-12-24 00:00 in Lisbon
    assert meta["ids"] and all((out / f"tiles/{i}.json").exists() for i in meta["ids"])


def test_tiles_hold_only_stops_with_departures(feed, tmp_path):
    out = tmp_path / "out"
    lisboa.main(["--gtfs", str(feed), "--out", str(out), "--min-stops", "1"])
    stops = [s for f in (out / "tiles").glob("*.json") for s in json.loads(f.read_text())["stops"]]
    assert sorted(s[0] for s in stops) == ["L1", "L2"]
    assert stops[0][4] == ["730"]


def test_refuses_a_small_feed_and_writes_nothing(feed, tmp_path):
    out = tmp_path / "out"
    assert lisboa.main(["--gtfs", str(feed), "--out", str(out)]) == 1
    assert not out.exists()
