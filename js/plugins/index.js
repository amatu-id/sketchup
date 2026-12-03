// Plugins menu: 26 built-in re-implementations of popular SketchUp extensions.
// Each item runs `file#fn` from js/plugins/<file>.js, loaded on first use (keeps start-up light).
// Command ids: 'plg:<plugin>:<item>'. Plugins can be switched off in Plugins › Plugin Manager.

// [pluginId, name, short description, items: [itemId, label, 'file#fn', arg?] | '-' ]
export const PLUGINS = [
  ['profilebuilder', 'Profile Builder 3', 'Parametric profiles and assemblies built along paths (beams, mouldings, fences).', [
    ['build', 'Build Profile Along Path…', 'build#pbBuild'],
    ['face', 'Sweep Selected Face Along Path…', 'build#pbFromFace'],
    ['fence', 'Fence / Railing Assembly…', 'build#pbAssembly'],
  ]],
  ['1001bit', '1001bit Tools', 'Architectural toolkit: stairs, walls, openings, louvers and arrays.', [
    ['stairs', 'Straight Staircase…', 'build#bitStairs'],
    ['spiral', 'Spiral Staircase…', 'build#bitSpiral'],
    '-',
    ['walls', 'Walls from Edges…', 'build#bitWalls'],
    ['opening', 'Opening in Wall…', 'build#bitOpening', 'window'],
    ['louvers', 'Louvers / Fins on Face…', 'build#bitLouvers'],
    '-',
    ['array', 'Array Along Path…', 'build#bitArray'],
  ]],
  ['jointpushpull', 'JointPushPull', 'Push/pull many faces at once, also curved surfaces, with joined offsets.', [
    ['joint', 'Joint Push Pull…', 'shape#jppRun', 'joint'],
    ['vector', 'Vector Push Pull…', 'shape#jppRun', 'vector'],
    ['normal', 'Normal Push Pull…', 'shape#jppRun', 'normal'],
    '-',
    ['thicken', 'Thicken Surface…', 'shape#jppRun', 'thicken'],
  ]],
  ['roundcorner', 'RoundCorner', 'Round, bevel and fillet edges and corners.', [
    ['round', 'Round Edges of Solid…', 'shape#rcSolid', 'round'],
    ['bevel', 'Bevel Edges of Solid…', 'shape#rcSolid', 'bevel'],
    '-',
    ['fillet', 'Fillet Face Corners…', 'shape#rcFace', 'fillet'],
    ['chamfer', 'Chamfer Face Corners…', 'shape#rcFace', 'chamfer'],
  ]],
  ['fredoscale', 'FredoScale', 'Free deformation: twist, bend, taper, shear and stretch.', [
    ['twist', 'Twist…', 'shape#fsDeform', 'twist'],
    ['bend', 'Bend…', 'shape#fsDeform', 'bend'],
    ['taper', 'Taper…', 'shape#fsDeform', 'taper'],
    ['shear', 'Shear…', 'shape#fsDeform', 'shear'],
    ['stretch', 'Box Stretch to Size…', 'shape#fsStretch'],
    '-',
    ['slice', 'Slice for Smooth Deform…', 'shape#fsSlice'],
  ]],
  ['curviloft', 'Curviloft', 'Loft and skin surfaces between curves.', [
    ['loft', 'Loft by Spline…', 'shape#clLoft'],
    ['skin', 'Skin Contour…', 'shape#clSkin'],
  ]],
  ['fredotools', 'FredoTools', 'Handy utilities: make faces, auto-reverse, reports, elevation, repeat copy.', [
    ['makefaces', 'Make Faces from Edges', 'tidy#ftMakeFaces'],
    ['reverse', 'Auto Reverse Faces', 'tidy#ftReverse'],
    ['report', 'Report Area / Length / Volume', 'tidy#ftReport'],
    ['elevation', 'Elevation (Set Height)…', 'tidy#ftElevation'],
    ['repeat', 'Repeat Copy…', 'tidy#ftRepeat'],
    ['centers', 'Mark Centers', 'tidy#ftCenters'],
  ]],
  ['cleanup', 'CleanUp³', 'Clean the model: stray edges, coplanar faces, duplicates, unused items.', [
    ['clean', 'Clean Up Model…', 'tidy#cuDialog'],
    ['purge', 'Purge Unused', 'tidy#cuPurge'],
  ]],
  ['solidinspector', 'Solid Inspector²', 'Find and fix what keeps a group from being a solid.', [
    ['inspect', 'Inspect Solids', 'tidy#siInspect'],
    ['fix', 'Fix Solid Errors', 'tidy#siFix'],
  ]],
  ['solidtools', 'Solid Tools', 'Boolean operations on solid groups, including multi-object versions.', [
    ['union', 'Union', 'cmd#tool:solid-union'],
    ['subtract', 'Subtract', 'cmd#tool:solid-subtract'],
    ['intersect', 'Intersect', 'cmd#tool:solid-intersect'],
    ['trim', 'Trim', 'cmd#tool:solid-trim'],
    ['split', 'Split', 'cmd#tool:solid-split'],
    '-',
    ['unionall', 'Union All Selected', 'tidy#stUnionAll'],
    ['multisub', 'Multi Subtract (first selected cuts the rest)', 'tidy#stMultiSubtract'],
  ]],
  ['skatter', 'Skatter', 'Scatter components (trees, grass, people…) over faces.', [
    ['scatter', 'Scatter onto Faces…', 'place#skScatter'],
  ]],
  ['artisan', 'Artisan', 'Subdivision and smoothing for organic modelling.', [
    ['subdiv', 'Subdivide and Smooth…', 'shape#arSubdivide'],
    ['smooth', 'Smooth Vertices…', 'shape#arSmooth'],
    ['quad', 'Subdivide Faces (no smoothing)', 'shape#arQuad'],
  ]],
  ['instantroof', 'Instant Roof', 'Roofs from a footprint face: hip, gable, shed and flat with parapet.', [
    ['hip', 'Hip Roof…', 'build#roof', 'hip'],
    ['gable', 'Gable Roof…', 'build#roof', 'gable'],
    ['shed', 'Shed Roof…', 'build#roof', 'shed'],
    ['flat', 'Flat Roof with Parapet…', 'build#roof', 'flat'],
  ]],
  ['3skeng', '3skeng', 'Piping, ducting and steel members along edges.', [
    ['pipe', 'Pipe Along Edges…', 'build#skPipe'],
    ['duct', 'Rectangular Duct Along Edges…', 'build#skDuct'],
    ['steel', 'Steel Member Along Edges…', 'build#skSteel'],
  ]],
  ['medeekwall', 'Medeek Wall', 'Framed and masonry walls with window and door openings.', [
    ['framed', 'Framed Stud Wall Along Edges…', 'build#mwFramed'],
    ['solid', 'Masonry Wall Along Edges…', 'build#bitWalls'],
    '-',
    ['window', 'Insert Window Opening…', 'build#bitOpening', 'window'],
    ['door', 'Insert Door Opening…', 'build#bitOpening', 'door'],
  ]],
  ['medeektruss', 'Medeek Truss', 'Roof trusses and rafters from a footprint or span.', [
    ['truss', 'Roof Trusses…', 'build#mtTruss'],
    ['rafters', 'Common Rafters…', 'build#mtRafters'],
  ]],
  ['placemaker', 'PlaceMaker', 'Real-world buildings and roads around a location (OpenStreetMap).', [
    ['buildings', 'Add Location (Buildings & Roads)…', 'place#pmBuildings'],
    ['geo', 'Geo-location…', 'cmd#modelinfo-geo'],
  ]],
  ['toposhaper', 'TopoShaper', 'Terrain from contour lines or a point cloud.', [
    ['contours', 'Terrain from Contours…', 'place#tsContours'],
    ['points', 'Terrain from Points (X Y Z)…', 'place#tsPoints'],
  ]],
  ['bezierspline', 'BezierSpline', 'Draw Bezier curves and splines; smooth edges into splines.', [
    ['bezier', 'Bezier Curve', 'tools#bezier', 'bezier'],
    ['catmull', 'Spline Through Points', 'tools#bezier', 'catmull'],
    ['bspline', 'B-Spline', 'tools#bezier', 'bspline'],
    ['poly', 'Polyline', 'tools#bezier', 'poly'],
    '-',
    ['convert', 'Smooth Selected Edges into Spline…', 'shape#bzConvert'],
  ]],
  ['toolsonsurface', 'Tools on Surface', 'Draw and offset on curved or flat surfaces.', [
    ['rect', 'Rectangle on Surface', 'tools#surface', 'rect'],
    ['circle', 'Circle on Surface', 'tools#surface', 'circle'],
    ['polygon', 'Polygon on Surface', 'tools#surface', 'polygon'],
    '-',
    ['offset', 'Offset on Surface…', 'tools#tosOffset'],
    ['drape', 'Project Edges onto Surface…', 'tools#tosDrape'],
  ]],
  ['materialreplacer', 'Material Replacer', 'Replace, merge and purge materials across the whole model.', [
    ['replace', 'Replace Material…', 'tidy#mrReplace'],
    ['merge', 'Merge Duplicate Materials', 'tidy#mrMerge'],
    ['purge', 'Purge Unused Materials', 'tidy#mrPurge'],
  ]],
  ['selectiontoys', 'Selection Toys', 'Filter the selection by entity type.', [
    ['edges', 'Select Only Edges', 'tidy#stSelect', 'edges'],
    ['faces', 'Select Only Faces', 'tidy#stSelect', 'faces'],
    ['groups', 'Select Only Groups', 'tidy#stSelect', 'groups'],
    ['components', 'Select Only Components', 'tidy#stSelect', 'components'],
    ['guides', 'Select Only Guides', 'tidy#stSelect', 'guides'],
    '-',
    ['noedges', 'Deselect Edges', 'tidy#stSelect', '-edges'],
    ['nofaces', 'Deselect Faces', 'tidy#stSelect', '-faces'],
    ['noinsts', 'Deselect Groups & Components', 'tidy#stSelect', '-insts'],
    '-',
    ['soft', 'Select Soft/Smooth Edges', 'tidy#stSelect', 'soft'],
    ['free', 'Select Edges Without Faces', 'tidy#stSelect', 'free'],
    ['border', 'Select Border Edges (1 face)', 'tidy#stSelect', 'border'],
    ['hidden', 'Select Hidden Entities', 'tidy#stSelect', 'hidden'],
  ]],
  ['autoweld', 'Eneroth Auto Weld', 'Weld connected edges into curves that select as one.', [
    ['weld', 'Weld Selected Edges', 'tidy#awWeld'],
    ['auto', 'Auto Weld All Curves in Context', 'tidy#awAuto'],
    ['explode', 'Explode Curves', 'tidy#awExplode'],
  ]],
  ['curicsection', 'Curic Section', 'Section planes through the selection, flip, slice to group.', [
    ['x', 'Section Through Selection — Red', 'place#csSection', 'x'],
    ['y', 'Section Through Selection — Green', 'place#csSection', 'y'],
    ['z', 'Section Through Selection — Blue', 'place#csSection', 'z'],
    '-',
    ['flip', 'Flip Active Section', 'place#csFlip'],
    ['toggle', 'Toggle Section Cut', 'cmd#view:sectioncuts'],
    ['slice', 'Create Group from Section Slice', 'place#csSlice'],
    ['clear', 'Remove All Section Planes', 'place#csClear'],
  ]],
  ['opencutlist', 'OpenCutList', 'Cut list, board-foot style totals and sheet cutting diagrams.', [
    ['list', 'Cut List…', 'place#oclList'],
    ['diagram', 'Cutting Diagram…', 'place#oclDiagram'],
    ['csv', 'Export Cut List (CSV)', 'place#oclCSV'],
  ]],
  ['componentsontofaces', 'Components onto Faces', 'Place a component on every selected face, aligned to it.', [
    ['place', 'Place Component onto Faces…', 'place#cofPlace'],
  ]],
];

