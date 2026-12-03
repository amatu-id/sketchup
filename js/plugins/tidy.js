// Plugins: FredoTools, CleanUp³, Solid Inspector², Solid Tools (multi), Material Replacer, Selection Toys, Eneroth Auto Weld.
import * as THREE from 'three';
import { form, info, table, S, need, chains, ownEnts, faceCenter, h, fmt } from './kit.js';
import {
  nid, getEdge, faceEdges, faceArea, reverseFace, removeFace, deleteEdgeRaw, cleanupVerts, candidatePlanes, rebuildPlane,
  coplanarFaces, healEdge, removeCollinear, weldCoincident, moveVerts, eraseEdges,
} from '../core/model.js';
import { splitSel, selVerts, selectionBox, entsBox, copyInto, transformSelection, purgeDefs } from '../core/ops.js';
import { V3, newell, TOL } from '../core/geom.js';

// ================================================================ shared workers
const loopKey = (l) => l.slice().sort((a, b) => a - b).join(',');
// does face f walk a→b in one of its loops?
function walks(f, a, b) { for (const l of f.loops) for (let i = 0; i < l.length; i++) if (l[i] === a && l[(i + 1) % l.length] === b) return true; return false; }
function edgeLen(ents, e) { return ents.P(e.a).distanceTo(ents.P(e.b)); }

// connected shells of faces (through edges shared by exactly 2 faces of `fids`)
export function shells(ents, fids = [...ents.faces.keys()]) {
  const pool = new Set(fids.filter((id) => ents.faces.has(id))), out = [];
  while (pool.size) {
    const s = pool.values().next().value, shell = [s], stack = [s]; pool.delete(s);
    while (stack.length) {
      const f = ents.faces.get(stack.pop());
      for (const e of faceEdges(ents, f)) for (const g of e.faces) if (pool.has(g)) { pool.delete(g); shell.push(g); stack.push(g); }
    }
    out.push(shell);
  }
  return out;
}
// flip map making a shell consistently oriented relative to its first face (edges with 2 faces only)
function orientationFlips(ents, shell) {
  const inShell = new Set(shell), flip = new Map([[shell[0], false]]), stack = [shell[0]];
  while (stack.length) {
    const fid = stack.pop(), f = ents.faces.get(fid), ff = flip.get(fid);
    for (const loop of f.loops) for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length], e = getEdge(ents, a, b);
      if (!e || e.faces.size !== 2) continue;
      for (const gid of e.faces) {
        if (gid === fid || !inShell.has(gid) || flip.has(gid)) continue;
        const g = ents.faces.get(gid);
        const same = walks(g, a, b); // same direction → g is reversed relative to f
        flip.set(gid, same ? !ff : ff); stack.push(gid);
      }
    }
  }
  return flip;
}
// signed volume of faces (divergence theorem: Σ area · d / 3)
export function signedVolume(ents, fids = [...ents.faces.keys()]) {
  let v = 0; for (const id of fids) { const f = ents.faces.get(id); if (f) v += (faceArea(ents, f) * f.d) / 3; }
  return v;
}
const isClosedShell = (ents, shell) => { const s = new Set(shell); return shell.every((id) => faceEdges(ents, ents.faces.get(id)).every((e) => e.faces.size === 2 && [...e.faces].every((g) => s.has(g)))); };
// orient every shell consistently and outward; returns number of faces reversed
export function orientOutward(ents, fids = [...ents.faces.keys()]) {
  let n = 0;
  for (const shell of shells(ents, fids)) {
    const flip = orientationFlips(ents, shell);
    for (const [fid, fl] of flip) if (fl) { reverseFace(ents, ents.faces.get(fid)); n++; }
    let inward;
    if (isClosedShell(ents, shell)) inward = signedVolume(ents, shell) < 0;
    else {
      const c = new V3(); let k = 0;
      for (const id of shell) { c.add(faceCenter(ents, ents.faces.get(id))); k++; }
      c.divideScalar(k || 1);
      let s = 0; for (const id of shell) { const f = ents.faces.get(id); s += faceArea(ents, f) * f.n.dot(faceCenter(ents, f).sub(c)); }
      inward = s < -1e-6;
    }
    if (inward) for (const id of shell) { reverseFace(ents, ents.faces.get(id)); n++; }
  }
  ents.touch();
  return n;
}
// Solid Inspector: what keeps these entities from being a closed solid
export function inspectEnts(ents) {
  const r = { border: [], internal: [], stray: [], reversed: [], nested: ents.insts.size, faces: ents.faces.size };
  for (const e of ents.edges.values()) {
    if (e.faces.size === 0) r.stray.push(e.id); else if (e.faces.size === 1) r.border.push(e.id); else if (e.faces.size > 2) r.internal.push(e.id);
  }
  for (const shell of shells(ents)) {
    const flip = orientationFlips(ents, shell);
    const fl = [...flip].filter(([, x]) => x).map(([id]) => id), keep = [...flip].filter(([, x]) => !x).map(([id]) => id);
    r.reversed.push(...(fl.length <= keep.length ? fl : keep));
  }
  r.solid = r.faces > 0 && !r.border.length && !r.internal.length && !r.stray.length && !r.reversed.length && !r.nested;
  r.volume = r.solid ? Math.abs(signedVolume(ents)) : null;
  r.inward = r.solid && signedVolume(ents) < 0;
  r.errors = r.border.length + r.internal.length + r.stray.length + r.reversed.length + (r.inward ? 1 : 0);
  return r;
}
export function fixSolid(ents) {
  const c = { stray: 0, internal: 0, reversed: 0 };
  for (const e of [...ents.edges.values()]) if (!e.faces.size) { deleteEdgeRaw(ents, e); c.stray++; }
  for (const f of [...ents.faces.values()]) if (faceEdges(ents, f).every((e) => e.faces.size >= 3)) { removeFace(ents, f); c.internal++; }
  for (const e of [...ents.edges.values()]) if (!e.faces.size) deleteEdgeRaw(ents, e);
  cleanupVerts(ents);
  c.reversed = orientOutward(ents);
  return c;
}

