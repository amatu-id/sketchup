// Shared helpers for the Plugins menu: parameter dialogs, selection access, group building,
// sweeps (profile along a path), lumber/steel members, chains of edges, sampling faces.
import * as THREE from 'three';
import { h } from '../ui/ui.js';
import { Entities, nid, addVertex, addFace, getEdge, faceEdges, cleanupVerts, removeFace, deleteEdgeRaw } from '../core/model.js';
import { splitSel, selVerts, followMe, chainEdges, entsBox, purgeDefs } from '../core/ops.js';
import { V3, basis, area2, triangulate2 } from '../core/geom.js';
import { LIBRARY, addLibraryMaterial } from '../core/materials.js';

export { h, V3 };
const STORE = 'amatu-sketch:plugins';
const load = () => { try { return JSON.parse(localStorage.getItem(STORE) || '{}'); } catch (e) { return {}; } };
const keep = (o) => { try { localStorage.setItem(STORE, JSON.stringify(o)); } catch (e) { /* storage off */ } };

// ---------------------------------------------------------------- parameter dialog
// fields: [{ k, label, type: 'len'|'num'|'int'|'deg'|'sel'|'chk'|'text'|'mat'|'note'|'area', v, opts:[[val,label]], min, max, help }]
// Values are remembered per `key` (last used). onOK(values) — return false to keep the dialog open.
export function form(app, title, fields, onOK, opts = {}) {
  const saved = opts.key ? (load()[opts.key] || {}) : {};
  const body = h('div', { class: 'plg-form' + (opts.cls ? ' ' + opts.cls : '') });
  if (opts.intro) body.append(h('p', { class: 'muted plg-intro' }, opts.intro));
  const inputs = {};
  for (const f of fields) {
    if (f.type === 'note') { body.append(h('p', { class: 'muted plg-note' }, f.label)); continue; }
    if (f.type === 'head') { body.append(h('div', { class: 'plg-head' }, f.label)); continue; }
    let v = saved[f.k] !== undefined && !f.fixed ? saved[f.k] : f.v;
    let el;
    if (f.type === 'sel' || f.type === 'mat') {
      const list = f.type === 'mat' ? matOptions(app, f.none !== false) : f.opts;
      el = h('select', {});
      for (const [val, l] of list) el.append(h('option', { value: val, selected: String(val) === String(v) }, l));
      if (f.type === 'mat' && v != null && !list.some(([x]) => String(x) === String(v))) el.value = list[0]?.[0] ?? '';
    } else if (f.type === 'chk') {
      el = h('input', { type: 'checkbox' }); el.checked = !!v;
      const row = h('label', { class: 'chk plg-chk' }, el, h('span', {}, f.label));
      if (f.help) row.title = f.help;
      body.append(row); inputs[f.k] = { f, el }; continue;
    } else {
      const shown = f.type === 'len' && typeof v === 'number' ? app.units.format(v, { approx: false }) : v;
      el = h('input', { type: 'text', value: shown ?? '', inputmode: f.type === 'text' ? 'text' : 'decimal' });
    }
    el.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    const row = h('label', { class: 'fld' }, h('span', {}, f.label), el, f.unit ? h('small', { class: 'muted' }, f.unit) : h('span'));
    if (f.help) row.title = f.help;
    body.append(row); inputs[f.k] = { f, el };
  }
  if (opts.extra) body.append(opts.extra);
  const read = () => {
    const out = {}, store = {};
    for (const [k, { f, el }] of Object.entries(inputs)) {
      if (f.type === 'chk') { out[k] = el.checked; store[k] = el.checked; continue; }
      if (f.type === 'sel' || f.type === 'mat') {
        const raw = el.value; store[k] = raw;
        out[k] = f.type === 'mat' ? (raw === '' ? null : resolveMat(app, raw)) : (typeof f.v === 'number' ? +raw : raw);
        continue;
      }
      const raw = el.value.trim(); store[k] = raw;
      if (f.type === 'text') { out[k] = raw; continue; }
      let num = f.type === 'len' ? app.units.parse(raw) : parseFloat(raw.replace(',', '.'));
      if (f.type === 'int' && num != null) num = Math.round(num);
      if (num == null || !isFinite(num)) { el.classList.add('bad'); el.focus(); throw new Error(f.label); }
      if (f.min != null && num < f.min) num = f.min;
      if (f.max != null && num > f.max) num = f.max;
      out[k] = num; if (f.type === 'len') store[k] = num;
    }
    return { out, store };
  };
  const ok = () => {
    let r; try { r = read(); } catch (e) { app.toast('Check the value: ' + e.message); return false; }
    if (opts.key) { const all = load(); all[opts.key] = r.store; keep(all); }
    app.ui.closeModal();
    try { const res = onOK(r.out); if (res === false) return false; } catch (e) { console.error(e); app.toast(title + ': ' + e.message); }
    return true;
  };
  const buttons = [{ label: 'Cancel' }, ...(opts.buttons || []), { label: opts.okLabel || 'OK', primary: true, run: () => { ok(); return false; } }];
  app.ui.modal(title, body, buttons, { cls: 'plg-modal' + (opts.wide ? ' plg-wide' : ''), wide: !!opts.wide });
}
// library + model materials for a <select>; library entries are added to the model when picked
export function matOptions(app, none = true) {
  const out = none ? [['', '— Default —']] : [];
  for (const m of app.model.materials.values()) out.push(['m' + m.id, m.name]);
  for (const [cat, list] of Object.entries(LIBRARY)) list.forEach(([name], i) => out.push([`L${cat}|${i}`, `${cat} › ${name}`]));
  return out;
}
export function resolveMat(app, raw) {
  if (raw == null || raw === '') return null;
  if (raw[0] === 'm') return +raw.slice(1);
  const [cat, i] = raw.slice(1).split('|');
  const m = addLibraryMaterial(app.model, cat, +i); app.emit('materials'); return m.id;
}
export const libMat = (app, cat, name) => {
  const i = (LIBRARY[cat] || []).findIndex((x) => x[0] === name);
  if (i < 0) return null;
  const m = addLibraryMaterial(app.model, cat, i); return m.id;
};

