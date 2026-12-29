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
const DATA = "https://raw.githubusercontent.com/Dougloness92/carris-widget-live/main/data/"; // Carris Metropolitana
const LISBOA = DATA + "lisboa/"; // Carris (Lisbon city): stop ids start with "L", planned times only
const API = "https://api.carrismetropolitana.pt/v2";
const MAX_WALK = 800; // metres
const SITE = "https://www.carrismetropolitana.pt/stops/";

// meta.json lists the squares that exist. Never ask for one that does not: on the iPhone a single 4xx refuses the whole widget.
async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url.split("/").pop() + ": HTTP " + r.status);
  return r.json();
}
async function fetchTiles(ids, base = DATA) {
  const have = new Set((await getJson(base + "meta.json")).ids || []);
  return (await Promise.all(ids.filter((id) => have.has(id)).map((id) => getJson(base + "tiles/" + id + ".json")))).flatMap((x) => x.stops || []);
}

// Planned departures of a Carris Lisboa stop for the next 6 hours, in the shape of the arrivals API. A day's buses run past midnight.
async function timetable(id, nowMs) {
  const [meta, f] = await Promise.all([getJson(LISBOA + "meta.json"), getJson(LISBOA + "stops/" + id.slice(1) + ".json")]);
  const now = nowMs / 1000, out = [];
  if (!meta.days.some(([t0]) => t0 <= now && now < t0 + 90000)) throw new Error("timetable does not cover today");
  for (const [t0, services] of meta.days) {
    if (now < t0 - 21600 || now > t0 + 172800) continue;
    for (const [route, ...steps] of services.flatMap((x) => f.s[x] || [])) {
      let m = 0;
      for (const step of steps) {
        m += step;
        const t = t0 + m * 60;
        if (t > now - 60 && t < now + 21600) out.push({ line_id: f.r[route][0], headsign: f.r[route][1], scheduled_arrival_unix: t });
      }
    }
  }
  return out;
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
  // Two trips of a line with the same estimate are one bus (seen in the API). Keep 6 per line and destination, not the first 8
  // of all: iOS can take an hour to load again, and at a busy stop 8 buses are gone in minutes.
  const seen = new Set(), count = {};
  return live.sort((a, b) => a.t - b.t).filter((r) => {
    const k = r.line + "|" + r.dest;
    if (r.rt && seen.has(k + r.t)) return false;
    seen.add(k + r.t);
    return (count[k] = (count[k] || 0) + 1) <= 6;
  }).slice(0, 80).map((r) => {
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

const isLisboa = (stop) => String(stop.id).startsWith("L");
async function fetchRows(stop, now) {
  const arrivals = isLisboa(stop) ? await timetable(stop.id, now) : await getJson(API + "/arrivals/by_stop/" + stop.id);
  if (!Array.isArray(arrivals)) throw new Error("arrivals: unexpected payload");
  return buildRows(arrivals, now, new Set());
}

// Arrivals + alerts for the picked stop. With no bus there in the next hour, and no stop chosen by hand, the nearest one that has some.
async function loadStop(ctx) {
  const s = ctx.state, now = ctx.now, shown = s.shown;
  if (!s.near[s.pick]) { s.deps = []; s.notes = []; s.stopAt = now; return; }
  let rows = await fetchRows(s.near[s.pick], now);
  const soon = (x) => x.length > 0 && x[0].t - now < 3600000;
  if (!soon(rows) && !s.pin) {
    const all = await Promise.all(s.near.map((x, i) => (i === s.pick ? rows : fetchRows(x, now).catch(() => []))));
    const i = all.findIndex(soon);
    if (i >= 0) { s.pick = i; rows = all[i]; }
  }
  const stop = s.near[s.pick], list = isLisboa(stop) ? [] : await getJson(API + "/alerts").catch(() => null); // extra: never blocks the buses
  if (stop.id !== shown) { s.only = null; s.notes = []; }
  if (list) s.notes = alertsFor(list, stop.id, stop.lines, now);
  s.shown = stop.id;
  s.deps = rows;
  s.stopAt = now;
}

async function loadData(ctx) {
  const s = ctx.state;
  let p;
  try {
    p = await location.current({ maxAge: 30, precise: true });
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
  const a = s.anchor, moved = Math.min(250, Math.max(60, p.accuracy || 0)); // stops stand 100 m apart: 60 m matters, GPS noise does not
  if (!a || haversineM(a.lat, a.lon, lat, lon) > moved || ctx.now - a.at > 86400000) {
    // Only what is within a 10 minute walk (plus the error of the position): a farther stop is not "near you". The 3x3 squares cover it.
    const reach = MAX_WALK + Math.min(1000, p.accuracy > 150 ? p.accuracy : 0), wide = reach > 1000 ? 2 : 1;
    const ids = neighbours(tileId(lat, lon), wide), got = await Promise.all([DATA, LISBOA].map((b) => fetchTiles(ids, b).catch((e) => e)));
    const good = got.filter(Array.isArray);
    if (!good.length) throw got[0];
    s.near = nearestStops(good.flat(), lat, lon, 5).filter((x) => x.d <= reach);
    s.anchor = good.length === 2 ? { lat, lon, at: ctx.now } : null; // one index missing: search again next time
    s.pin = null;
  } else {
    s.near = s.near.map((x) => ({ ...x, d: haversineM(lat, lon, x.lat, x.lon) })).sort((x, y) => x.d - y.d);
  }
  s.pick = Math.max(0, s.near.findIndex((x) => x.id === s.pin));
  await loadStop(ctx);
}

// ---- design: "Instrument numeral" (obsidian, graphite, ivory, titanium, transit yellow) ----
// Carris Metropolitana identity: black ground, yellow for the brand (line plate, stop name, tint). Yellow means "Carris" only; "next 4-10 min" is amber.
const BRAND = "#FFD21F", BLACK = "#0B0B0B", INK = "#F4F6F5", GRAY = "#A7ACAB", LIT = "#2A2A2A", NEAR = "#FF9F43", GREEN = "#A3D9A5", ONGREEN = "#10301A", RED = "#EF6461";
const LEFT = { maxWidth: "infinity", frameAlign: "leading", textAlign: "leading" };
const EDGE = { frameAlign: "trailing" };
const ROOT = { containerBackground: BLACK, tint: BRAND, color: INK, lineGap: 3, padding: 4, maxWidth: "infinity", maxHeight: "infinity", spacing: 0, align: "leading" };
const HERO = 100;
const t = (s, font, weight, o = {}) => Text(String(s), { font, weight, color: INK, lineLimit: 1, ...o });
const second = (s, font, o = {}) => t(s, font, "regular", { color: GRAY, ...o });
const short = (s) => String(s).replace(/\s*\([^)]*\)/g, "").trim() || String(s); // "Cacilhas (Terminal) P10" -> "Cacilhas P10"
const round = (icon, label, action, hidden, value, o = {}) => Button({ action, hidden }, Icon(icon, { label, font: 17, color: GRAY, width: 32, height: 32, effect: { value }, ...o }));
// Movement after a tap: a new stop slides in from the side, a filter fades, new departures come up from below
const motion = (s, key) => {
  const id = [(s.near[s.pick] || {}).id, s.only || "", key].join("|");
  return { id, transition: s.move === "stop" ? "push:trailing" : s.move === "filter" ? "opacity" : "push:bottom", animation: { curve: "snappy", duration: 0.35, value: id } };
};
const hhmm = (ms, zone) => new Intl.DateTimeFormat("pt-PT", { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(ms);
const plate = (b) => ZStack({ width: 44, height: 24 }, RoundedRectangle({ radius: 6, fill: BRAND, width: 44, height: 24 }), t(b.line, 13, "bold", { monospacedDigit: true, color: BLACK }));
const mark = (b) => b.alert ? Icon("warning", { font: 17, color: RED, label: "Alerta de serviço" })
  : Icon(b.rt ? "broadcast" : "clock", { font: 17, color: GRAY, label: b.rt ? "Tempo real" : "Horário programado" });
// Departure time; the next ones get a 2 pt frame so the state is not colour alone
function when(b, zone) {
  const c = b.tone === "alert" ? RED : b.tone === "soon" ? GREEN : b.tone === "near" ? NEAR : GRAY;
  const x = t("às " + hhmm(b.t, zone), 13, "bold", { monospacedDigit: true, fixedSize: true, color: c, contentTransition: "numericText" });
  if (b.tone === "soon") return HStack({ background: GREEN, cornerRadius: 6, padding: { horizontal: 6, vertical: 2 } }, t("às " + hhmm(b.t, zone), 13, "bold", { monospacedDigit: true, fixedSize: true, color: ONGREEN }));
  return b.tone === "far" ? x : HStack({ border: { color: c, width: 2 }, cornerRadius: 6, padding: { horizontal: 6, vertical: 2 } }, x);
}

// What is left for each bus, counted by the phone itself; green pill when it is time to run
function numeral(b, now, font, zone) {
  const o = { font, weight: "bold", accentable: true, monospacedDigit: true, fixedSize: true, lineLimit: 1, height: Math.round(font * (font >= 40 ? 1.2 : 1.1)) };
  // Over an hour away: the clock time, since h:mm:ss is too wide and says less
  if (b.t - now >= 3600000) return HStack({ spacing: 4, align: "baseline" }, t("às", 13, "bold", { fixedSize: true, color: b.tone === "alert" ? RED : GRAY }), t(hhmm(b.t, zone), font, "bold", { ...o, color: b.tone === "alert" ? RED : INK }));
  const live = Text({ timerInterval: [Math.min(now, b.t - 1000), b.t], countsDown: true, ...o, color: b.tone === "soon" ? ONGREEN : b.tone === "alert" ? RED : b.tone === "near" ? NEAR : INK });
  return b.tone === "soon" ? HStack({ background: GREEN, cornerRadius: 10, padding: { horizontal: 8 } }, live) : live;
}

// Departures still to come, worked out for each picture. With 5 or more lines: only the next bus of each line and destination. With a filter: all buses of that line.
function board(ctx) {
  const s = ctx.state, now = ctx.now, flagged = new Set((s.notes || []).flatMap((a) => a.lines)), old = now - (s.stopAt || 0) > 900000;
  const live = (s.deps || []).filter((r) => r.t >= now - 30000), on = live.some((r) => r.line === s.only);
  const first = [...new Map([...live].reverse().map((r) => [r.line + "|" + r.dest, r])).values()];
  return live.filter((r) => (on ? r.line === s.only : first.length < 5 || first.includes(r))).slice(0, 24).map((r) => {
    const mins = Math.max(0, Math.round((r.t - now) / 60000)), alert = flagged.has(r.line);
    return { ...r, rt: r.rt && !old, on, mins, alert, tone: tone(mins, alert) };
  });
}
const linesOf = (s, now) => [...new Set((s.deps || []).filter((r) => r.t >= now - 30000).map((r) => r.line))].sort();

// Accuracy that the screen may trust: a fix older than 10 min counts as unknown, so no distance is drawn from it
const trust = (s, now) => (s.here && now - s.here.at <= 600000 ? s.here.acc : Infinity);

function where(s, now) {
  const st = s.near[s.pick];
  if (!st) return { url: SITE, name: "", meta: "", approx: false };
  const d = formatDistance(st.d, trust(s, now));
  // Carris Lisboa has no page for a stop: open it on the map
  const url = isLisboa(st) ? "https://maps.apple.com/?ll=" + st.lat + "," + st.lon + "&q=" + encodeURIComponent(st.name) : SITE + st.id;
  return { url, name: st.name, approx: !d.dist, meta: d.dist ? [d.dist, d.walk].filter(Boolean).join(" · ") : "Localização aproximada" };
}

widget = {
  layout: 2,
  initialState: { here: null, near: [], anchor: null, pick: 0, deps: [], notes: [], stopAt: 0, locOff: false, pin: null, shown: null, only: null, move: null }, refreshMinutes: 5,
  load: (ctx) => loadData(ctx),
  actions: {
    async refresh(ctx) { ctx.state.move = null; await loadData(ctx); },
    async nextStop(ctx) { const s = ctx.state; if (s.near.length < 2) return; s.move = "stop"; s.pick = (s.pick + 1) % s.near.length; s.pin = s.near[s.pick].id; await loadStop(ctx); },
    // all lines -> first line -> next line -> ... -> all lines
    async filterLine(ctx) { const l = linesOf(ctx.state, ctx.now); ctx.state.move = "filter"; ctx.state.only = l[l.indexOf(ctx.state.only) + 1] ?? null; },
  },
  leftOut: { small: ["refresh", "filterLine"] },
  // Two hours ahead, since iOS can load late: each picture comes right after a bus leaves if it can, but 5 minutes or more after the one before
  timeline(ctx) {
    const gone = ((ctx.state && ctx.state.deps) || []).map((r) => r.t + 31000).filter((x) => x > ctx.now), out = [];
    let last = gone.length && gone[0] < ctx.now + 300000 ? gone[0] : 0;
    if (last) out.push(last); else last = ctx.now;
    while (last < ctx.now + 7200000) {
      const step = last < ctx.now + 3600000 ? 300000 : 600000;
      last = gone.find((x) => x >= last + step && x < last + 2 * step) || last + step;
      out.push(last);
    }
    return out.map((at) => ({ at, state: {} }));
  },
  render(ctx) {
    const f = ctx.family, H = ctx.height, now = ctx.now, zone = ctx.timeZone, s = ctx.state;
    const all = board(ctx), top = all[0], wh = where(s, now), solo = s.near.length < 2;
    const nextEnd = round("arrow-right", "Paragem seguinte", "nextStop", solo, s.pick, EDGE), again = round("arrow-clockwise", "Atualizar", "refresh", false, s.stopAt, EDGE);
    const late = Math.floor((now - s.stopAt) / 60000), age = s.stopAt && late > 15 ? " · há " + (late < 60 ? late + " min" : Math.floor(late / 60) + " h") : "";
    const head = short(wh.name) + (age || (wh.approx ? " · aprox." : ""));
    const name = (font, lines = 1) => second(short(wh.name), font, { lineLimit: lines, lineGap: 0, privacy: true, color: BRAND, weight: "semibold", ...LEFT });
    if (!top) {
      const msg = !s.stopAt ? (s.locOff ? "Sem localização" : "A ler partidas") : !s.near.length ? f === "small" ? "Sem paragens a 800 m" : "Nenhuma paragem a menos de 800 m" : "Sem autocarros previstos";
      return VStack({ ...ROOT, spacing: 6 }, HStack({ spacing: 4, height: 32 }, Icon("clock", { font: 28, style: "duotone", color: GRAY, fill: LIT }), Spacer({ minLength: 0 }), nextEnd, again),
        Spacer({ minLength: 0 }), t(msg, f === "small" ? 15 : msg.length > 16 ? 20 : 28, "bold", { lineLimit: 4, ...LEFT }), f === "small" ? null : wh.name ? name(15) : s.stopAt ? second("Carris e Carris Metropolitana", 15, LEFT) : null);
    }
    const row = (b, h, first) => Link(wh.url, motion(s, b.line + b.dest + b.t), HStack({ spacing: 8, height: h, maxWidth: "infinity" }, plate(b),
      t(short(b.dest), 13, "semibold", { lineLimit: 2, ...LEFT }), HStack({ spacing: 6 }, first ? numeral(b, now, 20, zone) : when(b, zone), mark(b))));
    const sieve = Button({ action: "filterLine", hidden: linesOf(s, now).length < 2 }, Icon("funnel", { style: top.on ? "fill" : "regular", label: top.on ? "Filtrado por linha" : "Filtrar por linha", font: 17, color: top.on ? BRAND : GRAY, width: 32, height: 32, effect: { value: s.only || "" }, ...EDGE }));
    const long = short(wh.name).length > 16; // a long stop name takes 2 lines in small
    if (f === "small") return VStack({ ...ROOT, padding: { horizontal: 4 } }, HStack({ height: 32, spacing: 8 }, plate(top), mark(top), Spacer({ minLength: 0 }), nextEnd),
      VStack({ align: "leading", spacing: 0, maxWidth: "infinity", maxHeight: "infinity", ...motion(s, top.line + top.dest + top.t) }, numeral(top, now, 28, zone), Spacer({ minLength: 0 }),
        t(short(top.dest), 13, "semibold", { lineLimit: long ? 1 : 2, ...LEFT }), HStack({ padding: { top: long ? 4 : 6 }, maxWidth: "infinity" }, name(13, long ? 2 : 1))));
    if (f === "medium") return HStack({ ...ROOT, padding: { horizontal: 4, bottom: 4 }, spacing: 8, align: "top" },
      List({ id: "deps", spacing: 0 }, Header({ height: 32 }, second(head, head.length > 16 ? 13 : 15, { privacy: true, lineLimit: 2, lineGap: 0, color: BRAND, weight: "semibold", ...LEFT })), all.map((b, i) => row(b, (H - 68) / 2, i === 0))),
      VStack({ spacing: 8, width: 32, frameAlign: "topTrailing" }, nextEnd, again, sieve));
    // Large, extraLarge and iPad: the next bus on top, then the ones after it
    const xl = f === "extraLarge", wide = f === "extraWide", rest = all.slice(1), go = (...c) => Link(wh.url, ...c);
    const hero = HStack({ spacing: 16, height: HERO, align: "top", maxWidth: "infinity" },
      VStack({ align: "leading", spacing: 0, width: 160 }, HStack({ spacing: 8, height: 32 }, HStack({ spacing: 8 }, plate(top), mark(top)), Spacer({ minLength: 0 }), sieve, nextEnd), go(VStack({ align: "leading", ...motion(s, "n" + top.line + top.t) }, numeral(top, now, 48, zone)))),
      go(VStack({ align: "leading", spacing: 4, maxWidth: "infinity", ...motion(s, "d" + top.line + top.dest) }, t(short(top.dest), 13, "semibold", { lineLimit: 2, ...LEFT }), name(13, 2), second(age ? "Dados" + age.slice(2) : wh.meta, 13, { privacy: true, lineLimit: 2, ...LEFT }))));
    // Only in the largest sizes: the other nearby stops, with distance
    const cell = (x) => VStack({ align: "leading", spacing: 6, height: 40, maxWidth: "infinity", frameAlign: "leading" },
      t(short(x.name), 13, "semibold", { privacy: true }), second(formatDistance(x.d, trust(s, now)).dist || "—", 13, { privacy: true }));
    const others = s.near.filter((_, i) => i !== s.pick).slice(0, 4);
    const plats = VStack({ spacing: 8, height: 88, label: "Outras paragens perto" }, others.length ? [HStack({ spacing: 8 }, others.slice(0, 2).map(cell)), HStack({ spacing: 8 }, others.slice(2).map(cell))] : second("Sem outras paragens por perto", 13, LEFT));
    const alert = (s.notes || [])[0];
    const nt = HStack({ spacing: 12, height: 36, maxWidth: "infinity", align: "top" }, Icon(alert ? "warning" : "clock", { font: 17, color: alert ? RED : GRAY, label: alert ? "Alerta de serviço" : "Frequência" }),
      t(alert ? alert.title : top.freq ? "Linha " + top.line + ": a cada " + top.freq + " min" : isLisboa(s.near[s.pick]) ? "Horário previsto, sem tempo real" : "Serviço normal nesta paragem", 13, "semibold", { lineLimit: 2, ...LEFT }));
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
