// Plugins: Skatter, Components onto Faces, PlaceMaker, TopoShaper, Curic Section, OpenCutList.
import * as THREE from 'three';
import * as K from './kit.js';
import { Entities, nid, addEdgeRaw as addEdge, addFace as addFaceRaw } from '../core/model.js';
import { trianglesToFaces, entsBox, selectionBox, facesAsCutters, instanceCutters, intersectFaces } from '../core/ops.js';
import { V3, area2 } from '../core/geom.js';
import { buildComponent } from '../core/library.js';

const Z = new V3(0, 0, 1);
const deg = (d) => (d * Math.PI) / 180;
const instKey = (inst) => 'i' + inst.id;

// ================================================================ shared
// triangles of the faces inside an instance (recursive), in the coordinates given by m
function instTris(model, inst, m, out = []) {
  const d = model.defs.get(inst.def); if (!d) return out;
  out.push(...K.faceTris(d.ents, [...d.ents.faces.values()].filter((f) => !f.hidden), m));
  for (const i of d.ents.insts.values()) if (!i.hidden) instTris(model, i, m.clone().multiply(i.m), out);
  return out;
}
// linear part (rotation / scale) of a matrix
const linearOf = (m) => m.clone().setPosition(0, 0, 0);

// ================================================================ Skatter
// Area-weighted random points on triangles, optional minimum spacing (Poisson-ish rejection).
export function scatterPoints(tris, count, rnd, minDist = 0) {
  const cum = []; let tot = 0;
  for (const t of tris) { tot += t.area; cum.push(tot); }
  if (!tot || count <= 0) return [];
  const out = [], cell = minDist > 0 ? minDist : 0, grid = new Map();
  const gk = (p) => Math.floor(p.x / cell) + ',' + Math.floor(p.y / cell) + ',' + Math.floor(p.z / cell);
  const near = (p) => {
    const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell), cz = Math.floor(p.z / cell);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
      for (const q of grid.get((cx + i) + ',' + (cy + j) + ',' + (cz + k)) || []) if (q.distanceTo(p) < minDist) return true;
    }
    return false;
  };
  const maxTry = count * 30;
  for (let tries = 0; out.length < count && tries < maxTry; tries++) {
    const r = rnd() * tot;
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < r) lo = mid + 1; else hi = mid; }
    const t = tris[lo];
    let u = rnd(), v = rnd(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const p = t.a.clone().addScaledVector(t.b.clone().sub(t.a), u).addScaledVector(t.c.clone().sub(t.a), v);
    if (cell) { if (near(p)) continue; const k = gk(p); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(p); }
    const n = t.n.clone().normalize(); if (n.z < -1e-3) n.negate(); // ground faces often face down: scatter on top
    out.push({ p, n });
  }
  return out;
}

function shrubDef(model, mat) {
  const ents = new Entities();
  let g = new THREE.IcosahedronGeometry(600, 1); if (g.index) g = g.toNonIndexed();
  g.scale(1, 1, 0.75); g.translate(0, 0, 430);
  trianglesToFaces(ents, g.attributes.position.array, { mat, smoothDeg: 40 });
  const def = { id: nid(), name: 'Shrub', desc: 'Low shrub, Ø1.2 m', group: false, faceCam: false, ents, libId: 'shrub' };
  model.defs.set(def.id, def);
  return def;
}
function libDef(app, id) {
  const model = app.model;
  const found = [...model.defs.values()].find((d) => d.libId === id);
  if (found) return found;
  if (id === 'shrub') return shrubDef(model, K.libMat(app, 'Colors', 'Green'));
  const d = buildComponent(model, id); app.matVersion++;
  return d;
}

export function skScatter(app) {
  const x = K.S(app);
  const hasInst = x.insts.length > 0;
  K.form(app, 'Skatter — Scatter onto Faces', [
    { k: 'src', label: 'Scatter', type: 'sel', v: hasInst ? 'sel' : 'tree', opts: [['sel', 'Selected component (first)'], ['tree', 'Library › Tree'], ['shrub', 'Library › Shrub'], ['person', 'Library › Person'], ['car', 'Library › Car']] },
    { k: 'mode', label: 'Amount by', type: 'sel', v: 'count', opts: [['count', 'Count'], ['density', 'Density (per m²)']] },
    { k: 'count', label: 'Count', type: 'int', v: 40, min: 1, max: 5000 },
    { k: 'density', label: 'Density per m²', type: 'num', v: 0.05, min: 0 },
    { k: 'spacing', label: 'Min. spacing', type: 'len', v: 1500, min: 0 },
    { k: 'rot', label: 'Random rotation °', type: 'num', v: 360, min: 0, max: 360 },
    { k: 'smin', label: 'Scale min %', type: 'num', v: 80, min: 1 },
    { k: 'smax', label: 'Scale max %', type: 'num', v: 120, min: 1 },
    { k: 'align', label: 'Align to face normal', type: 'chk', v: false },
    { k: 'slope', label: 'Keep upright above slope °', type: 'num', v: 30, min: 0, max: 90 },
    { k: 'seed', label: 'Seed', type: 'int', v: 1 },
  ], (o) => doScatter(app, o), { key: 'place:skScatter', intro: 'Select the faces (or groups) to scatter on — plus, optionally, the component to scatter. Everything goes into one "Skatter" group.' });
}
export function doScatter(app, o) {
  const x = K.S(app), model = app.model;
  let source = null;
  if (o.src === 'sel') { source = x.insts[0]; if (!source) { app.toast('Select a component to scatter, or pick a library item.'); return; } }
  const tris = K.faceTris(x.ents, x.faces);
  for (const inst of x.insts) if (inst !== source) instTris(model, inst, inst.m.clone(), tris);
  if (!tris.length) { app.toast('Select the faces (or groups) to scatter onto.'); return; }
  const area = tris.reduce((s, t) => s + t.area, 0);
  const count = Math.min(5000, Math.max(1, o.mode === 'density' ? Math.round((o.density * area) / 1e6) : o.count));
  const rnd = K.rng(o.seed || 1);
  const pts = scatterPoints(tris, count, rnd, o.spacing || 0);
  if (!pts.length) { app.toast('No room to scatter — lower the spacing.'); return; }
  const origin = new V3(Infinity, Infinity, Infinity); for (const t of pts) origin.min(t.p);
  let g;
  app.commit('Skatter', () => {
    const def = source ? model.defs.get(source.def) : libDef(app, o.src);
    const L = source ? linearOf(source.m) : new THREE.Matrix4();
    const smin = Math.min(o.smin, o.smax) / 100, smax = Math.max(o.smin, o.smax) / 100;
    g = K.addGroup(app, 'Skatter', (ents) => {
      for (const { p, n } of pts) {
        const slope = Math.acos(Math.min(1, Math.abs(n.z))) * 180 / Math.PI;
        const q = new THREE.Quaternion();
        if (o.align && slope <= o.slope) q.setFromUnitVectors(Z, n);
        q.multiply(new THREE.Quaternion().setFromAxisAngle(Z, deg((rnd() - 0.5) * o.rot)));
        const s = smin + rnd() * (smax - smin);
        const m = new THREE.Matrix4().compose(p.clone().sub(origin), q, new V3(s, s, s)).multiply(L);
        const id = nid(); ents.insts.set(id, { id, def: def.id, m, name: '', tag: 0, hidden: false, locked: false, mat: source?.mat ?? null });
      }
    }, { origin });
  });
  if (g) app.applySelection([instKey(g)], 'set');
  app.toast(`Skatter: ${pts.length} copies on ${(area / 1e6).toFixed(1)} m²${pts.length < count ? ` (wanted ${count}; spacing limited it)` : ''}.`);
  return g;
}

