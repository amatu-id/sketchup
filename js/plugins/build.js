// Plugins › architectural builders: Profile Builder 3, 1001bit Tools, Instant Roof, 3skeng,
// Medeek Wall, Medeek Truss. Every command reads the selection, asks for parameters and builds
// one undoable group in the active context.
import * as THREE from 'three';
import { form, S, need, pathEdges, chains, addGroup, face, prism, boxFaces, frameAlong, member, sweep, shapes, faceCenter, removeFaces, softenAll } from './kit.js';
import { Entities, nid, addVertex, addFace, drawSegments, pushPull, updatePlane, cleanupVerts, getEdge, pointInFace, faceArea, deleteEdgeRaw, rebuildPlane } from '../core/model.js';
import { copyInto, entsBox, followMe } from '../core/ops.js';
import { V3, TOL, area2 } from '../core/geom.js';

const Z = new V3(0, 0, 1);
const D2R = Math.PI / 180;

// ---------------------------------------------------------------- group helpers
// translate geometry + nested instances of an Entities
export function shiftEnts(E, v) {
  for (const x of E.verts.values()) x.p.add(v);
  for (const f of E.faces.values()) updatePlane(E, f);
  const T = new THREE.Matrix4().makeTranslation(v.x, v.y, v.z);
  for (const i of E.insts.values()) i.m.premultiply(T);
  for (const c of E.curves.values()) c.center.add(v);
  E.touch();
}
// new group in the active context; build(E) works in context coordinates, the group axes go to the bbox min
export function makeGroup(app, name, build, o = {}) {
  const opt = { ...o };
  return addGroup(app, name, (E) => {
    build(E);
    if (opt.matrix) return;
    const b = entsBox(app.model, E);
    const org = b.isEmpty() ? new V3() : b.min.clone();
    shiftEnts(E, org.clone().negate());
    opt.origin = org;
  }, opt);
}
// nested group inside E with identity transform (keeps touching members from welding together)
export function subGroup(model, E, name, build, m = null) {
  const def = { id: nid(), name, desc: '', group: true, faceCam: false, ents: new Entities() };
  build(def.ents);
  cleanupVerts(def.ents); def.ents.touch();
  if (!def.ents.faces.size && !def.ents.insts.size) return null;
  model.defs.set(def.id, def);
  const inst = { id: nid(), def: def.id, m: m ? m.clone() : new THREE.Matrix4(), name: '', tag: 0, hidden: false, locked: false, mat: null };
  E.insts.set(inst.id, inst); E.touch();
  return inst;
}
const finish = (app, inst, msg) => { if (inst) { app.applySelection(['i' + inst.id]); app.toast(msg); } else app.toast('Nothing was built — check the selection and the values.'); };
const P = (x, y, z = 0) => new V3(x, y, z);

