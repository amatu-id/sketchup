// Interactive plugin tools: BezierSpline (Bezier / spline through points / B-spline / polyline) and
// Tools on Surface (rectangle, circle, polygon drawn onto curved or flat faces; offset & project edges).
import * as THREE from 'three';
import { Tool, planeBasisAxes } from '../tools/base.js';
import { drawSegments, nid, faceEdges, eraseEdges } from '../core/model.js';
import { basis, rayPlane } from '../core/geom.js';
import { offsetLoop2 } from '../core/ops.js';
import { COL } from '../view/overlay.js';
import { form, S, chains } from './kit.js';

const V3 = THREE.Vector3;

// ---------------------------------------------------------------- spline maths
// ctrl: V3[]; kind 'bezier' (one curve of all control points), 'catmull' (through the points),
// 'bspline' (uniform cubic, clamped to the end points), 'poly' (straight). Returns V3[].
export function splinePoints(ctrl, kind = 'catmull', segs = 12, closed = false) {
  const P = ctrl.map((p) => p.clone()), n = P.length;
  if (n < 2 || kind === 'poly') return P;
  if (kind === 'bezier') {
    const N = Math.max(4, segs * (n - 1)), out = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N, q = P.map((p) => p.clone());
      for (let k = n - 1; k > 0; k--) for (let j = 0; j < k; j++) q[j].lerp(q[j + 1], t);
      out.push(q[0]);
    }
    return out;
  }
  if (kind === 'bspline') {
    const C = closed ? [...P, P[0], P[1], P[2 % n]] : [P[0], P[0], ...P, P[n - 1], P[n - 1]];
    const out = [];
    for (let i = 0; i + 3 < C.length; i++) {
      for (let s = 0; s < segs; s++) {
        const t = s / segs, t2 = t * t, t3 = t2 * t;
        const b0 = (1 - t) ** 3 / 6, b1 = (3 * t3 - 6 * t2 + 4) / 6, b2 = (-3 * t3 + 3 * t2 + 3 * t + 1) / 6, b3 = t3 / 6;
        out.push(C[i].clone().multiplyScalar(b0).addScaledVector(C[i + 1], b1).addScaledVector(C[i + 2], b2).addScaledVector(C[i + 3], b3));
      }
    }
    if (!closed) out.push(P[n - 1].clone());
    return dedupe(out);
  }
  // centripetal Catmull-Rom through the points
  const curve = new THREE.CatmullRomCurve3(P, closed, 'centripetal', 0.5);
  return curve.getPoints(Math.max(2, segs * (closed ? n : n - 1))).slice(0, closed ? -1 : undefined);
}
const dedupe = (pts) => pts.filter((p, i) => i === 0 || p.distanceTo(pts[i - 1]) > 0.01);

// plane of a point set when it is (nearly) flat, else null
function flatPlane(pts) {
  if (pts.length < 3) return null;
  const n = new V3();
  for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; n.x += (a.y - b.y) * (a.z + b.z); n.y += (a.z - b.z) * (a.x + b.x); n.z += (a.x - b.x) * (a.y + b.y); }
  if (n.lengthSq() < 1e-9) return null;
  n.normalize(); const d = n.dot(pts[0]);
  return pts.every((p) => Math.abs(n.dot(p) - d) < 0.05) ? { n, p: pts[0].clone() } : null;
}
// commit a world-space polyline as one welded curve (selects as one)
function commitCurve(app, label, pts, closed) {
  if (pts.length < 2) return null;
  let res;
  app.commit(label, () => {
    const { ents, inv } = app.ctxInfo();
    const L = pts.map((p) => p.clone().applyMatrix4(inv));
    const segs = []; for (let i = 0; i + 1 < L.length + (closed ? 1 : 0); i++) segs.push([L[i], L[(i + 1) % L.length]]);
    const id = nid(), c = L.reduce((a, p) => a.add(p), new V3()).divideScalar(L.length);
    const pl = flatPlane(L);
    ents.curves.set(id, { id, center: c, normal: pl ? pl.n.clone() : new V3(0, 0, 1), radius: 0, segs: segs.length, arc: false, weld: true });
    res = drawSegments(ents, segs, { props: { curve: id }, plane: closed && pl ? pl : null });
  });
  return res;
}

