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