// ---------------------------------------------------------------- 2D helpers
const xy = (p) => [p.x, p.y];
export function convexHull(pts) {
  const p = pts.map((q) => [q[0], q[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 1e-9) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 1e-9) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
const isConvex = (poly) => { const n = poly.length; let s = 0; for (let i = 0; i < n; i++) { const a = poly[i], b = poly[(i + 1) % n], c = poly[(i + 2) % n]; const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]); if (Math.abs(z) < 1e-6) continue; if (!s) s = Math.sign(z); else if (Math.sign(z) !== s) return false; } return true; };
export function ccw(poly) { return area2(poly) < 0 ? poly.slice().reverse() : poly; }
export function dropCollinear(poly, tol = 1e-6) {
  let p = poly.filter((q, i) => Math.hypot(q[0] - poly[(i + 1) % poly.length][0], q[1] - poly[(i + 1) % poly.length][1]) > 1e-6);
  let again = true;
  while (again && p.length > 3) {
    again = false;
    for (let i = 0; i < p.length; i++) {
      const a = p[(i - 1 + p.length) % p.length], b = p[i], c = p[(i + 1) % p.length];
      const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      const L = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
      if (Math.abs(z) / L < tol * 1000) { p.splice(i, 1); again = true; break; }
    }
  }
  return p;
}
// minimum-area bounding rectangle: centre c, long axis u, short axis v, lengths L >= W
export function minRect(pts) {
  const hull = convexHull(pts);
  let best = null;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length];
    let ux = b[0] - a[0], uy = b[1] - a[1]; const l = Math.hypot(ux, uy); if (l < 1e-9) continue; ux /= l; uy /= l;
    let s0 = Infinity, s1 = -Infinity, t0 = Infinity, t1 = -Infinity;
    for (const q of hull) { const s = q[0] * ux + q[1] * uy, t = -q[0] * uy + q[1] * ux; s0 = Math.min(s0, s); s1 = Math.max(s1, s); t0 = Math.min(t0, t); t1 = Math.max(t1, t); }
    const area = (s1 - s0) * (t1 - t0);
    if (!best || area < best.area - 1e-6) best = { area, ux, uy, s0, s1, t0, t1 };
  }
  if (!best) return null;
  const { ux, uy, s0, s1, t0, t1 } = best;
  const sc = (s0 + s1) / 2, tc = (t0 + t1) / 2;
  let r = { c: [sc * ux - tc * uy, sc * uy + tc * ux], u: [ux, uy], v: [-uy, ux], L: s1 - s0, W: t1 - t0 };
  if (r.W > r.L) r = { c: r.c, u: r.v, v: [-r.v[1], r.v[0]], L: r.W, W: r.L };
  return r;
}
// keep the part of a polygon with a*x + b*y <= c
export function clipHalf(poly, a, b, c) {
  const out = [], f = (q) => a * q[0] + b * q[1] - c;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], fp = f(p), fq = f(q);
    if (fp <= 1e-9) out.push(p);
    if ((fp < -1e-9 && fq > 1e-9) || (fp > 1e-9 && fq < -1e-9)) { const t = fp / (fp - fq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return out;
}
// offset a 2D polyline to its LEFT by d (negative = right), mitred; closed loops wrap
export function offset2(pts, d, closed) {
  const n = pts.length, out = [];
  const nrm = (a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [-dy / l, dx / l]; };
  for (let i = 0; i < n; i++) {
    const hasPrev = closed || i > 0, hasNext = closed || i < n - 1;
    const n1 = hasPrev ? nrm(pts[(i - 1 + n) % n], pts[i]) : null, n2 = hasNext ? nrm(pts[i], pts[(i + 1) % n]) : null;
    if (n1 && n2) {
      const k = d / Math.max(0.25, 1 + n1[0] * n2[0] + n1[1] * n2[1]);
      out.push([pts[i][0] + (n1[0] + n2[0]) * k, pts[i][1] + (n1[1] + n2[1]) * k]);
    } else { const m = n1 || n2; out.push([pts[i][0] + m[0] * d, pts[i][1] + m[1] * d]); }
  }
  return out;
}
// closed ring solid between outer and inner loops (V3[], both CCW seen from above), height h upward
export function ringPrism(E, outer, inner, h, props) {
  const up = P(0, 0, h);
  const ob = outer.map((p) => addVertex(E, p)), ot = outer.map((p) => addVertex(E, p.clone().add(up)));
  const ib = inner.map((p) => addVertex(E, p)), it = inner.map((p) => addVertex(E, p.clone().add(up)));
  addFace(E, [ob.slice().reverse(), ib.slice()], props);
  addFace(E, [ot.slice(), it.slice().reverse()], props);
  for (let i = 0; i < ob.length; i++) { const j = (i + 1) % ob.length; addFace(E, [[ob[i], ob[j], ot[j], ot[i]]], props); }
  for (let i = 0; i < ib.length; i++) { const j = (i + 1) % ib.length; addFace(E, [[ib[j], ib[i], it[i], it[j]]], props); }
}
// top surface polygons (V3[], CCW seen from above) thickened straight down by tv → closed solid
export function slabFromTop(E, polys, tv, props) {
  const tops = polys.map((pts) => face(E, pts, props)).filter(Boolean);
  const down = P(0, 0, -tv), bot = new Map();
  const B = (id) => { if (!bot.has(id)) bot.set(id, addVertex(E, E.P(id).clone().add(down), false)); return bot.get(id); };
  const sides = [];
  for (const f of tops) for (const l of f.loops) for (let i = 0; i < l.length; i++) {
    const a = l[i], b = l[(i + 1) % l.length], e = getEdge(E, a, b);
    if (e && e.faces.size === 1) sides.push([a, b]);
  }
  for (const f of tops) addFace(E, f.loops.map((l) => l.map(B).reverse()), props);
  for (const [a, b] of sides) addFace(E, [[a, B(a), B(b), b]], props);
  return tops;
}
// footprint of a horizontal face: CCW 2D outer loop + z
function footprint(app) {
  const x = S(app);
  const f = x.faces.find((g) => Math.abs(g.n.z) > 0.99);
  if (!f) return null;
  const pts = f.loops[0].map((id) => x.ents.P(id));
  const z = pts.reduce((s, p) => s + p.z, 0) / pts.length;
  return { f, ents: x.ents, z, poly: ccw(dropCollinear(pts.map(xy))) };
}

// ---------------------------------------------------------------- Profile Builder 3
const PROFILE_TYPES = [['rect', 'Rectangle / beam'], ['I', 'I / H section'], ['C', 'C channel'], ['T', 'T section'], ['L', 'L angle'], ['round', 'Round bar'], ['tube', 'Round tube'], ['rtube', 'Rectangular tube'], ['skirting', 'Skirting board'], ['cove', 'Cove / crown moulding'], ['handrail', 'Handrail (rounded)']];
export function profileLoops(v) {
  const { w, ht, t, tf } = v;
  let L;
  switch (v.type) {
    case 'I': L = shapes.I(w, ht, t, tf); break;
    case 'C': L = shapes.C(w, ht, t, tf); break;
    case 'T': L = shapes.T(w, ht, t, tf); break;
    case 'L': L = shapes.L(w, t).map((l) => l.map(([x, y]) => [x - w / 2, y - w / 2])); break;
    case 'round': L = shapes.circle(w / 2, 24); break;
    case 'tube': L = shapes.tube(w / 2, t, 24); break;
    case 'rtube': L = shapes.rectTube(w, ht, t); break;
    case 'skirting': L = [[[0, -ht / 2], [w, -ht / 2], [w, ht / 2 - w], [w * 0.4, ht / 2], [0, ht / 2]].map(([x, y]) => [x - w / 2, y])]; break;
    case 'cove': { const r = Math.min(w, ht), pts = [[-w / 2, -ht / 2], [-w / 2 + w * 0.15, -ht / 2]]; for (let i = 0; i <= 8; i++) { const a = (i / 8) * Math.PI / 2; pts.push([-w / 2 + w * 0.15 + r * 0.85 * (1 - Math.cos(a)) * (w / r), -ht / 2 + ht * 0.15 + (ht - ht * 0.3) * Math.sin(a)]); } pts.push([w / 2, ht / 2], [-w / 2, ht / 2]); L = [pts.filter((q, i, a) => i === 0 || Math.hypot(q[0] - a[i - 1][0], q[1] - a[i - 1][1]) > 0.5)]; if (area2(L[0]) < 0) L[0].reverse(); break; }
    case 'handrail': { const r = w / 2, pts = [[-r, -ht / 2], [r, -ht / 2]]; for (let i = 0; i <= 12; i++) { const a = (i / 12) * Math.PI; pts.push([r * Math.cos(a), ht / 2 - r + r * Math.sin(a)]); } L = [pts.filter((q, i, a) => i === 0 || Math.hypot(q[0] - a[i - 1][0], q[1] - a[i - 1][1]) > 0.3)]; break; }
    default: L = shapes.rect(w, ht);
  }
  // height of the shape for anchoring
  let y0 = Infinity, y1 = -Infinity;
  for (const q of L[0]) { y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
  const dy = v.anchor === 'bottom' ? -y0 : v.anchor === 'top' ? -y1 : 0;
  const rot = (v.roll || 0) * D2R, c = Math.cos(rot), s = Math.sin(rot), sx = v.flip ? -1 : 1;
  return L.map((l) => l.map(([x, y]) => { const X = x * c - y * s, Y = x * s + y * c; return [X * sx + (v.dx || 0), Y + dy]; }));
}
export function sweepChains(E, cs, loops, props, o = {}) {
  let n = 0;
  for (const c of cs) { if (sweep(E, c.pts, c.closed, loops, props, o).length) n++; }
  dropLooseEdges(E);
  return n;
}
// profile edges left behind by Follow Me on closed paths
export function dropLooseEdges(E) { for (const e of [...E.edges.values()]) if (!e.faces.size) deleteEdgeRaw(E, e); cleanupVerts(E); E.touch(); }
export function pbBuild(app) {
  const x = pathEdges(app);
  if (!need(app, x.eids.length, 'Profile Builder: select the edges (or a face) to use as the path first.')) return;
  form(app, 'Profile Builder — Build Along Path', [
    { k: 'type', label: 'Profile', type: 'sel', v: 'rect', opts: PROFILE_TYPES },
    { k: 'w', label: 'Width / diameter', type: 'len', v: 100 },
    { k: 'ht', label: 'Height / depth', type: 'len', v: 200 },
    { k: 't', label: 'Web / wall thickness', type: 'len', v: 8 },
    { k: 'tf', label: 'Flange thickness', type: 'len', v: 12 },
    { k: 'anchor', label: 'Path at', type: 'sel', v: 'center', opts: [['center', 'Centre of profile'], ['bottom', 'Bottom of profile'], ['top', 'Top of profile']] },
    { k: 'roll', label: 'Rotate profile (°)', type: 'deg', v: 0 },
    { k: 'flip', label: 'Mirror profile to the other side', type: 'chk', v: false },
    { k: 'mat', label: 'Material', type: 'mat', v: '' },
  ], (v) => {
    const cs = chains(x.ents, x.eids), loops = profileLoops(v);
    let inst;
    const name = PROFILE_TYPES.find((p) => p[0] === v.type)?.[1] || 'Profile';
    app.commit('Profile Builder', () => { inst = makeGroup(app, name, (E) => sweepChains(E, cs, loops, { mat: v.mat }, { softProfile: ['round', 'tube', 'cove', 'handrail'].includes(v.type) })); });
    finish(app, inst, `Profile Builder: ${name} along ${cs.length} path${cs.length > 1 ? 's' : ''}.`);
  }, { key: 'build:pbBuild', intro: 'The selected edges are the path. Width/height size the profile; web and flange are used by I, C, T, L and tube shapes.' });
}
export function pbFromFace(app) {
  const x = S(app);
  const f = x.faces[0];
  if (!need(app, f, 'Select the profile face and the path edges (Shift-click to add) first.')) return;
  const pathIds = x.edges.filter((e) => !e.faces.has(f.id)).map((e) => e.id);
  if (!need(app, pathIds.length, 'Also select the path edges (they must not be edges of the profile face).')) return;
  form(app, 'Profile Builder — Sweep Face Along Path', [
    { k: 'remove', label: 'Remove the original profile face', type: 'chk', v: true },
    { k: 'smooth', label: 'Smooth curved profiles', type: 'chk', v: true },
  ], (v) => {
    const c = chains(x.ents, pathIds)[0];
    if (!c) { app.toast('The path edges are not connected.'); return; }
    const cen = faceCenter(x.ents, f);
    if (!c.closed && cen.distanceTo(c.pts[c.pts.length - 1]) < cen.distanceTo(c.pts[0])) c.pts.reverse();
    let inst;
    app.commit('Profile Builder Sweep', () => {
      inst = makeGroup(app, 'Profile Sweep', (E) => {
        const loops = f.loops.map((l) => l.map((id) => addVertex(E, x.ents.P(id).clone(), false)));
        const nf = addFace(E, loops, { mat: f.mat, back: f.back });
        if (!nf) throw new Error('profile face');
        followMe(E, nf, c.pts, c.closed, { smoothAngle: 25 * D2R });
        dropLooseEdges(E);
        if (v.smooth) softenAll(E, 28);
      });
      if (inst && v.remove) removeFaces(x.ents, [f.id]);
    });
    finish(app, inst, 'Profile swept along the path.');
  }, { key: 'build:pbFromFace' });
}
export function fenceGeom(model, E, cs, v) {
  const props = { mat: v.mat }, seen = new Set();
  const key = (p) => `${Math.round(p.x)},${Math.round(p.y)},${Math.round(p.z)}`;
  let posts = 0;
  subGroup(model, E, 'Posts', (G) => {
    for (const c of cs) {
      const pts = c.closed ? [...c.pts, c.pts[0]] : c.pts;
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1], L = a.distanceTo(b), n = Math.max(1, Math.ceil(L / v.spacing - 1e-6));
        for (let k = 0; k <= n; k++) {
          const p = a.clone().lerp(b, k / n), kk = key(p); if (seen.has(kk)) continue; seen.add(kk);
          boxFaces(G, P(p.x - v.post / 2, p.y - v.post / 2, p.z), P(p.x + v.post / 2, p.y + v.post / 2, p.z + v.height), props); posts++;
        }
      }
    }
  });
  const rail = (zc, w, ht, name) => {
    for (const c of cs) {
      const pts = c.closed ? [...c.pts, c.pts[0]] : c.pts;
      for (let i = 0; i + 1 < pts.length; i++) subGroup(model, E, name, (G) => member(G, pts[i].clone().add(P(0, 0, zc)), pts[i + 1].clone().add(P(0, 0, zc)), w, ht, props));
    }
  };
  rail(v.height - v.railH / 2, v.railW, v.railH, 'Top Rail');
  if (v.bottom > 0) rail(v.bottom + v.railH / 2, v.railW, v.railH, 'Bottom Rail');
  if (v.picket > 0) {
    subGroup(model, E, 'Balusters', (G) => {
      const z0 = v.bottom > 0 ? v.bottom + v.railH : 0, z1 = v.height - v.railH;
      for (const c of cs) {
        const pts = c.closed ? [...c.pts, c.pts[0]] : c.pts;
        for (let i = 0; i + 1 < pts.length; i++) {
          const a = pts[i], b = pts[i + 1], L = a.distanceTo(b), d = b.clone().sub(a).normalize();
          for (let s = v.post / 2 + v.picket; s < L - v.post / 2 - v.picketW; s += v.picket) {
            const p = a.clone().addScaledVector(d, s);
            member(G, p.clone().add(P(0, 0, z0)), p.clone().add(P(0, 0, z1)), v.picketW, v.picketW, props, { up: d });
          }
        }
      }
    });
  }
  return posts;
}
export function pbAssembly(app) {
  const x = pathEdges(app);
  if (!need(app, x.eids.length, 'Fence: select the edges along which to build it.')) return;
  form(app, 'Profile Builder — Fence / Railing', [
    { k: 'height', label: 'Height', type: 'len', v: 1100 },
    { k: 'post', label: 'Post size', type: 'len', v: 90 },
    { k: 'spacing', label: 'Max post spacing', type: 'len', v: 1800 },
    { k: 'railW', label: 'Rail width', type: 'len', v: 60 },
    { k: 'railH', label: 'Rail height', type: 'len', v: 60 },
    { k: 'bottom', label: 'Bottom rail height (0 = none)', type: 'len', v: 100 },
    { k: 'picket', label: 'Baluster spacing (0 = none)', type: 'len', v: 120 },
    { k: 'picketW', label: 'Baluster size', type: 'len', v: 25 },
    { k: 'mat', label: 'Material', type: 'mat', v: 'LWood|0' },
  ], (v) => {
    const cs = chains(x.ents, x.eids);
    let inst, posts = 0;
    app.commit('Fence Assembly', () => { inst = makeGroup(app, 'Fence', (E) => { posts = fenceGeom(app.model, E, cs, v); }); });
    finish(app, inst, `Fence built with ${posts} posts.`);
  }, { key: 'build:pbAssembly' });
}

