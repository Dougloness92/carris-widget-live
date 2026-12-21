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

function neighbours(id, r = 1) {
  const [y, x] = id.split("_").map(Number);
  const out = [];
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) out.push((y + dy) + "_" + (x + dx));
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
const META_URL = "https://raw.githubusercontent.com/Dougloness92/carris-widget-live/main/data/meta.json";
const API = "https://api.carrismetropolitana.pt/v2";
const SITE = "https://www.carrismetropolitana.pt/stops/";

// meta.json lists the squares that exist. Never ask for one that does not: on the iPhone a single 4xx refuses the whole widget.
async function fetchTiles(ids) {
  const m = await fetch(META_URL);
  if (!m.ok) throw new Error("meta: HTTP " + m.status);
  const have = new Set((await m.json()).ids || []);
  const parts = await Promise.all(ids.filter((id) => have.has(id)).map(async (id) => {
    const r = await fetch(TILE_URL + id + ".json");
    if (!r.ok) throw new Error("tile " + id + ": HTTP " + r.status);
    return (await r.json()).stops || [];
  }));
  return parts.flat();
}

// Some areas tag line and route ids with an agency: "[BNA17]2029" -> "2029" (the stop index has the bare ids)
const bare = (id) => String(id).replace(/^\[[^\]]*\]/, "");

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
    live.push({ line: bare(a.line_id), dest: a.headsign || "", t: sec * 1000, rt: est != null, sch: a.scheduled_arrival_unix });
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
      if (l != null && lines.includes(bare(l))) hit.add(bare(l));
      const r = e.route_id ?? e.routeId;
      if (r != null) for (const ln of lines) if (bare(r) === ln || bare(r).startsWith(ln + "_")) hit.add(ln);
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
  if (!stop) { s.deps = []; s.notes = []; s.stopAt = ctx.now; return; }
  const [ra, rl] = await Promise.all([fetch(API + "/arrivals/by_stop/" + stop.id), fetch(API + "/alerts")]);
  if (!ra.ok) throw new Error("arrivals: HTTP " + ra.status);
  if (!rl.ok) throw new Error("alerts: HTTP " + rl.status);
  const arrivals = await ra.json();
  if (!Array.isArray(arrivals)) throw new Error("arrivals: unexpected payload");
  s.notes = alertsFor(await rl.json(), stop.id, stop.lines, ctx.now);
  s.deps = buildRows(arrivals, ctx.now, new Set(s.notes.flatMap((a) => a.lines)));
  s.stopAt = ctx.now;
}

async function loadData(ctx) {
  const s = ctx.state;
  let p;
  try {
    p = await location.current({ maxAge: 120, precise: true });
  } catch (e) {
    const had = s.near.length || s.deps.length;
    s.near = []; s.deps = []; s.notes = []; s.here = null; s.anchor = null; s.stopAt = 0; // never show a stale stop as "near you"
    s.locOff = true;
    if (had) return; // a throw saves no state, so the clearing must be returned, not thrown
    throw e;
  }
  s.locOff = false;
  const lat = p.latitude;
  const lon = p.longitude;
  s.here = { lat, lon, acc: p.accuracy, at: p.timestamp || ctx.now };
  const a = s.anchor;
  if (!a || haversineM(a.lat, a.lon, lat, lon) > 250 || ctx.now - a.at > 86400000) {
    s.near = nearestStops(await fetchTiles(neighbours(tileId(lat, lon))), lat, lon, 5);
    // nothing within the 3x3 guarantee (about 1 km): widen to 5x5 so a sparse area still gets its nearest stop
    if (!s.near.length || s.near[0].d > 1000) s.near = nearestStops(await fetchTiles(neighbours(tileId(lat, lon), 2)), lat, lon, 5);
    s.anchor = { lat, lon, at: ctx.now };
    s.pick = 0;
  } else {
    s.near = s.near.map((x) => ({ ...x, d: haversineM(lat, lon, x.lat, x.lon) }));
  }
  await loadStop(ctx);
}