// every Entities in the model (root + definitions)
const allEnts = (model) => [model.root, ...[...model.defs.values()].map((d) => d.ents)];
function pruneCurves(ents) {
  const used = new Set(); for (const e of ents.edges.values()) if (e.curve != null) used.add(e.curve);
  for (const id of [...ents.curves.keys()]) if (!used.has(id)) ents.curves.delete(id);
}

// CleanUp³ worker: returns counts
export function cleanEnts(ents, o = {}) {
  const c = { stray: 0, tiny: 0, welded: 0, duplicates: 0, merged: 0, collinear: 0, hidden: 0 };
  if (o.hidden) {
    for (const f of [...ents.faces.values()]) if (f.hidden) { removeFace(ents, f); c.hidden++; }
    for (const e of [...ents.edges.values()]) if (e.hidden && !e.faces.size) { deleteEdgeRaw(ents, e); c.hidden++; }
  }
  if (o.tiny) {
    const tol = o.tinyTol || 0.5;
    for (const e of [...ents.edges.values()]) {
      if (!ents.edges.has(e.id) || edgeLen(ents, e) >= tol) continue;
      const pa = ents.P(e.a).clone();
      moveVerts(ents, [e.b], () => pa);
      weldCoincident(ents, [e.b]); c.tiny++;
    }
  }
  if (o.weld) c.welded = weldCoincident(ents, [...ents.verts.keys()]).length;
  if (o.duplicates) {
    const seen = new Map();
    for (const f of [...ents.faces.values()]) {
      if (f.loops.length !== 1) continue;
      const k = loopKey(f.loops[0]);
      if (seen.has(k)) { removeFace(ents, f); c.duplicates++; } else seen.set(k, f);
    }
  }
  if (o.stray) for (const e of [...ents.edges.values()]) if (!e.faces.size) { deleteEdgeRaw(ents, e); c.stray++; }
  if (o.coplanar) {
    let again = true, guard = 0;
    while (again && guard++ < 50) {
      again = false;
      // erase every edge between two coplanar faces of the same look in one go (all four edges of a
      // rectangle drawn on a face go together, so no dangling edges are left behind)
      const ids = [];
      for (const e of ents.edges.values()) {
        if (e.faces.size !== 2) continue;
        const [f, g] = [...e.faces].map((x) => ents.faces.get(x));
        if (!f || !g || !coplanarFaces(f, g) || f.mat !== g.mat || f.back !== g.back || f.hidden !== g.hidden || f.tag !== g.tag) continue;
        ids.push(e.id);
      }
      if (ids.length) { eraseEdges(ents, ids); c.merged += ids.length; again = true; }
    }
  }
  cleanupVerts(ents);
  if (o.collinear) { const n0 = ents.verts.size; removeCollinear(ents, [...ents.verts.keys()]); c.collinear = n0 - ents.verts.size; }
  pruneCurves(ents);
  ents.touch();
  return c;
}
// remove unused definitions, materials and tags
export function purgeModel(model, o = { defs: true, mats: true, tags: true }) {
  const c = { defs: 0, mats: 0, tags: 0 };
  if (o.defs) { const n = model.defs.size; purgeDefs(model, true); c.defs = n - model.defs.size; }
  const usedM = new Set(), usedT = new Set([0]);
  for (const E of allEnts(model)) {
    for (const f of E.faces.values()) { usedM.add(f.mat); usedM.add(f.back); usedT.add(f.tag); }
    for (const e of E.edges.values()) { usedM.add(e.mat); usedT.add(e.tag); }
    for (const i of E.insts.values()) { usedM.add(i.mat); usedT.add(i.tag); }
  }
  if (o.mats) for (const id of [...model.materials.keys()]) if (!usedM.has(id)) { model.materials.delete(id); c.mats++; }
  if (o.tags) for (const id of [...model.tags.keys()]) if (!usedT.has(id)) { model.tags.delete(id); c.tags++; }
  return c;
}
// replace material ids everywhere using map (old → new)
export function remapMaterials(model, map, o = { faces: true, back: true, edges: true, insts: true }, only = null) {
  let n = 0;
  const r = (x) => (map.has(x) ? map.get(x) : x);
  for (const E of allEnts(model)) {
    const ok = (k) => !only || (only.ents === E && only.keys.has(k));
    for (const f of E.faces.values()) {
      if (!ok('f' + f.id)) continue;
      if (o.faces && map.has(f.mat)) { f.mat = r(f.mat); n++; }
      if (o.back && map.has(f.back)) { f.back = r(f.back); n++; }
    }
    if (o.edges) for (const e of E.edges.values()) if (ok('e' + e.id) && map.has(e.mat)) { e.mat = r(e.mat); n++; }
    if (o.insts) for (const i of E.insts.values()) if (ok('i' + i.id) && map.has(i.mat)) { i.mat = r(i.mat); n++; }
    E.touch();
  }
  return n;
}
// weld edge chains into single curves; returns number of curves made
export function weldChains(ents, eids, minEdges = 2) {
  let made = 0;
  for (const c of chains(ents, eids)) {
    const es = [];
    for (let i = 0; i + 1 < c.vids.length; i++) { const e = getEdge(ents, c.vids[i], c.vids[i + 1]); if (e) es.push(e); }
    if (c.closed) { const e = getEdge(ents, c.vids[c.vids.length - 1], c.vids[0]); if (e) es.push(e); }
    if (es.length < minEdges) continue;
    const center = new V3(); for (const p of c.pts) center.add(p); center.divideScalar(c.pts.length);
    let normal = newell(c.pts); normal = normal.lengthSq() > 1e-9 ? normal.normalize() : new V3(0, 0, 1);
    const id = nid();
    ents.curves.set(id, { id, center, normal, radius: 0, segs: es.length, arc: false, weld: true });
    for (const e of es) e.curve = id;
    made++;
  }
  pruneCurves(ents); ents.touch();
  return made;
}
// edges that continue smoothly through vertices of degree 2 (turn < maxTurn rad), not yet curves
export function autoWeldGroups(ents, pool, maxTurn) {
  const par = new Map(); for (const id of pool) par.set(id, id);
  const find = (x) => { while (par.get(x) !== x) { par.set(x, par.get(par.get(x))); x = par.get(x); } return x; };
  for (const [v, es] of ents.vedges) {
    if (es.size !== 2) continue;
    const [e1, e2] = [...es].map((x) => ents.edges.get(x));
    if (!par.has(e1.id) || !par.has(e2.id)) continue;
    const P = ents.P(v), a = ents.P(e1.a === v ? e1.b : e1.a), b = ents.P(e2.a === v ? e2.b : e2.a);
    const d1 = P.clone().sub(a).normalize(), d2 = b.clone().sub(P).normalize();
    if (d1.angleTo(d2) < maxTurn) par.set(find(e1.id), find(e2.id));
  }
  const groups = new Map();
  for (const id of pool) { const r = find(id); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(id); }
  return [...groups.values()];
}

