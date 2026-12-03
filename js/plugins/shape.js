// Plugins › shape modifiers: JointPushPull, RoundCorner, FredoScale, Curviloft, Artisan, BezierSpline (convert).
import * as THREE from 'three';
import { form, S, need, ownEnts, addGroup, chains, face, softenAll, removeFaces, V3 } from './kit.js';
import {
  Entities, nid, addVertex, addFace, removeFace, reverseFace, deleteEdgeRaw, getEdge, faceEdges, cleanupVerts,
  pushPull, healEdge, removeCollinear, moveVerts, fixNonPlanar, splitEdge, eraseEdges, addSegment, updatePlane,
} from '../core/model.js';
import { selVerts, selectionBox, transformSelection, intersectFaces, facesAsCutters, entsBox, trianglesToFaces } from '../core/ops.js';
import { basis, area2, newell, triangulate2, TOL } from '../core/geom.js';

const AX = [['x', 'Red (X)'], ['y', 'Green (Y)'], ['z', 'Blue (Z)']];
const AI = { x: 0, y: 1, z: 2 };
const comp = (p, i) => (i === 0 ? p.x : i === 1 ? p.y : p.z);
const setComp = (p, i, v) => { if (i === 0) p.x = v; else if (i === 1) p.y = v; else p.z = v; };
const unit = (i) => new V3(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0);
const loopEdgeKeys = (l) => l.map((a, i) => [a, l[(i + 1) % l.length]]);

// ---------------------------------------------------------------- target of an operation
// loose faces/edges in the active context, else the content of one selected group/component
function pick(app) {
  const x = S(app);
  if (x.faces.length || x.edges.length) return { kind: 'loose', x };
  if (x.insts.length) return { kind: 'insts', x };
  return null;
}
// inside commit: list of { ents, fids, m (to context), inv, inst }
function resolve(app, t, opts = {}) {
  const { x } = t;
  if (t.kind === 'loose') return [{ ents: x.ents, fids: x.faces.map((f) => f.id), eids: x.edges.map((e) => e.id), m: null, inv: null, inst: null }];
  const out = [];
  for (const inst of x.insts) {
    const ents = ownEnts(app, inst); if (!ents) continue;
    if (opts.noNested && ents.insts.size) continue;
    out.push({ ents, fids: [...ents.faces.keys()], eids: [...ents.edges.keys()], m: inst.m.clone(), inv: inst.m.clone().invert(), inst });
  }
  return out;
}
const finishSel = (app, t, keys) => { app.applySelection(t.kind === 'insts' ? t.x.insts.map((i) => 'i' + i.id) : keys, 'set'); };

// ================================================================ JointPushPull
// mode: joint | vector | normal | thicken. dir: V3 for vector mode (null = average normal).
export function jointPushPull(ents, fids, d, mode = 'joint', dir = null) {
  const F = fids.map((id) => ents.faces.get(id)).filter(Boolean);
  if (!F.length || Math.abs(d) < TOL) return [];
  if (mode === 'normal') {
    for (const f of F) if (ents.faces.has(f.id)) pushPull(ents, f.id, d, false);
    ents.touch(); return [];
  }
  const Fset = new Set(F.map((f) => f.id));
  // vertex → normals of adjacent selected faces
  const vn = new Map();
  for (const f of F) for (const l of f.loops) for (const v of l) { if (!vn.has(v)) vn.set(v, []); const L = vn.get(v); if (!L.some((n) => n.dot(f.n) > 1 - 1e-6)) L.push(f.n.clone()); }
  let vecAll = null;
  if (mode === 'vector') {
    if (dir) vecAll = dir.clone().normalize().multiplyScalar(d);
    else { const a = new V3(); for (const f of F) a.addScaledVector(f.n, Math.abs(f.n.dot(f.n)) * 1); vecAll = (a.lengthSq() > 1e-9 ? a.normalize() : new V3(0, 0, 1)).multiplyScalar(d); }
  }
  const offs = new Map();
  for (const [v, ns] of vn) {
    let off;
    if (vecAll) off = vecAll.clone();
    else {
      const avg = new V3(); for (const n of ns) avg.add(n);
      if (avg.lengthSq() < 1e-9) avg.copy(ns[0]); avg.normalize();
      let c = 0; for (const n of ns) c += avg.dot(n); c = Math.max(0.25, c / ns.length);
      off = avg.multiplyScalar(d / c);
    }
    offs.set(v, off);
  }
  // classic push/pull: when every other face at the moved vertices contains its offset, just stretch them
  if (mode !== 'thicken') {
    let stretch = true;
    const other = new Set();
    for (const [v, off] of offs) {
      for (const eid of ents.vedges.get(v) || []) for (const fid of ents.edges.get(eid).faces) {
        if (Fset.has(fid)) continue;
        const g = ents.faces.get(fid); other.add(g);
        if (Math.abs(g.n.dot(off)) > 1e-6 * Math.max(1, off.length())) stretch = false;
      }
      if (!stretch) break;
    }
    if (stretch && other.size) {
      for (const [v, off] of offs) ents.verts.get(v).p.add(off);
      for (const f of [...F, ...other]) updatePlane(ents, f);
      ents.touch();
      return F;
    }
  }
  const nv = new Map();
  for (const [v, off] of offs) nv.set(v, addVertex(ents, ents.P(v).clone().add(off), false));
  const thick = mode === 'thicken', flipNew = thick && d < 0;
  const made = [];
  // edges of the selection with the count of selected faces using them
  const ecount = new Map();
  for (const f of F) for (const l of f.loops) for (const [a, b] of loopEdgeKeys(l)) { const k = a < b ? a + '_' + b : b + '_' + a; ecount.set(k, (ecount.get(k) || 0) + 1); }
  // offset faces
  for (const f of F) {
    let loops = f.loops.map((l) => l.map((v) => nv.get(v)));
    if (flipNew) loops = loops.map((l) => l.slice().reverse());
    const g = addFace(ents, loops, { mat: flipNew ? f.back : f.mat, back: flipNew ? f.mat : f.back, tag: f.tag });
    if (g) made.push(g);
  }
  // copy soft flags onto the offset edges
  for (const f of F) for (const l of f.loops) for (const [a, b] of loopEdgeKeys(l)) {
    const e = getEdge(ents, a, b), e2 = getEdge(ents, nv.get(a), nv.get(b));
    if (e && e2) { e2.soft = e.soft; e2.smooth = e.smooth; }
  }
  // side faces along the boundary
  const sideEdges = [];
  for (const f of F) for (const l of f.loops) for (const [a, b] of loopEdgeKeys(l)) {
    const k = a < b ? a + '_' + b : b + '_' + a;
    if (ecount.get(k) !== 1) continue;
    let q = [a, b, nv.get(b), nv.get(a)];
    if (flipNew) q = q.reverse();
    const src = getEdge(ents, a, b);
    const g = addFace(ents, [q], { mat: f.mat, back: f.back, tag: f.tag });
    if (g) { made.push(g); sideEdges.push(getEdge(ents, a, nv.get(a)), getEdge(ents, b, nv.get(b))); }
    if (src && src.soft) { const t = getEdge(ents, nv.get(a), nv.get(b)); if (t) { t.soft = t.smooth = true; } }
  }
  // side seams between nearly flush side quads are soft
  for (const e of sideEdges) {
    if (!e || e.faces.size !== 2) continue;
    const [g1, g2] = [...e.faces].map((x) => ents.faces.get(x));
    if (g1 && g2 && g1.n.dot(g2.n) > Math.cos(Math.PI / 6)) e.soft = e.smooth = true;
  }
  if (thick) { if (d > 0) for (const f of F) if (ents.faces.has(f.id)) reverseFace(ents, f); }
  else {
    const touched = new Set();
    for (const f of F) { for (const e of faceEdges(ents, f)) touched.add(e); removeFace(ents, f); }
    for (const e of touched) if (ents.edges.has(e.id) && !e.faces.size) deleteEdgeRaw(ents, e);
    // merge an old wall with the new side quad when they are coplanar (classic push/pull look)
    for (const e of touched) if (ents.edges.has(e.id) && e.faces.size === 2) { const [g1, g2] = [...e.faces].map((x) => ents.faces.get(x)); if (g1 && g2 && !Fset.has(g1.id) && g1.n.dot(g2.n) > 1 - 1e-6 && Math.abs(g1.d - g2.d) < TOL) healEdge(ents, e); }
    // seams swallowed by a healed face are left without faces: drop them
    for (const e of [...touched, ...sideEdges]) if (e && ents.edges.has(e.id) && !e.faces.size) deleteEdgeRaw(ents, e);
    cleanupVerts(ents);
    removeCollinear(ents, [...vn.keys()].filter((v) => ents.verts.has(v)));
  }
  ents.touch();
  return made.filter((f) => ents.faces.has(f.id));
}