// ---------------------------------------------------------------- 1001bit: stairs
export function stairGeom(model, E, v) {
  const n = Math.max(1, v.risers > 0 ? v.risers : Math.ceil(v.rise / v.maxRiser)), r = v.rise / n, g = v.going, W = v.width;
  const props = { mat: v.mat };
  if (v.style === 'solid') {
    const prof = [P(0, 0, 0)];
    for (let i = 0; i < n; i++) prof.push(P(i * g, 0, (i + 1) * r), P((i + 1) * g, 0, (i + 1) * r));
    prof.push(P(n * g, 0, 0));
    prism(E, prof, P(0, W, 0), props);
  } else {
    const T = Math.min(v.tread, r * 0.9);
    for (let i = 0; i < n; i++) boxFaces(E, P(i * g - v.nosing, 0, (i + 1) * r - T), P((i + 1) * g, W, (i + 1) * r), props);
    if (v.stringers) {
      const st = 40, sd = Math.max(200, r * 1.6), len = Math.hypot(n * g, v.rise), cosA = (n * g) / len;
      for (const y of [-st / 2, W + st / 2]) subGroup(model, E, 'Stringer', (G) => member(G, P(0, y, -sd / 2 / cosA + r), P(n * g, y, v.rise - sd / 2 / cosA + r), st, sd, props));
    }
  }
  return { n, r, g };
}
const DIRS = [['0', '+Red (X)'], ['90', '+Green (Y)'], ['180', '−Red'], ['270', '−Green']];
function placePoint(app) {
  const x = S(app);
  if (x.faces.length) { const b = new THREE.Box3(); for (const f of x.faces) for (const id of f.loops[0]) b.expandByPoint(x.ents.P(id)); return b.min.clone(); }
  if (x.edges.length) return x.ents.P(x.edges[0].a).clone();
  return new V3();
}
export function bitStairs(app) {
  const p0 = placePoint(app);
  form(app, '1001bit — Straight Staircase', [
    { k: 'width', label: 'Width', type: 'len', v: 1000 },
    { k: 'rise', label: 'Total rise', type: 'len', v: 3000 },
    { k: 'risers', label: 'Riser count (0 = auto)', type: 'int', v: 0, min: 0, max: 60 },
    { k: 'maxRiser', label: 'Max riser height', type: 'len', v: 175 },
    { k: 'going', label: 'Going (tread depth)', type: 'len', v: 280 },
    { k: 'style', label: 'Style', type: 'sel', v: 'solid', opts: [['solid', 'Solid (concrete)'], ['treads', 'Treads + stringers']] },
    { k: 'tread', label: 'Tread thickness', type: 'len', v: 40 },
    { k: 'nosing', label: 'Nosing', type: 'len', v: 25 },
    { k: 'stringers', label: 'Side stringers', type: 'chk', v: true },
    { k: 'dir', label: 'Climb toward', type: 'sel', v: '0', opts: DIRS },
    { k: 'mat', label: 'Material', type: 'mat', v: '' },
  ], (v) => {
    let inst, info;
    const m = new THREE.Matrix4().makeTranslation(p0.x, p0.y, p0.z).multiply(new THREE.Matrix4().makeRotationZ(+v.dir * D2R));
    app.commit('Staircase', () => { inst = addGroup(app, 'Staircase', (E) => { info = stairGeom(app.model, E, v); }, { matrix: m }); });
    finish(app, inst, info ? `Staircase: ${info.n} risers of ${app.units.format(info.r)}, going ${app.units.format(info.g)}.` : '');
  }, { key: 'build:bitStairs', intro: 'Starts at the selected face corner or edge start (else the origin). Rule of thumb: 2 × riser + going ≈ 600–640 mm.' });
}
export function spiralGeom(model, E, v) {
  const n = Math.max(3, v.steps), r = v.rise / n, A = v.angle * D2R * (v.ccw ? 1 : -1), dA = A / n, T = Math.min(v.tread, r * 0.9), props = { mat: v.mat };
  const k = Math.max(2, Math.ceil(Math.abs(dA) / (8 * D2R)));
  for (let i = 0; i < n; i++) {
    const a0 = i * dA, a1 = (i + 1) * dA * 1 + (v.overlap ? dA * 0.15 : 0), z = (i + 1) * r - T;
    const pts = [];
    for (let j = 0; j <= k; j++) { const a = a0 + ((a1 - a0) * j) / k; pts.push(P(v.radius * Math.cos(a), v.radius * Math.sin(a), z)); }
    if (v.inner > 1) for (let j = k; j >= 0; j--) { const a = a0 + ((a1 - a0) * j) / k; pts.push(P(v.inner * Math.cos(a), v.inner * Math.sin(a), z)); }
    else pts.push(P(0, 0, z));
    prism(E, pts, P(0, 0, T), props);
  }
  if (v.inner > 1) subGroup(model, E, 'Column', (G) => prism(G, Array.from({ length: 24 }, (_, i) => P(v.inner * Math.cos((i / 24) * Math.PI * 2), v.inner * Math.sin((i / 24) * Math.PI * 2), 0)), P(0, 0, v.rise + (v.column || 0)), props));
  softenAll(E, 20);
  return n;
}
export function bitSpiral(app) {
  const x = S(app);
  const c = x.faces.length ? faceCenter(x.ents, x.faces[0]) : x.edges.length ? x.ents.P(x.edges[0].a).clone() : new V3();
  form(app, '1001bit — Spiral Staircase', [
    { k: 'radius', label: 'Outer radius', type: 'len', v: 1000 },
    { k: 'inner', label: 'Column radius (0 = none)', type: 'len', v: 100 },
    { k: 'rise', label: 'Total rise', type: 'len', v: 3000 },
    { k: 'steps', label: 'Number of steps', type: 'int', v: 16, min: 3, max: 120 },
    { k: 'angle', label: 'Total turn (°)', type: 'deg', v: 360 },
    { k: 'tread', label: 'Tread thickness', type: 'len', v: 50 },
    { k: 'ccw', label: 'Turn counter-clockwise', type: 'chk', v: true },
    { k: 'overlap', label: 'Overlap treads slightly', type: 'chk', v: true },
    { k: 'mat', label: 'Material', type: 'mat', v: '' },
  ], (v) => {
    let inst, n;
    app.commit('Spiral Staircase', () => { inst = addGroup(app, 'Spiral Staircase', (E) => { n = spiralGeom(app.model, E, v); }, { matrix: new THREE.Matrix4().makeTranslation(c.x, c.y, c.z) }); });
    finish(app, inst, `Spiral staircase with ${n} steps.`);
  }, { key: 'build:bitSpiral', intro: 'Centred on the selected face (or edge start, else the origin).' });
}