// simple information dialog (report tables etc.)
export function info(app, title, content, opts = {}) {
  const body = typeof content === 'string' ? h('div', { class: 'pre plg-report' }, content) : content;
  app.ui.modal(title, body, opts.buttons || [{ label: 'Close', primary: true }], { cls: 'plg-modal' + (opts.wide ? ' plg-wide' : ''), wide: !!opts.wide });
}
export function table(rows, head) {
  const t = h('table', { class: 'plg-table' });
  if (head) t.append(h('thead', {}, h('tr', {}, ...head.map((x) => h('th', {}, x)))));
  const b = h('tbody'); for (const r of rows) b.append(h('tr', {}, ...r.map((x) => h('td', {}, x == null ? '' : String(x))))); t.append(b);
  return t;
}

// ---------------------------------------------------------------- selection
export function S(app) {
  const c = app.ctxInfo();
  const s = splitSel(app.sel);
  return { ...c, s, faces: s.faces.map((id) => c.ents.faces.get(id)).filter(Boolean), edges: s.edges.map((id) => c.ents.edges.get(id)).filter(Boolean), insts: s.insts.map((id) => c.ents.insts.get(id)).filter(Boolean) };
}
export const need = (app, ok, msg) => { if (!ok) app.toast(msg); return !!ok; };
// selected edges, plus the outer edges of selected faces when no loose edge is selected
export function pathEdges(app) {
  const x = S(app);
  let eids = x.edges.map((e) => e.id);
  if (!eids.length) for (const f of x.faces) for (const e of faceEdges(x.ents, f)) eids.push(e.id);
  return { ...x, eids: [...new Set(eids)] };
}
// connected chains of edges → [{ pts:[V3], closed, vids }]
export function chains(ents, eids) {
  const left = new Set(eids), out = [];
  while (left.size) {
    const start = left.values().next().value, comp = new Set([start]), stack = [start];
    while (stack.length) {
      const e = ents.edges.get(stack.pop()); if (!e) continue;
      for (const v of [e.a, e.b]) for (const o of ents.vedges.get(v) || []) if (left.has(o) && !comp.has(o)) { comp.add(o); stack.push(o); }
    }
    for (const id of comp) left.delete(id);
    const c = chainEdges(ents, [...comp]);
    if (c && c.pts.length >= 2) out.push(c);
  }
  return out;
}

// ---------------------------------------------------------------- groups
// Build geometry into a new group inside the active context. build(ents) works in LOCAL coordinates
// relative to `origin` (V3, context coordinates). Call inside app.commit().
export function addGroup(app, name, build, o = {}) {
  const { ents } = app.ctxInfo();
  const def = { id: nid(), name: name || 'Group', desc: o.desc || '', group: !o.component, faceCam: false, ents: new Entities() };
  app.model.defs.set(def.id, def);
  build(def.ents);
  cleanupVerts(def.ents); def.ents.touch();
  if (!def.ents.faces.size && !def.ents.edges.size && !def.ents.insts.size) { app.model.defs.delete(def.id); return null; }
  const m = o.matrix ? o.matrix.clone() : new THREE.Matrix4().makeTranslation(o.origin?.x || 0, o.origin?.y || 0, o.origin?.z || 0);
  const inst = { id: nid(), def: def.id, m, name: o.instName || '', tag: 0, hidden: false, locked: false, mat: o.mat ?? null };
  ents.insts.set(inst.id, inst); ents.touch();
  return inst;
}
// Entities of a definition, made unique first when another instance shares it (groups only)
export function ownEnts(app, inst) {
  const d = app.model.defs.get(inst.def); if (!d) return null;
  if (d.group) {
    let refs = 0; app.forAllEnts((E) => { for (const i of E.insts.values()) if (i.def === d.id) refs++; });
    if (refs > 1) { inst.def = app._cloneDef(d.id); return app.model.defs.get(inst.def).ents; }
  }
  return d.ents;
}
export const allKeys = (ents) => new Set([...[...ents.faces.keys()].map((x) => 'f' + x), ...[...ents.edges.keys()].map((x) => 'e' + x), ...[...ents.insts.keys()].map((x) => 'i' + x)]);
export const box = (app, ents, m) => entsBox(app.model, ents, m);
export { purgeDefs, selVerts, splitSel };