// ================================================================ Components onto Faces
export function cofPlace(app) {
  const x = K.S(app);
  if (!K.need(app, x.insts.length && x.faces.length, 'Select one component (or group) and the faces to place it on.')) return;
  K.form(app, 'Components onto Faces', [
    { k: 'at', label: 'Place at', type: 'sel', v: 'center', opts: [['center', 'Face centre'], ['verts', 'Every face corner']] },
    { k: 'center', label: 'Centre component footprint', type: 'chk', v: true },
    { k: 'offset', label: 'Offset along normal', type: 'len', v: 0 },
    { k: 'fit', label: 'Scale to fit the face', type: 'chk', v: false },
    { k: 'del', label: 'Delete the faces afterwards', type: 'chk', v: false },
  ], (o) => doCOF(app, o), { key: 'place:cofPlace', intro: `Places “${app.model.defs.get(x.insts[0].def)?.name || 'component'}” on ${x.faces.length} face(s), its blue axis along each face normal.` });
}
export function doCOF(app, o) {
  const x = K.S(app), src = x.insts[0], model = app.model, ents = x.ents;
  if (!src || !x.faces.length) { app.toast('Select one component (or group) and the faces to place it on.'); return []; }
  const L = linearOf(src.m);
  const bb = entsBox(model, model.defs.get(src.def).ents, L);
  const bc = bb.isEmpty() ? new V3() : bb.getCenter(new V3()), bs = bb.isEmpty() ? new V3(1, 1, 1) : bb.getSize(new V3());
  const keys = [];
  app.commit('Components onto Faces', () => {
    const seen = new Set();
    for (const f of x.faces) {
      const n = f.n.clone().normalize(), loop = f.loops[0];
      let xd = null, best = -1;
      for (let i = 0; i < loop.length; i++) { const d = ents.P(loop[(i + 1) % loop.length]).clone().sub(ents.P(loop[i])); const l = d.length(); if (l > best) { best = l; xd = d.divideScalar(l || 1); } }
      xd.addScaledVector(n, -xd.dot(n)).normalize();
      const yd = n.clone().cross(xd).normalize();
      const B = new THREE.Matrix4().makeBasis(xd, yd, n);
      let s = 1;
      if (o.fit) {
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (const id of loop) { const p = ents.P(id); x0 = Math.min(x0, p.dot(xd)); x1 = Math.max(x1, p.dot(xd)); y0 = Math.min(y0, p.dot(yd)); y1 = Math.max(y1, p.dot(yd)); }
        const sx = bs.x > 1e-6 ? (x1 - x0) / bs.x : Infinity, sy = bs.y > 1e-6 ? (y1 - y0) / bs.y : Infinity;
        s = Math.min(sx, sy); if (!isFinite(s) || s <= 0) s = 1;
      }
      const shift = o.center ? new THREE.Matrix4().makeTranslation(-bc.x * s, -bc.y * s, 0) : new THREE.Matrix4();
      const spots = o.at === 'verts' ? loop.filter((id) => !seen.has(id) && seen.add(id)).map((id) => ents.P(id).clone()) : [K.faceCenter(ents, f)];
      for (const p of spots) {
        p.addScaledVector(n, o.offset || 0);
        const m = new THREE.Matrix4().makeTranslation(p.x, p.y, p.z).multiply(B).multiply(shift).multiply(new THREE.Matrix4().makeScale(s, s, s)).multiply(L);
        const id = nid(); ents.insts.set(id, { id, def: src.def, m, name: src.name || '', tag: src.tag || 0, hidden: false, locked: false, mat: src.mat ?? null });
        keys.push('i' + id);
      }
    }
    if (o.del) K.removeFaces(ents, x.faces.map((f) => f.id));
    ents.touch();
  });
  app.applySelection(keys, 'set');
  app.toast(`Placed ${keys.length} cop${keys.length === 1 ? 'y' : 'ies'}.`);
  return keys;
}