// ---------------------------------------------------------------- BezierSpline tool
const BZ_NAMES = { bezier: 'Bezier Curve', catmull: 'Spline Through Points', bspline: 'B-Spline', poly: 'Polyline' };
export class BezierTool extends Tool {
  constructor(app, kind) {
    super(app); this.kind = kind; this.id = 'bz-' + kind; this.cursor = 'pencil'; this.vcbLabel = 'Segments';
    this.segs = 12;
    this.hint = `${BZ_NAMES[kind]}: click control points (snaps like the Line tool). Double-click or Enter to finish, click the first point to close. Backspace removes the last point. Type a number + Enter for segments per span.`;
  }
  reset() { super.reset(); this.pts = []; this.cur = null; this.app.setVCB('Segments', String(this.segs)); }
  onMove(ev) {
    const r = this.find(ev, { start: this.pts[this.pts.length - 1] });
    this.cur = r; this.setMarker(r); this.view.requestRender();
  }
  onDown(ev) {
    const r = this.find(ev, { start: this.pts[this.pts.length - 1] });
    const p = r.p.clone();
    if (this.pts.length >= 3 && this.closeTo(p, this.pts[0], ev)) { this.finish(true); return; }
    if (this.pts.length && p.distanceTo(this.pts[this.pts.length - 1]) < 0.01) return;
    this.pts.push(p); this.inf.track(p);
    this.app.setStatus(`${BZ_NAMES[this.kind]}: ${this.pts.length} point${this.pts.length > 1 ? 's' : ''}. Double-click or Enter to finish.`);
  }
  closeTo(p, q, ev) { const a = this.view.project(q); return Math.hypot(a.x - ev.x, a.y - ev.y) < 10 || p.distanceTo(q) < 0.5; }
  onDbl() { if (this.pts.length >= 2) this.finish(false); }
  onKey(e) {
    if (e.key === 'Enter' && this.pts.length >= 2) { this.finish(false); return true; }
    if (e.key === 'Backspace' && this.pts.length) { this.pts.pop(); return true; }
    if (e.key === 'Escape') { this.reset(); this.app.setStatus(this.hint); return true; }
    return this.arrowLock(e);
  }
  onVCB(s) {
    const n = parseInt(s, 10); if (!(n >= 1 && n <= 200)) return false;
    this.segs = n; this.app.setVCB('Segments', String(n)); return true;
  }
  finish(closed) {
    const pts = this.pts.slice(); if (pts.length < 2) return;
    const curve = splinePoints(pts, this.kind, this.segs, closed && this.kind !== 'bezier');
    if (closed && this.kind === 'bezier') curve.push(pts[0].clone());
    const loop = closed && curve.length > 2 && curve[0].distanceTo(curve[curve.length - 1]) < 0.01 ? curve.slice(0, -1) : curve;
    commitCurve(this.app, BZ_NAMES[this.kind], loop, closed);
    this.reset(); this.app.setStatus(this.hint);
  }
  draw(ov) {
    const pts = this.pts.slice();
    const live = this.cur ? [...pts, this.cur.p] : pts;
    if (live.length >= 2) {
      ov.poly(live, '#9aa0aa', null, 1, [4, 4], false);
      ov.poly(splinePoints(live, this.kind, this.segs), COL.magenta, null, 2, null, false);
    }
    for (const p of pts) ov.dot(p, COL.magenta, 3.5, 'square');
  }
}