// ---------------------------------------------------------------- faces
export function face(ents, pts, props) {
  const ids = pts.map((p) => addVertex(ents, p));
  const clean = ids.filter((id, i) => id !== ids[(i + 1) % ids.length]);
  if (new Set(clean).size < 3) return null;
  return addFace(ents, [clean], props);
}
// closed solid prism: base loop (V3[] CCW seen from +dir) extruded by vector `dir`
export function prism(ents, base, dir, props) {
  const n = base.length; if (n < 3) return [];
  const nrm = new V3(); for (let i = 0; i < n; i++) { const a = base[i], b = base[(i + 1) % n]; nrm.x += (a.y - b.y) * (a.z + b.z); nrm.y += (a.z - b.z) * (a.x + b.x); nrm.z += (a.x - b.x) * (a.y + b.y); }
  const B = nrm.dot(dir) > 0 ? base : base.slice().reverse();
  const T = B.map((p) => p.clone().add(dir));
  const out = [face(ents, B.slice().reverse(), props), face(ents, T, props)];
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; out.push(face(ents, [B[i], B[j], T[j], T[i]], props)); }
  return out.filter(Boolean);
}
// axis-aligned box from two corners
export function boxFaces(ents, a, b, props) {
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y), z0 = Math.min(a.z, b.z), z1 = Math.max(a.z, b.z);
  return prism(ents, [new V3(x0, y0, z0), new V3(x1, y0, z0), new V3(x1, y1, z0), new V3(x0, y1, z0)], new V3(0, 0, z1 - z0), props);
}
// frame along a segment: t = direction, x = "width" axis (horizontal when possible), y = "height" axis
export function frameAlong(a, b, up = new V3(0, 0, 1), roll = 0) {
  const t = b.clone().sub(a).normalize();
  let x = up.clone().cross(t); if (x.lengthSq() < 1e-8) x = new V3(1, 0, 0).cross(t); if (x.lengthSq() < 1e-8) x = new V3(0, 1, 0).cross(t);
  x.normalize(); let y = t.clone().cross(x).normalize();
  if (roll) { const q = new THREE.Quaternion().setFromAxisAngle(t, roll); x.applyQuaternion(q); y.applyQuaternion(q); }
  return { t, x, y };
}
// rectangular member (lumber / beam) from a to b; w along frame x, ht along frame y; align 'center' | 'bottom' | 'top'
export function member(ents, a, b, w, ht, props, o = {}) {
  const { x, y } = frameAlong(a, b, o.up, o.roll);
  const oy = o.align === 'bottom' ? 0 : o.align === 'top' ? -ht : -ht / 2, ox = o.alignX === 'left' ? 0 : o.alignX === 'right' ? -w : -w / 2;
  const c = (u, v) => a.clone().addScaledVector(x, ox + u).addScaledVector(y, oy + v);
  return prism(ents, [c(0, 0), c(w, 0), c(w, ht), c(0, ht)], b.clone().sub(a), props);
}
// 2D profile (loops of [x,y], first = outer) placed at path start ⟂ the path, then swept with Follow Me.
// Profile x = frame x (horizontal), y = up. anchor shifts the profile (e.g. [0,-h/2]).
export function sweep(ents, pathPts, closed, loops2, props, o = {}) {
  const P = pathPts.map((p) => p.clone());
  if (P.length < 2) return [];
  const { x, y } = frameAlong(P[0], P[1], o.up);
  const to3 = (q) => P[0].clone().addScaledVector(x, q[0]).addScaledVector(y, q[1]);
  const lp = loops2.map((l, i) => { const ccw = area2(l) > 0; return (i === 0) === ccw ? l : l.slice().reverse(); });
  const ids = lp.map((l) => l.map((q) => addVertex(ents, to3(q), false)));
  const f = addFace(ents, ids, props);
  if (!f) return [];
  const made = followMe(ents, f, P, closed, { smoothAngle: o.smoothAngle ?? (Math.PI / 180) * 25 });
  // soften edges along curved profiles
  if (o.softProfile) for (const e of ents.edges.values()) { if (e.faces.size === 2) { const [g1, g2] = [...e.faces].map((k) => ents.faces.get(k)); if (g1 && g2 && g1.n.dot(g2.n) > Math.cos((o.softDeg ?? 30) * Math.PI / 180)) e.soft = e.smooth = true; } }
  return made;
}
// common 2D profile shapes ([x,y] loops centred on 0,0 unless noted)
export const shapes = {
  rect: (w, ht) => [[[-w / 2, -ht / 2], [w / 2, -ht / 2], [w / 2, ht / 2], [-w / 2, ht / 2]]],
  circle: (r, n = 24) => [Array.from({ length: n }, (_, i) => [r * Math.cos((i / n) * Math.PI * 2), r * Math.sin((i / n) * Math.PI * 2)])],
  tube: (r, t, n = 24) => [shapes.circle(r, n)[0], shapes.circle(Math.max(0.5, r - t), n)[0].slice().reverse()],
  rectTube: (w, ht, t) => [shapes.rect(w, ht)[0], shapes.rect(Math.max(0.5, w - 2 * t), Math.max(0.5, ht - 2 * t))[0].slice().reverse()],
  // I / H section: b flange width, d depth, tw web, tf flange
  I: (b, d, tw, tf) => [[[-b / 2, -d / 2], [b / 2, -d / 2], [b / 2, -d / 2 + tf], [tw / 2, -d / 2 + tf], [tw / 2, d / 2 - tf], [b / 2, d / 2 - tf], [b / 2, d / 2], [-b / 2, d / 2], [-b / 2, d / 2 - tf], [-tw / 2, d / 2 - tf], [-tw / 2, -d / 2 + tf], [-b / 2, -d / 2 + tf]]],
  // C channel opening to +x
  C: (b, d, tw, tf) => [[[-b / 2, -d / 2], [b / 2, -d / 2], [b / 2, -d / 2 + tf], [-b / 2 + tw, -d / 2 + tf], [-b / 2 + tw, d / 2 - tf], [b / 2, d / 2 - tf], [b / 2, d / 2], [-b / 2, d / 2]]],
  // equal angle L
  L: (a, t) => [[[0, 0], [a, 0], [a, t], [t, t], [t, a], [0, a]]],
  T: (b, d, tw, tf) => [[[-tw / 2, -d / 2], [tw / 2, -d / 2], [tw / 2, d / 2 - tf], [b / 2, d / 2 - tf], [b / 2, d / 2], [-b / 2, d / 2], [-b / 2, d / 2 - tf], [-tw / 2, d / 2 - tf]]],
};