// ================================================================ FredoTools
export function ftMakeFaces(app) {
  const x = S(app), ents = x.ents;
  let eids = x.edges.map((e) => e.id);
  if (!eids.length) eids = [...ents.edges.values()].filter((e) => !e.faces.size).map((e) => e.id);
  if (!need(app, eids.length, 'Select edges (or leave nothing selected to use all loose edges).')) return;
  let made = 0;
  app.commit('Make Faces', () => {
    const before = new Set(ents.faces.keys());
    for (const pl of candidatePlanes(ents, eids)) rebuildPlane(ents, pl.n, pl.d, new Set(eids));
    ents.touch();
    const nw = [...ents.faces.keys()].filter((id) => !before.has(id));
    made = nw.length;
    app.sel = new Set(nw.map((id) => 'f' + id));
  });
  app.applySelection([...app.sel], 'set');
  app.toast(made ? `Made ${made} face${made > 1 ? 's' : ''}.` : 'No closed planar loops found in those edges.');
}

export function ftReverse(app) {
  const x = S(app);
  let n = 0;
  app.commit('Auto Reverse Faces', () => {
    if (x.insts.length) { for (const i of x.insts) { const E = ownEnts(app, i); if (E) n += orientOutward(E); } }
    else {
      const fids = x.faces.length ? x.faces.map((f) => f.id) : [...x.ents.faces.keys()];
      n += orientOutward(x.ents, fids);
    }
  });
  app.toast(n ? `Reversed ${n} face${n > 1 ? 's' : ''} so every shell faces outward.` : 'All faces already face outward.');
}

