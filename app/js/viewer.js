// The 3D viewport: the finished blockout (hull, bodies, parts, platforms, socket holes), station rings and handles
// (of the main hull and every body), a custom station's profile points, the selected part's or body's outline, the
// engine keep-out boxes, hardpoint locators with their arcs, the coverage heatmap, and the reference underlay.
// Everything comes in game space (cm, X forward, Y right, Z up) and maps to three.js as (X, Z, Y), like the Ship
// Designer; the mapping is a mirror, so triangle winding is reversed here.
import * as THREE from "../vendor/three/build/three.module.js";
import { OrbitControls } from "../vendor/three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "../vendor/three/examples/jsm/controls/TransformControls.js";

const G = window.Geom, U = window.Scale;
const T = (p) => new THREE.Vector3(p[0], p[2], p[1]);
const fromT = (v) => [v.x, v.z, v.y];
const COL = { hull: 0x8a929c, body: 0x8f97a1, part: 0x949ba6, platform: 0x9b927f, socket: 0x24272c, edge: 0x15181c, station: 0x5aa2ff, bodyStation: 0x7bd88f, sel: 0xffd166, engine: 0xe58a3a, pin: 0xff6ad5, ref: 0x9fc6ff, plane: 0x6fe0d2, pt: 0xffffff, dim: 0xe8edf3, compare: 0xc79bff };
const TYPE_COL = { Ballistic_Hardpoint: 0xe0b341, Missile_Hardpoint: 0xe5605f, Energy_Hardpoint: 0x4fc3f7, Hybrid_Hardpoint: 0xb388ff, Composite_Hardpoint: 0x7bd88f };
const TINTS = { Gold: 0xc9a54a, Steel: 0x7f93a8, Verdigris: 0x5f9c8a, Rust: 0xa9654a, Bone: 0xd8cfbd };
const heatColor = (v) => {
  const c = new THREE.Color();
  if (v < 0.5) c.setRGB(0.85, 0.29 + (0.76 - 0.29) * (v / 0.5), 0.23);
  else c.setRGB(0.85 - (0.85 - 0.18) * ((v - 0.5) / 0.5), 0.76 - (0.76 - 0.75) * ((v - 0.5) / 0.5), 0.23 + (0.44 - 0.23) * ((v - 0.5) / 0.5));
  return c;
};