// ---------------------------------------------------------------- 1001bit: walls, openings, louvers, array
export function wallGeom(E, cs, v) {
  const props = { mat: v.mat }; let n = 0;
  const dl = v.align === 'left' ? v.thick : v.align === 'right' ? 0 : v.thick / 2, dr = v.thick - dl;
  for (const c of cs) {
    const z = c.pts[0].z;
    let pts = c.pts.map(xy);
    if (c.closed && area2(pts) < 0) pts = pts.slice().reverse();
    const A = offset2(pts, dl, c.closed), B = offset2(pts, -dr, c.closed);
    const to3 = (q) => P(q[0], q[1], z);
    if (c.closed) ringPrism(E, B.map(to3), A.map(to3), v.height, props);
    else prism(E, [...A.map(to3), ...B.slice().reverse().map(to3)], P(0, 0, v.height), props);
    n++;
  }
  return n;
}
export function bitWalls(app) {
  const x = pathEdges(app);
  if (!need(app, x.eids.length, 'Walls: select the wall centre/base lines (edges) or a floor face first.')) return;
  form(app, 'Walls from Edges', [
    { k: 'thick', label: 'Thickness', type: 'len', v: 150 },
    { k: 'height', label: 'Height', type: 'len', v: 3000 },
    { k: 'align', label: 'Lines are at', type: 'sel', v: 'center', opts: [['center', 'Wall centre'], ['left', 'Outside face (wall inside a closed loop / left of the line)'], ['right', 'Inside face (wall outside a closed loop / right of the line)']] },
    { k: 'group', label: 'Make a group (open it to cut openings)', type: 'chk', v: true },
    { k: 'mat', label: 'Material', type: 'mat', v: '' },
  ], (v) => {
    const cs = chains(x.ents, x.eids);
    let inst, n = 0;
    app.commit('Walls', () => {
      if (v.group) inst = makeGroup(app, 'Walls', (E) => { n = wallGeom(E, cs, v); });
      else { n = wallGeom(x.ents, cs, v); x.ents.touch(); }
    });
    if (v.group) finish(app, inst, `${n} wall run${n > 1 ? 's' : ''} built. Double-click the group, select a wall face and use Opening in Wall.`);
    else app.toast(`${n} wall run${n > 1 ? 's' : ''} built.`);
  }, { key: 'build:bitWalls' });
}
// frame of a (vertical) face seen from its front: right, up, normal
export function faceFrame(f) {
  const n = f.n.clone();
  let up = Z.clone().addScaledVector(n, -n.z);
  if (up.length() < 0.1) up = new V3(0, 1, 0).addScaledVector(n, -n.y);
  up.normalize();
  const right = up.clone().cross(n).normalize();
  return { n, up, right, d: f.d, at: (r, u) => right.clone().multiplyScalar(r).addScaledVector(up, u).addScaledVector(n, f.d) };
}
const faceRange = (E, f, fr) => { let r0 = Infinity, r1 = -Infinity, u0 = Infinity, u1 = -Infinity; for (const id of f.loops[0]) { const p = E.P(id), r = p.dot(fr.right), u = p.dot(fr.up); r0 = Math.min(r0, r); r1 = Math.max(r1, r); u0 = Math.min(u0, u); u1 = Math.max(u1, u); } return { r0, r1, u0, u1 }; };
// thickness behind a face: nearest opposite parallel face hit by a ray from p along −n
export function depthBehind(E, f, p) {
  let best = null;
  for (const g of E.faces.values()) {
    if (g === f || g.n.dot(f.n) > -0.999) continue;
    const den = g.n.dot(f.n); const t = (g.n.dot(p) - g.d) / den;
    if (t <= TOL) continue;
    const q = p.clone().addScaledVector(f.n, -t);
    if (pointInFace(E, g, q) && (best == null || t < best)) best = t;
  }
  return best;
}
// faces whose loop runs along the same edge twice (left by a push through a boundary edge): drop that edge and re-find the faces
export function fixDoubledLoops(E) {
  for (const g of [...E.faces.values()]) {
    if (!E.faces.has(g.id)) continue;
    const seen = new Map(), bad = new Set();
    for (const l of g.loops) for (let i = 0; i < l.length; i++) { const a = l[i], b = l[(i + 1) % l.length], k = a < b ? a + '_' + b : b + '_' + a; seen.set(k, (seen.get(k) || 0) + 1); if (seen.get(k) > 1) { const e = getEdge(E, a, b); if (e) bad.add(e); } }
    if (!bad.size) continue;
    const n = g.n.clone(), d = g.d;
    for (const e of bad) deleteEdgeRaw(E, e);
    rebuildPlane(E, n, d, new Set());
  }
  cleanupVerts(E); E.touch();
}
// cut a rectangular opening into face f (in place); returns { depth, through }
export function openingGeom(E, f, v) {
  const fr = faceFrame(f), R = faceRange(E, f, fr);
  const r0 = v.offset >= 0 ? R.r0 + v.offset : (R.r0 + R.r1) / 2 - v.width / 2, r1 = r0 + v.width;
  const u0 = R.u0 + v.sill, u1 = u0 + v.height;
  if (r0 < R.r0 - TOL || r1 > R.r1 + TOL || u0 < R.u0 - TOL || u1 > R.u1 + TOL) throw new Error('the opening does not fit in the face');
  const c = [fr.at(r0, u0), fr.at(r1, u0), fr.at(r1, u1), fr.at(r0, u1)];
  const center = fr.at((r0 + r1) / 2, (u0 + u1) / 2);
  const depth = v.depth > 0 ? v.depth : depthBehind(E, f, center) ?? 200;
  const plane = { n: f.n.clone(), p: c[0].clone() }, d = f.d, n = f.n.clone();
  drawSegments(E, [[c[0], c[1]], [c[1], c[2]], [c[2], c[3]], [c[3], c[0]]], { plane });
  const near = (p) => c.some((q) => q.distanceTo(p) < 0.5);
  const inner = [...E.faces.values()].find((g) => g.loops.length === 1 && g.n.dot(n) > 0.999 && Math.abs(g.d - d) < TOL && g.loops[0].length >= 4 && Math.abs(faceArea(E, g) - v.width * v.height) < 1 && g.loops[0].every((id) => { const p = E.P(id); const r = p.dot(fr.right), u = p.dot(fr.up); return r > r0 - 0.5 && r < r1 + 0.5 && u > u0 - 0.5 && u < u1 + 0.5; }) && g.loops[0].filter((id) => near(E.P(id))).length >= 4);
  if (!inner) throw new Error('could not find the opening face');
  pushPull(E, inner.id, -depth);
  fixDoubledLoops(E);
  const left = [...E.faces.values()].some((g) => g.n.dot(n) > 0.999 && Math.abs(g.d - (d - depth)) < TOL && pointInFace(E, g, center.clone().addScaledVector(n, -depth)));
  E.touch();
  return { depth, through: !left };
}
export function bitOpening(app, kind = 'window') {
  const x = S(app);
  const f = x.faces.find((g) => Math.abs(g.n.z) < 0.2);
  if (!need(app, f, 'Opening: select a vertical wall face first (open the wall group if it is grouped).')) return;
  const door = kind === 'door';
  form(app, door ? 'Insert Door Opening' : 'Insert Window Opening', [
    { k: 'width', label: 'Width', type: 'len', v: door ? 900 : 1200 },
    { k: 'height', label: 'Height', type: 'len', v: door ? 2100 : 1200 },
    { k: 'sill', label: door ? 'Threshold height' : 'Sill height', type: 'len', v: door ? 0 : 900, fixed: false },
    { k: 'offset', label: 'From left edge (−1 = centred)', type: 'len', v: -1 },
    { k: 'depth', label: 'Depth (0 = through the wall)', type: 'len', v: 0 },
  ], (v) => {
    let r;
    // the opening must fit in the face and stay clear of existing openings (holes) in it
    const fr = faceFrame(f), F = faceRange(x.ents, f, fr);
    const r0 = v.offset >= 0 ? F.r0 + v.offset : (F.r0 + F.r1) / 2 - v.width / 2, r1 = r0 + v.width, u0 = F.u0 + v.sill, u1 = u0 + v.height;
    if (r0 < F.r0 - TOL || r1 > F.r1 + TOL || u0 < F.u0 - TOL || u1 > F.u1 + TOL) { app.toast('The opening does not fit in the selected face — make it smaller or change the position.'); return; }
    for (const l of f.loops.slice(1)) {
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const id of l) { const p = x.ents.P(id), rr = p.dot(fr.right), uu = p.dot(fr.up); a0 = Math.min(a0, rr); a1 = Math.max(a1, rr); b0 = Math.min(b0, uu); b1 = Math.max(b1, uu); }
      if (r0 < a1 - TOL && r1 > a0 + TOL && u0 < b1 - TOL && u1 > b0 + TOL) { app.toast('The opening overlaps an existing opening — set “From left edge” to move it.'); return; }
    }
    const ok = app.commit(door ? 'Door Opening' : 'Window Opening', () => { r = openingGeom(x.ents, f, v); });
    if (ok && r) app.toast(r.through ? `Opening cut through ${app.units.format(r.depth)} of wall.` : `Opening recessed ${app.units.format(r.depth)}.`);
  }, { key: 'build:bitOpening:' + kind, intro: 'Measured on the selected face as seen from its front. The opening is cut in place, so it works on raw wall geometry (edit the group first).' });
}
// scanline: intervals where the line b = c crosses polygon loops given in (a,b) coordinates
function scan(loops, c) {
  const ts = [];
  for (const l of loops) for (let i = 0; i < l.length; i++) {
    const p = l[i], q = l[(i + 1) % l.length];
    if ((p[1] > c) === (q[1] > c)) continue;
    ts.push(p[0] + ((c - p[1]) / (q[1] - p[1])) * (q[0] - p[0]));
  }
  ts.sort((a, b) => a - b);
  const out = []; for (let i = 0; i + 1 < ts.length; i += 2) if (ts[i + 1] - ts[i] > 1) out.push([ts[i], ts[i + 1]]);
  return out;
}
export function louverGeom(E, src, f, v) {
  const fr = faceFrame(f);
  const vert = v.dir === 'vertical';
  const A = vert ? fr.up : fr.right, B = vert ? fr.right : fr.up; // fins run along A, are spaced along B
  const loops = f.loops.map((l) => l.map((id) => { const p = src.P(id); return [p.dot(A), p.dot(B)]; }));
  let b0 = Infinity, b1 = -Infinity; for (const q of loops[0]) { b0 = Math.min(b0, q[1]); b1 = Math.max(b1, q[1]); }
  const cnt = v.count > 0 ? v.count : Math.max(1, Math.floor((b1 - b0) / v.spacing));
  const step = v.count > 0 ? (b1 - b0) / cnt : v.spacing, start = (b0 + b1) / 2 - ((cnt - 1) * step) / 2;
  const off = v.gap + v.depth / 2, props = { mat: v.mat };
  let n = 0;
  for (let k = 0; k < cnt; k++) {
    const c = start + k * step;
    for (const [a0, a1] of scan(loops, c)) {
      const at = (a) => A.clone().multiplyScalar(a).addScaledVector(B, c).addScaledVector(fr.n, f.d + off);
      member(E, at(a0), at(a1), v.thick, v.depth, props, { up: fr.n, roll: (v.angle || 0) * D2R });
      n++;
    }
  }
  return n;
}
export function bitLouvers(app) {
  const x = S(app);
  const f = x.faces[0];
  if (!need(app, f, 'Louvers: select the face to cover with fins first.')) return;
  form(app, '1001bit — Louvers / Fins', [
    { k: 'dir', label: 'Fins run', type: 'sel', v: 'vertical', opts: [['vertical', 'Vertical'], ['horizontal', 'Horizontal']] },
    { k: 'spacing', label: 'Spacing', type: 'len', v: 300 },
    { k: 'count', label: 'Count (0 = by spacing)', type: 'int', v: 0, min: 0, max: 500 },
    { k: 'depth', label: 'Fin depth', type: 'len', v: 150 },
    { k: 'thick', label: 'Fin thickness', type: 'len', v: 40 },
    { k: 'gap', label: 'Gap from face', type: 'len', v: 0 },
    { k: 'angle', label: 'Fin angle (°)', type: 'deg', v: 0 },
    { k: 'mat', label: 'Material', type: 'mat', v: 'LWood|2' },
  ], (v) => {
    let inst, n = 0;
    app.commit('Louvers', () => { inst = makeGroup(app, 'Louvers', (E) => { n = louverGeom(E, x.ents, f, v); }); });
    finish(app, inst, `${n} fins placed.`);
  }, { key: 'build:bitLouvers' });
}
// arc-length parametrised polyline
export function polyPath(pts, closed) {
  const P2 = closed ? [...pts, pts[0]] : pts, acc = [0];
  for (let i = 1; i < P2.length; i++) acc.push(acc[i - 1] + P2[i].distanceTo(P2[i - 1]));
  const L = acc[acc.length - 1];
  const seg = (s) => { s = Math.max(0, Math.min(L, s)); let i = 1; while (i < acc.length - 1 && acc[i] < s) i++; return { i, t: (s - acc[i - 1]) / ((acc[i] - acc[i - 1]) || 1) }; };
  return {
    L,
    at: (s) => { const { i, t } = seg(s); return P2[i - 1].clone().lerp(P2[i], t); },
    tan: (s) => { const { i } = seg(s); return P2[i].clone().sub(P2[i - 1]).normalize(); },
  };
}
export function bitArray(app) {
  const x = S(app);
  if (!need(app, x.insts.length && x.edges.length, 'Array Along Path: select the group/component to copy AND the path edges.')) return;
  form(app, '1001bit — Array Along Path', [
    { k: 'mode', label: 'Distribute by', type: 'sel', v: 'count', opts: [['count', 'Total count'], ['spacing', 'Spacing']] },
    { k: 'count', label: 'Total count (incl. original)', type: 'int', v: 5, min: 2, max: 1000 },
    { k: 'spacing', label: 'Spacing', type: 'len', v: 1000 },
    { k: 'align', label: 'Rotate copies to follow the path', type: 'chk', v: true },
  ], (v) => {
    const c = chains(x.ents, x.edges.map((e) => e.id))[0];
    if (!c) return;
    const ref = new V3().setFromMatrixPosition(x.insts[0].m);
    let pts = c.pts;
    if (!c.closed && ref.distanceTo(pts[pts.length - 1]) < ref.distanceTo(pts[0])) pts = pts.slice().reverse();
    if (c.closed) { let k = 0; pts.forEach((p, i) => { if (p.distanceTo(ref) < pts[k].distanceTo(ref)) k = i; }); pts = [...pts.slice(k), ...pts.slice(0, k)]; }
    const path = polyPath(pts, c.closed), ss = [];
    if (v.mode === 'count') { const n = v.count, div = c.closed ? n : n - 1; for (let k = 1; k < n; k++) ss.push((k * path.L) / div); }
    else for (let s = v.spacing; s <= path.L + 1e-6 && ss.length < 2000; s += v.spacing) ss.push(s);
    const p0 = path.at(0), t0 = path.tan(0), keys = new Set(x.insts.map((i) => 'i' + i.id)), out = [...keys];
    app.commit('Array Along Path', () => {
      for (const s of ss) {
        const p = path.at(s), q = v.align ? new THREE.Quaternion().setFromUnitVectors(t0, path.tan(Math.min(s, path.L - 1e-6))) : new THREE.Quaternion();
        const M = new THREE.Matrix4().makeTranslation(p.x, p.y, p.z).multiply(new THREE.Matrix4().makeRotationFromQuaternion(q)).multiply(new THREE.Matrix4().makeTranslation(-p0.x, -p0.y, -p0.z));
        for (const k of copyInto(app.model, x.ents, keys, x.ents, M)) out.push(k);
      }
    });
    app.applySelection(out); app.toast(`${ss.length} copies placed along the path.`);
  }, { key: 'build:bitArray' });
}

