import test from "node:test";
import assert from "node:assert/strict";
import { loadWidget, J } from "./load.mjs";

const w = loadWidget();
const NOW = 1_800_000_000_000;
const S = NOW / 1000;

const META = { ids: ["3868_-732"] };
const ok = (body) => ({ ok: true, status: 200, json: async () => body });

test("fetchTiles asks only for squares that meta lists, never a missing file", async () => {
  const log = [];
  w.fetch = async (u) => {
    log.push(u);
    if (u.endsWith("/data/meta.json")) return ok(META);
    if (u.endsWith("3868_-732.json")) return ok({ stops: [["021007", "Cacilhas", 38.68, -9.14, ["3001"]]] });
    throw new Error("requested a square that meta does not list: " + u);
  };
  assert.equal((await w.fetchTiles(w.neighbours("3868_-732"))).length, 1);
  assert.equal(log.filter((u) => u.includes("/data/tiles/")).length, 1);
});

test("fetchTiles throws on 500", async () => {
  w.fetch = async () => ({ ok: false, status: 500 });
  await assert.rejects(w.fetchTiles(["3868_-732"]));
});

test("buildRows drops observed and past arrivals", () => {
  const rows = w.buildRows([
    { line_id: "3001", headsign: "Almada", scheduled_arrival_unix: S - 120, estimated_arrival_unix: null, observed_arrival_unix: null },
    { line_id: "3001", headsign: "Almada", scheduled_arrival_unix: S + 60, estimated_arrival_unix: S + 90, observed_arrival_unix: S + 80 },
    { line_id: "3005", headsign: "Seixal", scheduled_arrival_unix: S + 300, estimated_arrival_unix: null, observed_arrival_unix: null },
  ], NOW, new Set());
  assert.equal(rows.length, 1);
  assert.deepEqual(J([rows[0].line, rows[0].rt, rows[0].mins, rows[0].tone]), ["3005", false, 5, "near"]);
});

test("buildRows uses estimate when present and computes frequency", () => {
  const a = (sch, est) => ({ line_id: "3001", headsign: "Almada", scheduled_arrival_unix: S + sch, estimated_arrival_unix: est == null ? null : S + est, observed_arrival_unix: null });
  const rows = w.buildRows([a(120, 150), a(900, null), a(1680, null)], NOW, new Set(["3001"]));
  assert.equal(rows[0].rt, true);
  assert.equal(rows[0].mins, 3);
  assert.equal(rows[0].tone, "alert");
  assert.equal(rows[0].freq, 13);
});

test("buildRows shows no frequency with fewer than 3 arrivals and keeps 6 per line and destination", () => {
  const a = (k) => ({ line_id: "3535", headsign: "X", scheduled_arrival_unix: S + 60 * k, estimated_arrival_unix: null, observed_arrival_unix: null });
  assert.equal(w.buildRows([a(5), a(15)], NOW, new Set())[0].freq, null);
  assert.equal(w.buildRows(Array.from({ length: 12 }, (_, i) => a(i + 1)), NOW, new Set()).length, 6);
});

test("alertsFor matches stop or its lines, both casings", () => {
  const alerts = [
    { informed_entity: [{ route_id: "3001_0" }], header_text: { translation: [{ language: "pt", text: "Desvio" }] } },
    { informedEntity: [{ stopId: "021007" }], header_text: { translation: [{ language: "en", text: "Works" }] } },
    { informed_entity: [{ stop_id: "999999" }], header_text: { translation: [{ text: "Outro" }] } },
  ];
  assert.deepEqual(J(w.alertsFor(alerts, "021007", ["3001"], NOW).map((a) => a.title)), ["Desvio", "Works"]);
});

test("alertsFor accepts {entity:[{alert}]}, honours active_period and flags lines", () => {
  const mk = (period) => ({ alert: { active_period: period, informed_entity: [{ line_id: "3001" }], header_text: { translation: [{ language: "pt", text: "Greve" }] } } });
  const r = w.alertsFor({ entity: [mk([{ start: S - 100, end: S + 100 }]), mk([{ start: S + 500, end: S + 900 }])] }, "021007", ["3001", "3005"], NOW);
  assert.equal(r.length, 1);
  assert.deepEqual(J(r[0].lines), ["3001"]);
});

// ---- loadData ----
const fresh = () => ({ state: { here: null, near: [], anchor: null, pick: 0, deps: [], notes: [], stopAt: 0 }, now: NOW });
const here = { latitude: 38.6877, longitude: -9.1470, accuracy: 30 };