// ================================================================ PlaceMaker (OpenStreetMap)
const EARTH = 6378137;
const ROAD_W = { motorway: 14000, trunk: 12000, primary: 10000, secondary: 8000, tertiary: 7000, residential: 6000, unclassified: 6000, living_street: 5000, service: 4000, track: 3000, footway: 2000, path: 1500, cycleway: 2000, steps: 2000, pedestrian: 4000 };
export function project(lat0, lon0) {
  const c = Math.cos(deg(lat0));
  return (lat, lon) => [EARTH * deg(lon - lon0) * c * 1000, EARTH * deg(lat - lat0) * 1000];
}
// Overpass JSON → { buildings:[{pts:[[x,y]], h}], roads:[{pts, w, kind}], areas:[{pts, kind}] } in mm around (lat0, lon0)
export function osmToGeom(json, lat0, lon0) {
  const P = project(lat0, lon0), out = { buildings: [], roads: [], areas: [] };
  for (const el of json?.elements || []) {
    if (el.type !== 'way' || !Array.isArray(el.geometry) || el.geometry.length < 2) continue;
    const t = el.tags || {};
    let pts = el.geometry.map((g) => P(g.lat, g.lon));
    const closed = el.geometry.length > 3 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1;
    if (closed) pts = pts.slice(0, -1);
    pts = pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 10);
    if (t.building && closed && pts.length >= 3) {
      let h = parseFloat(String(t.height || '').replace(',', '.')) * 1000;
      if (!(h > 0)) { const lv = parseFloat(t['building:levels']); h = lv > 0 ? lv * 3200 : 6000; }
      if (area2(pts) < 0) pts.reverse();
      out.buildings.push({ pts, h, name: t.name || '' });
    } else if (t.highway && !closed) {
      out.roads.push({ pts, w: ROAD_W[t.highway] || 5000, kind: t.highway });
    } else if (closed && pts.length >= 3 && (t.natural === 'water' || t.leisure === 'park' || t.landuse === 'grass' || t.leisure === 'garden' || t.landuse === 'forest' || t.natural === 'wood')) {
      if (area2(pts) < 0) pts.reverse();
      out.areas.push({ pts, kind: t.natural === 'water' ? 'water' : 'green' });
    }
  }
  return out;
}
// flat strip around an open polyline (mitred, limited)
export function stripPoly(pts, w) {
  const n = pts.length, L = [], R = [], hw = w / 2;
  const nrm = (a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [-dy / l, dx / l]; };
  for (let i = 0; i < n; i++) {
    const n1 = i > 0 ? nrm(pts[i - 1], pts[i]) : null, n2 = i < n - 1 ? nrm(pts[i], pts[i + 1]) : null;
    let m;
    if (n1 && n2) {
      const sx = n1[0] + n2[0], sy = n1[1] + n2[1], l2 = sx * sx + sy * sy;
      if (l2 < 1e-6) m = [n1[0] * hw, n1[1] * hw];
      else { const len = Math.min((2 * hw) / Math.sqrt(l2), hw * 2.5), l = Math.sqrt(l2); m = [(sx / l) * len, (sy / l) * len]; }
    }
    else { const nn = n1 || n2; m = [nn[0] * hw, nn[1] * hw]; }
    L.push([pts[i][0] + m[0], pts[i][1] + m[1]]); R.push([pts[i][0] - m[0], pts[i][1] - m[1]]);
  }
  return L.concat(R.reverse());
}
async function overpass(q) {
  let last = null;
  for (const url of ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']) {
    try {
      const r = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      if (r.ok) return await r.json();
      last = new Error('server answered ' + r.status);
    } catch (e) { last = e; }
  }
  throw new Error('Could not reach OpenStreetMap (' + (last?.message || 'offline') + '). Check the internet connection and try again.');
}
export function pmBuildings(app) {
  const g = app.model.geo;
  K.form(app, 'PlaceMaker — Add Location', [
    { k: 'lat', label: 'Latitude', type: 'num', v: g.lat, fixed: true, min: -85, max: 85 },
    { k: 'lon', label: 'Longitude', type: 'num', v: g.lon, fixed: true, min: -180, max: 180 },
    { k: 'radius', label: 'Radius (m)', type: 'int', v: 200, min: 50, max: 600 },
    { k: 'b', label: 'Buildings (extruded by height / levels)', type: 'chk', v: true },
    { k: 'r', label: 'Roads (flat strips)', type: 'chk', v: true },
    { k: 'a', label: 'Water and green areas', type: 'chk', v: false },
  ], (o) => { placeMaker(app, o); }, { key: 'place:pmBuildings', intro: 'Downloads buildings and roads around a point from OpenStreetMap (© OpenStreetMap contributors). The point becomes the model origin.' });
}
export async function placeMaker(app, o, fetched = null) {
  const R = Math.round(o.radius), a = `(around:${R},${o.lat},${o.lon})`;
  const q = `[out:json][timeout:30];(${o.b ? `way["building"]${a};` : ''}${o.r ? `way["highway"]${a};` : ''}${o.a ? `way["natural"="water"]${a};way["leisure"~"park|garden"]${a};way["landuse"~"grass|forest"]${a};way["natural"="wood"]${a};` : ''});out geom;`;
  let json = fetched;
  if (!json) {
    app.setStatus('PlaceMaker: downloading from OpenStreetMap…');
    try { json = await overpass(q); } catch (e) { app.setStatus(''); app.toast(e.message); return null; }
  }
  const geo = osmToGeom(json, o.lat, o.lon);
  const nb = o.b ? geo.buildings.length : 0, nr = o.r ? geo.roads.length : 0, na = o.a ? geo.areas.length : 0;
  if (!nb && !nr && !na) { app.setStatus(''); app.toast('Nothing found there on OpenStreetMap — try a larger radius.'); return null; }
  app.setStatus('PlaceMaker: building the geometry…');
  const keys = [];
  app.commit('PlaceMaker', () => {
    app.model.geo.lat = o.lat; app.model.geo.lon = o.lon;
    if (nb) {
      const mat = K.libMat(app, 'Stone & Concrete', 'Plaster');
      const g = K.addGroup(app, 'PlaceMaker Buildings', (ents) => {
        for (const b of geo.buildings) K.prism(ents, b.pts.map(([x, y]) => new V3(x, y, 0)), new V3(0, 0, b.h), { mat });
      });
      if (g) keys.push(instKey(g));
    }
    if (nr) {
      const mat = K.libMat(app, 'Landscape', 'Asphalt');
      const g = K.addGroup(app, 'PlaceMaker Roads', (ents) => {
        for (const r of geo.roads) { const poly = stripPoly(r.pts, r.w); if (poly.length >= 3) K.face(ents, poly.map(([x, y]) => new V3(x, y, 5)), { mat, back: mat }); }
      });
      if (g) keys.push(instKey(g));
    }
    if (na) {
      const water = K.libMat(app, 'Glass & Water', 'Water'), green = K.libMat(app, 'Landscape', 'Grass');
      const g = K.addGroup(app, 'PlaceMaker Areas', (ents) => {
        for (const ar of geo.areas) { const m = ar.kind === 'water' ? water : green; K.face(ents, ar.pts.map(([x, y]) => new V3(x, y, 2)), { mat: m, back: m }); }
      });
      if (g) keys.push(instKey(g));
    }
  });
  app.emit('materials');
  app.applySelection(keys, 'set');
  app.setStatus('');
  app.toast(`PlaceMaker: ${nb} buildings, ${nr} roads${na ? `, ${na} areas` : ''}.`);
  try { app.zoomSelection?.(); } catch (e) { /* view not ready */ }
  return { keys, geo };
}