// ---------------------------------------------------------------- Instant Roof
// hip roof faces of a convex CCW polygon (2D) with eaves at z, slope k = tan(pitch)
export function hipFaces(poly, z, k) {
  const n = poly.length, N = [], C = [];
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
    N.push([-dy / l, dx / l]); C.push(a[0] * (-dy / l) + a[1] * (dx / l));
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    let p = poly.slice();
    for (let j = 0; j < n && p.length >= 3; j++) {
      if (j === i) continue;
      const a = N[i][0] - N[j][0], b = N[i][1] - N[j][1];
      if (Math.hypot(a, b) < 1e-9) continue;
      p = clipHalf(p, a, b, C[i] - C[j]);
    }
    p = p.filter((q, m) => Math.hypot(q[0] - p[(m + 1) % p.length][0], q[1] - p[(m + 1) % p.length][1]) > 1e-4);
    if (p.length >= 3 && Math.abs(area2(p)) > 1) out.push(p.map((q) => P(q[0], q[1], z + k * (q[0] * N[i][0] + q[1] * N[i][1] - C[i]))));
  }
  return out;
}
export function roofGeom(model, E, fp, kind, v) {
  const k = Math.tan(v.pitch * D2R), props = { mat: v.mat }, tv = kind === 'flat' ? 0 : v.thick / Math.cos(v.pitch * D2R);
  let poly = fp.poly, note = '';
  if (kind === 'flat') {
    const outer = v.overhang > 0 ? offset2(poly, -v.overhang, true) : poly;
    const o3 = outer.map((q) => P(q[0], q[1], fp.z));
    subGroup(model, E, 'Roof Slab', (G) => prism(G, o3, P(0, 0, v.slab), props));
    if (v.parapet > 0) {
      const inner = offset2(outer, v.pthick, true).map((q) => P(q[0], q[1], fp.z + v.slab));
      subGroup(model, E, 'Parapet', (G) => ringPrism(G, outer.map((q) => P(q[0], q[1], fp.z + v.slab)), inner, v.parapet, props));
    }
    return note;
  }
  if (kind === 'hip') {
    if (!isConvex(poly)) { poly = ccw(convexHull(poly)); note = 'Hip roof needs a convex footprint — built over its convex hull.'; }
    const ex = v.overhang > 0 ? offset2(poly, -v.overhang, true) : poly;
    slabFromTop(E, hipFaces(ex, fp.z - v.overhang * k, k), tv, props);
    return note;
  }
  // gable / shed on the minimum bounding rectangle
  const R = minRect(poly);
  let u = R.u, w = R.v, L = R.L, W = R.W;
  if (v.ridge === 'short') { u = R.v; w = [-R.u[0], -R.u[1]]; L = R.W; W = R.L; }
  if (v.flip) w = [-w[0], -w[1]];
  if (!isConvex(poly) || Math.abs(Math.abs(area2(poly)) - R.L * R.W) > R.L * R.W * 0.02) note = 'Footprint is not a rectangle — roof built over its bounding rectangle.';
  const o = v.overhang, s0 = -L / 2 - o, s1 = L / 2 + o, te = W / 2 + o;
  const at = (s, t, zz) => P(R.c[0] + u[0] * s + w[0] * t, R.c[1] + u[1] * s + w[1] * t, zz);
  if (kind === 'gable') {
    const ze = fp.z - o * k, zr = fp.z + (W / 2) * k;
    slabFromTop(E, [[at(s0, -te, ze), at(s1, -te, ze), at(s1, 0, zr), at(s0, 0, zr)], [at(s1, te, ze), at(s0, te, ze), at(s0, 0, zr), at(s1, 0, zr)]].map((q) => ccwFromAbove(q)), tv, props);
    if (v.gableWalls) for (const s of [-L / 2, L / 2]) subGroup(model, E, 'Gable Wall', (G) => {
      const tri = [at(s, -W / 2, fp.z), at(s, W / 2, fp.z), at(s, 0, zr - tv)];
      const inward = new V3(u[0], u[1], 0).multiplyScalar(s < 0 ? v.wall : -v.wall);
      prism(G, tri, inward, { mat: v.wallMat });
    });
  } else {
    const zlo = fp.z - o * k;
    slabFromTop(E, [ccwFromAbove([at(s0, -te, zlo), at(s1, -te, zlo), at(s1, te, zlo + 2 * te * k), at(s0, te, zlo + 2 * te * k)])], tv, props);
  }
  return note;
}
function ccwFromAbove(pts) { return area2(pts.map(xy)) < 0 ? pts.slice().reverse() : pts; }
export function roof(app, kind = 'hip') {
  const fp = footprint(app);
  if (!need(app, fp, 'Instant Roof: select a horizontal footprint face (e.g. the top of the walls) first.')) return;
  const flat = kind === 'flat';
  const fields = flat ? [
    { k: 'slab', label: 'Slab thickness', type: 'len', v: 200 },
    { k: 'overhang', label: 'Overhang', type: 'len', v: 0 },
    { k: 'parapet', label: 'Parapet height (0 = none)', type: 'len', v: 1000 },
    { k: 'pthick', label: 'Parapet thickness', type: 'len', v: 150 },
    { k: 'mat', label: 'Material', type: 'mat', v: 'LStone & Concrete|0' },
  ] : [
    { k: 'pitch', label: 'Pitch (°)', type: 'deg', v: kind === 'shed' ? 15 : 30, min: 1, max: 75 },
    { k: 'overhang', label: 'Overhang', type: 'len', v: 600 },
    { k: 'thick', label: 'Roof thickness', type: 'len', v: 150 },
    ...(kind === 'hip' ? [] : [{ k: 'ridge', label: kind === 'shed' ? 'Slope runs across' : 'Ridge along', type: 'sel', v: kind === 'shed' ? 'long' : 'long', opts: kind === 'shed' ? [['long', 'Short side (rises across the width)'], ['short', 'Long side']] : [['long', 'Long side'], ['short', 'Short side']] }]),
    ...(kind === 'shed' ? [{ k: 'flip', label: 'Rise toward the other side', type: 'chk', v: false }] : []),
    ...(kind === 'gable' ? [{ k: 'gableWalls', label: 'Gable end walls', type: 'chk', v: true }, { k: 'wall', label: 'Gable wall thickness', type: 'len', v: 150 }, { k: 'wallMat', label: 'Gable wall material', type: 'mat', v: '' }] : []),
    { k: 'mat', label: 'Roof material', type: 'mat', v: 'LRoofing|0' },
  ];
  const title = { hip: 'Hip Roof', gable: 'Gable Roof', shed: 'Shed Roof', flat: 'Flat Roof with Parapet' }[kind];
  form(app, 'Instant Roof — ' + title, fields, (v) => {
    if (!flat) v.pitch = Math.max(1, Math.min(75, v.pitch));
    let inst, note = '';
    app.commit(title, () => { inst = makeGroup(app, title, (E) => { note = roofGeom(app.model, E, fp, kind, v); }); });
    finish(app, inst, note || `${title} built.`);
  }, { key: 'build:roof:' + kind, intro: 'Built on the selected horizontal face; eaves pass through its edges at the face height.' });
}

