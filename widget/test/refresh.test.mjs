import test from "node:test";
import assert from "node:assert/strict";
import { loadWidget, J } from "./load.mjs";

const w = loadWidget();
const NOW = 1_800_000_000_000, S = NOW / 1000, MIN = 60;
const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const arr = (line, min, dest = "D" + line, est = null) => ({ line_id: line, headsign: dest, scheduled_arrival_unix: S + min * MIN, estimated_arrival_unix: est == null ? null : S + est * MIN, observed_arrival_unix: null });
const fresh = () => ({ now: NOW, state: J(w.widget.initialState) });
const LAT = 38.6877, LON = -9.147, M = 1 / 111195; // 1 m of latitude
const at = (m) => { w.location = { current: async () => ({ latitude: LAT + m * M, longitude: LON, accuracy: 10, timestamp: NOW }) }; };
// stops: [id, metres north of the origin]; buses: id -> arrivals
const net = (stops, buses, o = {}) => async (u) => {
  if (u.includes("/lisboa/")) return ok({ ids: [] });
  if (u.endsWith("meta.json")) return ok({ ids: ["3868_-732"] });
  if (u.includes("/tiles/")) return ok({ stops: stops.map(([id, m]) => [id, id, LAT + m * M, LON, ["1"]]) });
  if (u.endsWith("/alerts")) return o.alerts || ok([]);
  return ok(buses[u.split("/").pop()] || []);
};

test("busy stop: the board is still full 40 minutes after the last load", async () => {
  const many = []; for (let l = 0; l < 10; l++) for (let k = 0; k < 8; k++) many.push(arr("L" + l, 2 + l + k * 12));
  w.fetch = net([["A", 0]], { A: many }); at(0);
  const c = fresh(); await w.loadData(c);
  assert.equal(w.board({ now: NOW + 40 * 60000, state: c.state }).length, 10);
});

test("two trips of a line with the same estimate are one bus", () => {
  const r = w.buildRows([arr("3005", -53, "Seixal", 4), arr("3005", -18, "Seixal", 4), arr("3005", 30, "Seixal")], NOW, new Set());
  assert.deepEqual(J(r.map((x) => x.mins)), [4, 30]);
});

test("a short walk changes the nearest stop", async () => {
  w.fetch = net([["A", 0], ["B", 90]], { A: [arr("1", 5)], B: [arr("2", 5)] }); at(0);
  const c = fresh(); await w.loadData(c);
  assert.equal(c.state.near[c.state.pick].id, "A");
  at(80); await w.loadData(c);
  assert.equal(c.state.near[c.state.pick].id, "B");
});

test("a stop chosen by hand stays while the person waits there", async () => {
  w.fetch = net([["A", 0], ["B", 40]], { A: [arr("1", 5)], B: [arr("2", 5)] }); at(0);
  const c = fresh(); await w.loadData(c);
  await w.widget.actions.nextStop(c); at(-10); await w.loadData(c);
  assert.equal(c.state.near[c.state.pick].id, "B");
});

test("a failing alerts service does not block the buses", async () => {
  w.fetch = net([["A", 0]], { A: [arr("1", 5)] }, { alerts: { ok: false, status: 503 } }); at(0);
  const c = fresh(); await w.loadData(c);
  assert.equal(c.state.deps.length, 1);
});

test("nearest stop with no more service gives way to the next one that has buses", async () => {
  w.fetch = net([["A", 0], ["B", 90]], { A: [], B: [arr("2", 5)] }); at(0);
  const c = fresh(); await w.loadData(c);
  assert.equal(c.state.near[c.state.pick].id, "B");
  assert.equal(c.state.deps.length, 1);
});

test("board shows only the next bus of each line when 5 or more lines stop there, else all buses", () => {
  const few = ["1", "2"].flatMap((l) => [arr(l, 5), arr(l, 15)]), many = ["1", "2", "3", "4", "5"].flatMap((l) => [arr(l, 5), arr(l, 15)]);
  const n = (a) => w.board({ now: NOW, state: { deps: w.buildRows(a, NOW, new Set()), notes: [], stopAt: NOW } }).map((x) => x.mins);
  assert.deepEqual(J(n(few)), [5, 5, 15, 15]);
  assert.deepEqual(J(n(many)), [5, 5, 5, 5, 5]);
});

test("filter goes through the lines and back to all, and gives way when its line has ended", async () => {
  const deps = w.buildRows([arr("1", 5), arr("1", 15), arr("2", 40)], NOW, new Set());
  const c = { now: NOW, state: { ...J(w.widget.initialState), deps, stopAt: NOW } }, seen = [];
  for (let i = 0; i < 3; i++) { await w.widget.actions.filterLine(c); seen.push(J(w.board(c).map((x) => x.line)).join()); }
  assert.deepEqual(seen, ["1,1", "2", "1,1,2"]);
  c.state.only = "1";
  assert.deepEqual(J(w.board({ ...c, now: NOW + 20 * 60000 }).map((x) => x.line)), ["2"]);
});

test("an old estimate is no longer called real time", () => {
  const deps = w.buildRows([arr("1", 30, "X", 31)], NOW, new Set()), state = { deps, notes: [], stopAt: NOW };
  assert.equal(w.board({ now: NOW, state })[0].rt, true);
  assert.equal(w.board({ now: NOW + 16 * 60000, state })[0].rt, false);
});

test("timeline has a picture right after each of the next buses leaves, and reaches 2 hours", () => {
  const deps = w.buildRows([arr("1", 7), arr("2", 13)], NOW, new Set());
  const t = w.widget.timeline({ now: NOW, state: { deps } }).map((x) => x.at);
  for (const d of deps) assert.ok(t.some((x) => x > d.t + 30000 && x <= d.t + 45000));
  assert.ok(t.at(-1) >= NOW + 115 * 60000);
  assert.ok(t.length <= 30 && t.every((x, i) => x > NOW && (!i || x - t[i - 1] >= 300000)));
});

test("a stop farther than a 10 minute walk is never shown as near", async () => {
  w.fetch = net([["FAR", 1806]], { FAR: [arr("1704", 5)] }); at(0);
  const c = fresh(); await w.loadData(c);
  assert.equal(c.state.near.length, 0);
  assert.equal(c.state.deps.length, 0);
});

test("with no bus at the near stop, one that is too far does not take its place", async () => {
  w.fetch = net([["A", 100], ["FAR", 900]], { A: [], FAR: [arr("2", 5)] }); at(0);
  const c = fresh(); await w.loadData(c);
  assert.deepEqual(J(c.state.near.map((x) => x.id)), ["A"]);
});

test("a rough position widens the limit by its own error", async () => {
  w.fetch = net([["A", 1300]], { A: [arr("1", 5)] });
  w.location = { current: async () => ({ latitude: LAT, longitude: LON, accuracy: 1000, timestamp: NOW }) };
  const c = fresh(); await w.loadData(c);
  assert.equal(c.state.near.length, 1);
});