// ================================================================ TopoShaper
// Bowyer–Watson Delaunay triangulation of 2D points → [[i,j,k]] (CCW)
export function delaunay2(P) {
  const n = P.length; if (n < 3) return [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of P) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const d = Math.max(x1 - x0, y1 - y0) || 1, mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  const pts = P.concat([[mx - 20 * d, my - d], [mx, my + 20 * d], [mx + 20 * d, my - d]]);
  const make = (a, b, c) => {
    const [ax, ay] = pts[a], [bx, by] = pts[b], [cx, cy] = pts[c];
    const D = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    if (Math.abs(D) < 1e-12) return { a, b, c, x: 0, y: 0, r2: Infinity };
    const a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, c2 = cx * cx + cy * cy;
    const ux = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / D, uy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / D;
    return { a, b, c, x: ux, y: uy, r2: (ax - ux) ** 2 + (ay - uy) ** 2 };
  };
  let tris = [make(n, n + 1, n + 2)];
  for (let i = 0; i < n; i++) {
    const [px, py] = pts[i], keep = [], edges = new Map();
    for (const t of tris) {
      const dx = px - t.x, dy = py - t.y;
      if (dx * dx + dy * dy < t.r2 * (1 + 1e-12)) {
        for (const [u, v] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]]) { const k = u < v ? u + ',' + v : v + ',' + u; const e = edges.get(k); if (e) e.n++; else edges.set(k, { u, v, n: 1 }); }
      } else keep.push(t);
    }
    for (const e of edges.values()) if (e.n === 1) keep.push(make(e.u, e.v, i));
    tris = keep;
  }
  const out = [];
  for (const t of tris) {
    if (t.a >= n || t.b >= n || t.c >= n) continue;
    const [ax, ay] = P[t.a], [bx, by] = P[t.b], [cx, cy] = P[t.c];
    const cr = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(cr) < 1e-9) continue;
    out.push(cr > 0 ? [t.a, t.b, t.c] : [t.a, t.c, t.b]);
  }
  return out;
}
// unique points (x,y) — same position: average z
function dedupe(pts3, tol = 1) {
  const m = new Map();
  for (const p of pts3) { const k = Math.round(p[0] / tol) + ',' + Math.round(p[1] / tol); const e = m.get(k); if (e) { e[2] = (e[2] * e.n + p[2]) / (e.n + 1); e.n++; } else { const q = [p[0], p[1], p[2]]; q.n = 1; m.set(k, q); } }
  return [...m.values()].map((q) => [q[0], q[1], q[2]]);
}
// pts3 [[x,y,z]] → { pos: flat triangle positions (normals up), tris } ; opts.maxEdge trims long triangles, opts.cell → regular grid
export function terrainGeom(pts3, opts = {}) {
  const P = dedupe(pts3);
  let tris = delaunay2(P.map((p) => [p[0], p[1]]));
  if (opts.maxEdge > 0) {
    const L = (i, j) => Math.hypot(P[i][0] - P[j][0], P[i][1] - P[j][1]);
    tris = tris.filter(([a, b, c]) => L(a, b) <= opts.maxEdge && L(b, c) <= opts.maxEdge && L(c, a) <= opts.maxEdge);
  }
  const pos = [];
  if (opts.cell > 0 && tris.length) {
    const cell = opts.cell;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of P) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    const nx = Math.max(1, Math.min(400, Math.round((x1 - x0) / cell))), ny = Math.max(1, Math.min(400, Math.round((y1 - y0) / cell)));
    const sx = (x1 - x0) / nx, sy = (y1 - y0) / ny, B = Math.max(sx, sy) * 4, bk = new Map();
    const key = (i, j) => i + ',' + j;
    tris.forEach((t, ti) => {
      const xs = t.map((k) => P[k][0]), ys = t.map((k) => P[k][1]);
      for (let i = Math.floor((Math.min(...xs) - x0) / B); i <= Math.floor((Math.max(...xs) - x0) / B); i++) for (let j = Math.floor((Math.min(...ys) - y0) / B); j <= Math.floor((Math.max(...ys) - y0) / B); j++) { const k = key(i, j); if (!bk.has(k)) bk.set(k, []); bk.get(k).push(ti); }
    });
    const zAt = (x, y) => {
      for (const ti of bk.get(key(Math.floor((x - x0) / B), Math.floor((y - y0) / B))) || []) {
        const [a, b, c] = tris[ti].map((k) => P[k]);
        const det = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
        if (Math.abs(det) < 1e-12) continue;
        const l1 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / det, l2 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / det, l3 = 1 - l1 - l2;
        if (l1 >= -1e-6 && l2 >= -1e-6 && l3 >= -1e-6) return l1 * a[2] + l2 * b[2] + l3 * c[2];
      }
      return null;
    };
    const Zg = [];
    for (let i = 0; i <= nx; i++) { Zg.push([]); for (let j = 0; j <= ny; j++) Zg[i].push(zAt(x0 + i * sx, y0 + j * sy)); }
    const v = (i, j) => [x0 + i * sx, y0 + j * sy, Zg[i][j]];
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
      if ([Zg[i][j], Zg[i + 1][j], Zg[i + 1][j + 1], Zg[i][j + 1]].some((z) => z == null)) continue;
      pos.push(...v(i, j), ...v(i + 1, j), ...v(i + 1, j + 1), ...v(i, j), ...v(i + 1, j + 1), ...v(i, j + 1));
    }
  } else for (const t of tris) for (const k of t) pos.push(...P[k]);
  return { pos, count: pos.length / 9, points: P.length };
}
function buildTerrain(app, pts3, o, label) {
  if (pts3.length < 3) { app.toast('TopoShaper needs at least 3 points at different places.'); return null; }
  const { pos, count } = terrainGeom(pts3, { maxEdge: o.maxEdge || 0, cell: o.out === 'grid' ? o.cell : 0 });
  if (!count) { app.toast('Could not triangulate — the points may lie on one line, or Max. edge is too small.'); return null; }
  const origin = new V3(Infinity, Infinity, Infinity);
  for (let i = 0; i < pos.length; i += 3) origin.min(new V3(pos[i], pos[i + 1], pos[i + 2]));
  for (let i = 0; i < pos.length; i += 3) { pos[i] -= origin.x; pos[i + 1] -= origin.y; pos[i + 2] -= origin.z; }
  let g;
  app.commit(label, () => {
    const mat = o.mat ?? K.libMat(app, 'Landscape', 'Grass');
    g = K.addGroup(app, 'Terrain', (ents) => trianglesToFaces(ents, pos, { mat, smoothDeg: o.smooth === false ? 0 : 40, weld: 0.5 }), { origin });
  });
  app.emit('materials');
  if (g) { app.applySelection([instKey(g)], 'set'); app.toast(`Terrain: ${count} triangles${o.out === 'grid' ? ' (grid)' : ''}.`); }
  return g;
}
const terrainFields = (spacing) => [
  ...(spacing ? [{ k: 'spacing', label: 'Resample spacing', type: 'len', v: 1000, min: 10 }] : []),
  { k: 'out', label: 'Output', type: 'sel', v: 'tin', opts: [['tin', 'Triangulated (TIN)'], ['grid', 'Regular grid']] },
  { k: 'cell', label: 'Grid cell size', type: 'len', v: 1000, min: 10 },
  { k: 'maxEdge', label: 'Max. triangle edge (0 = all)', type: 'len', v: 0, min: 0, help: 'Drops long thin triangles along a concave outline' },
  { k: 'smooth', label: 'Smooth surface', type: 'chk', v: true },
  { k: 'mat', label: 'Material', type: 'mat', v: 'LLandscape|0', none: false },
];
// contour edges (loose + inside selected groups) → points, resampled along each edge
export function contourPoints(app, spacing) {
  const x = K.S(app), pts = [];
  const take = (ents, edges, m) => {
    for (const e of edges) {
      const a = ents.P(e.a).clone(), b = ents.P(e.b).clone(); if (m) { a.applyMatrix4(m); b.applyMatrix4(m); }
      const n = Math.max(1, Math.ceil(a.distanceTo(b) / spacing));
      for (let i = 0; i <= n; i++) { const p = a.clone().lerp(b, i / n); pts.push([p.x, p.y, p.z]); }
    }
  };
  const loose = new Set(x.edges);
  for (const f of x.faces) { const l = f.loops.flat(); for (const e of x.ents.edges.values()) if (e.faces.has(f.id) && l.includes(e.a)) loose.add(e); }
  take(x.ents, [...loose], null);
  const rec = (inst, m) => { const d = app.model.defs.get(inst.def); if (!d) return; take(d.ents, [...d.ents.edges.values()], m); for (const i of d.ents.insts.values()) rec(i, m.clone().multiply(i.m)); };
  for (const inst of x.insts) rec(inst, inst.m.clone());
  return pts;
}
export function tsContours(app) {
  const x = K.S(app);
  if (!K.need(app, x.edges.length || x.insts.length, 'Select the contour lines (edges at their heights), or the group that holds them.')) return;
  K.form(app, 'TopoShaper — Terrain from Contours', terrainFields(true), (o) => buildTerrain(app, contourPoints(app, o.spacing), o, 'Terrain from Contours'), { key: 'place:tsContours' });
}
export function parsePoints(app, text, unit) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const parts = line.trim().split(/[\s;,\t]+/).filter(Boolean);
    if (parts.length < 3) continue;
    const v = parts.slice(0, 3).map((s) => (unit === 'model' ? app.units.parse(s) : parseFloat(s) * (unit === 'm' ? 1000 : 1)));
    if (v.every((n) => n != null && isFinite(n))) out.push(v);
  }
  return out;
}
export function tsPoints(app) {
  const ta = document.createElement('textarea');
  ta.className = 'plg-text'; ta.rows = 9; ta.placeholder = 'x y z — one point per line, e.g.\n0 0 0\n10000 0 1200\n0 8000 800';
  ta.style.cssText = 'width:100%;min-height:150px;font:12px/1.4 ui-monospace,monospace;padding:6px;border:1px solid var(--line);border-radius:6px;';
  ta.addEventListener('keydown', (e) => e.stopPropagation());
  try { ta.value = localStorage.getItem('amatu-sketch:plg-points') || ''; } catch (e) { /* storage off */ }
  K.form(app, 'TopoShaper — Terrain from Points', [
    { k: 'unit', label: 'Numbers are in', type: 'sel', v: 'model', opts: [['model', 'Model units'], ['mm', 'Millimetres'], ['m', 'Metres']] },
    ...terrainFields(false),
  ], (o) => {
    try { localStorage.setItem('amatu-sketch:plg-points', ta.value.slice(0, 500000)); } catch (e) { /* storage off */ }
    return buildTerrain(app, parsePoints(app, ta.value, o.unit), o, 'Terrain from Points');
  }, { key: 'place:tsPoints', extra: ta, wide: true, intro: 'Paste survey points (X Y Z or X,Y,Z per line), e.g. from a spreadsheet or a CSV export.' });
}

