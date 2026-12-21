import test from "node:test";
import assert from "node:assert/strict";
import { loadWidget, J } from "./load.mjs";

const w = loadWidget();
const NOW = 1_800_000_000_000;
const S = NOW / 1000;
const stop = (id, name) => ({ id, name, lat: 38.68, lon: -9.14, lines: ["3001"], d: 120 });
const ctxWith = (pick) => ({ now: NOW, state: { here: { lat: 38.68, lon: -9.14, acc: 30, at: NOW }, near: [stop("A", "Alfa"), stop("B", "Beta"), stop("C", "Gama")], anchor: { lat: 38.68, lon: -9.14, at: NOW }, pick, deps: [], notes: [], stopAt: 0 } });

function net(log) {
  return async (u) => {
    log.push(u);
    if (u.includes("/arrivals/by_stop/")) return { ok: true, status: 200, json: async () => [{ line_id: "3001", headsign: "Almada", scheduled_arrival_unix: S + 600, estimated_arrival_unix: null, observed_arrival_unix: null }] };
    return { ok: true, status: 200, json: async () => [] };
  };
}

test("widget exposes layout 2, refresh and nextStop", () => {
  assert.equal(w.widget.layout, 2);
  assert.deepEqual(J(Object.keys(w.widget.actions).sort()), ["filterLine", "nextStop", "refresh"]);
});

test("nextStop moves to the next nearest stop and loads its buses", async () => {
  const log = []; w.fetch = net(log);
  const ctx = ctxWith(0);
  await w.widget.actions.nextStop(ctx);
  assert.equal(ctx.state.pick, 1);
  assert.ok(log.some((u) => u.endsWith("/arrivals/by_stop/B")));
  assert.equal(ctx.state.deps.length, 1);
});

test("nextStop wraps from the last stop back to the first", async () => {
  w.fetch = net([]);
  const ctx = ctxWith(2);
  await w.widget.actions.nextStop(ctx);
  assert.equal(ctx.state.pick, 0);
});

test("nextStop does nothing with fewer than two stops", async () => {
  const log = []; w.fetch = net(log);
  const ctx = ctxWith(0); ctx.state.near = ctx.state.near.slice(0, 1);
  await w.widget.actions.nextStop(ctx);
  assert.equal(ctx.state.pick, 0);
  assert.equal(log.length, 0);
});

test("refresh runs the full load", async () => {
  const log = []; w.fetch = net(log);
  w.location = { current: async () => ({ latitude: 38.68, longitude: -9.14, accuracy: 30 }) };
  const ctx = ctxWith(1);
  await w.widget.actions.refresh(ctx);
  assert.ok(log.some((u) => u.includes("/arrivals/by_stop/")));
});

test("timeline steps every 5 minutes for the first hour", () => {
  const t = w.widget.timeline({ now: NOW });
  assert.equal(t.length, 18);
  assert.equal(t[1].at - t[0].at, 300000);
});