function net(log) {
  return async (u) => {
    log.push(u);
    if (u.endsWith("/data/meta.json")) return ok(META);
    if (u.includes("/data/tiles/")) {
      if (!u.endsWith("3868_-732.json")) throw new Error("requested a square that meta does not list: " + u);
      return ok({ stops: [["021007", "Cacilhas (Terminal)", 38.687606, -9.147014, ["3001"]]] });
    }
    if (u.includes("/arrivals/by_stop/021007")) {
      return { ok: true, status: 200, json: async () => [{ line_id: "3001", headsign: "Almada", scheduled_arrival_unix: S + 300, estimated_arrival_unix: null, observed_arrival_unix: null }] };
    }
    if (u.endsWith("/alerts")) return { ok: true, status: 200, json: async () => [] };
    return { ok: false, status: 500 };
  };
}

test("loadData finds the nearest stop and its buses", async () => {
  const log = []; w.fetch = net(log); w.location = { current: async () => here };
  const ctx = fresh();
  await w.loadData(ctx);
  assert.equal(ctx.state.near[0].id, "021007");
  assert.equal(ctx.state.deps.length, 1);
  assert.equal(log.filter((u) => u.includes("/data/tiles/")).length, 1);
});

test("loadData does not search tiles again when moved under 60 m", async () => {
  const log = []; w.fetch = net(log); w.location = { current: async () => here };
  const ctx = fresh();
  await w.loadData(ctx);
  w.location = { current: async () => ({ ...here, latitude: here.latitude + 0.0004 }) };
  ctx.now += 60_000;
  await w.loadData(ctx);
  assert.equal(log.filter((u) => u.includes("/data/tiles/")).length, 1);
  assert.equal(log.filter((u) => u.includes("/arrivals/")).length, 2);
});

test("loadData outside the network asks for no square at all and gives the empty state", async () => {
  const log = []; w.fetch = net(log);
  w.location = { current: async () => ({ latitude: 41.15, longitude: -8.61, accuracy: 30 }) };
  const ctx = fresh();
  await w.loadData(ctx);
  assert.deepEqual(J([ctx.state.near, ctx.state.deps, ctx.state.notes]), [[], [], []]);
  assert.equal(log.filter((u) => u.includes("/data/tiles/")).length, 0);
  assert.equal(log.filter((u) => u.includes("/arrivals/")).length, 0);
  assert.ok(ctx.state.stopAt > 0); // "Sem paragens por perto", not "A ler partidas"
});

test("loadData clears old data and returns (no throw, so the clearing is saved) when location is refused", async () => {
  w.fetch = net([]); w.location = { current: async () => here };
  const ctx = fresh();
  await w.loadData(ctx);
  w.location = { current: async () => { throw new Error("denied"); } };
  await w.loadData(ctx);
  assert.deepEqual(J([ctx.state.near, ctx.state.deps]), [[], []]);
  assert.equal(ctx.state.stopAt, 0);
  assert.equal(ctx.state.locOff, true); // the screen says "Sem localização" instead of "A ler partidas"
});

test("loadData rethrows a refused location when there is nothing to clear", async () => {
  w.location = { current: async () => { throw new Error("denied"); } };
  await assert.rejects(w.loadData(fresh()), /denied/);
});

test("loadData keeps the age of the location fix", async () => {
  w.fetch = net([]); w.location = { current: async () => ({ ...here, timestamp: NOW - 3_600_000 }) };
  const ctx = fresh();
  await w.loadData(ctx);
  assert.equal(ctx.state.here.at, NOW - 3_600_000);
});

test("loadData throws when arrivals payload is not a list", async () => {
  w.fetch = async (u) => u.endsWith("/data/meta.json") ? ok(META)
    : u.includes("/data/tiles/") ? ok({ stops: [["021007", "C", 38.687606, -9.147014, ["3001"]]] })
    : ok({ error: "x" });
  w.location = { current: async () => here };
  await assert.rejects(w.loadData(fresh()), /arrivals/);
});

// ---- approximate or old location is said on screen ----
const texts = (n, out = []) => { if (typeof n === "string") out.push(n); else if (Array.isArray(n)) n.forEach((x) => texts(x, out)); else if (n && typeof n === "object") Object.values(n).forEach((x) => texts(x, out)); return out; };
const rctx = (family, h, hereState) => ({ family, height: h, width: 342, now: NOW, timeZone: "Europe/Lisbon", state: { here: hereState, near: [{ id: "021007", name: "Cacilhas (Terminal) P10", lat: 38.68, lon: -9.14, lines: ["3001"], d: 120 }], anchor: null, pick: 0, stopAt: NOW, notes: [], deps: [{ line: "3001", dest: "Almada", t: NOW + 600000, rt: false, freq: null }] } });