// ================================================================ Curic Section
export function csSection(app, axis = 'x') {
  const { ents } = app.ctxInfo();
  let b = app.sel.size ? selectionBox(app.model, ents, app.sel) : null;
  if (!b || b.isEmpty()) b = entsBox(app.model, ents);
  if (b.isEmpty()) { app.toast('Nothing to cut — draw or select something first.'); return null; }
  const c = b.getCenter(new V3());
  const n = axis === 'x' ? new V3(1, 0, 0) : axis === 'y' ? new V3(0, 1, 0) : new V3(0, 0, 1);
  let id;
  app.commit('Section Through Selection', () => {
    id = nid();
    const count = [...app.allSections()].length + 1;
    ents.sections.set(id, { id, p: c, n, name: 'Section Plane ' + count, symbol: String.fromCharCode(64 + Math.min(26, count)) });
    app.model.activeSection = id;
    app.model.style.sectionCuts = true; app.model.style.sectionPlanes = true;
    ents.touch();
  });
  app.emit('style');
  app.toast(`Section through the ${app.sel.size ? 'selection' : 'model'} centre (${{ x: 'red', y: 'green', z: 'blue' }[axis]}).`);
  return id;
}
export function csFlip(app) {
  const id = app.model.activeSection;
  if (id == null || !app.findSection(id)) { app.toast('No active section plane. Add one first.'); return; }
  app.commit('Flip Section', () => { const f = app.findSection(id); f.sec.n.negate(); f.ents.touch(); });
}
export function csClear(app) {
  let n = 0; app.forAllEnts((E) => { n += E.sections.size; });
  if (!n) { app.toast('There are no section planes.'); return; }
  app.commit('Remove Section Planes', () => { app.forAllEnts((E) => { if (E.sections.size) { E.sections.clear(); E.touch(); } }); app.model.activeSection = null; });
  app.toast(`Removed ${n} section plane${n > 1 ? 's' : ''}.`);
}
export function csSlice(app) {
  const id = app.model.activeSection, found = id != null ? app.findSection(id) : null;
  if (!found) { app.toast('No active section plane. Add one with Curic Section first.'); return null; }
  const { inv } = app.ctxInfo();
  // everything in the model, in the coordinates of the active context
  const cutters = facesAsCutters(app.model, app.model.root, [...app.model.root.faces.keys()], inv.clone());
  instanceCutters(app.model, app.model.root, inv.clone(), cutters);
  for (const c of cutters) { const k = c.n.clone(); c.n = k.normalize(); c.d = c.n.dot(c.loops[0][0]); }
  const wm = found.matrix.clone().premultiply(inv); // section context → active context
  const p = found.sec.p.clone().applyMatrix4(wm), n = found.sec.n.clone().transformDirection(wm).normalize();
  const all = new THREE.Box3(); for (const c of cutters) for (const q of c.loops[0]) all.expandByPoint(q);
  if (all.isEmpty()) { app.toast('The model is empty.'); return null; }
  const R = all.getSize(new V3()).length() * 2 + 1000;
  const u = Math.abs(n.z) > 0.9 ? new V3(1, 0, 0) : new V3(0, 0, 1).cross(n).normalize(), w = n.clone().cross(u).normalize();
  const sq = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => p.clone().addScaledVector(u, a * R).addScaledVector(w, b * R));
  const target = { loops: [sq], n: n.clone(), d: n.dot(p) };
  const tmp = new Entities();
  const segs = intersectFaces(tmp, [target], cutters);
  if (!segs) { app.toast('The section plane does not cut any geometry.'); return null; }
  let g;
  app.commit('Section Slice', () => {
    const fill = K.libMat(app, 'Colors', 'Charcoal');
    g = K.addGroup(app, 'Section Slice', (ents) => {
      copyEnts(tmp, ents, fill);
    });
  });
  if (g) { app.applySelection([instKey(g)], 'set'); app.toast(`Section slice: ${segs} cut line${segs > 1 ? 's' : ''}.`); }
  return g;
}
function copyEnts(src, dst, mat) {
  const vm = new Map();
  const v = (id) => { if (!vm.has(id)) { const nidv = nid(); dst.verts.set(nidv, { id: nidv, p: src.P(id).clone() }); dst.vedges.set(nidv, new Set()); vm.set(id, nidv); } return vm.get(id); };
  for (const e of src.edges.values()) addEdge(dst, v(e.a), v(e.b));
  for (const f of src.faces.values()) addFaceRaw(dst, f.loops.map((l) => l.map(v)), { mat, back: mat });
  dst.touch();
}