// ---- design: "Instrument numeral" (obsidian, graphite, ivory, titanium, transit yellow) ----
// Carris Metropolitana identity: black ground, yellow for the brand (line plate, stop name, tint). Yellow means "Carris" only; "next 4-10 min" is amber.
const BRAND = "#FFD21F", BLACK = "#0B0B0B", INK = "#F4F6F5", GRAY = "#A7ACAB", WELL = "#1A1A1A", LIT = "#2A2A2A", NEAR = "#FF9F43", GREEN = "#A3D9A5", ONGREEN = "#10301A", RED = "#EF6461";
const LEFT = { maxWidth: "infinity", frameAlign: "leading", textAlign: "leading" };
const EDGE = { frameAlign: "trailing" };
const ROOT = { containerBackground: BLACK, tint: BRAND, color: INK, lineGap: 3, padding: 4, maxWidth: "infinity", maxHeight: "infinity", spacing: 0, align: "leading" };
const HERO = 100;
const t = (s, font, weight, o = {}) => Text(String(s), { font, weight, color: INK, lineLimit: 1, ...o });
const second = (s, font, o = {}) => t(s, font, "regular", { color: GRAY, ...o });
const short = (s) => String(s).replace(/\s*\([^)]*\)/g, "").trim() || String(s); // "Cacilhas (Terminal) P10" -> "Cacilhas P10"
const round = (icon, label, action, hidden, o = {}) => Button({ action, hidden }, Icon(icon, { label, font: 17, color: GRAY, width: 32, height: 32, ...o }));
const hhmm = (ms, zone) => new Intl.DateTimeFormat("pt-PT", { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(ms);
const plate = (l) => ZStack({ width: 44, height: 24 }, RoundedRectangle({ radius: 6, fill: BRAND, width: 44, height: 24 }), t(l, 13, "bold", { monospacedDigit: true, color: BLACK }));
const mark = (b) => b.alert ? Icon("warning", { font: 17, color: RED, label: "Alerta de serviço" })
  : Icon(b.rt ? "broadcast" : "clock", { font: 17, color: GRAY, label: b.rt ? "Tempo real" : "Horário programado" });
// Departure time; the next ones get a 2 pt frame so the state is not colour alone
function when(b, zone) {
  const c = b.tone === "alert" ? RED : b.tone === "soon" ? GREEN : b.tone === "near" ? NEAR : GRAY;
  const x = t("às " + hhmm(b.t, zone), 13, "bold", { monospacedDigit: true, fixedSize: true, color: c });
  if (b.tone === "soon") return HStack({ background: GREEN, cornerRadius: 6, padding: { horizontal: 6, vertical: 2 } }, t("às " + hhmm(b.t, zone), 13, "bold", { monospacedDigit: true, fixedSize: true, color: ONGREEN }));
  return b.tone === "far" ? x : HStack({ border: { color: c, width: 2 }, cornerRadius: 6, padding: { horizontal: 6, vertical: 2 } }, x);
}

// What is left for each bus, counted by the phone itself; green pill when it is time to run
function numeral(b, now, font) {
  const o = { font, weight: "bold", accentable: true, monospacedDigit: true, fixedSize: true, lineLimit: 1, height: Math.round(font * (font >= 40 ? 1.2 : 1.1)) };
  const live = Text({ timerInterval: [Math.min(now, b.t - 1000), b.t], countsDown: true, ...o, color: b.tone === "soon" ? ONGREEN : b.tone === "alert" ? RED : b.tone === "near" ? NEAR : INK });
  return b.tone === "soon" ? HStack({ background: GREEN, cornerRadius: 10, padding: { horizontal: 8 } }, live) : live;
}

// Departures still to come, recomputed at each picture so timeline entries drop buses that have gone
function board(ctx) {
  const now = ctx.now, flagged = new Set((ctx.state.notes || []).flatMap((a) => a.lines));
  return (ctx.state.deps || []).filter((r) => r.t >= now - 30000).map((r) => {
    const mins = Math.max(0, Math.round((r.t - now) / 60000)), alert = flagged.has(r.line);
    return { ...r, mins, alert, tone: tone(mins, alert) };
  });
}

// Accuracy that the screen may trust: a fix older than 10 min counts as unknown, so no distance is drawn from it
const trust = (s, now) => (s.here && now - s.here.at <= 600000 ? s.here.acc : Infinity);

function where(s, now) {
  const st = s.near[s.pick];
  if (!st) return { id: "", name: "", meta: "", approx: false };
  const d = formatDistance(st.d, trust(s, now));
  return { id: st.id, name: st.name, approx: !d.dist, meta: d.dist ? [d.dist, d.walk].filter(Boolean).join(" · ") : "Localização aproximada" };
}

widget = {
  layout: 2,
  initialState: { here: null, near: [], anchor: null, pick: 0, deps: [], notes: [], stopAt: 0, locOff: false }, refreshMinutes: 10,
  load: (ctx) => loadData(ctx),
  actions: {
    async refresh(ctx) { await loadData(ctx); },
    async nextStop(ctx) { const s = ctx.state; if (s.near.length < 2) return; s.pick = (s.pick + 1) % s.near.length; await loadStop(ctx); },
  },
  leftOut: { small: ["refresh"] },
  // Every 5 minutes for an hour: buses that left drop out and the colours follow the clock
  timeline(ctx) { const m0 = Math.floor(ctx.now / 300000) * 300000; return Array.from({ length: 12 }, (_, i) => ({ at: m0 + (i + 1) * 300000 + 1000, state: {} })); },
  render(ctx) {
    const f = ctx.family, H = ctx.height, now = ctx.now, zone = ctx.timeZone, s = ctx.state;
    const all = board(ctx), top = all[0], wh = where(s, now), solo = s.near.length < 2;
    const nextEnd = round("arrow-right", "Paragem seguinte", "nextStop", solo, EDGE), again = round("arrow-clockwise", "Atualizar", "refresh", false, EDGE);
    const name = (font) => second(short(wh.name), font, { privacy: true, color: BRAND, weight: "semibold", ...LEFT });
    if (!top) {
      const msg = !s.stopAt ? (s.locOff ? "Sem localização" : "A ler partidas") : !s.near.length ? "Sem paragens por perto" : "Sem autocarros previstos";
      return VStack({ ...ROOT, spacing: 6 }, HStack({ spacing: 4, height: 32 }, Icon("clock", { font: 28, style: "duotone", color: GRAY, fill: LIT }), Spacer({ minLength: 0 }), nextEnd, again),
        Spacer({ minLength: 0 }), t(msg, f === "small" ? 15 : msg.length > 16 ? 20 : 28, "bold", { lineLimit: 3, ...LEFT }), wh.name && f !== "small" ? name(15) : null);
    }
    const row = (b, h, first) => Link(SITE + wh.id, HStack({ spacing: 8, height: h, maxWidth: "infinity" }, plate(b.line),
      t(short(b.dest), 13, "semibold", { lineLimit: 2, ...LEFT }), HStack({ spacing: 6 }, first ? numeral(b, now, 20) : when(b, zone), mark(b))));
    if (f === "small") return VStack({ ...ROOT, padding: { horizontal: 4 } }, HStack({ height: 32, spacing: 8 }, plate(top.line), mark(top), Spacer({ minLength: 0 }), nextEnd),
      numeral(top, now, 28), Spacer({ minLength: 0 }), t(short(top.dest), 13, "semibold", { lineLimit: 2, ...LEFT }), HStack({ padding: { top: 6 }, maxWidth: "infinity" }, name(13)));
    if (f === "medium") return HStack({ ...ROOT, padding: { horizontal: 4, bottom: 4 }, spacing: 8, align: "top" },
      List({ id: "deps", spacing: 0 }, Header({ height: 32 }, second(short(wh.name) + (wh.approx ? " · aprox." : ""), 15, { privacy: true, minScale: 0.8, color: BRAND, weight: "semibold", ...LEFT })), all.map((b, i) => row(b, (H - 68) / 2, i === 0))),
      VStack({ spacing: 8, width: 32, frameAlign: "topTrailing" }, nextEnd, again));
    // Large, extraLarge and iPad: the next bus on top, then the ones after it
    const xl = f === "extraLarge", wide = f === "extraWide", rest = all.slice(1), go = (...c) => Link(SITE + wh.id, ...c);
    const hero = HStack({ spacing: 16, height: HERO, align: "top", maxWidth: "infinity" },
      VStack({ align: "leading", spacing: 0, width: 160 }, HStack({ spacing: 8, height: 32 }, HStack({ spacing: 8 }, plate(top.line), mark(top)), Spacer({ minLength: 0 }), nextEnd), go(numeral(top, now, 48))),
      go(VStack({ align: "leading", spacing: 4, maxWidth: "infinity" }, t(short(top.dest), 13, "semibold", { lineLimit: 2, ...LEFT }), name(13), second(wh.meta, 13, { privacy: true, lineLimit: 2, ...LEFT }))));
    // Only in the largest sizes: the other nearby stops, with distance
    const cell = (x) => VStack({ align: "leading", spacing: 6, padding: { horizontal: 8 }, height: 40, maxWidth: "infinity", background: WELL, cornerRadius: 10 },
      t(short(x.name), 13, "semibold", { privacy: true }), second(formatDistance(x.d, trust(s, now)).dist || "—", 13, { privacy: true }));
    const others = s.near.filter((_, i) => i !== s.pick).slice(0, 4);
    const plats = VStack({ spacing: 8, height: 88, label: "Outras paragens perto" }, others.length ? [HStack({ spacing: 8 }, others.slice(0, 2).map(cell)), HStack({ spacing: 8 }, others.slice(2).map(cell))] : second("Sem outras paragens por perto", 13, LEFT));
    const alert = (s.notes || [])[0];
    const nt = HStack({ spacing: 12, height: 36, maxWidth: "infinity", align: "top" }, Icon(alert ? "warning" : "check-circle", { font: 17, color: alert ? RED : GREEN, label: alert ? "Alerta de serviço" : "Sem alertas" }),
      t(alert ? alert.title : top.freq ? "Linha " + top.line + ": a cada " + top.freq + " min" : "Serviço normal nesta paragem", 13, "semibold", { lineLimit: 2, ...LEFT }));
    const listH = wide ? H - 40 : H - 40 - HERO - 12 - (xl ? 88 + 12 + 36 + 12 : 0), n = Math.max(1, Math.floor((listH - 32) / 40)), rh = (listH - 32) / n;
    const list = ZStack({ align: "topTrailing" }, List({ id: "deps", spacing: 0 }, Header({ height: 32, padding: { trailing: 32 } }, t(rest.length ? "Seguintes" : "Sem mais partidas", 17, "semibold", LEFT)),
      rest.map((b) => row(b, rh))), again);
    if (wide) return HStack({ ...ROOT, spacing: 32, align: "top" }, VStack({ align: "leading", spacing: 16, maxWidth: "infinity", maxHeight: "infinity" }, hero, plats, Spacer({ minLength: 0 }), nt), VStack({ maxWidth: "infinity", maxHeight: "infinity" }, list));
    return VStack({ ...ROOT, spacing: 12, padding: { horizontal: 4, top: 4, bottom: xl ? 4 : 0 } }, hero, xl ? plats : null, list, xl ? nt : null);
  },
  extraWide: (ctx) => widget.render(ctx),
  lockScreen: {
    circular: (ctx) => { const b = board(ctx)[0]; return VStack({ spacing: 0 }, Text(b ? b.line : "—", { font: 13, weight: "semibold", lineLimit: 1, minScale: 0.6 }), Text(b ? hhmm(b.t, ctx.timeZone) : "–", { font: 15, weight: "bold", lineLimit: 1, minScale: 0.6 })); },
    rectangular: (ctx) => { const b = board(ctx)[0]; return VStack({ align: "leading", spacing: 0, maxWidth: "infinity", frameAlign: "leading" },
      Text(b ? b.line + " às " + hhmm(b.t, ctx.timeZone) : "Carris", { font: 15, weight: "semibold", lineLimit: 1 }), Text(b ? short(b.dest) : "Sem partidas previstas", { font: 15, lineLimit: 2 })); },
    inline: (ctx) => { const b = board(ctx)[0]; return Text(b ? b.line + " às " + hhmm(b.t, ctx.timeZone) : "Sem autocarros", { lineLimit: 1, minScale: 0.6 }); },
  },
};