export function jppRun(app, mode = 'joint') {
  const t = pick(app);
  if (!need(app, t && (t.kind === 'insts' || t.x.faces.length), 'JointPushPull: select one or more faces (or a group to work on all its faces).')) return;
  const names = { joint: 'Joint Push Pull', vector: 'Vector Push Pull', normal: 'Normal Push Pull', thicken: 'Thicken Surface' };
  const fields = [{ k: 'd', label: mode === 'thicken' ? 'Thickness' : 'Distance', type: 'len', v: 100, help: 'Positive = along the front of the faces' }];
  if (mode === 'vector') fields.push({ k: 'dir', label: 'Direction', type: 'sel', v: 'avg', opts: [['avg', 'Average normal'], ['x', 'Red (X)'], ['y', 'Green (Y)'], ['z', 'Blue (Z)']] });
  form(app, names[mode], fields, (o) => {
    const keys = [];
    app.commit(names[mode], () => {
      for (const T of resolve(app, t)) {
        let dir = null;
        if (o.dir && o.dir !== 'avg') { dir = unit(AI[o.dir]); if (T.inv) dir.transformDirection(T.inv); }
        const made = jointPushPull(T.ents, T.fids, o.d, mode, dir);
        if (!T.inst) keys.push(...made.map((f) => 'f' + f.id));
      }
    });
    finishSel(app, t, keys);
    app.toast(`${names[mode]}: done.`);
  }, { key: 'shape:jpp:' + mode, intro: mode === 'joint' ? 'Offsets the selected faces as one surface; shared edges stay joined (works on curved surfaces).' : null });
}

// ================================================================ RoundCorner — solids
function solve3(M, b) {
  const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(M); if (Math.abs(D) < 1e-14) return null;
  const r = [];
  for (let c = 0; c < 3; c++) { const m = M.map((row, i) => row.map((x, j) => (j === c ? b[i] : x))); r.push(det(m) / D); }
  return new V3(r[0], r[1], r[2]);
}
let _Convex = null;
async function convexLib() {
  if (_Convex) return _Convex;
  for (const p of ['three/addons/geometries/ConvexGeometry.js', 'three/examples/jsm/geometries/ConvexGeometry.js']) {
    try { _Convex = (await import(p)).ConvexGeometry; if (_Convex) return _Convex; } catch (e) { /* next */ }
  }
  throw new Error('Convex hull library could not be loaded');
}
// returns { pos (flat triangles), mat } or { error }
export async function roundSolid(ents, r, segs = 4, mode = 'round') {
  const faces = [...ents.faces.values()];
  if (faces.length < 4) return { error: 'not a solid' };
  const planes = [];
  for (const f of faces) if (!planes.some((p) => p.n.dot(f.n) > 1 - 1e-6 && Math.abs(p.d - f.d) < TOL * 4)) planes.push({ n: f.n.clone(), d: f.d });
  const verts = [...ents.verts.values()].filter((v) => (ents.vedges.get(v.id) || new Set()).size);
  for (const v of verts) for (const p of planes) if (p.n.dot(v.p) - p.d > 0.5) return { error: 'not convex' };
  const bb = new THREE.Box3(); for (const v of verts) bb.expandByPoint(v.p);
  const sz = bb.getSize(new V3());
  r = Math.min(r, Math.min(sz.x || Infinity, sz.y || Infinity, sz.z || Infinity) * 0.49);
  if (!(r > 0)) return { error: 'radius' };
  const pts = [], seen = [];
  const push = (p) => pts.push(p);
  for (const v of verts) {
    const on = planes.filter((p) => Math.abs(p.n.dot(v.p) - p.d) < TOL * 4);
    if (!on.length) continue;
    // inset vertex: least squares of n·q = d − r, lightly pulled toward the vertex
    const eps = 1e-6, M = [[eps, 0, 0], [0, eps, 0], [0, 0, eps]], b = [eps * v.p.x, eps * v.p.y, eps * v.p.z];
    for (const p of on) { const n = [p.n.x, p.n.y, p.n.z]; for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) M[i][j] += n[i] * n[j]; b[i] += n[i] * (p.d - r); } }
    const q = solve3(M, b) || v.p.clone();
    if (seen.some((s) => s.distanceTo(q) < 0.01)) continue;
    seen.push(q);
    const N = on.map((p) => p.n);
    for (const n of N) push(q.clone().addScaledVector(n, r));
    if (mode !== 'round') continue;
    const m = new V3(); for (const n of N) m.add(n); m.normalize();
    const S = Math.max(1, segs);
    for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) {
      // spherical triangle (m, ni, nj) sampled on a barycentric grid
      for (let a = 0; a <= S; a++) for (let c = 0; c <= S - a; c++) {
        const w0 = (S - a - c) / S, w1 = a / S, w2 = c / S;
        const dvec = m.clone().multiplyScalar(w0).addScaledVector(N[i], w1).addScaledVector(N[j], w2);
        if (dvec.lengthSq() < 1e-9) continue;
        push(q.clone().addScaledVector(dvec.normalize(), r));
      }
    }
  }
  if (pts.length < 4) return { error: 'degenerate' };
  const Convex = await convexLib();
  const g = new Convex(pts);
  const pos = Array.from(g.getAttribute('position').array);
  const mat = faces[0].mat, back = faces[0].back;
  return { pos, mat, back, r };
}
export function rcSolid(app, mode = 'round') {
  const x = S(app);
  if (!need(app, x.insts.length, 'RoundCorner: select one or more solid groups or components (convex shapes such as boxes and prisms).')) return;
  const fields = [{ k: 'r', label: mode === 'round' ? 'Radius' : 'Bevel size', type: 'len', v: 50 }];
  if (mode === 'round') fields.push({ k: 'segs', label: 'Segments (per 90°)', type: 'int', v: 4, min: 1, max: 12 });
  form(app, mode === 'round' ? 'Round Edges' : 'Bevel Edges', fields, async (o) => {
    const t = { kind: 'insts', x };
    // compute first (async hull), then commit
    const jobs = [];
    for (const inst of x.insts) {
      const d = app.model.defs.get(inst.def); if (!d) continue;
      if (d.ents.insts.size) { jobs.push({ inst, res: { error: 'nested' } }); continue; }
      let res; try { res = await roundSolid(d.ents, o.r, o.segs || 1, mode); } catch (e) { res = { error: e.message }; }
      jobs.push({ inst, res });
    }
    let ok = 0; const bad = [];
    app.commit(mode === 'round' ? 'Round Edges' : 'Bevel Edges', () => {
      for (const { inst, res } of jobs) {
        if (res.error) { bad.push(res.error); continue; }
        ownEnts(app, inst);
        const def = app.model.defs.get(inst.def);
        const E = new Entities();
        trianglesToFaces(E, res.pos, { mat: res.mat, smoothDeg: mode === 'round' ? 35 : 1 });
        if (res.back != null) for (const f of E.faces.values()) f.back = res.back;
        def.ents = E; ok++;
      }
    });
    finishSel(app, t, []);
    app.toast(ok ? `${mode === 'round' ? 'Rounded' : 'Bevelled'} ${ok} solid${ok > 1 ? 's' : ''}.${bad.length ? ` Skipped ${bad.length} (${[...new Set(bad)].join(', ')}).` : ''}` : `Nothing changed: ${[...new Set(bad)].join(', ') || 'no solids'} (needs a convex solid without nested groups).`);
  }, { key: 'shape:rc:' + mode, intro: 'Works on convex solid groups (boxes, prisms, wedges). The group keeps its material.' });
}