const loaders = {
  build: () => import('./build.js'), shape: () => import('./shape.js'), tidy: () => import('./tidy.js'),
  place: () => import('./place.js'), tools: () => import('./tools.js'),
};

export function pluginEnabled(app, id) { return !(app.settings.pluginsOff || []).includes(id); }

export function runPlugin(app, spec, arg) {
  const [file, fn] = spec.split('#');
  if (file === 'cmd') {
    if (fn === 'modelinfo-geo') return app.ui.dialogModelInfo('geo');
    return app.cmds[fn]?.run();
  }
  app.ui.closeMenus?.();
  if (app.liveState) app.commitLive();
  app.tool?.cancel?.();
  loaders[file]().then((m) => {
    if (typeof m[fn] !== 'function') throw new Error(fn + ' is missing');
    return m[fn](app, arg);
  }).catch((e) => { console.error(e); app.toast('Plugin error: ' + e.message); });
}

export function registerPluginCommands(app, C) {
  for (const [pid, name, , items] of PLUGINS) for (const it of items) {
    if (it === '-') continue;
    const [iid, label, spec, arg] = it;
    const id = `plg:${pid}:${iid}`;
    const o = { id, label, run: () => runPlugin(app, spec, arg), plugin: name };
    if (spec.startsWith('tools#') && spec !== 'tools#tosOffset' && spec !== 'tools#tosDrape') {
      const toolId = spec === 'tools#bezier' ? 'bz-' + arg : 'tos-' + arg;
      o.checked = () => app.tool?.id === toolId; o.radio = true;
    }
    C[id] = o;
  }
  C['plg:manager'] = { id: 'plg:manager', label: 'Plugin Manager…', run: () => pluginManager(app) };
}