// ---------------------------------------------------------------- drape (project onto faces)
// Project a polyline (context coords) along direction d onto faces of `ents` and imprint it.
// faces: candidate faces (default all visible); returns number of segments imprinted.
export function drapeSegments(ents, polys, d, faces = null, props = null) {
  d = d.clone().normalize();
  const { u, v } = basis(d.clone().negate());
  const to2 = (p) => [p.dot(u), p.dot(v)];
  const cand = (faces || [...ents.faces.values()]).filter((f) => !f.hidden && Math.abs(f.n.dot(d)) > 1e-4).map((f) => {
    const loops = f.loops.map((l) => l.map((id) => to2(ents.P(id))));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of loops[0]) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    return { f, loops, bb: [x0, y0, x1, y1] };
  });
  // 2D edges of the candidates (for splitting)
  const e2 = [], seen = new Set();
  for (const c of cand) for (const e of faceEdges(ents, c.f)) { if (seen.has(e.id)) continue; seen.add(e.id); e2.push([to2(ents.P(e.a)), to2(ents.P(e.b))]); }
  const inPoly = (q, poly) => { let ins = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > q[1]) !== (b[1] > q[1]) && q[0] < ((b[0] - a[0]) * (q[1] - a[1])) / (b[1] - a[1]) + a[0]) ins = !ins; } return ins; };
  const hitFace = (q2, o3) => {
    let best = null;
    for (const c of cand) {
      const [x0, y0, x1, y1] = c.bb; if (q2[0] < x0 - 1e-6 || q2[0] > x1 + 1e-6 || q2[1] < y0 - 1e-6 || q2[1] > y1 + 1e-6) continue;
      if (!inPoly(q2, c.loops[0]) || c.loops.slice(1).some((h) => inPoly(q2, h))) continue;
      const s = (c.f.d - c.f.n.dot(o3)) / c.f.n.dot(d);
      if (!best || (s >= -0.01 && (best.s < -0.01 || s < best.s)) || (s < -0.01 && best.s < -0.01 && s > best.s)) best = { c, s };
    }
    return best;
  };
  const segs = [];
  for (const { pts, closed } of polys) {
    const n = pts.length;
    for (let i = 0; i + 1 < n + (closed ? 1 : 0); i++) {
      const A = pts[i], B = pts[(i + 1) % n], a2 = to2(A), b2 = to2(B);
      const ts = [0, 1];
      const dx = b2[0] - a2[0], dy = b2[1] - a2[1];
      for (const [p, q] of e2) {
        const ex = q[0] - p[0], ey = q[1] - p[1], den = dx * ey - dy * ex; if (Math.abs(den) < 1e-12) continue;
        const t = ((p[0] - a2[0]) * ey - (p[1] - a2[1]) * ex) / den, s = ((p[0] - a2[0]) * dy - (p[1] - a2[1]) * dx) / den;
        if (t > 1e-7 && t < 1 - 1e-7 && s >= -1e-7 && s <= 1 + 1e-7) ts.push(t);
      }
      ts.sort((x, y) => x - y);
      for (let k = 0; k + 1 < ts.length; k++) {
        const t0 = ts[k], t1 = ts[k + 1]; if (t1 - t0 < 1e-7) continue;
        const tm = (t0 + t1) / 2, om = A.clone().lerp(B, tm);
        const h = hitFace(to2(om), om); if (!h) continue;
        const f = h.c.f, proj = (t) => { const o = A.clone().lerp(B, t); return o.addScaledVector(d, (f.d - f.n.dot(o)) / f.n.dot(d)); };
        const p0 = proj(t0), p1 = proj(t1);
        if (p0.distanceTo(p1) > 0.05) segs.push([p0, p1]);
      }
    }
  }
  if (segs.length) drawSegments(ents, segs, props ? { props } : {});
  return segs.length;
}