// ================================================================ RoundCorner — face corners (2D)
// pts2 CCW [[x,y]] → new polygon with filleted corners. Returns { poly, arcs:[{c,r,from,to,i0,i1}] }
export function filletPoly(pts2, r, segs = 6, concave = true) {
  const n = pts2.length, out = [], arcs = [];
  const L = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  for (let i = 0; i < n; i++) {
    const a = pts2[(i - 1 + n) % n], b = pts2[i], c = pts2[(i + 1) % n];
    const la = L(a, b), lc = L(b, c);
    if (la < 1e-9 || lc < 1e-9) { out.push(b); continue; }
    const d1 = [(a[0] - b[0]) / la, (a[1] - b[1]) / la], d2 = [(c[0] - b[0]) / lc, (c[1] - b[1]) / lc];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    const phi = Math.acos(Math.max(-1, Math.min(1, d1[0] * d2[0] + d1[1] * d2[1])));
    if (phi > Math.PI - 1e-3 || phi < 1e-3 || (!concave && cross < 0)) { out.push(b); continue; }
    let t = r / Math.tan(phi / 2);
    const tmax = Math.min(la, lc) / 2 - 1e-6;
    if (t > tmax) t = tmax;
    const re = t * Math.tan(phi / 2);
    const T1 = [b[0] + d1[0] * t, b[1] + d1[1] * t], T2 = [b[0] + d2[0] * t, b[1] + d2[1] * t];
    if (segs <= 1) { out.push(T1, T2); continue; }
    const bis = [d1[0] + d2[0], d1[1] + d2[1]], bl = Math.hypot(bis[0], bis[1]);
    const h = re / Math.sin(phi / 2);
    const C = [b[0] + (bis[0] / bl) * h, b[1] + (bis[1] / bl) * h];
    let a0 = Math.atan2(T1[1] - C[1], T1[0] - C[0]), a1 = Math.atan2(T2[1] - C[1], T2[0] - C[0]);
    let da = a1 - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
    const i0 = out.length;
    for (let k = 0; k <= segs; k++) { const an = a0 + (da * k) / segs; out.push([C[0] + re * Math.cos(an), C[1] + re * Math.sin(an)]); }
    arcs.push({ c: C, r: re, a0, da, i0, i1: out.length - 1 });
  }
  return { poly: out, arcs };
}
export function filletFace(ents, f, r, segs, concave = true) {
  const outer = f.loops[0];
  for (const [a, b] of loopEdgeKeys(outer)) { const e = getEdge(ents, a, b); if (e && e.faces.size > 1) return { error: 'shared' }; }
  const { u, v } = basis(f.n);
  const p2 = outer.map((id) => { const p = ents.P(id); return [p.dot(u), p.dot(v)]; });
  const ccw = area2(p2) > 0;
  const src = ccw ? p2 : p2.slice().reverse();
  const { poly, arcs } = filletPoly(src, r, segs, concave);
  const res = ccw ? poly : poly.slice().reverse();
  const n = f.n.clone(), d = f.d;
  const to3 = (q) => u.clone().multiplyScalar(q[0]).addScaledVector(v, q[1]).addScaledVector(n, d);
  const props = { mat: f.mat, back: f.back, tag: f.tag, hidden: f.hidden, uv: f.uv };
  const holes = f.loops.slice(1).map((l) => l.slice());
  const oldEdges = faceEdges(ents, f).filter((e) => f.loops[0].includes(e.a) && f.loops[0].includes(e.b));
  removeFace(ents, f);
  for (const e of oldEdges) if (ents.edges.has(e.id) && !e.faces.size) deleteEdgeRaw(ents, e);
  const ids = res.map((q) => addVertex(ents, to3(q)));
  const clean = ids.filter((id, i) => id !== ids[(i + 1) % ids.length]);
  const g = addFace(ents, [clean, ...holes], props);
  if (g && g.n.dot(n) < 0) { reverseFace(ents, g); g.mat = props.mat; g.back = props.back; }
  // arcs become curves (radius readable in Entity Info, soft sides after Push/Pull)
  if (g) for (const A of arcs) {
    const k0 = ccw ? A.i0 : res.length - 1 - A.i1, k1 = ccw ? A.i1 : res.length - 1 - A.i0;
    const cid = nid();
    const c3 = to3(A.c);
    ents.curves.set(cid, { id: cid, center: c3, normal: n.clone(), radius: A.r, segs: k1 - k0, arc: true, xa: to3([A.c[0] + Math.cos(A.a0), A.c[1] + Math.sin(A.a0)]).sub(c3).normalize(), a0: 0, a1: Math.abs(A.da) });
    for (let k = k0; k < k1; k++) { const e = getEdge(ents, ids[k], ids[k + 1]); if (e) e.curve = cid; }
  }
  cleanupVerts(ents); ents.touch();
  return { face: g };
}
export function rcFace(app, mode = 'fillet') {
  const x = S(app);
  if (!need(app, x.faces.length, 'Select one or more flat faces (before Push/Pull) to round their corners.')) return;
  const fields = [{ k: 'r', label: mode === 'fillet' ? 'Radius' : 'Chamfer size', type: 'len', v: 100 }];
  if (mode === 'fillet') fields.push({ k: 'segs', label: 'Segments per corner', type: 'int', v: 6, min: 2, max: 48 });
  fields.push({ k: 'concave', label: 'Also inner (concave) corners', type: 'chk', v: true });
  form(app, mode === 'fillet' ? 'Fillet Face Corners' : 'Chamfer Face Corners', fields, (o) => {
    const keys = []; let skipped = 0;
    app.commit(mode === 'fillet' ? 'Fillet Corners' : 'Chamfer Corners', () => {
      for (const f of x.faces) {
        if (!x.ents.faces.has(f.id)) continue;
        // chamfer size is measured along the edges: tangent length t = size → r = t·tan(φ/2) handled by passing r through segs=1 path
        const r = mode === 'fillet' ? o.r : o.r;
        const res = filletFace(x.ents, f, r, mode === 'fillet' ? o.segs : 1, o.concave);
        if (res.error) skipped++; else if (res.face) keys.push('f' + res.face.id);
      }
    });
    app.applySelection(keys, 'set');
    app.toast(`${keys.length} face${keys.length === 1 ? '' : 's'} done.` + (skipped ? ` ${skipped} skipped: their edges are shared with other faces (use Round Edges of Solid for 3D shapes).` : ''));
  }, { key: 'shape:rcface:' + mode });
}