export function ftReport(app) {
  const x = S(app), U = app.units, empty = !app.sel.size, ents = x.ents;
  const faces = empty ? [...ents.faces.values()] : x.faces, edges = empty ? [...ents.edges.values()] : x.edges, insts = empty ? [...ents.insts.values()] : x.insts;
  let area = 0; for (const f of faces) area += faceArea(ents, f);
  let len = 0; for (const e of edges) len += edgeLen(ents, e);
  const rows = [
    ['Scope', empty ? 'Whole active context' : 'Selection'],
    ['Faces', faces.length + '  ·  ' + U.formatArea(area)],
    ['Edges', edges.length + '  ·  total ' + fmt(app, len)],
    ['Groups', insts.filter((i) => app.model.defs.get(i.def)?.group).length],
    ['Components', insts.filter((i) => !app.model.defs.get(i.def)?.group).length],
  ];
  const b = empty ? entsBox(app.model, ents) : selectionBox(app.model, ents, app.sel);
  if (!b.isEmpty()) { const s = b.getSize(new V3()); rows.push(['Bounding box', `${fmt(app, s.x)} × ${fmt(app, s.y)} × ${fmt(app, s.z)}`]); }
  const vol = [];
  let total = 0;
  for (const i of insts) {
    const d = app.model.defs.get(i.def); if (!d) continue;
    const r = inspectEnts(d.ents);
    const name = i.name || d.name;
    if (r.solid) { const v = r.volume * Math.abs(i.m.determinant()); total += v; vol.push([name, U.formatVolume(v)]); }
    else vol.push([name, 'not a solid']);
  }
  const body = h('div', {}, table(rows));
  if (vol.length) { body.append(h('div', { class: 'plg-head' }, 'Volume of groups / components'), table(vol, ['Name', 'Volume'])); if (vol.length > 1) body.append(h('p', { class: 'muted' }, 'Total solid volume: ' + U.formatVolume(total))); }
  info(app, 'Report — Area / Length / Volume', body);
}

export function ftElevation(app) {
  if (!need(app, app.sel.size, 'Select what to move to a height.')) return;
  form(app, 'Elevation (Set Height)', [
    { k: 'z', label: 'Height (blue)', type: 'len', v: 0 },
    { k: 'ref', label: 'Put at that height', type: 'sel', v: 'bottom', opts: [['bottom', 'Bottom of selection'], ['center', 'Centre of selection'], ['top', 'Top of selection']] },
  ], (o) => {
    const { ents, matrix, inv } = app.ctxInfo();
    const b = selectionBox(app.model, ents, app.sel, matrix); if (b.isEmpty()) return;
    const cur = o.ref === 'top' ? b.max.z : o.ref === 'center' ? (b.min.z + b.max.z) / 2 : b.min.z;
    const dz = o.z - cur;
    if (Math.abs(dz) < 1e-6) { app.toast('Already at that height.'); return; }
    const M = inv.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, dz)).multiply(matrix);
    app.commit('Elevation', () => transformSelection(app.model, ents, app.sel, M));
    app.toast('Moved ' + fmt(app, dz) + ' along blue.');
  }, { key: 'tidy:ftElevation' });
}