test("medium says the location is approximate when accuracy is about 1 km", () => {
  const all = texts(w.widget.render(rctx("medium", 162, { lat: 38.68, lon: -9.14, acc: 1000, at: NOW }))).join("|");
  assert.match(all, /aprox\./);
});

test("medium says the location is approximate when the fix is old, and not when it is fresh", () => {
  assert.match(texts(w.widget.render(rctx("medium", 162, { lat: 38.68, lon: -9.14, acc: 30, at: NOW - 3_600_000 }))).join("|"), /aprox\./);
  assert.doesNotMatch(texts(w.widget.render(rctx("medium", 162, { lat: 38.68, lon: -9.14, acc: 30, at: NOW }))).join("|"), /aprox\./);
});

test("large hides distance for an old fix and says Localização aproximada", () => {
  const all = texts(w.widget.render(rctx("large", 358, { lat: 38.68, lon: -9.14, acc: 30, at: NOW - 3_600_000 }))).join("|");
  assert.match(all, /Localização aproximada/);
  assert.doesNotMatch(all, /a pé/);
});

// ---- which squares are really asked for ----
const tileUrls = (log) => log.filter((u) => u.includes("/data/tiles/")).map((u) => u.split("/").pop().replace(".json", ""));
const world = (ids, stopsByTile, log) => async (u) => {
  log.push(u);
  if (u.endsWith("/data/meta.json")) return ok({ ids });
  if (u.includes("/data/tiles/")) return ok({ stops: stopsByTile[u.split("/").pop().replace(".json", "")] || [] });
  if (u.includes("/arrivals/")) return ok([]);
  if (u.endsWith("/alerts")) return ok([]);
  return { ok: false, status: 500 };
};

test("a person 20 m from the east edge of a square gets the stop of the neighbour square", async () => {
  // tile 3868_-732 spans lon -9.15 .. -9.1375; the person stands at -9.1377, the stop is just across the edge
  const log = [];
  w.fetch = world(["3868_-732", "3868_-731"], { "3868_-731": [["E1", "Across the edge", 38.6877, -9.1373, ["3001"]]], "3868_-732": [["W1", "Far inside", 38.6877, -9.1499, ["3002"]]] }, log);
  w.location = { current: async () => ({ latitude: 38.6877, longitude: -9.1377, accuracy: 20 }) };
  const ctx = fresh(); await w.loadData(ctx);
  assert.deepEqual(J(tileUrls(log).sort()), ["3868_-731", "3868_-732"]);
  assert.equal(ctx.state.near[0].id, "E1");
});

test("when nothing is within 1 km the search widens to 5x5 and finds the farther stop", async () => {
  const log = [];
  w.fetch = world(["3868_-730"], { "3868_-730": [["FAR", "Far away", 38.6877, -9.1220, ["3001"]]] }, log);
  w.location = { current: async () => ({ latitude: 38.6877, longitude: -9.1470, accuracy: 20 }) };
  const ctx = fresh(); await w.loadData(ctx);
  assert.equal(ctx.state.near[0].id, "FAR");
  assert.deepEqual(J(tileUrls(log)), ["3868_-730"]);
});

// ---- the API prefixes line and route ids of some areas with an agency tag: "[BNA17]2029" ----
test("buildRows shows the line without the agency tag", () => {
  const S = Math.floor(NOW / 1000);
  const rows = w.buildRows([{ line_id: "[BNA17]2029", headsign: "Moscavide", scheduled_arrival_unix: S + 600, estimated_arrival_unix: null, observed_arrival_unix: null }], NOW, new Set());
  assert.equal(rows[0].line, "2029");
});

test("alertsFor matches a tagged route id and a tagged line id to the bare line of the stop", () => {
  const al = [
    { informed_entity: [{ route_id: "[BNA17]2029_0" }], header_text: { translation: [{ language: "pt", text: "A" }] } },
    { informed_entity: [{ line_id: "[BNA17]2029" }], header_text: { translation: [{ language: "pt", text: "B" }] } },
  ];
  const r = w.alertsFor(al, "070587", ["2029"], NOW);
  assert.deepEqual(J(r.map((x) => x.title)), ["A", "B"]);
  assert.deepEqual(J(r[0].lines), ["2029"]);
});
