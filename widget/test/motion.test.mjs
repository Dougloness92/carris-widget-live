import test from "node:test";
import assert from "node:assert/strict";
import { loadWidget, J } from "./load.mjs";

const w = loadWidget();
const NOW = 1_800_000_000_000, MIN = 60000;
const dep = (line, min) => ({ line, dest: "D" + line, t: NOW + min * MIN, rt: false });
const state = (o = {}) => ({ ...J(w.widget.initialState), near: [{ id: "A", name: "Rua A", lat: 0, lon: 0, d: 50, lines: [] }, { id: "B", name: "Rua B", lat: 0, lon: 0, d: 90, lines: [] }],
  deps: [dep("1", 5), dep("2", 9), dep("1", 20)], stopAt: NOW, ...o });
const nodes = (n, out = []) => { if (Array.isArray(n)) n.forEach((x) => nodes(x, out)); else if (n && n.type) { out.push(n); n.args.forEach((x) => nodes(x, out)); } return out; };
const props = (n) => Object.assign({}, ...n.args.filter((a) => a && typeof a === "object" && !Array.isArray(a) && !a.type));
const render = (family, s) => nodes(w.widget.render({ family, now: NOW, state: s, width: 342, height: family === "large" ? 358 : 162, timeZone: "Europe/Lisbon" }));
const rows = (s, family = "medium") => render(family, s).filter((n) => n.type === "Link").map(props).filter((p) => p.transition);
const icon = (s, label) => props(render("large", s).find((n) => n.type === "Icon" && n.args[1]?.label === label));

test("next stop slides sideways, filter fades, anything else comes from below", () => {
  const kind = (move) => [...new Set(rows(state({ move })).map((p) => p.transition))];
  assert.deepEqual(kind("stop"), ["push:trailing"]);
  assert.deepEqual(kind("filter"), ["opacity"]);
  assert.deepEqual(kind(null), ["push:bottom"]);
});

test("each row has an identity that changes with the stop and the bus", () => {
  const ids = (s) => rows(s).map((p) => p.id);
  const a = ids(state()), b = ids(state({ pick: 1 }));
  assert.equal(new Set(a).size, a.length);
  assert.ok(a.every((id) => !b.includes(id)));
});

test("the actions say which movement to use", async () => {
  const s = state(), ctx = { state: s, now: NOW };
  await w.widget.actions.filterLine(ctx);
  assert.equal(s.move, "filter");
  w.fetch = async () => ({ ok: true, status: 200, json: async () => [] });
  await w.widget.actions.nextStop(ctx);
  assert.equal(s.move, "stop");
});

test("the button icons bounce when what they control changes", () => {
  assert.equal(icon(state({ stopAt: NOW }), "Atualizar").effect.value, NOW);
  assert.equal(icon(state({ pick: 1 }), "Paragem seguinte").effect.value, 1);
  assert.equal(icon(state({ only: "1" }), "Filtrado por linha").effect.value, "1");
});

test("small size moves too", () => {
  assert.ok(render("small", state({ move: "stop" })).some((n) => props(n).transition === "push:trailing"));
});