export function ftRepeat(app) {
  if (!need(app, app.sel.size, 'Select what to copy.')) return;
  form(app, 'Repeat Copy', [
    { k: 'n', label: 'Copies', type: 'int', v: 3, min: 1, max: 500 },
    { k: 'dx', label: 'Step red (X)', type: 'len', v: 1000 },
    { k: 'dy', label: 'Step green (Y)', type: 'len', v: 0 },
    { k: 'dz', label: 'Step blue (Z)', type: 'len', v: 0 },
  ], (o) => {
    const keys = new Set(app.sel);
    app.commit('Repeat Copy', () => {
      const { ents } = app.ctxInfo();
      for (let i = 1; i <= o.n; i++) for (const k of copyInto(app.model, ents, app.sel, ents, new THREE.Matrix4().makeTranslation(o.dx * i, o.dy * i, o.dz * i))) keys.add(k);
    });
    app.applySelection([...keys], 'set');
    app.toast(`Made ${o.n} cop${o.n > 1 ? 'ies' : 'y'}.`);
  }, { key: 'tidy:ftRepeat' });
}

export function ftCenters(app) {
  const x = S(app);
  if (!need(app, x.faces.length || x.edges.length || x.insts.length, 'Select faces, edges or groups to mark their centres.')) return;
  const keys = [];
  app.commit('Mark Centers', () => {
    const add = (p) => { const id = nid(); x.ents.guides.set(id, { id, kind: 'point', p }); keys.push('g' + id); };
    for (const f of x.faces) {
      // area centroid of the outer loop (fan triangles)
      const l = f.loops[0].map((id) => x.ents.P(id)), c = new V3(); let A = 0;
      for (let i = 1; i + 1 < l.length; i++) { const a = l[i].clone().sub(l[0]).cross(l[i + 1].clone().sub(l[0])).dot(f.n) / 2; c.addScaledVector(l[0].clone().add(l[i]).add(l[i + 1]).divideScalar(3), a); A += a; }
      add(Math.abs(A) > 1e-9 ? c.divideScalar(A) : faceCenter(x.ents, f));
    }
    for (const e of x.edges) add(x.ents.P(e.a).clone().add(x.ents.P(e.b)).multiplyScalar(0.5));
    for (const i of x.insts) { const d = app.model.defs.get(i.def); if (d) { const b = entsBox(app.model, d.ents, i.m); if (!b.isEmpty()) add(b.getCenter(new V3())); } }
    x.ents.touch();
  });
  app.toast(`Placed ${keys.length} centre point${keys.length > 1 ? 's' : ''}.`);
}

// ================================================================ CleanUp³
export function cuDialog(app) {
  form(app, 'CleanUp³', [
    { k: 'scope', label: 'Scope', type: 'sel', v: 'model', opts: [['model', 'Whole model (incl. groups & components)'], ['context', 'Active context only']] },
    { type: 'head', label: 'Geometry' },
    { k: 'stray', label: 'Erase stray edges (edges without faces)', type: 'chk', v: true },
    { k: 'coplanar', label: 'Merge coplanar faces (same material)', type: 'chk', v: true },
    { k: 'duplicates', label: 'Remove duplicate faces', type: 'chk', v: true },
    { k: 'collinear', label: 'Repair split edges', type: 'chk', v: true },
    { k: 'weld', label: 'Merge coincident vertices', type: 'chk', v: true },
    { k: 'hidden', label: 'Erase hidden geometry', type: 'chk', v: false },
    { k: 'tiny', label: 'Collapse tiny edges', type: 'chk', v: false },
    { k: 'tinyTol', label: 'Tiny edge length', type: 'len', v: 0.5, min: 0.001 },
    { type: 'head', label: 'Model' },
    { k: 'purge', label: 'Purge unused components, materials and tags', type: 'chk', v: true },
  ], (o) => {
    const tot = { stray: 0, tiny: 0, welded: 0, duplicates: 0, merged: 0, collinear: 0, hidden: 0 };
    let pc = { defs: 0, mats: 0, tags: 0 };
    app.commit('CleanUp', () => {
      const list = o.scope === 'model' ? allEnts(app.model) : [app.ctxInfo().ents];
      for (const E of list) { const c = cleanEnts(E, o); for (const k in c) tot[k] += c[k]; }
      if (o.purge) pc = purgeModel(app.model);
    });
    app.matVersion++; app.emit('materials');
    const rows = [
      ['Stray edges erased', tot.stray], ['Coplanar edges merged', tot.merged], ['Duplicate faces removed', tot.duplicates],
      ['Split edges repaired (vertices)', tot.collinear], ['Vertices merged', tot.welded], ['Hidden entities erased', tot.hidden], ['Tiny edges collapsed', tot.tiny],
      ['Unused definitions purged', pc.defs], ['Unused materials purged', pc.mats], ['Unused tags purged', pc.tags],
    ];
    info(app, 'CleanUp³ — Result', table(rows.filter((r) => o.purge || !/purged/.test(r[0])), ['Action', 'Count']));
  }, { key: 'tidy:cuDialog' });
}

