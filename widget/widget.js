// carris-widget-live — Transit Perto
// Geo core: tile grid (same maths as builder/grid.py), distances, tones.
const TILE_LAT = 0.01;
const TILE_LON = 0.0125;

function tileId(lat, lon) {
  // toFixed(9) absorbs float noise so 38.70/0.01 is 3870, not 3869.9999999
  const y = Math.floor(Number((lat / TILE_LAT).toFixed(9)));
  const x = Math.floor(Number((lon / TILE_LON).toFixed(9)));
  return y + "_" + x;
}

function neighbours(id) {
  const [y, x] = id.split("_").map(Number);
  const out = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) out.push((y + dy) + "_" + (x + dx));
  return out;
}

function haversineM(aLat, aLon, bLat, bLon) {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLon = (bLon - aLon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

function nearestStops(stops, lat, lon, n = 5) {
  return stops
    .map(([id, name, sLat, sLon, lines]) => ({ id, name, lat: sLat, lon: sLon, lines, d: haversineM(lat, lon, sLat, sLon) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, n);
}

function formatDistance(d, accuracy) {
  let dist = null;
  let walk = null;
  if (accuracy <= 150) {
    const r = Math.round(d / 10) * 10;
    dist = r >= 1000 ? (d / 1000).toFixed(1).replace(".", ",") + " km" : r + " m";
  }
  if (accuracy <= 100) walk = Math.max(1, Math.ceil(d / 80)) + " min a pé";
  return { dist, walk };
}

function tone(mins, alert) {
  if (alert) return "alert";
  if (mins <= 3) return "soon";
  if (mins <= 10) return "near";
  return "far";
}

// ---- data: tiles, arrivals, alerts ----
const TILE_URL = "https://raw.githubusercontent.com/Dougloness92/carris-widget-live/main/data/tiles/";
const API = "https://api.carrismetropolitana.pt/v2";
const SITE = "https://www.carrismetropolitana.pt/stops/";

async function fetchTiles(ids) {
  const parts = await Promise.all(ids.map(async (id) => {
    const r = await fetch(TILE_URL + id + ".json");
    if (r.status === 404) return []; // no file = no stops in that square
    if (!r.ok) throw new Error("tile " + id + ": HTTP " + r.status);
    return (await r.json()).stops || [];
  }));
  return parts.flat();
}

function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function buildRows(arrivals, nowMs, alertLines) {
  const live = [];
  for (const a of arrivals) {
    if (a.observed_arrival_unix != null) continue; // already passed
    const est = a.estimated_arrival_unix;
    const sec = est != null ? est : a.scheduled_arrival_unix;
    if (sec == null || sec * 1000 < nowMs - 30000) continue;
    live.push({ line: String(a.line_id), dest: a.headsign || "", t: sec * 1000, rt: est != null, sch: a.scheduled_arrival_unix });
  }
  const sched = {};
  for (const r of live) if (r.sch != null) (sched[r.line] = sched[r.line] || []).push(r.sch);
  const freq = (line) => {
    const ts = (sched[line] || []).sort((a, b) => a - b);
    if (ts.length < 3) return null;
    return Math.round(median(ts.slice(1).map((x, i) => (x - ts[i]) / 60)));
  };
  return live.sort((a, b) => a.t - b.t).slice(0, 8).map((r) => {
    const mins = Math.max(0, Math.round((r.t - nowMs) / 60000));
    return { line: r.line, dest: r.dest, t: r.t, rt: r.rt, mins, tone: tone(mins, alertLines.has(r.line)), freq: freq(r.line) };
  });
}

function alertsFor(alerts, stopId, lines, nowMs) {
  const list = Array.isArray(alerts) ? alerts : (alerts && alerts.entity) || [];
  const ms = (v) => (v > 1e12 ? v : v * 1000);
  const out = [];
  for (const item of list) {
    const al = item.alert || item;
    const periods = al.active_period || al.activePeriod || [];
    if (periods.length && !periods.some((p) => (p.start == null || ms(p.start) <= nowMs) && (p.end == null || nowMs <= ms(p.end)))) continue;
    let stopHit = false;
    const hit = new Set();
    for (const e of al.informed_entity || al.informedEntity || []) {
      const s = e.stop_id ?? e.stopId;
      if (s != null && String(s) === String(stopId)) stopHit = true;
      const l = e.line_id ?? e.lineId;
      if (l != null && lines.includes(String(l))) hit.add(String(l));
      const r = e.route_id ?? e.routeId;
      if (r != null) for (const ln of lines) if (String(r) === ln || String(r).startsWith(ln + "_")) hit.add(ln);
    }
    if (!stopHit && !hit.size) continue;
    const ht = al.header_text || al.headerText;
    const tr = (ht && ht.translation) || [];
    const pick = tr.find((x) => String(x.language || "").startsWith("pt")) || tr[0];
    out.push({ lines: stopHit ? [...lines] : [...hit], title: (pick && pick.text) || "Alerta de serviço" });
    if (out.length === 4) break;
  }
  return out;
}

// Arrivals + alerts for the picked stop (also used by the "next stop" button).
async function loadStop(ctx) {
  const s = ctx.state;
  const stop = s.near[s.pick];
  if (!stop) { s.rows = []; s.alerts = []; s.stopAt = ctx.now; return; }
  const [ra, rl] = await Promise.all([fetch(API + "/arrivals/by_stop/" + stop.id), fetch(API + "/alerts")]);
  if (!ra.ok) throw new Error("arrivals: HTTP " + ra.status);
  if (!rl.ok) throw new Error("alerts: HTTP " + rl.status);
  const arrivals = await ra.json();
  if (!Array.isArray(arrivals)) throw new Error("arrivals: unexpected payload");
  s.alerts = alertsFor(await rl.json(), stop.id, stop.lines, ctx.now);
  s.rows = buildRows(arrivals, ctx.now, new Set(s.alerts.flatMap((a) => a.lines)));
  s.stopAt = ctx.now;
}

async function loadData(ctx) {
  const s = ctx.state;
  let p;
  try {
    p = await location.current({ maxAge: 120, precise: true });
  } catch (e) {
    s.near = []; s.rows = []; s.alerts = []; s.here = null; s.anchor = null; // never show a stale stop as "near you"
    throw e;
  }
  const lat = p.latitude;
  const lon = p.longitude;
  s.here = { lat, lon, acc: p.accuracy, at: ctx.now };
  const a = s.anchor;
  if (!a || haversineM(a.lat, a.lon, lat, lon) > 250 || ctx.now - a.at > 86400000) {
    s.near = nearestStops(await fetchTiles(neighbours(tileId(lat, lon))), lat, lon, 5);
    s.anchor = { lat, lon, at: ctx.now };
    s.pick = 0;
  } else {
    s.near = s.near.map((x) => ({ ...x, d: haversineM(lat, lon, x.lat, x.lon) }));
  }
  await loadStop(ctx);
}