// ================================================================ FredoScale
// collect movable vertices: [{ ents, vids, m, inv }] with context-space positions
function deformTargets(app, t) {
  const out = [];
  if (t.kind === 'loose') { const { ents } = app.ctxInfo(); out.push({ ents, vids: [...selVerts(ents, app.sel)], m: null, inv: null }); }
  for (const inst of t.x.insts) { const ents = ownEnts(app, inst); if (ents) out.push({ ents, vids: [...ents.verts.keys()], m: inst.m.clone(), inv: inst.m.clone().invert() }); }
  return out;
}
export function deformFn(kind, box, axis, amount, dirAxis) {
  const L = Math.max(1e-6, comp(box.max, axis) - comp(box.min, axis)), c = box.getCenter(new V3()), lo = comp(box.min, axis);
  const tOf = (p) => (comp(p, axis) - lo) / L;
  if (kind === 'twist') {
    const ang = (amount * Math.PI) / 180;
    return (p) => { const a = ang * tOf(p), q = p.clone().sub(c); q.applyAxisAngle(unit(axis), a); return q.add(c); };
  }
  if (kind === 'taper') {
    const k = amount / 100;
    return (p) => { const s = 1 + (k - 1) * tOf(p), q = p.clone(); for (let i = 0; i < 3; i++) if (i !== axis) setComp(q, i, comp(c, i) + (comp(p, i) - comp(c, i)) * s); return q; };
  }
  if (kind === 'shear') {
    return (p) => p.clone().addScaledVector(unit(dirAxis), amount * tOf(p));
  }
  if (kind === 'bend') {
    const th = (amount * Math.PI) / 180; if (Math.abs(th) < 1e-6) return (p) => p.clone();
    const R = L / th, b = dirAxis;
    return (p) => {
      const xx = comp(p, axis) - lo, yy = comp(p, b) - comp(c, b), phi = xx / R, rho = R - yy;
      const q = p.clone(); setComp(q, axis, lo + rho * Math.sin(phi)); setComp(q, b, comp(c, b) + R - rho * Math.cos(phi)); return q;
    };
  }
  return (p) => p.clone();
}
export function applyDeform(targets, fnFactory) {
  // bounding box over all targets in context space
  const box = new THREE.Box3();
  for (const T of targets) for (const id of T.vids) { const p = T.ents.P(id).clone(); box.expandByPoint(T.m ? p.applyMatrix4(T.m) : p); }
  if (box.isEmpty()) return 0;
  const fn = fnFactory(box);
  let n = 0;
  for (const T of targets) {
    const fs = moveVerts(T.ents, T.vids, (p) => { const q = T.m ? p.applyMatrix4(T.m) : p; const r = fn(q); return T.inv ? r.applyMatrix4(T.inv) : r; });
    fixNonPlanar(T.ents, [...fs]);
    for (const e of T.ents.edges.values()) if (e.faces.size === 2) { const [a, b] = [...e.faces].map((k) => T.ents.faces.get(k)); if (a && b && a.n.dot(b.n) > Math.cos(Math.PI / 9) && a.n.dot(b.n) < 1 - 1e-6) e.soft = e.smooth = true; }
    T.ents.touch(); n += T.vids.length;
  }
  return n;
}
export function fsDeform(app, kind = 'twist') {
  const t = pick(app);
  if (!need(app, t, 'FredoScale: select geometry or groups to deform.')) return;
  const label = { twist: 'Twist', bend: 'Bend', taper: 'Taper', shear: 'Shear' }[kind];
  const fields = [{ k: 'axis', label: kind === 'bend' ? 'Along axis' : 'Axis', type: 'sel', v: kind === 'bend' ? 'x' : 'z', opts: AX }];
  if (kind === 'twist') fields.push({ k: 'amt', label: 'Twist angle (°)', type: 'num', v: 90 });
  if (kind === 'bend') fields.push({ k: 'amt', label: 'Bend angle (°)', type: 'num', v: 90 }, { k: 'dir', label: 'Bend toward', type: 'sel', v: 'z', opts: AX });
  if (kind === 'taper') fields.push({ k: 'amt', label: 'Scale at the end (%)', type: 'num', v: 50, min: 0 });
  if (kind === 'shear') fields.push({ k: 'amt', label: 'Shear distance', type: 'len', v: 500 }, { k: 'dir', label: 'Shear toward', type: 'sel', v: 'x', opts: AX });
  form(app, label, fields, (o) => {
    const axis = AI[o.axis];
    let dirAxis = o.dir ? AI[o.dir] : (axis === 2 ? 0 : 2);
    if (dirAxis === axis) dirAxis = axis === 2 ? 0 : 2;
    let n = 0;
    app.commit(label, () => { n = applyDeform(deformTargets(app, t), (box) => deformFn(kind, box, axis, o.amt, dirAxis)); });
    finishSel(app, t, [...app.sel]);
    app.toast(`${label}: ${n} vertices moved.` + (n < 12 ? ' Tip: FredoScale › Slice first for a smooth result.' : ''));
  }, { key: 'shape:fs:' + kind, intro: 'Measured over the bounding box of the selection, from its start along the axis.' });
}
export function fsStretch(app) {
  const t = pick(app);
  if (!need(app, t, 'Select what to stretch.')) return;
  const { ents } = app.ctxInfo();
  const bb = selectionBox(app.model, ents, app.sel); if (bb.isEmpty()) { app.toast('Nothing measurable selected.'); return; }
  const sz = bb.getSize(new V3()), f = (mm) => app.units.format(mm, { approx: false });
  form(app, 'Box Stretch to Size', [
    { k: 'x', label: 'Size red (X)', type: 'text', v: f(sz.x), fixed: true },
    { k: 'y', label: 'Size green (Y)', type: 'text', v: f(sz.y), fixed: true },
    { k: 'z', label: 'Size blue (Z)', type: 'text', v: f(sz.z), fixed: true },
    { k: 'anchor', label: 'Fixed point', type: 'sel', v: 'min', opts: [['min', 'Start corner (min X,Y,Z)'], ['center', 'Centre'], ['base', 'Centre of the base']] },
    { k: 'uni', label: 'Keep proportions (use the first changed size)', type: 'chk', v: false },
  ], (o) => {
    const want = [o.x, o.y, o.z].map((s, i) => { const v = s ? app.units.parse(s) : null; return v && v > 0 ? v : comp(sz, i); });
    let k = want.map((v, i) => (comp(sz, i) > 1e-6 ? v / comp(sz, i) : 1));
    if (o.uni) { const ch = k.find((x) => Math.abs(x - 1) > 1e-9) ?? 1; k = [ch, ch, ch]; }
    const c = bb.getCenter(new V3());
    const A = o.anchor === 'min' ? bb.min.clone() : o.anchor === 'base' ? new V3(c.x, c.y, bb.min.z) : c;
    const M = new THREE.Matrix4().makeTranslation(A.x, A.y, A.z).multiply(new THREE.Matrix4().makeScale(k[0] || 1, k[1] || 1, k[2] || 1)).multiply(new THREE.Matrix4().makeTranslation(-A.x, -A.y, -A.z));
    const keys = [...app.sel];
    app.commit('Box Stretch', () => { const { ents: E } = app.ctxInfo(); transformSelection(app.model, E, new Set(keys), M); });
    app.applySelection(keys, 'set');
    app.toast('Stretched to ' + want.map(f).join(' × '));
  }, { key: 'shape:fsstretch' });
}
// cut faces of ents by planes ⟂ axis (local coords). Returns number of cut segments.
export function sliceEnts(ents, fids, axis, count) {
  const box = new THREE.Box3();
  for (const id of fids) { const f = ents.faces.get(id); if (f) for (const l of f.loops) for (const v of l) box.expandByPoint(ents.P(v)); }
  if (box.isEmpty() || count < 2) return 0;
  const lo = comp(box.min, axis), hi = comp(box.max, axis);
  const ax = unit(axis), o = [0, 1, 2].filter((i) => i !== axis), pad = box.getSize(new V3()).length() + 10;
  const c = box.getCenter(new V3());
  const cutters = [];
  for (let i = 1; i < count; i++) {
    const s = lo + ((hi - lo) * i) / count;
    const p = c.clone(); setComp(p, axis, s);
    const a = unit(o[0]).multiplyScalar(pad), b = unit(o[1]).multiplyScalar(pad);
    const loop = [p.clone().sub(a).sub(b), p.clone().add(a).sub(b), p.clone().add(a).add(b), p.clone().sub(a).add(b)];
    cutters.push({ loops: [loop], n: ax.clone(), d: s, id: -1 - i });
  }
  const targets = facesAsCutters(null, ents, fids.filter((id) => ents.faces.has(id)));
  const before = new Set(ents.faces.keys()), keepPlanes = [...ents.faces.values()].filter((f) => Math.abs(f.n.dot(ax)) > 1 - 1e-6).map((f) => f.n.dot(ax) * f.d);
  const n = intersectFaces(ents, targets, cutters);
  // the cut also closes cross-section faces inside solids: remove those (only the seams are wanted)
  const cutAt = cutters.map((c) => c.d);
  for (const f of [...ents.faces.values()]) {
    if (before.has(f.id) || Math.abs(f.n.dot(ax)) < 1 - 1e-6) continue;
    const d = f.n.dot(ax) * f.d;
    if (cutAt.some((s) => Math.abs(s - d) < TOL * 2) && !keepPlanes.some((s) => Math.abs(s - d) < TOL * 2)) removeFace(ents, f);
  }
  // new seams on flat faces are soft (they only exist to bend smoothly)
  for (const e of ents.edges.values()) {
    if (e.faces.size !== 2) continue;
    const pa = ents.P(e.a), pb = ents.P(e.b);
    if (Math.abs(comp(pa, axis) - comp(pb, axis)) > TOL) continue;
    const [f1, f2] = [...e.faces].map((k) => ents.faces.get(k));
    if (f1 && f2 && f1.n.dot(f2.n) > 1 - 1e-6) e.soft = e.smooth = true;
  }
  return n;
}
export function fsSlice(app) {
  const t = pick(app);
  if (!need(app, t && (t.kind === 'insts' || t.x.faces.length), 'Select faces or groups to slice.')) return;
  form(app, 'Slice for Smooth Deform', [{ k: 'axis', label: 'Across axis', type: 'sel', v: 'z', opts: AX }, { k: 'n', label: 'Number of slices', type: 'int', v: 12, min: 2, max: 200 }], (o) => {
    let n = 0;
    app.commit('Slice', () => {
      for (const T of resolve(app, t)) {
        let axis = AI[o.axis];
        n += sliceEnts(T.ents, T.fids, axis, o.n);
      }
    });
    finishSel(app, t, []);
    app.toast(n ? `Sliced into ${o.n} bands.` : 'Nothing to slice.');
  }, { key: 'shape:fsslice' });
}