// ================================================================ OpenCutList
// leaf parts: instances whose definition has no nested instances (others are recursed into)
export function cutParts(model) {
  const raw = [];
  const ownBox = (ents) => { const b = new THREE.Box3(); for (const v of ents.verts.values()) b.expandByPoint(v.p); return b; };
  const mainMat = (ents) => { const c = new Map(); for (const f of ents.faces.values()) if (f.mat != null) c.set(f.mat, (c.get(f.mat) || 0) + 1); let best = null, bn = 0; for (const [k, n] of c) if (n > bn) { best = k; bn = n; } return best; };
  const rec = (ents, m, inhMat) => {
    for (const inst of ents.insts.values()) {
      if (inst.hidden) continue;
      const d = model.defs.get(inst.def); if (!d) continue;
      const wm = m.clone().multiply(inst.m), mat = inst.mat ?? inhMat;
      if (d.ents.insts.size) rec(d.ents, wm, mat);
      if (d.ents.faces.size >= 4 && (!d.ents.insts.size || d.ents.faces.size >= 6)) {
        const b = ownBox(d.ents); if (b.isEmpty()) continue;
        const sc = new V3(); wm.decompose(new V3(), new THREE.Quaternion(), sc);
        const s = b.getSize(new V3()).multiply(new V3(Math.abs(sc.x), Math.abs(sc.y), Math.abs(sc.z)));
        const dims = [s.x, s.y, s.z].map((x) => Math.round(x * 10) / 10).sort((a, b2) => b2 - a);
        raw.push({ name: inst.name || d.name || 'Part', def: d.id, L: dims[0], W: dims[1], T: dims[2], mat: mainMat(d.ents) ?? mat ?? null });
      }
    }
  };
  rec(model.root, new THREE.Matrix4(), null);
  const groups = new Map();
  for (const p of raw) {
    const k = [Math.round(p.L), Math.round(p.W), Math.round(p.T), p.mat].join('|');
    const g = groups.get(k);
    if (g) { g.qty++; if (!g.names.includes(p.name)) g.names.push(p.name); } else groups.set(k, { ...p, qty: 1, names: [p.name] });
  }
  return [...groups.values()].map((g) => ({ name: g.names.join(', '), L: g.L, W: g.W, T: g.T, qty: g.qty, mat: g.mat, matName: g.mat != null ? model.materials.get(g.mat)?.name || 'Material' : 'No material' }))
    .sort((a, b) => a.matName.localeCompare(b.matName) || b.T - a.T || b.L - a.L);
}
function cutTotals(parts) {
  const t = new Map();
  for (const p of parts) { const k = p.matName; const e = t.get(k) || { qty: 0, area: 0, vol: 0 }; e.qty += p.qty; e.area += (p.L * p.W * p.qty) / 1e6; e.vol += (p.L * p.W * p.T * p.qty) / 1e9; t.set(k, e); }
  return t;
}
export function oclList(app) {
  const parts = cutParts(app.model);
  if (!parts.length) { app.toast('No parts found. OpenCutList lists groups and components that hold faces — make each board a group or component.'); return; }
  const f = (mm) => K.fmt(app, mm);
  const body = K.h('div', {});
  body.append(K.table(parts.map((p, i) => [i + 1, p.name, f(p.L), f(p.W), f(p.T), p.qty, p.matName]), ['#', 'Name', 'Length', 'Width', 'Thickness', 'Qty', 'Material']));
  body.append(K.h('div', { class: 'plg-head' }, 'Totals per material'));
  body.append(K.table([...cutTotals(parts)].map(([m, e]) => [m, e.qty, e.area.toFixed(3) + ' m²', e.vol.toFixed(4) + ' m³']), ['Material', 'Parts', 'Face area (L×W)', 'Volume']));
  K.info(app, `OpenCutList — ${parts.reduce((s, p) => s + p.qty, 0)} parts`, body, { wide: true, buttons: [
    { label: 'Export CSV', run: () => { oclCSV(app); return false; } },
    { label: 'Cutting Diagram…', run: () => { oclDiagram(app); return false; } },
    { label: 'Close', primary: true },
  ] });
}
export function cutCSV(parts) {
  const q = (s) => (/[",\n;]/.test(String(s)) ? '"' + String(s).replace(/"/g, '""') + '"' : String(s));
  return ['Name,Length (mm),Width (mm),Thickness (mm),Quantity,Material', ...parts.map((p) => [p.name, p.L, p.W, p.T, p.qty, p.matName].map(q).join(','))].join('\n');
}
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}
const baseName = (app) => (app.fileName || app.model.info?.name || 'model').replace(/\.[a-z0-9]+$/i, '').replace(/[^\w\- ]+/g, '_');
export function oclCSV(app) {
  const parts = cutParts(app.model);
  if (!parts.length) { app.toast('No parts found to export.'); return; }
  download(baseName(app) + ' - cut list.csv', '﻿' + cutCSV(parts), 'text/csv');
  app.toast(`Cut list exported (${parts.length} rows).`);
}
// guillotine bin packing → sheets [{ parts:[{x,y,w,h,label,rot}], used }] + oversize parts
// guillotine packing: tries several part orders and split rules, keeps the layout with the fewest sheets
export function packSheets(items, o) {
  const list0 = [];
  for (const p of items) for (let i = 0; i < p.qty; i++) list0.push({ w: p.L, h: p.W, label: p.name });
  const orders = [
    (a, b) => b.w * b.h - a.w * a.h || b.w - a.w,
    (a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || b.w * b.h - a.w * a.h,
    (a, b) => b.h - a.h || b.w - a.w,
    (a, b) => b.w - a.w || b.h - a.h,
  ];
  let best = null;
  for (const ord of orders) for (const split of ['short', 'long', 'h', 'v']) {
    const r = packOnce(list0.slice().sort(ord), o, split);
    const last = r.sheets.length ? r.sheets[r.sheets.length - 1].used : 0;
    if (!best || r.sheets.length < best.r.sheets.length || (r.sheets.length === best.r.sheets.length && last < best.last)) best = { r, last };
  }
  return best.r;
}
function packOnce(list, o, split) {
  const SL = o.L, SW = o.W, k = o.kerf || 0;
  const sheets = [], over = [];
  const place = (sh, it) => {
    let best = null;
    sh.free.forEach((fr, fi) => {
      for (const rot of o.rotate ? [false, true] : [false]) {
        const w = rot ? it.h : it.w, h = rot ? it.w : it.h;
        if (w <= fr.w + 1e-6 && h <= fr.h + 1e-6) { const score = Math.min(fr.w - w, fr.h - h); if (!best || score < best.score) best = { fi, rot, w, h, score }; }
      }
    });
    if (!best) return false;
    const fr = sh.free[best.fi]; sh.free.splice(best.fi, 1);
    sh.parts.push({ x: fr.x, y: fr.y, w: best.w, h: best.h, label: it.label, rot: best.rot });
    const rw = fr.w - best.w - k, rh = fr.h - best.h - k;
    const vert = split === 'v' ? true : split === 'h' ? false : split === 'short' ? rw > rh : rw <= rh;
    if (vert) { if (rw > 0) sh.free.push({ x: fr.x + best.w + k, y: fr.y, w: rw, h: fr.h }); if (rh > 0) sh.free.push({ x: fr.x, y: fr.y + best.h + k, w: best.w, h: rh }); }
    else { if (rh > 0) sh.free.push({ x: fr.x, y: fr.y + best.h + k, w: fr.w, h: rh }); if (rw > 0) sh.free.push({ x: fr.x + best.w + k, y: fr.y, w: rw, h: best.h }); }
    return true;
  };
  for (const it of list) {
    const fits = (it.w <= SL && it.h <= SW) || (o.rotate && it.h <= SL && it.w <= SW);
    if (!fits) { over.push(it); continue; }
    let ok = false;
    for (const sh of sheets) if (place(sh, it)) { ok = true; break; }
    if (!ok) { const sh = { parts: [], free: [{ x: 0, y: 0, w: SL, h: SW }] }; sheets.push(sh); place(sh, it); }
  }
  for (const sh of sheets) sh.used = sh.parts.reduce((s, p) => s + p.w * p.h, 0) / (SL * SW);
  return { sheets, over };
}
function sheetSVG(sh, o, idx, title) {
  const pad = 30, fs = Math.max(26, Math.min(o.L, o.W) / 32);
  const parts = sh.parts.map((p, i) => {
    const t = Math.max(12, Math.min(fs, p.h / 3, p.w / 7));
    const lab = String(p.label).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    return `<g><rect x="${p.x + pad}" y="${p.y + pad}" width="${p.w}" height="${p.h}" fill="hsl(${(i * 47) % 360} 55% 82%)" stroke="#333" stroke-width="2"/>`
      + (p.w > t * 3 && p.h > t * 1.4 ? `<text x="${p.x + pad + p.w / 2}" y="${p.y + pad + p.h / 2}" font-size="${t}" text-anchor="middle" dominant-baseline="middle" fill="#1d2026">${lab}${p.rot ? ' ↻' : ''}</text>`
        + (p.h > t * 3 ? `<text x="${p.x + pad + p.w / 2}" y="${p.y + pad + p.h / 2 + t * 1.2}" font-size="${t * 0.8}" text-anchor="middle" fill="#555">${Math.round(p.w)} × ${Math.round(p.h)}</text>` : '') : '') + '</g>';
  }).join('');
  return `<svg class="plg-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${o.L + pad * 2} ${o.W + pad * 2 + fs * 1.6}"><text x="${pad}" y="${o.W + pad * 2 + fs}" font-size="${fs}" fill="#333">${title} — sheet ${idx + 1} · ${Math.round(sh.used * 100)}% used</text><rect x="${pad}" y="${pad}" width="${o.L}" height="${o.W}" fill="#f6f1e7" stroke="#111" stroke-width="3"/>${parts}</svg>`;
}
export function oclDiagram(app) {
  const parts = cutParts(app.model);
  if (!parts.length) { app.toast('No parts found. Make each board a group or component first.'); return; }
  K.form(app, 'OpenCutList — Cutting Diagram', [
    { k: 'L', label: 'Sheet length', type: 'len', v: 2440, min: 100 },
    { k: 'W', label: 'Sheet width', type: 'len', v: 1220, min: 100 },
    { k: 'kerf', label: 'Saw kerf', type: 'len', v: 4, min: 0 },
    { k: 'tmax', label: 'Sheet goods up to thickness', type: 'len', v: 50, min: 1 },
    { k: 'rotate', label: 'Allow rotating parts (no grain)', type: 'chk', v: true },
  ], (o) => showDiagram(app, parts, o), { key: 'place:oclDiagram' });
}
function showDiagram(app, parts, o) {
  const sheetParts = parts.filter((p) => p.T <= o.tmax), lumber = parts.filter((p) => p.T > o.tmax);
  const byStock = new Map();
  for (const p of sheetParts) { const k = p.matName + ' · ' + Math.round(p.T) + ' mm'; if (!byStock.has(k)) byStock.set(k, []); byStock.get(k).push(p); }
  const body = K.h('div', {}), svgs = [];
  let total = 0;
  for (const [stock, list] of byStock) {
    const { sheets, over } = packSheets(list, o);
    total += sheets.length;
    const avg = sheets.length ? Math.round((sheets.reduce((s, x) => s + x.used, 0) / sheets.length) * 100) : 0;
    body.append(K.h('div', { class: 'plg-head' }, `${stock} — ${sheets.length} sheet${sheets.length === 1 ? '' : 's'} of ${Math.round(o.L)} × ${Math.round(o.W)} (${avg}% used)`));
    sheets.forEach((sh, i) => { const s = sheetSVG(sh, o, i, stock); svgs.push(s); body.append(K.h('div', { html: s })); });
    if (over.length) body.append(K.h('p', { class: 'muted' }, `Too big for the sheet: ${over.map((x) => `${x.label} ${Math.round(x.w)}×${Math.round(x.h)}`).join('; ')}`));
  }
  if (lumber.length) {
    body.append(K.h('div', { class: 'plg-head' }, `Dimensional lumber / thick parts (> ${Math.round(o.tmax)} mm)`));
    body.append(K.table(lumber.map((p) => [p.name, Math.round(p.L), Math.round(p.W), Math.round(p.T), p.qty, p.matName]), ['Name', 'L', 'W', 'T', 'Qty', 'Material']));
  }
  if (!byStock.size) body.append(K.h('p', { class: 'muted' }, 'No sheet goods — every part is thicker than the limit.'));
  K.info(app, `Cutting Diagram — ${total} sheet${total === 1 ? '' : 's'}`, body, { wide: true, buttons: [
    { label: 'Download (HTML)', run: () => { download(baseName(app) + ' - cutting diagram.html', `<!doctype html><meta charset="utf-8"><title>Cutting diagram</title><body style="font-family:sans-serif;margin:20px">${svgs.map((s) => `<div style="margin:0 0 24px;page-break-inside:avoid">${s}</div>`).join('')}</body>`, 'text/html'); return false; } },
    { label: 'Close', primary: true },
  ] });
}
