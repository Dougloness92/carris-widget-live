import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadWidget, J } from "./load.mjs";

const w = loadWidget();
const cases = JSON.parse(fs.readFileSync(new URL("../../tests/fixtures/grid_cases.json", import.meta.url), "utf8"));

test("tileId matches shared Python cases", () => {
  for (const c of cases) assert.equal(w.tileId(c.lat, c.lon), c.id, JSON.stringify(c));
});

test("neighbours is 3x3 in order", () => {
  assert.deepEqual(J(w.neighbours("3868_-732")), [
    "3867_-733", "3867_-732", "3867_-731",
    "3868_-733", "3868_-732", "3868_-731",
    "3869_-733", "3869_-732", "3869_-731",
  ]);
});

test("haversineM measures metres", () => {
  assert.equal(w.haversineM(38, -9, 38, -9), 0);
  assert.ok(Math.abs(w.haversineM(38, -9, 38.01, -9) - 1112) < 5);
});

test("nearestStops picks stop in neighbour tile", () => {
  // person ~20 m below the tile border; B is in tile 3869 (~30 m away), A in 3868 (~420 m away)
  const r = w.nearestStops([["A", "A", 38.6862, -9.1450, []], ["B", "B", 38.69025, -9.1450, []]], 38.68998, -9.1450, 2);
  assert.equal(r[0].id, "B");
  assert.ok(r[0].d < 40);
  assert.equal(r[1].id, "A");
});

test("nearestStops keeps only n, sorted by distance", () => {
  const stops = [3, 1, 2, 5, 4].map((k) => ["S" + k, "S" + k, 38.7 + k * 0.001, -9.14, []]);
  const r = w.nearestStops(stops, 38.7, -9.14, 3);
  assert.deepEqual(J(r.map((s) => s.id)), ["S1", "S2", "S3"]);
});

test("formatDistance hides values when location is approximate", () => {
  assert.deepEqual(J(w.formatDistance(350, 1000)), { dist: null, walk: null });
  assert.deepEqual(J(w.formatDistance(350, 120)), { dist: "350 m", walk: null });
  assert.deepEqual(J(w.formatDistance(1234, 30)), { dist: "1,2 km", walk: "16 min a pé" });
});

test("formatDistance never shows 1000 m or 0 min", () => {
  assert.equal(w.formatDistance(996, 30).dist, "1,0 km");
  assert.equal(w.formatDistance(20, 30).walk, "1 min a pé");
});

test("tone thresholds", () => {
  assert.equal(w.tone(3, false), "soon");
  assert.equal(w.tone(4, false), "near");
  assert.equal(w.tone(10, false), "near");
  assert.equal(w.tone(11, false), "far");
  assert.equal(w.tone(1, true), "alert");
});

test("neighbours with radius 2 gives the 5x5 block", () => {
  const n = w.neighbours("3868_-732", 2);
  assert.equal(n.length, 25);
  assert.ok(n.includes("3870_-730") && n.includes("3866_-734"));
});