// ================================================================ Curviloft
export function resample(pts, closed, N) {
  const P = closed ? [...pts, pts[0]] : pts.slice();
  const cum = [0]; for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + P[i].distanceTo(P[i - 1]));
  const L = cum[cum.length - 1]; if (L < 1e-9) return Array.from({ length: N }, () => pts[0].clone());
  const out = [], steps = closed ? N : N - 1;
  let j = 0;
  for (let i = 0; i < N; i++) {
    const s = (L * i) / steps;
    while (j < cum.length - 2 && cum[j + 1] < s) j++;
    const seg = cum[j + 1] - cum[j], t = seg > 1e-12 ? (s - cum[j]) / seg : 0;
    out.push(P[j].clone().lerp(P[j + 1], Math.max(0, Math.min(1, t))));
  }
  return out;
}
const centroid = (pts) => pts.reduce((a, p) => a.add(p), new V3()).divideScalar(pts.length);
function alignTo(A, B, closed) {
  const N = A.length;
  if (!closed) { const d1 = A[0].distanceTo(B[0]) + A[N - 1].distanceTo(B[N - 1]), d2 = A[0].distanceTo(B[N - 1]) + A[N - 1].distanceTo(B[0]); return d2 < d1 ? B.slice().reverse() : B; }
  let best = B, bd = Infinity;
  for (const cand of [B, B.slice().reverse()]) for (let s = 0; s < N; s++) {
    let d = 0; for (let i = 0; i < N; i++) d += A[i].distanceTo(cand[(i + s) % N]);
    if (d < bd) { bd = d; best = cand.slice(s).concat(cand.slice(0, s)); }
  }
  return best;
}
const cr = (p0, p1, p2, p3, t) => {
  const t2 = t * t, t3 = t2 * t;
  return new V3(
    0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
    0.5 * (2 * p1.z + (-p0.z + p2.z) * t + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3));
};
// grid rows → faces in ents (quads, split into triangles when warped)
export function gridFaces(ents, G, closedU, props, opts = {}) {
  const made = [];
  for (let r = 0; r + 1 < G.length; r++) {
    const A = G[r], B = G[r + 1], n = A.length, lim = closedU ? n : n - 1;
    for (let j = 0; j < lim; j++) {
      const k = (j + 1) % n, q = [A[j], A[k], B[k], B[j]];
      const nn = newell(q); const len = nn.length();
      let planar = len > 1e-9;
      if (planar) { nn.divideScalar(len); const d0 = nn.dot(q[0]); planar = q.every((p) => Math.abs(nn.dot(p) - d0) < TOL * 2); }
      if (planar) { const f = face(ents, opts.flip ? q.slice().reverse() : q, props); if (f) made.push(f); }
      else for (const tri of [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]) { const f = face(ents, opts.flip ? tri.reverse() : tri, props); if (f) made.push(f); }
    }
  }
  softenAll(ents, opts.softDeg ?? 40);
  return made;
}
export function loftGrid(profiles, closed, rows) {
  const K = profiles.length, G = [];
  for (let k = 0; k + 1 < K; k++) {
    const steps = rows + 1;
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      if (rows === 0 || K === 2 && rows === 0) { G.push(profiles[k].map((p, j) => p.clone().lerp(profiles[k + 1][j], t))); continue; }
      G.push(profiles[k].map((_, j) => cr(profiles[Math.max(0, k - 1)][j], profiles[k][j], profiles[k + 1][j], profiles[Math.min(K - 1, k + 2)][j], t)));
    }
  }
  G.push(profiles[K - 1].map((p) => p.clone()));
  void closed;
  return G;
}
export function orderChains(cs) {
  const cents = cs.map((c) => centroid(c.pts));
  let a = 0, b = 0, bd = -1;
  for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) { const d = cents[i].distanceTo(cents[j]); if (d > bd) { bd = d; a = i; b = j; } }
  void b;
  const order = [a], left = new Set(cs.map((_, i) => i)); left.delete(a);
  while (left.size) { const last = cents[order[order.length - 1]]; let bi = -1, bdd = Infinity; for (const i of left) { const d = last.distanceTo(cents[i]); if (d < bdd) { bdd = d; bi = i; } } order.push(bi); left.delete(bi); }
  return order.map((i) => cs[i]);
}
export function buildLoft(ents, chainList, o = {}) {
  const closed = chainList[0].closed;
  const N = Math.max(3, Math.min(o.n || 64, 200));
  let profs = orderChains(chainList).map((c) => resample(c.pts, c.closed, N));
  for (let k = 1; k < profs.length; k++) profs[k] = alignTo(profs[k - 1], profs[k], closed);
  const G = loftGrid(profs, closed, Math.max(0, o.rows ?? 4));
  const made = gridFaces(ents, G, closed, o.props || null);
  if (closed && made.length) {
    // outward orientation: compare with the axis through the profile centroids
    const f = made[0], fc = centroid(f.loops[0].map((id) => ents.P(id)));
    const ax = centroid(profs[0]);
    if (f.n.dot(fc.clone().sub(ax)) < 0) for (const g of made) if (ents.faces.has(g.id)) { reverseFace(ents, g); [g.mat, g.back] = [g.back, g.mat]; }
    if (o.caps) for (const [row, nxt] of [[G[0], G[1]], [G[G.length - 1], G[G.length - 2]]]) {
      const nn = newell(row); if (nn.lengthSq() < 1e-9) continue; nn.normalize(); const d0 = nn.dot(row[0]);
      if (!row.every((p) => Math.abs(nn.dot(p) - d0) < TOL * 4)) continue;
      const cf = face(ents, row, o.props || null); if (!cf) continue;
      if (cf.n.dot(centroid(row).sub(centroid(nxt))) < 0) reverseFace(ents, cf);
      made.push(cf);
    }
  }
  return made;
}
export function clLoft(app) {
  const x = S(app);
  const cs = chains(x.ents, x.edges.map((e) => e.id));
  if (!need(app, cs.length >= 2, 'Curviloft: select two or more curves (edge chains) to loft between.')) return;
  if (!need(app, cs.every((c) => c.closed === cs[0].closed), 'Curviloft: the curves must be all closed or all open.')) return;
  const maxv = Math.min(64, Math.max(...cs.map((c) => c.pts.length + (c.closed ? 0 : 0))));
  form(app, 'Loft by Spline', [
    { k: 'n', label: 'Points per curve', type: 'int', v: maxv, min: 3, max: 200, fixed: true },
    { k: 'rows', label: 'Rows between curves', type: 'int', v: cs.length > 2 ? 6 : 0, min: 0, max: 40, help: '0 = straight (ruled) surface' },
    { k: 'caps', label: 'Cap the ends (closed planar curves)', type: 'chk', v: true },
    { k: 'mat', label: 'Material', type: 'mat', v: '' },
  ], (o) => {
    let inst;
    app.commit('Curviloft', () => { inst = addGroup(app, 'Loft', (E) => buildLoft(E, cs, { n: o.n, rows: o.rows, caps: o.caps, props: o.mat != null ? { mat: o.mat } : null })); });
    if (inst) app.applySelection(['i' + inst.id], 'set');
    app.toast(inst ? `Loft through ${cs.length} curves.` : 'Could not build the loft.');
  }, { key: 'shape:loft' });
}
// join open chains end to end into one loop; returns list of sides (each V3[]) or null
function loopSides(cs, tol = 1) {
  if (cs.length === 1 && cs[0].closed) return null;
  if (cs.some((c) => c.closed)) return null;
  const left = cs.map((c) => c.pts.slice()), sides = [left.shift()];
  while (left.length) {
    const end = sides[sides.length - 1].at(-1);
    let found = -1, rev = false;
    for (let i = 0; i < left.length; i++) { if (left[i][0].distanceTo(end) < tol) { found = i; break; } if (left[i].at(-1).distanceTo(end) < tol) { found = i; rev = true; break; } }
    if (found < 0) return undefined;
    const s = left.splice(found, 1)[0]; sides.push(rev ? s.reverse() : s);
  }
  if (sides.at(-1).at(-1).distanceTo(sides[0][0]) > tol) return undefined;
  return sides;
}
export function coonsGrid(sides, nu, nv) {
  const [B, Rt, Tr, Lr] = sides;
  const bot = resample(B, false, nu), right = resample(Rt, false, nv), top = resample(Tr.slice().reverse(), false, nu), left = resample(Lr.slice().reverse(), false, nv);
  const P00 = bot[0], P10 = bot[nu - 1], P01 = top[0], P11 = top[nu - 1];
  const G = [];
  for (let j = 0; j < nv; j++) {
    const v = j / (nv - 1), row = [];
    for (let i = 0; i < nu; i++) {
      const u = i / (nu - 1);
      const p = bot[i].clone().multiplyScalar(1 - v).addScaledVector(top[i], v).addScaledVector(left[j], 1 - u).addScaledVector(right[j], u)
        .addScaledVector(P00, -(1 - u) * (1 - v)).addScaledVector(P10, -u * (1 - v)).addScaledVector(P01, -(1 - u) * v).addScaledVector(P11, -u * v);
      row.push(p);
    }
    G.push(row);
  }
  return G;
}
export function fanGrid(loop, rings = 8, smooth = 20) {
  const C = centroid(loop), N = loop.length;
  const G = [loop.map((p) => p.clone())];
  for (let k = 1; k < rings; k++) G.push(loop.map((p) => C.clone().lerp(p, 1 - k / rings)));
  // relax interior rings (Laplacian), boundary fixed
  for (let it = 0; it < smooth; it++) for (let k = 1; k < rings; k++) for (let i = 0; i < N; i++) {
    const inner = k + 1 < rings ? G[k + 1][i] : C;
    const avg = G[k - 1][i].clone().add(inner).add(G[k][(i + 1) % N]).add(G[k][(i - 1 + N) % N]).multiplyScalar(0.25);
    G[k][i].lerp(avg, 0.5);
  }
  return { G, C };
}
export function clSkin(app) {
  const x = S(app);
  const cs = chains(x.ents, x.edges.map((e) => e.id));
  if (!need(app, cs.length >= 1, 'Curviloft Skin: select edges forming one closed contour (one loop, or 2–4 curves meeting end to end).')) return;
  const sides = loopSides(cs);
  if (!need(app, sides !== undefined, 'Curviloft Skin: the selected curves do not meet end to end in a closed loop.')) return;
  form(app, 'Skin Contour', [
    { k: 'n', label: 'Resolution', type: 'int', v: 16, min: 3, max: 80 },
    { k: 'mat', label: 'Material', type: 'mat', v: '' },
  ], (o) => {
    let inst;
    app.commit('Curviloft Skin', () => {
      inst = addGroup(app, 'Skin', (E) => {
        const props = o.mat != null ? { mat: o.mat } : null;
        if (sides && sides.length === 4) { gridFaces(E, coonsGrid(sides, o.n, o.n), false, props); return; }
        const loop = sides ? sides.flatMap((s, i) => (i ? s.slice(1) : s)).slice(0, -1) : cs[0].pts;
        const pts = resample(loop, true, Math.max(8, o.n * 2));
        const { G, C } = fanGrid(pts, Math.max(2, Math.round(o.n / 2)));
        gridFaces(E, G, true, props);
        const last = G[G.length - 1];
        for (let i = 0; i < last.length; i++) face(E, [last[i], last[(i + 1) % last.length], C], props);
        softenAll(E, 40);
        // consistent orientation: face normals agree with the loop's normal
        const nn = newell(pts).normalize();
        for (const f of E.faces.values()) if (f.n.dot(nn) < 0) reverseFace(E, f);
      });
    });
    if (inst) app.applySelection(['i' + inst.id], 'set');
    app.toast(inst ? 'Skin created.' : 'Could not build the skin.');
  }, { key: 'shape:skin' });
}