// ---------------------------------------------------------------- sampling / geometry helpers
// world-or-context triangles of faces: [{a,b,c,area,n,f}]
export function faceTris(ents, faces, m = null) {
  const out = [];
  for (const f of faces) {
    const { u, v } = basis(f.n);
    const l2 = f.loops.map((l) => l.map((id) => { const p = ents.P(id); return [p.dot(u), p.dot(v)]; }));
    const all = f.loops.flat();
    for (const t of triangulate2(l2[0], l2.slice(1))) {
      const [a, b, c] = t.map((k) => { const p = ents.P(all[k]).clone(); return m ? p.applyMatrix4(m) : p; });
      const area = b.clone().sub(a).cross(c.clone().sub(a)).length() / 2;
      if (area > 1e-6) out.push({ a, b, c, area, n: m ? f.n.clone().transformDirection(m) : f.n.clone(), f });
    }
  }
  return out;
}
export function rng(seed = 1) { let s = (Math.abs(Math.floor(seed)) % 2147483646) + 1; return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646; }
export const faceCenter = (ents, f) => { const c = new V3(); const l = f.loops[0]; for (const id of l) c.add(ents.P(id)); return c.divideScalar(l.length); };
export function removeFaces(ents, fids, withEdges = true) {
  const es = new Set();
  for (const id of fids) { const f = ents.faces.get(id); if (!f) continue; for (const e of faceEdges(ents, f)) es.add(e); removeFace(ents, f); }
  if (withEdges) for (const e of es) if (!e.faces.size && ents.edges.has(e.id)) deleteEdgeRaw(ents, e);
  cleanupVerts(ents); ents.touch();
}
export const softenAll = (ents, deg = 25) => {
  const c = Math.cos((deg * Math.PI) / 180);
  for (const e of ents.edges.values()) { if (e.faces.size !== 2) continue; const [a, b] = [...e.faces].map((k) => ents.faces.get(k)); if (a && b && a.n.dot(b.n) > c) e.soft = e.smooth = true; }
};
export const edgeOf = getEdge;
export const fmt = (app, mm) => app.units.format(mm, { approx: false });