export function cuPurge(app) {
  let c;
  app.commit('Purge Unused', () => { c = purgeModel(app.model); });
  app.matVersion++; app.emit('materials');
  app.toast(`Purged ${c.defs} definition${c.defs === 1 ? '' : 's'}, ${c.mats} material${c.mats === 1 ? '' : 's'}, ${c.tags} tag${c.tags === 1 ? '' : 's'}.`);
}

// ================================================================ Solid Inspector²
const inspectTargets = (app) => { const x = S(app); return x.insts.length ? x.insts : [...x.ents.insts.values()]; };
function reportRows(app, list) {
  return list.map(({ inst, r }) => [inst.name || app.model.defs.get(inst.def)?.name || 'Group', r.solid ? (r.inward ? 'Solid (faces inward)' : 'Solid ✓') : 'Not solid',
    r.border.length, r.internal.length, r.stray.length, r.reversed.length, r.nested, r.solid ? app.units.formatVolume(r.volume * Math.abs(inst.m.determinant())) : '—']);
}
const HEAD = ['Name', 'Status', 'Border edges', 'Internal (>2 faces)', 'Stray edges', 'Reversed faces', 'Nested', 'Volume'];
export function siInspect(app) {
  const targets = inspectTargets(app);
  if (!need(app, targets.length, 'No groups or components to inspect. Select some, or open a context that contains them.')) return;
  const list = targets.map((inst) => ({ inst, r: inspectEnts(app.model.defs.get(inst.def).ents) }));
  const bad = list.filter((x) => x.r.errors || x.r.nested);
  const body = h('div', {}, table(reportRows(app, list), HEAD));
  body.append(h('p', { class: 'muted' }, bad.length ? 'Border edges = holes; internal = faces inside the shell; reversed = faces flipped against their neighbours. Plugins › Solid Inspector² › Fix Solid Errors repairs stray, internal and reversed faces; holes must be closed by drawing.' : 'Every inspected object is a valid solid.'));
  const errs = bad.filter((x) => x.r.errors);
  if (errs.length === 1) {
    const inst = errs[0].inst;
    info(app, 'Solid Inspector²', body, { wide: true, buttons: [{ label: 'Close' }, { label: 'Show Errors', primary: true, run: () => showErrors(app, inst) }] });
  } else info(app, 'Solid Inspector²', body, { wide: true });
}
function showErrors(app, inst) {
  app.openContext(inst.id);
  const { ents } = app.ctxInfo(), r = inspectEnts(ents);
  app.applySelection([...r.border, ...r.internal, ...r.stray].map((id) => 'e' + id).concat(r.reversed.map((id) => 'f' + id)), 'set');
  app.setStatus?.(`Solid Inspector: ${r.border.length} border, ${r.internal.length} internal, ${r.stray.length} stray edges, ${r.reversed.length} reversed faces selected.`);
}
export function siFix(app) {
  const targets = inspectTargets(app);
  if (!need(app, targets.length, 'Select the groups or components to fix.')) return;
  const tot = { stray: 0, internal: 0, reversed: 0 };
  app.commit('Fix Solids', () => { for (const i of targets) { const E = ownEnts(app, i); if (!E) continue; const c = fixSolid(E); for (const k in c) tot[k] += c[k]; } });
  const list = targets.filter((i) => app.ctxInfo().ents.insts.has(i.id)).map((inst) => ({ inst, r: inspectEnts(app.model.defs.get(inst.def).ents) }));
  const body = h('div', {}, h('p', {}, `Fixed: ${tot.stray} stray edges erased, ${tot.internal} internal faces removed, ${tot.reversed} faces reversed.`), table(reportRows(app, list), HEAD));
  info(app, 'Solid Inspector² — Fix', body, { wide: true });
}