// ================================================================ Artisan
// polys: [{ v:[ids], mat, back }], P: Map id→V3. creaseKeys: Set 'a_b'. Returns new { polys, P, crease }
const ek = (a, b) => (a < b ? a + '_' + b : b + '_' + a);
export function catmullClark(P, polys, creaseKeys = new Set(), fixBoundary = false) {
  let nextId = 1; for (const id of P.keys()) nextId = Math.max(nextId, id + 1);
  const NP = new Map(), E = new Map(), vf = new Map(), ve = new Map();
  const fp = polys.map((f) => { const c = new V3(); for (const v of f.v) c.add(P.get(v)); return c.divideScalar(f.v.length); });
  polys.forEach((f, fi) => f.v.forEach((a, i) => {
    const b = f.v[(i + 1) % f.v.length], k = ek(a, b);
    if (!E.has(k)) E.set(k, { a, b, faces: [] });
    E.get(k).faces.push(fi);
    if (!vf.has(a)) vf.set(a, []); vf.get(a).push(fi);
    for (const x of [a, b]) { if (!ve.has(x)) ve.set(x, new Set()); ve.get(x).add(k); }
  }));
  const ep = new Map(), sharp = (e, k) => e.faces.length !== 2 || creaseKeys.has(k);
  for (const [k, e] of E) {
    const id = nextId++, m = P.get(e.a).clone().add(P.get(e.b)).multiplyScalar(0.5);
    NP.set(id, sharp(e, k) ? m : P.get(e.a).clone().add(P.get(e.b)).add(fp[e.faces[0]]).add(fp[e.faces[1]]).multiplyScalar(0.25));
    ep.set(k, id);
  }
  const newCrease = new Set();
  for (const [v, p] of P) {
    if (!ve.has(v)) continue;
    const ks = [...ve.get(v)], sh = ks.filter((k) => sharp(E.get(k), k)), n = vf.get(v).length;
    let np;
    if (sh.length >= 2) {
      const bnd = sh.some((k) => E.get(k).faces.length !== 2);
      if (sh.length > 2 || (fixBoundary && bnd)) np = p.clone();
      else { const o = sh.map((k) => { const e = E.get(k); return P.get(e.a === v ? e.b : e.a); }); np = p.clone().multiplyScalar(6).add(o[0]).add(o[1]).divideScalar(8); }
    } else {
      const Q = new V3(); for (const fi of vf.get(v)) Q.add(fp[fi]); Q.divideScalar(n);
      const R = new V3(); for (const k of ks) { const e = E.get(k); R.add(P.get(e.a).clone().add(P.get(e.b)).multiplyScalar(0.5)); } R.divideScalar(ks.length);
      const m = ks.length; np = Q.add(R.multiplyScalar(2)).add(p.clone().multiplyScalar(m - 3)).divideScalar(m);
    }
    NP.set(v, np);
  }
  for (const [k, e] of E) if (creaseKeys.has(k)) { newCrease.add(ek(e.a, ep.get(k))); newCrease.add(ek(ep.get(k), e.b)); }
  const out = [];
  polys.forEach((f, fi) => {
    const cid = nextId++; NP.set(cid, fp[fi]);
    const n = f.v.length;
    for (let i = 0; i < n; i++) {
      const a = f.v[i], nx = f.v[(i + 1) % n], pv = f.v[(i - 1 + n) % n];
      out.push({ v: [a, ep.get(ek(a, nx)), cid, ep.get(ek(pv, a))], mat: f.mat, back: f.back });
    }
  });
  return { P: NP, polys: out, crease: newCrease };
}
// faces of ents → polys (faces with holes triangulated)
export function polysOf(ents, fids) {
  const P = new Map(), polys = [];
  for (const id of fids) {
    const f = ents.faces.get(id); if (!f) continue;
    for (const l of f.loops) for (const v of l) P.set(v, ents.P(v).clone());
    if (f.loops.length === 1) { polys.push({ v: f.loops[0].slice(), mat: f.mat, back: f.back }); continue; }
    const { u, v } = basis(f.n);
    const all = f.loops.flat(), l2 = f.loops.map((l) => l.map((x) => { const p = ents.P(x); return [p.dot(u), p.dot(v)]; }));
    for (const t of triangulate2(l2[0], l2.slice(1))) {
      let tri = t.map((k) => all[k]);
      const pts = tri.map((k) => ents.P(k)); if (newell(pts).dot(f.n) < 0) tri = tri.reverse();
      polys.push({ v: tri, mat: f.mat, back: f.back });
    }
  }
  return { P, polys };
}
export function emitPolys(ents, P, polys, crease = new Set(), softAll = true) {
  const idm = new Map(), vid = (k) => { if (!idm.has(k)) idm.set(k, addVertex(ents, P.get(k))); return idm.get(k); };
  const made = [];
  for (const f of polys) {
    const q = f.v.map((k) => P.get(k));
    const nn = newell(q), len = nn.length();
    let planar = len > 1e-9;
    if (planar && q.length > 3) { nn.divideScalar(len); const d0 = nn.dot(q[0]); planar = q.every((p) => Math.abs(nn.dot(p) - d0) < TOL * 2); }
    const props = { mat: f.mat ?? null, back: f.back ?? null };
    if (planar) { const g = addFace(ents, [f.v.map(vid)], props); if (g) made.push(g); }
    else for (let i = 1; i + 1 < f.v.length; i++) { const g = addFace(ents, [[f.v[0], f.v[i], f.v[i + 1]].map(vid)], props); if (g) made.push(g); }
  }
  const back = new Map([...idm].map(([k, v]) => [v, k]));
  for (const e of ents.edges.values()) {
    if (e.faces.size !== 2) continue;
    const ka = back.get(e.a), kb = back.get(e.b);
    if (ka == null || kb == null) continue;
    if (crease.has(ek(ka, kb))) continue;
    if (softAll) e.soft = e.smooth = true;
  }
  ents.touch();
  return made;
}
export function subdivideEnts(ents, fids, iters = 1, keepCreases = false, fixBoundary = true) {
  let { P, polys } = polysOf(ents, fids);
  let crease = new Set();
  if (keepCreases) for (const id of fids) { const f = ents.faces.get(id); if (f) for (const e of faceEdges(ents, f)) if (!e.soft) crease.add(ek(e.a, e.b)); }
  for (let i = 0; i < iters; i++) ({ P, polys, crease } = catmullClark(P, polys, crease, fixBoundary));
  return { P, polys, crease };
}
export function arSubdivide(app) {
  const t = pick(app);
  if (!need(app, t && (t.kind === 'insts' || t.x.faces.length), 'Artisan: select a group/component or faces to subdivide.')) return;
  form(app, 'Subdivide and Smooth', [
    { k: 'it', label: 'Iterations', type: 'int', v: 2, min: 1, max: 4 },
    { k: 'crease', label: 'Keep hard edges as creases', type: 'chk', v: false },
  ], (o) => {
    let nf = 0; const keys = [];
    app.commit('Subdivide and Smooth', () => {
      for (const T of resolve(app, t, { noNested: true })) {
        const r = subdivideEnts(T.ents, T.fids, o.it, o.crease, !T.inst);
        if (T.inst) { const E = new Entities(); nf += emitPolys(E, r.P, r.polys, r.crease).length; for (const g of T.ents.guides.values()) E.guides.set(g.id, g); app.model.defs.get(T.inst.def).ents = E; }
        else { removeFaces(T.ents, T.fids); const made = emitPolys(T.ents, r.P, r.polys, r.crease); nf += made.length; keys.push(...made.map((f) => 'f' + f.id)); }
      }
    });
    finishSel(app, t, keys);
    app.toast(`Subdivided: ${nf} faces.` + (nf > 20000 ? ' That is heavy — undo and use fewer iterations if the view slows down.' : ''));
  }, { key: 'shape:ar:subdiv', intro: 'Catmull-Clark subdivision: every face is split into quads and the shape is smoothed.' });
}
export function smoothVerts(ents, vids, iters = 5, k = 0.5, fixBoundary = true) {
  const set = new Set(vids), nb = new Map(), bnd = new Set();
  for (const e of ents.edges.values()) {
    if (!set.has(e.a) && !set.has(e.b)) continue;
    for (const [a, b] of [[e.a, e.b], [e.b, e.a]]) { if (!nb.has(a)) nb.set(a, []); nb.get(a).push(b); }
    if (e.faces.size < 2) { bnd.add(e.a); bnd.add(e.b); }
  }
  const move = [...set].filter((v) => nb.has(v) && !(fixBoundary && bnd.has(v)));
  const fs = new Set();
  for (let it = 0; it < iters; it++) {
    const np = new Map();
    for (const v of move) { const L = nb.get(v), c = new V3(); for (const w of L) c.add(ents.P(w)); c.divideScalar(L.length); np.set(v, ents.P(v).clone().lerp(c, k)); }
    for (const f of moveVerts(ents, move, (p) => p)) fs.add(f);
    for (const [v, p] of np) ents.verts.get(v).p.copy(p);
  }
  for (const f of moveVerts(ents, move, (p) => p)) fs.add(f);
  fixNonPlanar(ents, [...fs]);
  for (const e of ents.edges.values()) if (e.faces.size === 2 && (set.has(e.a) || set.has(e.b))) e.soft = e.smooth = true;
  ents.touch();
  return move.length;
}
export function arSmooth(app) {
  const t = pick(app);
  if (!need(app, t, 'Artisan: select faces or a group to smooth.')) return;
  form(app, 'Smooth Vertices', [
    { k: 'it', label: 'Iterations', type: 'int', v: 5, min: 1, max: 100 },
    { k: 'k', label: 'Strength (0–1)', type: 'num', v: 0.5, min: 0.01, max: 1 },
    { k: 'fix', label: 'Keep open borders in place', type: 'chk', v: true },
  ], (o) => {
    let n = 0;
    app.commit('Smooth Vertices', () => {
      if (t.kind === 'loose') { const { ents } = app.ctxInfo(); n += smoothVerts(ents, [...selVerts(ents, app.sel)], o.it, o.k, o.fix); }
      else for (const T of resolve(app, t)) n += smoothVerts(T.ents, [...T.ents.verts.keys()], o.it, o.k, o.fix);
    });
    finishSel(app, t, [...app.sel]);
    app.toast(`Smoothed ${n} vertices.`);
  }, { key: 'shape:ar:smooth' });
}
export function quadSplit(ents, fids) {
  const F = fids.map((id) => ents.faces.get(id)).filter((f) => f && f.loops.length === 1);
  const mids = new Map(), orig = new Set(), pairs = [];
  for (const f of F) for (const v of f.loops[0]) orig.add(v);
  for (const f of F) for (const pr of loopEdgeKeys(f.loops[0])) pairs.push(pr);
  for (const [a, b] of pairs) {
    const k = ek(a, b); if (mids.has(k)) continue;
    const e = getEdge(ents, a, b); if (!e) continue;
    const m = ents.P(a).clone().add(ents.P(b)).multiplyScalar(0.5), vid = addVertex(ents, m, false);
    splitEdge(ents, e, vid); mids.set(k, vid);
  }
  const made = [];
  for (const f of F) {
    if (!ents.faces.has(f.id)) continue;
    const L = f.loops[0].slice(), props = { mat: f.mat, back: f.back, tag: f.tag };
    const os = L.filter((v) => orig.has(v)), c = centroid(os.map((v) => ents.P(v)));
    removeFace(ents, f);
    const cid = addVertex(ents, c, false);
    const n = L.length;
    for (let i = 0; i < n; i++) {
      if (!orig.has(L[i])) continue;
      const nx = L[(i + 1) % n], pv = L[(i - 1 + n) % n];
      const q = [L[i], nx, cid, pv].filter((x, j, arr) => x !== arr[(j + 1) % arr.length]);
      const g = addFace(ents, [q], props); if (g) made.push(g);
    }
  }
  ents.touch();
  return { made, skipped: fids.length - F.length };
}
export function arQuad(app) {
  const t = pick(app);
  if (!need(app, t && (t.kind === 'insts' || t.x.faces.length), 'Artisan: select faces or a group to subdivide.')) return;
  let n = 0, sk = 0; const keys = [];
  app.commit('Subdivide Faces', () => { for (const T of resolve(app, t)) { const r = quadSplit(T.ents, T.fids); n += r.made.length; sk += r.skipped; if (!T.inst) keys.push(...r.made.map((f) => 'f' + f.id)); } });
  finishSel(app, t, keys);
  app.toast(`${n} faces.` + (sk ? ` ${sk} faces with holes skipped.` : ''));
}