class Viewer {
  constructor(host, cb) {
    this.host = host; this.cb = cb || {};
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(window.devicePixelRatio || 1);
    this.renderer.setClearColor(0x15171a);
    host.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.persp = new THREE.PerspectiveCamera(40, 1, 1, 400000);
    this.ortho = new THREE.OrthographicCamera(-1000, 1000, 1000, -1000, -400000, 400000);
    this.camera = this.persp;
    this.camera.position.set(1400, 900, 1600);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.15;
    this.scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x30281f, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(1, 2, 1.4); this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0x9fb4ff, 0.5); fill.position.set(-1.5, -0.5, -1); this.scene.add(fill);
    this.grid = new THREE.GridHelper(4000, 40, 0x2a3038, 0x20252b); this.scene.add(this.grid);
    this.refGroup = new THREE.Group(); this.scene.add(this.refGroup);
    this.root = new THREE.Group(); this.scene.add(this.root);
    this.overlay = new THREE.Group(); this.scene.add(this.overlay);
    this.labels = document.createElement("div"); this.labels.className = "vlabels"; host.appendChild(this.labels);
    this.gizmo = new TransformControls(this.camera, this.renderer.domElement);
    this.gizmo.setSize(0.8);
    this.scene.add(this.gizmo.getHelper ? this.gizmo.getHelper() : this.gizmo);
    this.gizmo.addEventListener("dragging-changed", (e) => {
      this.controls.enabled = !e.value;
      if (e.value) this.cb.onDragStart && this.cb.onDragStart(this.dragTarget);
      else { this.cb.onDragEnd && this.cb.onDragEnd(this.dragTarget); this.justDragged = true; }
    });
    this.gizmo.addEventListener("objectChange", () => { this.steadyScale(); if (this.dragTarget && this.gizmo.object) this.cb.onDrag && this.cb.onDrag(this.dragTarget, fromT(this.gizmo.object.position), this.gizmoPose()); });
    this.snap = { on: true, deg: 15 }; // turning goes in steps; Shift held during the drag: the other way
    this.gizmoMode = "move"; // move, rotate or scale: parts and bodies (stations and their points only move)
    this.ray = new THREE.Raycaster();
    this.ray.params.Line = { threshold: 6 };
    this.pickables = [];
    this.ctx = {};
    this.opts = { wire: false, arcs: true, heat: false, stations: true, labels: true, hardpoints: true, planes: false, ref: true, look: "shaded", tint: "Steel", ortho: false, dims: true, compare: "", hidden: {}, locked: {} };
    // Ctrl/Shift+click selects, also what's behind the gizmo's handles.
    host.addEventListener("pointerdown", (e) => { this.ptr0 = this.ptr = [e.clientX, e.clientY]; this.gizmo.enabled = !(e.ctrlKey || e.metaKey || e.shiftKey); }, true);
    window.addEventListener("pointermove", (e) => { this.ptr = [e.clientX, e.clientY]; this.gizmo.setRotationSnap(this.snap.on !== e.shiftKey ? (this.snap.deg * Math.PI) / 180 : null); }, true);
    window.addEventListener("pointerup", () => { this.gizmo.enabled = true; });
    let down = null;
    this.renderer.domElement.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
    this.renderer.domElement.addEventListener("pointerup", (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4 || e.button !== 0) return;
      if (this.justDragged) { this.justDragged = false; return; }
      this.click(e);
    });
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    const loop = () => { requestAnimationFrame(loop); this.controls.update(); this.renderer.render(this.scene, this.camera); this.placeLabels(); };
    loop();
  }
  resize() {
    const w = Math.max(10, this.host.clientWidth), h = Math.max(10, this.host.clientHeight);
    this.renderer.setSize(w, h); this.persp.aspect = w / h; this.persp.updateProjectionMatrix();
    this.fitOrtho();
  }
  fitOrtho() {
    const w = Math.max(10, this.host.clientWidth), h = Math.max(10, this.host.clientHeight);
    const half = this.orthoHalf || 1200;
    this.ortho.left = -half * w / h; this.ortho.right = half * w / h; this.ortho.top = half; this.ortho.bottom = -half;
    this.ortho.updateProjectionMatrix();
  }
  setOrtho(on) {
    if (!!on === this.opts.ortho) return;
    const from = this.camera, to = on ? this.ortho : this.persp;
    to.position.copy(from.position); to.up.copy(from.up);
    if (on) { const d = from.position.distanceTo(this.controls.target); this.orthoHalf = d * Math.tan((this.persp.fov * Math.PI) / 360); this.fitOrtho(); }
    this.camera = to; this.controls.object = to; this.gizmo.camera = to;
    this.opts.ortho = !!on; this.controls.update();
  }
  clear(group) { for (const o of [...group.children]) { group.remove(o); o.traverse((x) => { x.geometry && x.geometry.dispose(); if (x.material) [].concat(x.material).forEach((m) => m.dispose()); }); } }

  // The mesh of a build: vertex colours by kind (or heat), with the look applied. hidden: { layer: true }.
  meshOf(b, heat, look, hidden) {
    const faceHeat = new Map();
    if (heat) for (const h of heat) if (h.v >= 0) faceHeat.set(h.face, Math.max(faceHeat.get(h.face) ?? 0, h.v));
    const pos = [], nrm = [], col = [], faceOf = [];
    const c = new THREE.Color(), tint = new THREE.Color(TINTS[this.opts.tint] || TINTS.Steel);
    for (const t of b.tris) {
      const f = t.face >= 0 ? b.faces[t.face] : null;
      if (f && hidden && hidden[f.layer]) continue;
      for (const p of [t.a, t.c, t.b]) { pos.push(p[0], p[2], p[1]); nrm.push(t.n[0], t.n[2], t.n[1]); }
      if (heat && faceHeat.has(t.face)) c.copy(heatColor(faceHeat.get(t.face))).lerp(new THREE.Color(COL.hull), 0.35);
      else if (look === "clay") c.setHex(t.kind === "socket" ? 0x5a554e : 0xb9b2a6);
      else if (look === "tint") { c.copy(tint); if (t.kind === "socket") c.multiplyScalar(0.35); else if (f && f.src === "part") c.offsetHSL(0, -0.05, 0.06); else if (t.kind === "platform") c.offsetHSL(0, 0, -0.08); }
      else c.setHex(t.kind === "hull" && f && f.src === "body" ? COL.body : COL[t.kind] || COL.hull);
      for (let k = 0; k < 3; k++) col.push(c.r, c.g, c.b);
      faceOf.push(t.face);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    const mat = look === "silhouette" ? new THREE.MeshBasicMaterial({ color: 0x0b0b0b, side: THREE.DoubleSide })
      : new THREE.MeshStandardMaterial({ vertexColors: true, metalness: look === "clay" ? 0 : 0.25, roughness: look === "clay" ? 0.9 : 0.7, flatShading: true, wireframe: this.opts.wire, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    const mesh = new THREE.Mesh(g, mat);
    mesh.userData = { kind: "surface", faceOf };
    return mesh;
  }

  // Handles, markers and the near and far planes follow the ship's size: k is 1 for a 14 m hull, 10 for a 140 m one.
  fitSizes(span) {
    this.k = Math.max(0.5, span / 1400);
    this.ray.params.Line.threshold = 6 * this.k;
    const near = Math.max(1, span / 2000), far = Math.max(400000, span * 60);
    if (this.persp.near !== near || this.persp.far !== far) { this.persp.near = near; this.persp.far = far; this.persp.updateProjectionMatrix(); this.ortho.near = -far; this.ortho.far = far; this.ortho.updateProjectionMatrix(); }
  }
  // Length, beam and height beside the ship, and the reference ship's box if one is chosen.
  showDims(b, sil) {
    if (!this.dimGroup) { this.dimGroup = new THREE.Group(); this.scene.add(this.dimGroup); }
    this.clear(this.dimGroup);
    for (const l of this.dimLabels || []) l.el.remove();
    this.dimLabels = []; this.compareBounds = null;
    if (!b || !b.tris || !b.tris.length) return;
    const { min, max } = b.bounds;
    const lines = (segs, color, opacity) => {
      const l = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(segs.flat().map(T)), new THREE.LineBasicMaterial({ color, transparent: true, opacity }));
      this.dimGroup.add(l);
    };
    const label = (text, p, cls, seg) => { const el = document.createElement("div"); el.className = "vlabel " + cls; el.textContent = text; this.host.querySelector(".vlabels").appendChild(el); this.dimLabels.push({ el, p: T(p), seg: seg && seg.map(T), text }); };
    if (this.opts.dims) {
      const d = U.dimensions(min, max), color = sil ? 0x333333 : COL.dim;
      lines(d.lines.flatMap((l) => [[l.a, l.b], ...l.ticks]), color, 0.9);
      for (const l of d.lines) label(l.text, G.mul(G.add(l.a, l.b), 0.5), "dim", [l.a, l.b]);
    }
    const c = this.opts.compare && U.compareBox(this.opts.compare, min, max);
    if (c) {
      lines(U.boxEdges(c.min, c.max), COL.compare, 0.9);
      label(c.text, [(c.min[0] + c.max[0]) / 2, (c.min[1] + c.max[1]) / 2, c.max[2]], "dim cmp");
      this.compareBounds = new THREE.Box3().setFromPoints([T(c.min), T(c.max)]);
    }
  }

  // hull: the hull's data; b: Geom.build's result; sel: { kind, id }; heat: Geom.heat's points or null
  // meshOnly (during a gizmo drag): redo the mesh and edges, keep the overlays and the gizmo's object.
  show(hull, b, sel, heat, meshOnly) {
    this.hull = hull; this.b = b; this.sel = sel || {};
    const look = this.opts.look, sil = look === "silhouette";
    this.renderer.setClearColor(sil ? 0xffffff : 0x15171a);
    this.grid.visible = !sil;
    this.clear(this.root);
    if (!meshOnly) { this.clear(this.overlay); this.labels.innerHTML = ""; this.labelList = []; this.dimLabels = []; }
    this.pickables = this.pickables.filter((o) => meshOnly && o.userData.kind !== "surface");
    this.showRef(this.ctx && this.ctx.refTris);
    if (!hull || !b) { this.showDims(null); this.showPlanes(null); this.gizmo.detach(); return; }
    const mesh = this.meshOf(b, heat, look, this.opts.hidden);
    this.root.add(mesh); this.pickables.push(mesh); this.mesh = mesh;
    // --- edges: the face outlines (not the triangles), and socket rims
    if (!sil) {
      const ep = [];
      for (const f of b.faces) { if (this.opts.hidden[f.layer]) continue; for (let i = 0; i < f.pts.length; i++) { const a = f.pts[i], q = f.pts[(i + 1) % f.pts.length]; ep.push(a[0], a[2], a[1], q[0], q[2], q[1]); } }
      for (const h of b.hardpoints) if (h.platform) for (const f of h.platform) for (let i = 0; i < 4; i++) { const a = f.pts[i], q = f.pts[(i + 1) % 4]; ep.push(a[0], a[2], a[1], q[0], q[2], q[1]); }
      const eg = new THREE.BufferGeometry(); eg.setAttribute("position", new THREE.Float32BufferAttribute(ep, 3));
      this.root.add(new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: COL.edge, transparent: true, opacity: look === "clay" ? 0.35 : 0.85 })));
    }
    // --- grid under the hull
    const bb = new THREE.Box3().setFromObject(mesh);
    if (bb.isEmpty()) bb.set(new THREE.Vector3(-500, -200, -200), new THREE.Vector3(500, 200, 200));
    const span = Math.max(400, bb.getSize(new THREE.Vector3()).length());
    this.grid.scale.setScalar(span / 2000);
    if (!meshOnly) this.fitSizes(span);
    const kk = this.k;
    this.grid.position.set(0, bb.min.y - 40 * kk, 0);
    this.bounds = bb;
    this.showDims(b, sil);
    this.showPlanes(hull, sil);
    if (meshOnly) { this.refreshStations(hull); return; }
    if (sil) { this.gizmo.detach(); return; }
    // --- stations: rings of the main hull and every body; handles for the ones being edited
    this.stationGroup = new THREE.Group(); this.overlay.add(this.stationGroup);
    this.refreshStations(hull, true);
    // --- selected part / body outline and gizmo
    const part = this.sel.kind === "part" && hull.parts.find((p) => p.id === this.sel.id);
    const body = this.sel.kind === "body" && hull.bodies.find((p) => p.id === this.sel.id);
    let attached = this.attachedStation;
    if (part || body) {
      const all = new Set(this.sel.ids || [this.sel.id]), pf = b.faces.filter((f) => all.has(f.part) || all.has(f.body)); // everything selected
      for (const twin of [false, true]) { // (their twins fainter)
        const op = [];
        for (const f of pf) if (!!f.mirrored === twin) for (let i = 0; i < f.pts.length; i++) { const a = f.pts[i], q = f.pts[(i + 1) % f.pts.length]; op.push(a[0], a[2], a[1], q[0], q[2], q[1]); }
        if (!op.length) continue;
        const og = new THREE.BufferGeometry(); og.setAttribute("position", new THREE.Float32BufferAttribute(op, 3));
        const ol = new THREE.LineSegments(og, new THREE.LineBasicMaterial({ color: twin ? COL.plane : COL.sel, depthTest: false, transparent: true, opacity: twin ? 0.5 : 1 }));
        ol.renderOrder = 4; this.overlay.add(ol);
      }
      const layer = part ? part.layer : body.layer;
      if (!this.opts.locked[layer]) {
        const at = part ? (part.kind === "strut" ? part.from : part.pos) : body.pos;
        const anchor = new THREE.Object3D(), pv = this.gizmoMode !== "move" && G.pivotOf(hull, G.withMates(hull, this.sel.ids || [this.sel.id]).map((x) => x.id));
        anchor.position.copy(T(pv ? pv.p : G.styleScalePoint(hull, [at.X, at.Y, at.Z])));
        if (pv) anchor.quaternion.set(...G.quatFromMatrix(G.Axes.swap(pv.R)));
        this.overlay.add(anchor);
        this.attach(anchor, { kind: part ? "part" : "body", id: (part || body).id }, { x: true, y: true, z: true });
        attached = true;
      }
    }
    // --- the symmetry plane being edited
    const pl = !attached && this.ctx.planeEdit && G.symmetryOf(hull).planes.find((p) => p.id === this.ctx.plane);
    if (pl) {
      const { n, u, v, c } = this.planeFrame(pl), anchor = new THREE.Object3D();
      anchor.position.copy(T(c)); anchor.quaternion.set(...G.quatFromMatrix(G.Axes.swap(G.matCols(n, u, v))));
      this.overlay.add(anchor);
      const turn = this.gizmoMode === "rotate";
      this.attach(anchor, { kind: "plane", id: pl.id }, { x: !turn, y: turn, z: turn });
      attached = true;
    }
    if (!attached) this.gizmo.detach();
    // --- engine keep-outs
    for (const e of b.engineBoxes || []) {
      const size = [e.max[0] - e.min[0], e.max[1] - e.min[1], e.max[2] - e.min[2]];
      const box = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(size[0], size[2], size[1])), new THREE.LineDashedMaterial({ color: COL.engine, dashSize: 12 * kk, gapSize: 8 * kk }));
      box.computeLineDistances();
      box.position.copy(T([(e.min[0] + e.max[0]) / 2, (e.min[1] + e.max[1]) / 2, (e.min[2] + e.max[2]) / 2]));
      this.overlay.add(box);
    }
    if (this.opts.hardpoints) for (const es of b.engines || []) this.locator(es, COL.engine, 30 * kk, es.Name, false);
    // --- hardpoints and their arcs
    if (this.opts.hardpoints) for (const h of b.hardpoints) {
      const on = (this.sel.kind === "hardpoint" && this.sel.id === h.name) || (this.sel.kind === "arc" && this.sel.id === h.arcId);
      const color = on ? COL.sel : TYPE_COL[h.type] || 0xffffff;
      const r = h.side / 2;
      const sq = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([a, q]) => T(G.add(G.add(h.pos, G.mul(h.axes.X, a * r * 1.06)), G.add(G.mul(h.axes.Y, q * r * 1.06), G.mul(h.axes.Z, 0.6 * kk)))));
      const sl = new THREE.Line(new THREE.BufferGeometry().setFromPoints(sq), new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }));
      sl.renderOrder = 6; this.overlay.add(sl);
      const pick = new THREE.Mesh(new THREE.SphereGeometry(Math.max(8 * kk, r * 0.35), 10, 8), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: on ? 0.9 : 0.55, depthTest: false }));
      pick.position.copy(T(h.turret)); pick.renderOrder = 6; pick.userData = { kind: "hardpoint", id: h.name };
      this.overlay.add(pick); this.pickables.push(pick);
      this.locator(h.socket, color, Math.max(20 * kk, h.side * 0.6), h.name, on);
      if (this.opts.arcs && (on || this.sel.kind !== "arc" && this.sel.kind !== "hardpoint")) this.arcFan(h, color, on);
    }
    if (this.opts.hardpoints) for (const pin of hull.pins || []) {
      const m = new THREE.Mesh(new THREE.OctahedronGeometry(9 * kk), new THREE.MeshBasicMaterial({ color: COL.pin, depthTest: false }));
      m.position.copy(T([pin.Location.X, pin.Location.Y, pin.Location.Z])); m.renderOrder = 7; this.overlay.add(m);
    }
    // --- heat dots
    if (heat && heat.length) {
      const hp = [], hc = [];
      for (const h of heat) { if (h.v < 0) continue; const p = G.add(h.p, G.mul(h.n, 1.5 * kk)); hp.push(p[0], p[2], p[1]); const cc = heatColor(h.v); hc.push(cc.r, cc.g, cc.b); }
      const hg = new THREE.BufferGeometry(); hg.setAttribute("position", new THREE.Float32BufferAttribute(hp, 3)); hg.setAttribute("color", new THREE.Float32BufferAttribute(hc, 3));
      this.overlay.add(new THREE.Points(hg, new THREE.PointsMaterial({ size: 7, sizeAttenuation: false, vertexColors: true })));
    }
  }
  // Station rings (all owners), handles (the owner being edited), and the selected custom station's profile points.
  // full: (re)attach the gizmo to the selected station or point; else (a live drag) just redraw the rings.
  refreshStations(hull, full) {
    if (!this.stationGroup) return;
    if (!full) {
      // a live drag: redraw the ring lines only (the handles stay, one of them is the gizmo's)
      if (this.ringLines) this.clear(this.ringLines);
      if (!this.opts.stations || !this.ringLines) return;
      const target = this.ctx.target || null, sel = this.sel || {}, showAll = this.ctx.stationsOn !== false;
      for (const r of G.stationRings(hull)) {
        const mine = r.owner === target; if (!showAll && !mine) continue;
        const on = (sel.kind === "station" || sel.kind === "stpt") && sel.id === r.id;
        const lg = new THREE.BufferGeometry().setFromPoints(r.ring.concat([r.ring[0]]).map(T));
        this.ringLines.add(new THREE.Line(lg, new THREE.LineBasicMaterial({ color: on ? COL.sel : r.owner ? COL.bodyStation : COL.station, transparent: true, opacity: on ? 1 : mine ? 0.8 : 0.3, depthTest: !on })));
      }
      return;
    }
    this.clear(this.stationGroup);
    this.ringLines = new THREE.Group(); this.stationGroup.add(this.ringLines);
    this.pickables = this.pickables.filter((o) => o.userData.kind !== "station" && o.userData.kind !== "stpt");
    this.attachedStation = false;
    if (!this.opts.stations) return;
    const rings = G.stationRings(hull), target = this.ctx.target || null, sel = this.sel || {};
    const showAll = this.ctx.stationsOn !== false;
    for (const r of rings) {
      const mine = r.owner === target;
      if (!showAll && !mine) continue;
      const on = (sel.kind === "station" || sel.kind === "stpt") && sel.id === r.id;
      const base = r.owner ? COL.bodyStation : COL.station;
      const lg = new THREE.BufferGeometry().setFromPoints(r.ring.concat([r.ring[0]]).map(T));
      const line = new THREE.Line(lg, new THREE.LineBasicMaterial({ color: on ? COL.sel : base, transparent: true, opacity: on ? 1 : mine ? 0.8 : 0.3, depthTest: !on }));
      this.ringLines.add(line);
      if (!mine) continue;
      const hd = new THREE.Mesh(new THREE.SphereGeometry((on ? 9 : 7) * this.k, 12, 8), new THREE.MeshBasicMaterial({ color: on ? COL.sel : base, depthTest: false }));
      hd.renderOrder = 5;
      hd.position.copy(T(G.add(r.top, [0, 0, 30 * this.k])));
      hd.userData = { kind: "station", id: r.id, owner: r.owner };
      this.stationGroup.add(hd); this.pickables.push(hd);
      if (on && sel.kind === "station") { this.attach(hd, { kind: "station", id: r.id, owner: r.owner }, { x: true, y: true, z: false }); this.attachedStation = true; }
      // profile points of a selected custom station: starboard (and port when it has its own)
      if (on && r.station.shape === "custom") {
        const m = r.sides / 2;
        const pts = r.ring.slice(0, m).map((p, i) => ({ p, i, side: 1 }));
        if (r.asymmetric && r.station.ptsPort) r.ring.slice(m).reverse().forEach((p, i) => pts.push({ p, i, side: -1 }));
        for (const q of pts) {
          const pon = sel.kind === "stpt" && sel.i === q.i && sel.side === q.side;
          const ph = new THREE.Mesh(new THREE.BoxGeometry(...Array(3).fill((pon ? 10 : 7) * this.k)), new THREE.MeshBasicMaterial({ color: pon ? COL.sel : COL.pt, depthTest: false }));
          ph.renderOrder = 6; ph.position.copy(T(q.p));
          ph.userData = { kind: "stpt", id: r.id, owner: r.owner, i: q.i, side: q.side };
          this.stationGroup.add(ph); this.pickables.push(ph);
          if (pon) {
            // drag in the station's plane: three's Y (game Z) and Z (game Y) for an upright station
            this.attach(ph, { kind: "stpt", id: r.id, owner: r.owner, i: q.i, side: q.side }, { x: false, y: true, z: true });
            this.attachedStation = true;
          }
        }
      }
    }
  }
  // A symmetry plane's axes (n out of it; n, u, v right-handed as the game's axes are written) and the spot on it nearest
  // the hull's middle.
  planeFrame(pl) {
    const n = G.planeNormal(pl), u = G.norm(G.cross(Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], n)), v = G.cross(n, u), mid = fromT(this.bounds.getCenter(new THREE.Vector3()));
    return { n, u, v, c: G.sub(mid, G.mul(n, G.planeDist(pl, mid))) };
  }
  // The symmetry planes as sheets through the hull: on the Symmetry tab, or with Planes ticked.
  showPlanes(hull, sil) {
    if (!this.planeGroup) { this.planeGroup = new THREE.Group(); this.scene.add(this.planeGroup); }
    this.clear(this.planeGroup);
    if (!hull || sil || !(this.opts.planes || (this.ctx && this.ctx.planes))) return;
    const size = fromT(this.bounds.getSize(new THREE.Vector3())), pad = 30 * this.k;
    for (const pl of G.activePlanes(hull)) {
      const { u, v, c } = this.planeFrame(pl), on = this.ctx.plane === pl.id, reach = (a) => a.reduce((s, x, i) => s + (Math.abs(x) * size[i]) / 2, pad), ru = reach(u), rv = reach(v);
      const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => T(G.add(c, G.add(G.mul(u, a * ru), G.mul(v, b * rv)))));
      const g = new THREE.BufferGeometry().setFromPoints([q[0], q[1], q[2], q[0], q[2], q[3]]);
      const sheet = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: COL.plane, transparent: true, opacity: on ? 0.13 : 0.06, side: THREE.DoubleSide, depthWrite: false })); sheet.renderOrder = 3;
      const rim = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(q), new THREE.LineBasicMaterial({ color: COL.plane, transparent: true, opacity: on ? 0.9 : 0.4 })); rim.renderOrder = 3;
      this.planeGroup.add(sheet, rim);
    }
  }
  // The reference OBJ as a translucent ghost (cached: rebuilt only when its transform changes).
  showRef(rt) {
    const want = rt && rt.visible !== false && this.opts.ref ? rt : null;
    if (want === this.refShown && want && this.refMesh) { this.refMesh.material.opacity = want.opacity; return; }
    this.clear(this.refGroup); this.refMesh = null; this.refShown = want;
    if (!want) return;
    const P = want.P, F = want.F, pos = new Float32Array(F.length * 3);
    for (let i = 0; i < F.length; i += 3) {
      const ids = [F[i], F[i + 2], F[i + 1]]; // reversed: the axis swap is a mirror
      for (let k = 0; k < 3; k++) { const j = ids[k] * 3; pos[(i + k) * 3] = P[j]; pos[(i + k) * 3 + 1] = P[j + 2]; pos[(i + k) * 3 + 2] = P[j + 1]; }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: COL.ref, transparent: true, opacity: want.opacity ?? 0.25, depthWrite: false, side: THREE.DoubleSide, roughness: 0.9, metalness: 0 }));
    m.renderOrder = 2; this.refGroup.add(m); this.refMesh = m;
  }
  attach(obj, target, axes) {
    this.dragTarget = target;
    const mode = target.kind === "part" || target.kind === "body" ? this.gizmoMode : target.kind === "plane" && this.gizmoMode === "rotate" ? "rotate" : "move";
    this.gizmo.setMode({ move: "translate", rotate: "rotate", scale: "scale" }[mode]);
    this.gizmo.setSpace(mode === "move" && target.kind !== "plane" ? "world" : "local"); // (a plane slides along its own facing)
    this.gizmo.attach(obj);
    this.gizmo.showX = axes.x; this.gizmo.showY = axes.y; this.gizmo.showZ = axes.z;
  }
  // Scaling by how far the mouse has gone, not (as three.js has it) by its distance from the middle, which leaps when a
  // handle is taken near the middle and turns inside out past it: 150 px outward along the handle is e times bigger,
  // and for the handles between axes and the middle one, up and right is bigger.
  steadyScale() {
    const z = this.gizmo, o = z.object; if (z.mode !== "scale" || !o || !z.axis || !this.ptr0) return;
    const d = [this.ptr[0] - this.ptr0[0], this.ptr[1] - this.ptr0[1]], i = z.axis.length === 1 ? "XYZ".indexOf(z.axis) : -1;
    let px = d[0] - d[1];
    if (i >= 0) {
      const r = this.renderer.domElement.getBoundingClientRect(), scr = (v) => { const q = v.clone().project(this.camera); return [r.left + ((q.x + 1) / 2) * r.width, r.top + ((1 - q.y) / 2) * r.height]; };
      const step = this.camera.position.distanceTo(o.position) * 0.05, c = scr(o.position), e = scr(o.position.clone().add(new THREE.Vector3().setComponent(i, step).applyQuaternion(o.quaternion)));
      const a = [e[0] - c[0], e[1] - c[1]], l = Math.hypot(...a);
      if (l > 1) { const side = (this.ptr0[0] - c[0]) * a[0] + (this.ptr0[1] - c[1]) * a[1] < 0 ? -1 : 1; px = (side * (d[0] * a[0] + d[1] * a[1])) / l; }
    }
    const f = Math.exp(px / 150);
    o.scale.set(...["X", "Y", "Z"].map((q) => (z.axis.includes(q) ? f : 1)));
  }
  // What the gizmo's object has been put through, in game space: { mode, p: its place, R: its axes (matrix), k: its scale }.
  gizmoPose() {
    const o = this.gizmo.object; if (!o) return null;
    const e = new THREE.Matrix4().makeRotationFromQuaternion(o.quaternion).elements; // column-major
    return { mode: this.gizmo.mode, p: fromT(o.position), R: G.Axes.swap([[e[0], e[4], e[8]], [e[1], e[5], e[9]], [e[2], e[6], e[10]]]), k: fromT(o.scale) };
  }
  // A socket's axes: X red, Y green, Z (out of the hull) blue, from its rotator.
  locator(sock, color, size, name, on) {
    const m = G.Axes.rotatorToMatrix(sock.Rotation);
    const o = [sock.Location.X, sock.Location.Y, sock.Location.Z];
    const ax = [[m[0][0], m[1][0], m[2][0]], [m[0][1], m[1][1], m[2][1]], [m[0][2], m[1][2], m[2][2]]];
    [0xe5605f, 0x2fae74, 0x5aa2ff].forEach((cc, i) => {
      const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([T(o), T(G.add(o, G.mul(ax[i], size * (i === 2 ? 1.2 : 0.7))))]), new THREE.LineBasicMaterial({ color: cc, depthTest: false, transparent: true }));
      l.renderOrder = 6; this.overlay.add(l);
    });
    if (this.opts.labels) {
      const el = document.createElement("div"); el.className = "vlabel" + (on ? " sel" : ""); el.textContent = name;
      this.labels.appendChild(el); this.labelList.push({ el, p: T(o) });
    }
  }
  // The arc as a translucent patch of sphere round the turret pivot.
  arcFan(h, color, on) {
    const a = this.hull.arcs.find((x) => x.id === h.arcId);
    if (!a) return;
    const yaw0 = h.aim.yaw, H = Math.min(360, a.h), V = Math.min(180, a.v);
    const R = Math.max(80 * this.k, h.side * 3);
    const nh = Math.max(2, Math.ceil(H / 10) + 1), nv = Math.max(2, Math.ceil(V / 10) + 1);
    const pts = [], idx = [];
    for (let i = 0; i < nh; i++) for (let j = 0; j < nv; j++) {
      const yaw = yaw0 - H / 2 + (H * i) / (nh - 1), pitch = Math.max(-90, Math.min(90, h.aim.pitch - V / 2 + (V * j) / (nv - 1)));
      const d = G.dirFromYawPitch(yaw, pitch), p = G.add(h.turret, G.mul(d, R));
      pts.push(p[0], p[2], p[1]);
    }
    for (let i = 0; i + 1 < nh; i++) for (let j = 0; j + 1 < nv; j++) { const k = i * nv + j; idx.push(k, k + nv, k + 1, k + 1, k + nv, k + nv + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3)); g.setIndex(idx);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: on ? 0.16 : 0.07, side: THREE.DoubleSide, depthWrite: false }));
    this.overlay.add(m);
    const corner = (i, j) => new THREE.Vector3(pts[(i * nv + j) * 3], pts[(i * nv + j) * 3 + 1], pts[(i * nv + j) * 3 + 2]);
    const rim = [];
    for (let i = 0; i < nh; i++) rim.push(corner(i, 0)); for (let j = 0; j < nv; j++) rim.push(corner(nh - 1, j));
    for (let i = nh - 1; i >= 0; i--) rim.push(corner(i, nv - 1)); for (let j = nv - 1; j >= 0; j--) rim.push(corner(0, j));
    const o = T(h.turret);
    const lm = new THREE.LineBasicMaterial({ color, transparent: true, opacity: on ? 0.7 : 0.3 });
    this.overlay.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(rim), lm));
    if (H < 360) this.overlay.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([o, corner(0, 0), o, corner(nh - 1, 0), o, corner(0, nv - 1), o, corner(nh - 1, nv - 1)]), lm));
  }
  placeLabels() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    // dimensions: centred on their line; one seen end on (the height, from above) goes
    for (const l of this.dimLabels || []) {
      const px = (q) => { const v = q.clone().project(this.camera); return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h, v.z]; };
      const at = px(l.p), ends = l.seg && l.seg.map(px);
      l.at = at[2] < 1 && (!ends || Math.hypot(ends[0][0] - ends[1][0], ends[0][1] - ends[1][1]) > 14) ? at : null;
      l.el.style.display = l.at ? "" : "none";
      if (l.at) l.el.style.transform = `translate(${at[0]}px, ${at[1]}px) translate(-50%, -50%)`;
    }
    if (!this.labelList || !this.labelList.length) return;
    for (const l of this.labelList) {
      const v = l.p.clone().project(this.camera);
      const vis = v.z < 1 && Math.abs(v.x) < 1.2 && Math.abs(v.y) < 1.2;
      l.el.style.display = vis ? "" : "none";
      if (vis) l.el.style.transform = `translate(${((v.x + 1) / 2) * w + 8}px, ${((1 - v.y) / 2) * h - 8}px)`;
    }
  }
  click(e) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const p = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.ray.setFromCamera(p, this.camera);
    const more = e.ctrlKey || e.metaKey || e.shiftKey; // adding to the selection: parts and bodies only
    const handles = more ? [] : this.pickables.filter((o) => o.userData.kind !== "surface");
    const hh = this.ray.intersectObjects(handles, false)[0];
    if (hh && !this.placing) { this.cb.onPick && this.cb.onPick(hh.object.userData); return; }
    const hits = this.mesh ? this.ray.intersectObject(this.mesh, false) : [];
    // skip faces on locked layers (they can't be picked)
    const hit = hits.find((x) => { const f = this.b.faces[this.mesh.userData.faceOf[x.faceIndex]]; return this.placing || !f || !(this.cb.isLocked && this.cb.isLocked(f.layer)); });
    if (!hit) { this.cb.onPick && this.cb.onPick({ kind: "none", more }); return; }
    const face = this.mesh.userData.faceOf[hit.faceIndex];
    const f = this.b.faces[face];
    this.cb.onPick && this.cb.onPick({ kind: "surface", point: fromT(hit.point), face, part: f ? f.part : null, body: f ? f.body : null, alt: e.altKey, more });
  }
  setPlacing(on) { this.placing = on; this.renderer.domElement.style.cursor = on ? "crosshair" : ""; }
  // Camera presets: persp, top, side, front, aft, under; frame the hull.
  view(kind) {
    const bb = this.bounds ? (this.compareBounds ? this.bounds.clone().union(this.compareBounds) : this.bounds) : new THREE.Box3(new THREE.Vector3(-500, -200, -200), new THREE.Vector3(500, 200, 200));
    const c = bb.getCenter(new THREE.Vector3()), r = Math.max(200, bb.getSize(new THREE.Vector3()).length() * 0.5);
    const d = r / Math.tan((this.persp.fov * Math.PI) / 360) * 1.15 / Math.min(1, this.persp.aspect); // (a narrow view stands further back)
    const dirs = { persp: [0.75, 0.5, 0.85], top: [0, 1, 0.0001], side: [0.0001, 0, 1], front: [1, 0.0001, 0], aft: [-1, 0.15, 0.0001], under: [0, -1, 0.0001] };
    const v = new THREE.Vector3(...(dirs[kind] || dirs.persp)).normalize().multiplyScalar(d);
    this.camera.position.copy(c).add(v);
    this.controls.target.copy(c);
    this.camera.up.set(0, 1, 0);
    if (this.opts.ortho) { this.orthoHalf = r * 1.15 / Math.min(1, this.persp.aspect); this.fitOrtho(); this.ortho.zoom = 1; this.ortho.updateProjectionMatrix(); }
    this.controls.update();
  }
  set(opt, v) { this.opts[opt] = v; }
  // The view as a PNG, with the dimensions' numbers (they're page elements, not in the canvas) drawn on.
  snapshot() {
    const src = this.renderer.domElement, labels = (this.dimLabels || []).filter((l) => l.at);
    if (!labels.length) return src.toDataURL("image/png");
    const c = document.createElement("canvas"); c.width = src.width; c.height = src.height;
    const g = c.getContext("2d"), k = src.width / Math.max(1, this.host.clientWidth);
    g.drawImage(src, 0, 0); g.font = `600 ${12 * k}px "Segoe UI", sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
    for (const l of labels) {
      const [x, y] = [l.at[0] * k, l.at[1] * k], w = g.measureText(l.text).width + 12 * k;
      g.fillStyle = "#0d1520e0"; g.fillRect(x - w / 2, y - 9 * k, w, 18 * k);
      g.fillStyle = "#ffffff"; g.fillText(l.text, x, y);
    }
    return c.toDataURL("image/png");
  }
  // A small picture of a hull (variations): its own scene and an offscreen renderer, three-quarter view.
  // piece: a library piece: always shaded, with its edges drawn, whatever the view's own look and layers.
  thumbnail(hull, b, w = 220, h = 150, piece = false) {
    if (!this.thumbR) { this.thumbR = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); }
    const R = this.thumbR; R.setSize(w, h); R.setClearColor(!piece && this.opts.look === "silhouette" ? 0xffffff : piece ? 0x39414b : 0x1b1e22);
    const sc = new THREE.Scene();
    sc.add(new THREE.HemisphereLight(0xdfe8ff, 0x30281f, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(1, 2, 1.4); sc.add(sun);
    const m = this.meshOf(b, null, piece ? "shaded" : this.opts.look, piece ? null : this.opts.hidden);
    sc.add(m);
    let lines = null;
    if (piece) {
      m.material.wireframe = false;
      const ep = []; for (const f of b.faces) for (let i = 0; i < f.pts.length; i++) { const a = f.pts[i], q = f.pts[(i + 1) % f.pts.length]; ep.push(a[0], a[2], a[1], q[0], q[2], q[1]); }
      const eg = new THREE.BufferGeometry(); eg.setAttribute("position", new THREE.Float32BufferAttribute(ep, 3));
      lines = new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: COL.edge })); sc.add(lines);
    }
    const bb = new THREE.Box3().setFromObject(m), c = bb.getCenter(new THREE.Vector3()), r = Math.max(piece ? 1 : 100, bb.getSize(new THREE.Vector3()).length() * 0.5);
    const cam = new THREE.PerspectiveCamera(32, w / h, Math.max(piece ? 0.01 : 1, r / 500), Math.max(piece ? 100 : 400000, r * 20));
    cam.position.copy(c).add(new THREE.Vector3(0.75, 0.5, 0.85).normalize().multiplyScalar(r / Math.tan((32 * Math.PI) / 360) * 1.05));
    cam.lookAt(c);
    if (piece) for (let k = 0; k < 3; k++) { // fill the picture: a long thin piece is far smaller than the ball around it
      cam.updateMatrixWorld(true);
      const at = m.geometry.attributes.position, v = new THREE.Vector3(), lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
      for (let i = 0; i < at.count; i++) { v.fromBufferAttribute(at, i).project(cam); lo[0] = Math.min(lo[0], v.x); hi[0] = Math.max(hi[0], v.x); lo[1] = Math.min(lo[1], v.y); hi[1] = Math.max(hi[1], v.y); }
      const d = cam.position.distanceTo(c), half = Math.tan((16 * Math.PI) / 180) * d, move = new THREE.Vector3((((lo[0] + hi[0]) / 2) * half * w) / h, ((lo[1] + hi[1]) / 2) * half, 0).applyQuaternion(cam.quaternion);
      const f = Math.max(0.15, (Math.max(hi[0] - lo[0], hi[1] - lo[1]) / 2) * 1.12);
      const back = cam.position.clone().sub(c).multiplyScalar(f); c.add(move); cam.position.copy(c).add(back);
    }
    R.render(sc, cam);
    const url = R.domElement.toDataURL("image/png");
    m.geometry.dispose(); m.material.dispose(); if (lines) { lines.geometry.dispose(); lines.material.dispose(); }
    return url;
  }
}

window.HBViewer = Viewer;
window.dispatchEvent(new Event("viewer-ready"));