// ---------------------------------------------------------------- Tools on Surface: shapes
const TOS_NAMES = { rect: 'Rectangle on Surface', circle: 'Circle on Surface', polygon: 'Polygon on Surface' };
export class SurfaceShapeTool extends Tool {
  constructor(app, kind) {
    super(app); this.kind = kind; this.id = 'tos-' + kind; this.cursor = kind === 'rect' ? 'rect' : kind;
    this.sides = kind === 'polygon' ? 6 : 24;
    this.vcbLabel = kind === 'rect' ? 'Dimensions' : 'Radius';
    this.hint = `${TOS_NAMES[kind]}: click a point on a surface (curved or flat), then ${kind === 'rect' ? 'the opposite corner' : 'the radius'}. The shape is wrapped onto the faces below it. Type ${kind === 'rect' ? '"length,width"' : 'a radius, or "8s" for sides'} + Enter.`;
  }
  reset() { super.reset(); this.p0 = null; this.n0 = null; this.cur = null; this.hov = null; }
  pick(ev) {
    const hit = this.view.pickFace(ev.x, ev.y);
    if (!hit) return null;
    const k = this.app.mapPath(hit.path, 'f' + hit.faceId);
    if (!k || k.outside || k.key[0] !== 'f') return { outside: true, hit };
    return { hit };
  }
  onMove(ev) {
    if (!this.p0) {
      const r = this.pick(ev); this.hov = r && !r.outside ? r.hit : null;
      this.setMarker(this.hov ? { p: this.hov.point, type: 'face', color: COL.face, label: 'On Face' } : null);
      if (r && r.outside) this.app.setStatus('Open the group first (double-click) — Tools on Surface draws on faces of the active context.');
    } else {
      const ray = this.view.rayAt(ev.x, ev.y);
      const p = rayPlane(ray.o, ray.d, this.n0, this.n0.dot(this.p0)) || rayPlane(ray.o, ray.d, this.n0.clone().negate(), -this.n0.dot(this.p0));
      if (p) { this.cur = p; this.app.setVCB(this.vcbLabel, this.kind === 'rect' ? this.dims().map((x) => this.app.units.format(Math.abs(x))).join(', ') : this.app.units.format(p.distanceTo(this.p0))); }
    }
    this.view.requestRender();
  }
  onDown(ev) {
    if (!this.p0) {
      const r = this.pick(ev); if (!r || r.outside) { this.app.toast('Click on a face of the active context.'); return; }
      this.p0 = r.hit.point.clone(); this.n0 = r.hit.normal.clone().normalize(); this.cur = this.p0.clone();
      this.app.setStatus(this.kind === 'rect' ? 'Click the opposite corner.' : 'Click to set the radius.');
      return;
    }
    if (this.cur && this.cur.distanceTo(this.p0) > 0.5) this.commit();
  }
  axes() { return planeBasisAxes(this, this.n0); }
  dims() { const { u, v } = this.axes(), d = this.cur.clone().sub(this.p0); return [d.dot(u), d.dot(v)]; }
  outline() {
    if (!this.p0 || !this.cur) return null;
    const { u, v } = this.axes(), p0 = this.p0;
    if (this.kind === 'rect') {
      const [a, b] = this.dims();
      return [p0.clone(), p0.clone().addScaledVector(u, a), p0.clone().addScaledVector(u, a).addScaledVector(v, b), p0.clone().addScaledVector(v, b)];
    }
    const d = this.cur.clone().sub(p0), r = d.length(); if (r < 1e-6) return null;
    const a0 = Math.atan2(d.dot(v), d.dot(u)), n = this.sides, out = [];
    for (let i = 0; i < n; i++) { const a = a0 + (i / n) * Math.PI * 2; out.push(p0.clone().addScaledVector(u, Math.cos(a) * r).addScaledVector(v, Math.sin(a) * r)); }
    return out;
  }
  onVCB(s) {
    const app = this.app, m = s.match(/^(\d+)\s*s$/i);
    if (m && this.kind !== 'rect') { this.sides = Math.max(3, Math.min(200, +m[1])); this.view.requestRender(); return true; }
    if (!this.p0) return false;
    const { u, v } = this.axes();
    if (this.kind === 'rect') {
      const [a, b] = app.units.parseList(s); if (a == null || b == null) return false;
      const [da, db] = this.cur ? this.dims() : [1, 1];
      this.cur = this.p0.clone().addScaledVector(u, a * (Math.sign(da) || 1)).addScaledVector(v, b * (Math.sign(db) || 1));
    } else {
      const r = app.units.parse(s); if (!(r > 0)) return false;
      const d = this.cur && this.cur.distanceTo(this.p0) > 1e-6 ? this.cur.clone().sub(this.p0).normalize() : u;
      this.cur = this.p0.clone().addScaledVector(d, r);
    }
    this.commit(); return true;
  }
  commit() {
    const pts = this.outline(); if (!pts) return;
    const app = this.app, n0 = this.n0.clone();
    const size = pts.reduce((m, p) => Math.max(m, p.distanceTo(this.p0)), 0);
    let made = 0;
    app.commit(TOS_NAMES[this.kind], () => {
      const { ents, inv } = app.ctxInfo();
      const nl = n0.clone().transformDirection(inv);
      const lift = Math.max(50, size * 2);
      const L = pts.map((p) => p.clone().applyMatrix4(inv).addScaledVector(nl, lift));
      const id = nid();
      ents.curves.set(id, { id, center: this.p0.clone().applyMatrix4(inv), normal: nl.clone(), radius: 0, segs: pts.length, arc: false, weld: true });
      made = drapeSegments(ents, [{ pts: L, closed: true }], nl.clone().negate(), null, { curve: id });
      if (!made) ents.curves.delete(id);
    });
    if (!made) app.toast('Nothing was drawn — the shape must lie over faces of the active context.');
    this.reset(); app.setStatus(this.hint);
  }
  draw(ov) {
    if (!this.p0) return;
    const pts = this.outline(); if (pts) ov.poly(pts, COL.magenta, 'rgba(208,26,208,.08)', 1.8, null, true);
    ov.dot(this.p0, COL.magenta, 3.5);
  }
}

// ---------------------------------------------------------------- activation helpers (called from the menu)
function useTool(app, id, make) {
  if (!app.tools[id]) app.tools[id] = make();
  app.setTool(id);
}
export function bezier(app, kind) { useTool(app, 'bz-' + kind, () => new BezierTool(app, kind)); }
export function surface(app, kind) { useTool(app, 'tos-' + kind, () => new SurfaceShapeTool(app, kind)); }

