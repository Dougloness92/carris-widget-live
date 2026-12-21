import test from "node:test";
import assert from "node:assert/strict";
import { loadWidget, J } from "./load.mjs";

const w = loadWidget();
const DAY = 1798070400, NOW = (DAY + 8 * 3600) * 1000; // Thu 24 Dec 2026, 08:00 in Lisbon
const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const META = { ids: ["3872_-731"], services: ["SAB", "UTIL"], days: [[DAY - 86400, [1]], [DAY, [1]], [DAY + 86400, [0]]] };
const FILE = { r: [["730", "Picheleira"], ["797", "Sapadores"]], s: { 1: [[0, 485, 15, 960], [1, 490]], 0: [[0, 600]] } };
const net = (log, o = {}) => async (u) => {
  log.push(u);
  if (u.includes("/lisboa/")) {
    if (o.down) return { ok: false, status: 503 };
    if (u.endsWith("/lisboa/meta.json")) return ok(o.meta || META);
    if (u.includes("/lisboa/tiles/")) return ok({ stops: [["L9101", "Pç. António Sardinha", 38.7265, -9.131, ["730", "797"]]] });
    if (u.endsWith("/lisboa/stops/9101.json")) return ok(FILE);
  }
  if (u.endsWith("/data/meta.json")) return ok({ ids: o.cm ? ["3872_-731"] : [] });
  if (u.includes("/data/tiles/")) return ok({ stops: [["060001", "CM", 38.7275, -9.131, ["1704"]]] });
  if (u.includes("/arrivals/")) return ok([{ line_id: "1704", headsign: "X", scheduled_arrival_unix: NOW / 1000 + 300, estimated_arrival_unix: null, observed_arrival_unix: null }]);
  return ok([]);
};
const at = (lat) => { w.location = { current: async () => ({ latitude: lat, longitude: -9.131, accuracy: 10, timestamp: NOW }) }; };
const fresh = (now = NOW) => ({ now, state: J(w.widget.initialState) });

test("a Carris Lisboa stop shows its timetable, never as real time", async () => {
  const log = []; w.fetch = net(log); at(38.7265);
  const c = fresh(); await w.loadData(c);
  assert.equal(c.state.near[0].id, "L9101");
  assert.deepEqual(J(c.state.deps.map((r) => [r.line, r.dest, r.mins, r.rt])), [["730", "Picheleira", 5, false], ["797", "Sapadores", 10, false], ["730", "Picheleira", 20, false]]);
  assert.ok(!log.some((u) => u.includes("/arrivals/") || u.endsWith("/alerts")));
});

test("after midnight the late buses of the day before are still there", async () => {
  w.fetch = net([]); at(38.7265);
  const c = fresh((DAY + 86400 + 5 * 60) * 1000); await w.loadData(c); // 00:05; the 08:20 + 960 min bus is at 00:20
  assert.deepEqual(J(c.state.deps.map((r) => [r.line, r.mins])), [["730", 15]]);
});

test("the nearest stop wins, whichever company it belongs to", async () => {
  w.fetch = net([], { cm: true }); at(38.7275);
  const c = fresh(); await w.loadData(c);
  assert.deepEqual(J(c.state.near.map((s) => s.id)), ["060001", "L9101"]);
  assert.equal(c.state.deps[0].line, "1704");
});

test("one company's index down: the other still shows, and the search is tried again next time", async () => {
  w.fetch = net([], { cm: true, down: true }); at(38.7265);
  const c = fresh(); await w.loadData(c);
  assert.deepEqual(J(c.state.near.map((s) => s.id)), ["060001"]);
  w.fetch = net([], { cm: true }); await w.loadData(c);
  assert.equal(c.state.near[0].id, "L9101");
});

test("a timetable that does not cover today fails instead of saying there are no buses", async () => {
  w.fetch = net([], { meta: { ...META, days: [[DAY - 9 * 86400, [1]]] } }); at(38.7265);
  await assert.rejects(w.loadData(fresh()), /timetable/);
});

test("a bus more than an hour away shows its clock time, not a countdown", () => {
  const s = (min) => JSON.stringify(w.numeral({ t: NOW + min * 60000, tone: "far" }, NOW, 48));
  assert.ok(!s(76).includes("timerInterval"));
  assert.ok(s(59).includes("timerInterval"));
});