// ================================================================ Solid Tools (multi)
const selInstIds = (app) => [...app.sel].filter((k) => k[0] === 'i').map((k) => +k.slice(1));
export async function stUnionAll(app) {
  const ids = selInstIds(app);
  if (!need(app, ids.length >= 2, 'Select two or more solid groups to union.')) return;
  await app.tools['solid-union'].run(ids);
}
export async function stMultiSubtract(app) {
  const ids = selInstIds(app);
  if (!need(app, ids.length >= 2, 'Select the cutter first, then the groups to cut (Shift-click to add).')) return;
  const [cutter, ...targets] = ids;
  const trim = app.tools['solid-trim'];
  const made = [];
  for (const t of targets) {
    // Trim = subtract the first solid from the second and keep the first (the cutter)
    const { ents } = app.ctxInfo(); if (!ents.insts.has(cutter) || !ents.insts.has(t)) continue;
    const before = new Set(ents.insts.keys());
    await trim.run([cutter, t]);
    for (const id of app.ctxInfo().ents.insts.keys()) if (!before.has(id)) made.push(id);
  }
  app.commit('Multi Subtract', () => { const { ents } = app.ctxInfo(); ents.insts.delete(cutter); purgeDefs(app.model); ents.touch(); });
  app.applySelection(made.map((id) => 'i' + id), 'set');
  app.toast(`Subtracted from ${made.length} object${made.length === 1 ? '' : 's'}; cutter removed.`);
}

// ================================================================ Material Replacer
export function mrReplace(app) {
  const mats = [...app.model.materials.values()];
  if (!need(app, mats.length, 'The model has no materials yet.')) return;
  const x = S(app);
  const first = x.faces.find((f) => f.mat != null)?.mat ?? x.insts.find((i) => i.mat != null)?.mat ?? mats[0].id;
  form(app, 'Material Replacer', [
    { k: 'from', label: 'Replace', type: 'sel', v: first, fixed: true, opts: mats.map((m) => [m.id, m.name]) },
    { k: 'to', label: 'With', type: 'mat' },
    { k: 'scope', label: 'Where', type: 'sel', v: 'model', opts: [['model', 'Whole model (incl. inside groups)'], ['sel', 'Selected entities only']] },
    { k: 'back', label: 'Also back faces', type: 'chk', v: true },
    { k: 'insts', label: 'Also groups & components painted with it', type: 'chk', v: true },
    { k: 'edges', label: 'Also edges', type: 'chk', v: true },
    { k: 'remove', label: 'Delete the old material when no longer used', type: 'chk', v: false },
  ], (o) => {
    if (o.to === o.from) { app.toast('Pick a different material to replace with.'); return false; }
    let n = 0;
    app.commit('Replace Material', () => {
      const only = o.scope === 'sel' ? { ents: x.ents, keys: new Set(app.sel) } : null;
      n = remapMaterials(app.model, new Map([[o.from, o.to]]), { faces: true, back: o.back, edges: o.edges, insts: o.insts }, only);
      if (o.remove) { const c = purgeModel(app.model, { mats: true }); void c; }
    });
    app.matVersion++; app.emit('materials');
    app.toast(`Replaced material on ${n} entit${n === 1 ? 'y' : 'ies'}.`);
  }, { key: 'tidy:mrReplace' });
}
export function mergeDuplicateMaterials(model) {
  const byKey = new Map(), map = new Map();
  for (const m of model.materials.values()) {
    const k = [String(m.color).toLowerCase(), m.tex || '', m.img || '', +(m.opacity ?? 1), m.tw || 0, m.th || 0].join('|');
    if (byKey.has(k)) map.set(m.id, byKey.get(k)); else byKey.set(k, m.id);
  }
  if (map.size) { remapMaterials(model, map); for (const id of map.keys()) model.materials.delete(id); }
  return map.size;
}
export function mrMerge(app) {
  let n = 0;
  app.commit('Merge Materials', () => { n = mergeDuplicateMaterials(app.model); });
  app.matVersion++; app.emit('materials');
  app.toast(n ? `Merged ${n} duplicate material${n > 1 ? 's' : ''}.` : 'No duplicate materials found.');
}
export function mrPurge(app) {
  let c;
  app.commit('Purge Materials', () => { c = purgeModel(app.model, { mats: true }); });
  app.matVersion++; app.emit('materials');
  app.toast(c.mats ? `Purged ${c.mats} unused material${c.mats > 1 ? 's' : ''}.` : 'No unused materials.');
}