// ---------------------------------------------------------------- Offset on Surface
export function tosOffset(app) {
  const x = S(app);
  if (!x.faces.length) { app.toast('Select the faces of the surface to offset on (triple-click selects a whole surface).'); return; }
  form(app, 'Offset on Surface', [
    { k: 'dist', label: 'Distance', type: 'len', v: 100, help: 'Positive = inward, negative = outward' },
  ], (o) => {
    let made = 0;
    app.commit('Offset on Surface', () => {
      const { ents } = app.ctxInfo();
      const fs = x.faces.filter((f) => ents.faces.has(f.id)), fset = new Set(fs.map((f) => f.id));
      // boundary edges of the selected surface
      const bnd = [];
      for (const f of fs) for (const e of faceEdges(ents, f)) if ([...e.faces].filter((g) => fset.has(g)).length === 1) bnd.push(e.id);
      const N = new V3(); for (const f of fs) N.addScaledVector(f.n, Math.max(1, faceAreaQuick(ents, f)));
      if (N.lengthSq() < 1e-9) throw new Error('surface has no main direction');
      N.normalize();
      const { u, v } = basis(N);
      const polys = [];
      for (const c of chains(ents, [...new Set(bnd)])) {
        if (!c.closed) continue;
        let p2 = c.pts.map((p) => [p.dot(u), p.dot(v)]);
        const ccw = area2(p2) > 0; if (!ccw) p2 = p2.reverse();
        const outerish = isOuter(c, chains(ents, [...new Set(bnd)]), u, v);
        const o2 = offsetLoop2(p2, outerish ? -o.dist : o.dist);
        const lift = 1e4;
        polys.push({ pts: o2.map((q) => u.clone().multiplyScalar(q[0]).addScaledVector(v, q[1]).addScaledVector(N, avgD(c.pts, N) + lift)), closed: true });
      }
      if (!polys.length) throw new Error('the selection has no closed boundary');
      made = drapeSegments(ents, polys, N.clone().negate(), fs);
    });
    app.toast(made ? `Offset drawn on the surface (${made} segments).` : 'The offset fell outside the selected faces.');
  }, { key: 'tools:tosOffset', intro: 'Draws an offset of the selection boundary that follows the surface. Works on flat and gently curved surfaces.' });
}
const area2 = (p) => { let s = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
const avgD = (pts, N) => pts.reduce((m, p) => Math.max(m, p.dot(N)), -Infinity);
function faceAreaQuick(ents, f) { const { u, v } = basis(f.n); return Math.abs(area2(f.loops[0].map((id) => { const p = ents.P(id); return [p.dot(u), p.dot(v)]; }))); }
// the boundary loop with the largest projected area is the outer one (offset goes inward)
function isOuter(c, all, u, v) {
  const a = (k) => Math.abs(area2(k.pts.map((p) => [p.dot(u), p.dot(v)])));
  return all.filter((k) => k.closed).every((k) => a(k) <= a(c) + 1e-6);
}

// ---------------------------------------------------------------- Project edges onto surface (drape)
export function tosDrape(app) {
  const x = S(app);
  if (!x.edges.length) { app.toast('Select the edges to project (and optionally the target faces).'); return; }
  form(app, 'Project Edges onto Surface', [
    { k: 'dir', label: 'Direction', type: 'sel', v: 'down', opts: [['down', 'Down (blue axis)'], ['up', 'Up'], ['view', 'Along the view']] },
    { k: 'keep', label: 'Keep the original edges', type: 'chk', v: true },
  ], (o) => {
    let made = 0;
    const view = app.view.viewDir ? app.view.viewDir() : new V3(0, 0, -1);
    app.commit('Project Edges', () => {
      const { ents, inv } = app.ctxInfo();
      let d = o.dir === 'up' ? new V3(0, 0, 1) : o.dir === 'view' ? view.clone().transformDirection(inv) : new V3(0, 0, -1);
      const eids = x.edges.map((e) => e.id).filter((id) => ents.edges.has(id));
      const polys = chains(ents, eids).map((c) => ({ pts: c.pts.map((p) => p.clone().addScaledVector(d, -1e5)), closed: c.closed }));
      const src = new Set(); for (const id of eids) { const e = ents.edges.get(id); for (const f of e.faces) src.add(f); }
      const targets = (x.faces.length ? x.faces : [...ents.faces.values()]).filter((f) => !src.has(f.id));
      made = drapeSegments(ents, polys, d, targets);
      if (!o.keep) eraseEdges(ents, eids.filter((id) => ents.edges.get(id) && !ents.edges.get(id).faces.size));
    });
    app.toast(made ? `Projected ${made} segments onto the surface.` : 'Nothing below the edges to project onto.');
  }, { key: 'tools:tosDrape', intro: 'Projects the selected edges onto the faces below them (like Drape) and splits those faces.' });
}
