export type LonLat = [number, number];
export type LinearRing = LonLat[];
export type PolygonCoords = LinearRing[];
export type MultiPolygonCoords = PolygonCoords[];

/**
 * Generates an approximate geodesic circle around a WGS84 point as a MultiPolygon.
 */
export function createCircleMultiPolygon(
  center: LonLat,
  radiusKm: number,
  steps = 64,
): MultiPolygonCoords {
  const safeRadius = Math.max(0.2, radiusKm);
  const earthRadiusKm = 6371;
  const latRad = (center[1] * Math.PI) / 180;
  const lonRad = (center[0] * Math.PI) / 180;
  const angularDist = safeRadius / earthRadiusKm;

  const ring: LinearRing = [];
  for (let i = 0; i <= steps; i++) {
    const bearing = (i / steps) * Math.PI * 2;
    const sinLat =
      Math.sin(latRad) * Math.cos(angularDist) +
      Math.cos(latRad) * Math.sin(angularDist) * Math.cos(bearing);
    const ptLat = Math.asin(Math.max(-1, Math.min(1, sinLat)));
    const ptLon =
      lonRad +
      Math.atan2(
        Math.sin(bearing) * Math.sin(angularDist) * Math.cos(latRad),
        Math.cos(angularDist) - Math.sin(latRad) * Math.sin(ptLat),
      );
    ring.push([
      Number(((ptLon * 180) / Math.PI).toFixed(6)),
      Number(((ptLat * 180) / Math.PI).toFixed(6)),
    ]);
  }
  return [[ring]];
}

/**
 * Standard ray-casting test for a point inside a linear ring (lon/lat).
 */
function pointInRing(pt: LonLat, ring: LinearRing): boolean {
  const [x, y] = pt;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersects =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function pointInMultiPolygon(pt: LonLat, mp: MultiPolygonCoords): boolean {
  for (const poly of mp) {
    if (!poly.length || !pointInRing(pt, poly[0])) continue;
    let inHole = false;
    for (let h = 1; h < poly.length; h++) {
      if (pointInRing(pt, poly[h])) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

export function getMultiPolygonBounds(
  mp: MultiPolygonCoords,
): [number, number, number, number] | null {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const poly of mp) {
    for (const ring of poly) {
      for (const [lon, lat] of ring) {
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
        if (lon < minLon) minLon = lon;
        if (lat < minLat) minLat = lat;
        if (lon > maxLon) maxLon = lon;
        if (lat > maxLat) maxLat = lat;
      }
    }
  }
  if (!Number.isFinite(minLon)) return null;
  return [minLon, minLat, maxLon, maxLat];
}

function normalizeRing(raw: unknown): LinearRing | null {
  if (!Array.isArray(raw) || raw.length < 3) return null;
  const ring: LinearRing = [];
  for (const p of raw) {
    if (!Array.isArray(p) || p.length < 2) continue;
    const lon = Number(p[0]);
    const lat = Number(p[1]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    if (lon < -180 || lon > 180 || lat < -90 || lat > 90) continue;
    ring.push([lon, lat]);
  }
  if (ring.length < 3) return null;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    ring.push([first[0], first[1]]);
  }
  return ring.length >= 4 ? ring : null;
}

export function geometryToMultiPolygon(geom: unknown): MultiPolygonCoords | null {
  if (!geom || typeof geom !== 'object') return null;
  const g = geom as { type?: unknown; coordinates?: unknown };
  if (g.type === 'Polygon' && Array.isArray(g.coordinates)) {
    const rings: PolygonCoords = [];
    for (const r of g.coordinates) {
      const norm = normalizeRing(r);
      if (norm) rings.push(norm);
    }
    return rings.length > 0 ? [rings] : null;
  }
  if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates)) {
    const polys: MultiPolygonCoords = [];
    for (const p of g.coordinates) {
      if (!Array.isArray(p)) continue;
      const rings: PolygonCoords = [];
      for (const r of p) {
        const norm = normalizeRing(r);
        if (norm) rings.push(norm);
      }
      if (rings.length > 0) polys.push(rings);
    }
    return polys.length > 0 ? polys : null;
  }
  return null;
}

/**
 * Extracts all Polygon / MultiPolygon geometries from any GeoJSON payload
 * (Geometry, Feature, or FeatureCollection) merged into a single MultiPolygon.
 */
export function extractMultiPolygonFromGeoJson(raw: unknown): MultiPolygonCoords | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as {
    type?: unknown;
    geometry?: unknown;
    features?: unknown[];
  };
  if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
    const merged: MultiPolygonCoords = [];
    for (const feat of obj.features) {
      const f = feat as { geometry?: unknown } | null;
      const mp = geometryToMultiPolygon(f?.geometry);
      if (mp) merged.push(...mp);
    }
    return merged.length > 0 ? merged : null;
  }
  if (obj.type === 'Feature') {
    return geometryToMultiPolygon(obj.geometry);
  }
  return geometryToMultiPolygon(raw);
}

/**
 * Computes a slightly padded convex hull polygon around a set of points (fallback
 * when a wilaya/commune has no uploaded administrative boundary polygon yet).
 */
export function computeConvexHullMultiPolygon(
  points: LonLat[],
  padKm = 4,
): MultiPolygonCoords | null {
  if (points.length === 0) return null;
  if (points.length === 1) return createCircleMultiPolygon(points[0], padKm, 32);

  const unique = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: LonLat, a: LonLat, b: LonLat) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

  const lower: LonLat[] = [];
  for (const p of unique) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: LonLat[] = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const p = unique[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  const hull = lower.concat(upper);
  if (hull.length < 3) {
    const mid: LonLat = [
      unique.reduce((s, p) => s + p[0], 0) / unique.length,
      unique.reduce((s, p) => s + p[1], 0) / unique.length,
    ];
    return createCircleMultiPolygon(mid, Math.max(padKm, 6), 36);
  }

  const cx = hull.reduce((s, p) => s + p[0], 0) / hull.length;
  const cy = hull.reduce((s, p) => s + p[1], 0) / hull.length;
  const padDegLat = padKm / 111.32;
  const padDegLon = padKm / (111.32 * Math.max(0.2, Math.cos((cy * Math.PI) / 180)));

  const expanded: LinearRing = hull.map(([lon, lat]) => {
    const dx = lon - cx;
    const dy = lat - cy;
    const len = Math.hypot(dx, dy) || 1;
    return [
      Number((lon + (dx / len) * padDegLon).toFixed(6)),
      Number((lat + (dy / len) * padDegLat).toFixed(6)),
    ];
  });
  expanded.push([expanded[0][0], expanded[0][1]]);
  return [[expanded]];
}