// ================================================================ Selection Toys
export function stSelect(app, kind) {
  const { ents } = app.ctxInfo(), sel = [...app.sel], empty = !sel.length;
  const isGroup = (k) => k[0] === 'i' && !!app.model.defs.get(ents.insts.get(+k.slice(1))?.def)?.group;
  const all = () => [
    ...[...ents.faces.values()].filter((f) => !f.hidden).map((f) => 'f' + f.id), ...[...ents.edges.values()].filter((e) => !e.hidden).map((e) => 'e' + e.id),
    ...[...ents.insts.values()].filter((i) => !i.hidden).map((i) => 'i' + i.id), ...[...ents.guides.keys()].map((id) => 'g' + id)];
  const pool = empty ? all() : sel;
  const test = {
    edges: (k) => k[0] === 'e', faces: (k) => k[0] === 'f', groups: (k) => isGroup(k), components: (k) => k[0] === 'i' && !isGroup(k), guides: (k) => k[0] === 'g',
    soft: (k) => k[0] === 'e' && (ents.edges.get(+k.slice(1))?.soft || ents.edges.get(+k.slice(1))?.smooth),
    free: (k) => k[0] === 'e' && ents.edges.get(+k.slice(1))?.faces.size === 0,
    border: (k) => k[0] === 'e' && ents.edges.get(+k.slice(1))?.faces.size === 1,
  };
  let out;
  if (kind[0] === '-') {
    const t = kind.slice(1);
    out = sel.filter((k) => !(t === 'edges' ? k[0] === 'e' : t === 'faces' ? k[0] === 'f' : k[0] === 'i'));
  } else if (kind === 'hidden') {
    const hid = [...[...ents.faces.values()].filter((f) => f.hidden).map((f) => 'f' + f.id), ...[...ents.edges.values()].filter((e) => e.hidden).map((e) => 'e' + e.id), ...[...ents.insts.values()].filter((i) => i.hidden).map((i) => 'i' + i.id)];
    out = empty ? hid : hid.filter((k) => app.sel.has(k));
    if (out.length && !app.model.style.hidden) app.toast('Tip: View › Hidden Geometry shows hidden entities.');
  } else {
    // soft / free / border always look at every edge (hidden soft edges included)
    const src = empty && ['soft', 'free', 'border'].includes(kind) ? [...ents.edges.keys()].map((id) => 'e' + id) : pool;
    out = src.filter(test[kind] || (() => false));
  }
  app.applySelection(out, 'set');
  app.setStatus?.(`${out.length} entit${out.length === 1 ? 'y' : 'ies'} selected.`);
  if (!out.length) app.toast('Nothing of that kind ' + (empty ? 'in this context.' : 'in the selection.'));
}

// ================================================================ Eneroth Auto Weld
export function awWeld(app) {
  const x = S(app);
  if (!need(app, x.edges.length >= 2, 'Select two or more connected edges to weld.')) return;
  let n = 0;
  app.commit('Weld Edges', () => { n = weldChains(x.ents, x.edges.map((e) => e.id)); });
  app.toast(n ? `Welded into ${n} curve${n > 1 ? 's' : ''}.` : 'The selected edges are not connected in chains.');
}
export function awAuto(app) {
  form(app, 'Auto Weld', [
    { k: 'angle', label: 'Max turn per vertex (°)', type: 'num', v: 30, min: 1, max: 89 },
    { k: 'min', label: 'Min. edges per curve', type: 'int', v: 3, min: 2 },
    { k: 'loose', label: 'Only edges without faces', type: 'chk', v: false },
  ], (o) => {
    const x = S(app), ents = x.ents;
    const base = app.sel.size ? x.edges : [...ents.edges.values()];
    const pool = base.filter((e) => e.curve == null && !e.hidden && (!o.loose || !e.faces.size)).map((e) => e.id);
    let n = 0;
    app.commit('Auto Weld', () => {
      for (const g of autoWeldGroups(ents, pool, (o.angle * Math.PI) / 180)) if (g.length >= o.min) n += weldChains(ents, g, o.min);
    });
    app.toast(n ? `Welded ${n} curve${n > 1 ? 's' : ''}.` : 'No smooth edge chains found.');
  }, { key: 'tidy:awAuto' });
}
export function awExplode(app) {
  const x = S(app);
  const ids = new Set(x.edges.map((e) => e.curve).filter((c) => c != null));
  if (!need(app, ids.size, 'Select edges that belong to a curve or arc.')) return;
  let n = 0;
  app.commit('Explode Curve', () => {
    for (const e of x.ents.edges.values()) if (ids.has(e.curve)) { e.curve = null; n++; }
    pruneCurves(x.ents); x.ents.touch();
  });
  app.toast(`Exploded ${ids.size} curve${ids.size > 1 ? 's' : ''} into ${n} edges.`);
}

void selVerts; void splitSel; void TOL;