export function pluginMenu(app) {
  const items = [];
  for (const [pid, name, , list] of PLUGINS) {
    if (!pluginEnabled(app, pid)) continue;
    items.push({ label: name, items: list.map((it) => (it === '-' ? '-' : `plg:${pid}:${it[0]}`)) });
  }
  if (!items.length) items.push({ label: 'All plugins are switched off', run: () => pluginManager(app) });
  return [...items, '-', 'plg:manager'];
}

function pluginManager(app) {
  const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; for (const k of kids) e.append(k); return e; };
  const off = new Set(app.settings.pluginsOff || []);
  const list = el('div', 'plg-mgr');
  const q = document.createElement('input'); q.type = 'search'; q.placeholder = 'Search plugins…'; q.className = 'plg-search';
  q.addEventListener('keydown', (e) => e.stopPropagation());
  const rows = [];
  for (const [pid, name, desc, items] of PLUGINS) {
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !off.has(pid);
    cb.addEventListener('change', () => { if (cb.checked) off.delete(pid); else off.add(pid); app.settings.pluginsOff = [...off]; app.saveSettings(); app.ui.buildMenus(); });
    const n = items.filter((x) => x !== '-').length;
    const row = el('label', 'plg-row', cb, el('span', 'plg-txt', el('b', '', name), el('small', 'muted', `${desc} · ${n} command${n > 1 ? 's' : ''}`)));
    row.dataset.q = (name + ' ' + desc).toLowerCase();
    rows.push(row); list.append(row);
  }
  q.addEventListener('input', () => { const s = q.value.trim().toLowerCase(); for (const r of rows) r.style.display = !s || r.dataset.q.includes(s) ? '' : 'none'; });
  const all = (on) => { app.settings.pluginsOff = on ? [] : PLUGINS.map((p) => p[0]); app.saveSettings(); app.ui.buildMenus(); pluginManager(app); };
  const body = el('div', '', el('p', 'muted', 'Built-in versions of popular SketchUp extensions. Every command works on the current selection and can be undone with Ctrl/⌘+Z. Untick a plugin to hide it from the Plugins menu.'), q, list);
  app.ui.modal('Plugin Manager', body, [{ label: 'Enable All', run: () => { all(true); return false; } }, { label: 'Disable All', run: () => { all(false); return false; } }, { label: 'Close', primary: true }], { wide: true, cls: 'plg-modal plg-wide' });
}