// ---------------------------------------------------------------- 3skeng
export function skPipe(app) {
  const x = pathEdges(app);
  if (!need(app, x.eids.length, 'Pipe: select the centre-line edges first.')) return;
  form(app, '3skeng — Pipe Along Edges', [
    { k: 'od', label: 'Outside diameter', type: 'len', v: 114.3 },
    { k: 'wall', label: 'Wall thickness (0 = solid)', type: 'len', v: 6 },
    { k: 'segs', label: 'Segments', type: 'int', v: 24, min: 6, max: 96 },
    { k: 'mat', label: 'Material', type: 'mat', v: 'LMetal|0' },
  ], (v) => {
    const cs = chains(x.ents, x.eids), r = v.od / 2;
    const loops = v.wall > 0 && v.wall < r ? shapes.tube(r, v.wall, v.segs) : shapes.circle(r, v.segs);
    let inst; const name = `Pipe Ø${Math.round(v.od * 10) / 10}`;
    app.commit('Pipe', () => { inst = makeGroup(app, name, (E) => sweepChains(E, cs, loops, { mat: v.mat }, { softProfile: true })); });
    finish(app, inst, `${name} along ${cs.length} run${cs.length > 1 ? 's' : ''}.`);
  }, { key: 'build:skPipe' });
}
export function skDuct(app) {
  const x = pathEdges(app);
  if (!need(app, x.eids.length, 'Duct: select the centre-line edges first.')) return;
  form(app, '3skeng — Rectangular Duct', [
    { k: 'w', label: 'Width', type: 'len', v: 400 },
    { k: 'h', label: 'Height', type: 'len', v: 250 },
    { k: 'wall', label: 'Wall thickness (0 = solid)', type: 'len', v: 1 },
    { k: 'mat', label: 'Material', type: 'mat', v: 'LMetal|1' },
  ], (v) => {
    const cs = chains(x.ents, x.eids);
    const loops = v.wall > 0 && v.wall < Math.min(v.w, v.h) / 2 ? shapes.rectTube(v.w, v.h, v.wall) : shapes.rect(v.w, v.h);
    let inst; const name = `Duct ${Math.round(v.w)}×${Math.round(v.h)}`;
    app.commit('Duct', () => { inst = makeGroup(app, name, (E) => sweepChains(E, cs, loops, { mat: v.mat })); });
    finish(app, inst, `${name} along ${cs.length} run${cs.length > 1 ? 's' : ''}.`);
  }, { key: 'build:skDuct' });
}
// steel sections: [name, kind, dims...] (mm)
const I_ = (s, a) => a.map(([n, b, d, tw, tf]) => [`${s} ${n}`, 'I', b, d, tw, tf]);
export const STEEL = [
  ...I_('IPE', [[100, 55, 100, 4.1, 5.7], [120, 64, 120, 4.4, 6.3], [140, 73, 140, 4.7, 6.9], [160, 82, 160, 5, 7.4], [180, 91, 180, 5.3, 8], [200, 100, 200, 5.6, 8.5], [220, 110, 220, 5.9, 9.2], [240, 120, 240, 6.2, 9.8], [270, 135, 270, 6.6, 10.2], [300, 150, 300, 7.1, 10.7], [330, 160, 330, 7.5, 11.5], [360, 170, 360, 8, 12.7], [400, 180, 400, 8.6, 13.5], [450, 190, 450, 9.4, 14.6], [500, 200, 500, 10.2, 16], [550, 210, 550, 11.1, 17.2], [600, 220, 600, 12, 19]]),
  ...I_('HEA', [[100, 100, 96, 5, 8], [120, 120, 114, 5, 8], [140, 140, 133, 5.5, 8.5], [160, 160, 152, 6, 9], [180, 180, 171, 6, 9.5], [200, 200, 190, 6.5, 10], [220, 220, 210, 7, 11], [240, 240, 230, 7.5, 12], [260, 260, 250, 7.5, 12.5], [280, 280, 270, 8, 13], [300, 300, 290, 8.5, 14], [320, 300, 310, 9, 15.5], [340, 300, 330, 9.5, 16.5], [360, 300, 350, 10, 17.5], [400, 300, 390, 11, 19], [450, 300, 440, 11.5, 21], [500, 300, 490, 12, 23]]),
  ...[[80, 45, 80, 6, 8], [100, 50, 100, 6, 8.5], [120, 55, 120, 7, 9], [140, 60, 140, 7, 10], [160, 65, 160, 7.5, 10.5], [180, 70, 180, 8, 11], [200, 75, 200, 8.5, 11.5], [220, 80, 220, 9, 12.5], [240, 85, 240, 9.5, 13], [260, 90, 260, 10, 14], [280, 95, 280, 10, 15], [300, 100, 300, 10, 16]].map(([n, b, d, tw, tf]) => [`UNP ${n}`, 'C', b, d, tw, tf]),
  ...[[40, 4], [50, 5], [60, 6], [70, 7], [80, 8], [90, 9], [100, 10], [120, 12], [150, 15]].map(([a, t]) => [`L ${a}×${a}×${t}`, 'L', a, t]),
  ...[[40, 3], [50, 3], [60, 4], [80, 4], [100, 5], [120, 6], [150, 6], [200, 8]].map(([a, t]) => [`SHS ${a}×${a}×${t}`, 'SHS', a, t]),
  ...[[48.3, 3.2], [60.3, 3.6], [76.1, 3.6], [88.9, 4], [114.3, 4.5], [139.7, 5], [168.3, 6.3], [219.1, 8]].map(([d, t]) => [`CHS ${d}×${t}`, 'CHS', d, t]),
];
export function steelLoops(name) {
  const s = STEEL.find((x) => x[0] === name) || STEEL[5];
  const [, k, a, b, c, d] = s;
  if (k === 'I') return shapes.I(a, b, c, d);
  if (k === 'C') return shapes.C(a, b, c, d);
  if (k === 'L') return shapes.L(a, b);
  if (k === 'SHS') return shapes.rectTube(a, a, b);
  return shapes.tube(a / 2, b, 24);
}
export function skSteel(app) {
  const x = pathEdges(app);
  if (!need(app, x.eids.length, 'Steel member: select the system-line edges first.')) return;
  form(app, '3skeng — Steel Member', [
    { k: 'size', label: 'Section', type: 'sel', v: 'IPE 200', opts: STEEL.map((s) => [s[0], s[0]]) },
    { k: 'anchor', label: 'Line at', type: 'sel', v: 'center', opts: [['center', 'Centre'], ['top', 'Top of section'], ['bottom', 'Bottom of section']] },
    { k: 'roll', label: 'Rotate section (°)', type: 'deg', v: 0 },
    { k: 'mat', label: 'Material', type: 'mat', v: 'LMetal|3' },
  ], (v) => {
    const cs = chains(x.ents, x.eids);
    let L = steelLoops(v.size);
    let y0 = Infinity, y1 = -Infinity; for (const q of L[0]) { y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
    const dy = v.anchor === 'bottom' ? -y0 : v.anchor === 'top' ? -y1 : 0, r = v.roll * D2R, co = Math.cos(r), si = Math.sin(r);
    L = L.map((l) => l.map(([px, py]) => [px * co - py * si, px * si + py * co + dy]));
    let inst;
    app.commit('Steel Member', () => { inst = makeGroup(app, v.size, (E) => sweepChains(E, cs, L, { mat: v.mat }, { softProfile: v.size.startsWith('CHS') })); });
    finish(app, inst, `${v.size} along ${cs.length} line${cs.length > 1 ? 's' : ''}.`);
  }, { key: 'build:skSteel' });
}

// ---------------------------------------------------------------- Medeek Wall: framed wall
export function framedGeom(model, E, cs, v) {
  const props = { mat: v.mat }, sheet = { mat: v.sheetMat };
  let studs = 0;
  for (const c of cs) {
    const pts = c.closed ? [...c.pts, c.pts[0]] : c.pts, segs = pts.length - 1;
    for (let i = 0; i < segs; i++) {
      const a = pts[i], b = pts[i + 1], L = a.distanceTo(b); if (L < v.studW) continue;
      const d = b.clone().sub(a).normalize();
      const joinA = c.closed || i > 0, joinB = c.closed || i < segs - 1;
      const pa = a.clone().addScaledVector(d, joinA ? -v.depth / 2 : 0), pb = b.clone().addScaledVector(d, joinB ? v.depth / 2 : 0);
      const lift = (p, z) => p.clone().add(P(0, 0, z));
      subGroup(model, E, 'Bottom Plate', (G) => member(G, pa, pb, v.depth, v.studW, props, { align: 'bottom' }));
      for (let k = 1; k <= v.topPlates; k++) subGroup(model, E, 'Top Plate', (G) => member(G, lift(pa, v.height - k * v.studW), lift(pb, v.height - k * v.studW), v.depth, v.studW, props, { align: 'bottom' }));
      const z0 = v.studW, z1 = v.height - v.topPlates * v.studW, ss = [v.studW / 2];
      for (let s = v.spacing; s < L - v.studW * 1.5; s += v.spacing) ss.push(s);
      ss.push(L - v.studW / 2);
      for (const s of ss) {
        const p = a.clone().addScaledVector(d, s);
        subGroup(model, E, 'Stud', (G) => member(G, lift(p, z0), lift(p, z1), v.depth, v.studW, props, { up: d }));
        studs++;
      }
      if (v.sheath > 0) {
        const side = new V3(-d.y, d.x, 0).normalize();
        for (const sg of v.bothSides ? [1, -1] : [1]) {
          const o = side.clone().multiplyScalar(sg * (v.depth / 2 + v.sheath / 2));
          subGroup(model, E, 'Sheathing', (G) => member(G, pa.clone().add(o), pb.clone().add(o), v.sheath, v.height, sheet, { align: 'bottom' }));
        }
      }
    }
  }
  return studs;
}
export function mwFramed(app) {
  const x = pathEdges(app);
  if (!need(app, x.eids.length, 'Framed wall: select the wall centre lines (edges) or a floor face first.')) return;
  form(app, 'Medeek Wall — Framed Stud Wall', [
    { k: 'height', label: 'Wall height', type: 'len', v: 2700 },
    { k: 'studW', label: 'Stud thickness', type: 'len', v: 45 },
    { k: 'depth', label: 'Stud depth (wall core)', type: 'len', v: 90 },
    { k: 'spacing', label: 'Stud spacing (on centre)', type: 'len', v: 400 },
    { k: 'topPlates', label: 'Top plates', type: 'int', v: 2, min: 1, max: 3 },
    { k: 'sheath', label: 'Sheathing thickness (0 = none)', type: 'len', v: 12 },
    { k: 'bothSides', label: 'Sheathing on both sides', type: 'chk', v: false },
    { k: 'mat', label: 'Lumber material', type: 'mat', v: 'LWood|3' },
    { k: 'sheetMat', label: 'Sheathing material', type: 'mat', v: 'LWood|5' },
  ], (v) => {
    const cs = chains(x.ents, x.eids);
    let inst, n = 0;
    app.commit('Framed Wall', () => { inst = makeGroup(app, 'Framed Wall', (E) => { n = framedGeom(app.model, E, cs, v); }); });
    finish(app, inst, `Framed wall: ${n} studs.`);
  }, { key: 'build:mwFramed' });
}

// ---------------------------------------------------------------- Medeek Truss
// 2D truss members [[x0,y0],[x1,y1]] for span W (bearing at x=0 and x=W, y=0), slope k, overhang o
export function trussLines(type, W, k, o) {
  const top = (x) => k * Math.min(x, W - x), L = [];
  const add = (a, b) => L.push([a, b]);
  if (type === 'mono') {
    const t = (x) => [x, x * k], n = W > 6000 ? 4 : 3;
    add([-o, -o * k], [W, W * k]); add([0, 0], [W, 0]); add([W, 0], t(W));
    for (let i = 1; i < n; i++) { const x = (i * W) / n; add([x, 0], t(x)); add(t(x), [((i + 1) * W) / n, 0]); }
    return L;
  }
  add([-o, -o * k], [W / 2, top(W / 2)]); add([W / 2, top(W / 2)], [W + o, -o * k]);
  if (type === 'scissor') {
    const kb = k / 2, bot = (x) => kb * Math.min(x, W - x);
    add([0, 0], [W / 2, bot(W / 2)]); add([W / 2, bot(W / 2)], [W, 0]);
    add([W / 2, bot(W / 2)], [W / 2, top(W / 2)]);
    add([W / 4, bot(W / 4)], [W / 4, top(W / 4)]); add([(3 * W) / 4, bot((3 * W) / 4)], [(3 * W) / 4, top((3 * W) / 4)]);
    return L;
  }
  add([0, 0], [W, 0]);
  const T = (x) => [x, top(x)], B = (x) => [x, 0];
  if (type === 'king') { add(B(W / 2), T(W / 2)); add(B(W / 2), T(W / 4)); add(B(W / 2), T((3 * W) / 4)); }
  else if (type === 'queen') { add(B(W / 3), T(W / 3)); add(B((2 * W) / 3), T((2 * W) / 3)); add(T(W / 3), B(W / 2)); add(T((2 * W) / 3), B(W / 2)); add(B(W / 2), T(W / 2)); }
  else if (type === 'fink') { add(B(W / 3), T(W / 4)); add(B(W / 3), T(W / 2)); add(B((2 * W) / 3), T(W / 2)); add(B((2 * W) / 3), T((3 * W) / 4)); }
  else {
    const n = W > 9000 ? 8 : W > 6000 ? 6 : 4, X = (i) => (i * W) / n;
    for (let i = 1; i < n; i++) add(B(X(i)), T(X(i)));
    for (let i = 1; i < n / 2; i++) {
      if (type === 'howe') { add(B(X(i)), T(X(i + 1))); add(B(W - X(i)), T(W - X(i + 1))); }
      else { add(T(X(i)), B(X(i + 1))); add(T(W - X(i)), B(W - X(i + 1))); }
    }
  }
  return L;
}
// place one truss: origin (V3, left bearing), span direction s (unit, horizontal), plane normal N
export function trussGeom(E, lines, origin, s, N, v, props) {
  const at = ([x, y]) => origin.clone().addScaledVector(s, x).addScaledVector(Z, y);
  for (const [a, b] of lines) {
    const A = at(a), B = at(b); if (A.distanceTo(B) < 1) continue;
    const t = B.clone().sub(A).normalize();
    member(E, A, B, v.memW, v.memD, props, { up: t.clone().cross(N) });
  }
}
// footprint rectangle or a span edge → bearing frame
function spanFrame(app, wantCount) {
  const x = S(app);
  const f = x.faces.find((g) => Math.abs(g.n.z) > 0.99);
  if (f) {
    const pts = f.loops[0].map((id) => x.ents.P(id)), z = pts.reduce((a, p) => a + p.z, 0) / pts.length;
    const R = minRect(pts.map(xy));
    const u = new V3(R.u[0], R.u[1], 0), w = new V3(R.v[0], R.v[1], 0);
    const c = new V3(R.c[0], R.c[1], z);
    return { start: c.clone().addScaledVector(u, -R.L / 2).addScaledVector(w, -R.W / 2), span: w, along: u, W: R.W, len: R.L, fromFace: true };
  }
  const e = x.edges[0];
  if (e) {
    const a = x.ents.P(e.a).clone(), b = x.ents.P(e.b).clone(), sdir = b.clone().sub(a); sdir.z = 0;
    const W = sdir.length(); sdir.normalize();
    return { start: a, span: sdir, along: new V3(-sdir.y, sdir.x, 0), W, len: null, fromFace: false, wantCount };
  }
  return null;
}
export function mtTruss(app) {
  const fr = spanFrame(app, true);
  if (!need(app, fr && fr.W > 100, 'Trusses: select a rectangular footprint face, or one edge across the span.')) return;
  form(app, 'Medeek Truss — Roof Trusses', [
    { k: 'type', label: 'Truss type', type: 'sel', v: 'fink', opts: [['king', 'King Post'], ['queen', 'Queen Post'], ['fink', 'Fink (W)'], ['howe', 'Howe'], ['pratt', 'Pratt'], ['scissor', 'Scissor'], ['mono', 'Mono (single slope)']] },
    { k: 'pitch', label: 'Pitch (°)', type: 'deg', v: 30, min: 5, max: 70 },
    { k: 'overhang', label: 'Overhang', type: 'len', v: 500 },
    { k: 'spacing', label: 'Spacing', type: 'len', v: 600 },
    { k: 'count', label: fr.fromFace ? 'Count (0 = fill the length)' : 'Count', type: 'int', v: fr.fromFace ? 0 : 5, min: 0, max: 500 },
    { k: 'memW', label: 'Member thickness', type: 'len', v: 45 },
    { k: 'memD', label: 'Member depth', type: 'len', v: 90 },
    { k: 'mat', label: 'Material', type: 'mat', v: 'LWood|3' },
  ], (v) => {
    const k = Math.tan(v.pitch * D2R), lines = trussLines(v.type, fr.W, k, v.overhang), props = { mat: v.mat };
    const pos = [];
    if (fr.fromFace && !(v.count > 0)) { const n = Math.max(1, Math.round(fr.len / v.spacing)); for (let i = 0; i <= n; i++) pos.push((i * fr.len) / n); }
    else { const n = Math.max(1, v.count || 1); for (let i = 0; i < n; i++) pos.push(fr.fromFace && n > 1 ? (i * fr.len) / (n - 1) : i * v.spacing); }
    let inst;
    app.commit('Roof Trusses', () => {
      inst = makeGroup(app, 'Trusses', (E) => {
        for (const s of pos) {
          const o = fr.start.clone().addScaledVector(fr.along, s);
          // keep the end trusses inside the footprint
          if (fr.fromFace) o.addScaledVector(fr.along, s === 0 ? v.memW / 2 : Math.abs(s - fr.len) < 1e-6 ? -v.memW / 2 : 0);
          subGroup(app.model, E, 'Truss', (G) => trussGeom(G, lines, o, fr.span, fr.along, v, props));
        }
      });
    });
    finish(app, inst, `${pos.length} ${v.type} trusses, span ${app.units.format(fr.W)}.`);
  }, { key: 'build:mtTruss', intro: 'A face: trusses span its short side and repeat along the long side. An edge: the edge is the span; trusses repeat to its left.' });
}
export function raftersGeom(model, E, fr, v) {
  const k = Math.tan(v.pitch * D2R), props = { mat: v.mat }, W = fr.W, o = v.overhang;
  const zr = fr.start.z + (W / 2) * k;
  const at = (s, t, z) => fr.start.clone().addScaledVector(fr.along, s).addScaledVector(fr.span, t).setZ(z);
  subGroup(model, E, 'Ridge Board', (G) => member(G, at(0, W / 2, zr + v.depth / 2), at(fr.len, W / 2, zr + v.depth / 2), v.thick, v.depth + 60, props));
  const n = Math.max(1, Math.round(fr.len / v.spacing));
  let c = 0;
  for (let i = 0; i <= n; i++) {
    let s = (i * fr.len) / n; s = Math.min(fr.len - v.thick / 2, Math.max(v.thick / 2, s));
    for (const side of [0, 1]) {
      const t0 = side ? W + o : -o, eave = at(s, t0, fr.start.z - o * k + v.depth / 2), ridge = at(s, W / 2 + (side ? v.thick / 2 : -v.thick / 2), zr + v.depth / 2);
      const t = ridge.clone().sub(eave).normalize();
      member(E, eave, ridge, v.thick, v.depth, props, { up: t.clone().cross(fr.along) });
      c++;
    }
  }
  return c;
}
export function mtRafters(app) {
  const fr = spanFrame(app, false);
  if (!need(app, fr && fr.fromFace, 'Rafters: select a rectangular horizontal footprint face first.')) return;
  form(app, 'Medeek Truss — Common Rafters', [
    { k: 'pitch', label: 'Pitch (°)', type: 'deg', v: 30, min: 5, max: 70 },
    { k: 'overhang', label: 'Overhang', type: 'len', v: 500 },
    { k: 'spacing', label: 'Spacing', type: 'len', v: 600 },
    { k: 'thick', label: 'Rafter thickness', type: 'len', v: 45 },
    { k: 'depth', label: 'Rafter depth', type: 'len', v: 140 },
    { k: 'mat', label: 'Material', type: 'mat', v: 'LWood|3' },
  ], (v) => {
    let inst, n = 0;
    app.commit('Rafters', () => { inst = makeGroup(app, 'Rafters', (E) => { n = raftersGeom(app.model, E, fr, v); }); });
    finish(app, inst, `${n} rafters and a ridge board.`);
  }, { key: 'build:mtRafters' });
}