// ================================================================ BezierSpline — convert
function localCatmull(ctrl, segs, closed) {
  const n = ctrl.length, out = [];
  if (n < 3) return ctrl.map((p) => p.clone());
  const at = (i) => (closed ? ctrl[(i + n) % n] : ctrl[Math.max(0, Math.min(n - 1, i))]);
  const spans = closed ? n : n - 1;
  for (let i = 0; i < spans; i++) for (let s = 0; s < segs; s++) out.push(cr(at(i - 1), at(i), at(i + 1), at(i + 2), s / segs));
  if (!closed) out.push(ctrl[n - 1].clone());
  return out;
}
export async function splineFn() {
  try { const m = await import('./tools.js'); if (typeof m.splinePoints === 'function') return m.splinePoints; } catch (e) { /* tools.js not ready */ }
  return (ctrl, kind, segs, closed) => localCatmull(ctrl, segs, closed);
}
export function replaceWithSpline(ents, chain, eids, spline, kind, segs) {
  const pts = spline(chain.pts, kind, segs, chain.closed);
  eraseEdges(ents, eids);
  const P = chain.closed ? [...pts, pts[0]] : pts;
  const cid = nid(), nn = newell(pts);
  ents.curves.set(cid, { id: cid, center: centroid(pts), normal: nn.lengthSq() > 1e-9 ? nn.normalize() : new V3(0, 0, 1), radius: 0, segs: P.length - 1, arc: false, weld: true });
  const out = new Set();
  for (let i = 0; i + 1 < P.length; i++) if (P[i].distanceTo(P[i + 1]) > TOL) addSegment(ents, P[i], P[i + 1], out, { curve: cid });
  ents.touch();
  return out;
}
export async function bzConvert(app) {
  const x = S(app);
  if (!need(app, x.edges.length >= 2, 'BezierSpline: select connected edges (a polyline) to smooth into a spline.')) return;
  const spline = await splineFn();
  form(app, 'Smooth Edges into Spline', [
    { k: 'kind', label: 'Curve type', type: 'sel', v: 'catmull', opts: [['catmull', 'Spline through the points'], ['bspline', 'B-Spline (smoother, inside the points)'], ['bezier', 'Bezier (points = control polygon)']] },
    { k: 'segs', label: 'Segments per span', type: 'int', v: 8, min: 1, max: 64 },
  ], (o) => {
    const keys = [];
    app.commit('Convert to Spline', () => {
      const { ents } = app.ctxInfo();
      const all = chains(ents, x.edges.map((e) => e.id));
      for (const c of all) {
        const eids = []; for (let i = 0; i + 1 < c.vids.length; i++) { const e = getEdge(ents, c.vids[i], c.vids[i + 1]); if (e) eids.push(e.id); }
        if (c.closed) { const e = getEdge(ents, c.vids.at(-1), c.vids[0]); if (e) eids.push(e.id); }
        for (const id of replaceWithSpline(ents, c, eids, spline, o.kind, o.segs)) keys.push('e' + id);
      }
    });
    app.applySelection(keys, 'set');
    app.toast(`Spline: ${keys.length} segments.`);
  }, { key: 'shape:bzconvert' });
}
void entsBox;
