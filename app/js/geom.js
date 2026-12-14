// Hull Blockout core (no DOM, runs in the page and in node tests): the project model, the lofted hull and its parts,
// the hardpoint placement solver, socket cutting, and the glTF (GLB) export.
//
// Game space is Unreal's, like the Ship Designer: X forward, Y right (starboard), Z up, cm, rotators in degrees.
// Faces are polygons of [x, y, z] points whose Newell normal (the usual right-hand formula on the coordinates)
// points out of the solid. three.js and glTF are right-handed, Y up: game (X, Y, Z) -> three (X, Z, Y), which is a
// mirror, so every triangle's winding is reversed on the way out (toThreeTris, GLB).
(function (root) {
  "use strict";
  const FORMAT = "de-hull-blockout";
  const VERSION = 2;
  const SIZES = ["Small_Weapon", "Medium_Weapon", "Large_Weapon", "Huge_Weapon"];
  const SIZE_SHORT = { Small_Weapon: "S", Medium_Weapon: "M", Large_Weapon: "L", Huge_Weapon: "H" };
  const TYPES = ["Ballistic_Hardpoint", "Missile_Hardpoint", "Energy_Hardpoint", "Hybrid_Hardpoint", "Composite_Hardpoint"];
  // Arc directions: centre yaw (about Z, 0 forward, +90 starboard) and pitch (elevation). A dorsal turret's arc is
  // "yaw 0, pitch 45, 270 x 90": it sweeps 270 degrees round and 0-90 degrees up, blind astern.
  const DIRECTIONS = {
    Forward: [0, 0], Aft: [180, 0], Port: [-90, 0], Starboard: [90, 0], Dorsal: [0, 45], Ventral: [0, -45],
  };

  // ---------------------------------------------------------------- vectors
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = (a) => Math.hypot(a[0], a[1], a[2]);
  const norm = (a) => { const l = len(a); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
  const mirrorY = (a) => [a[0], -a[1], a[2]];
  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const num = (v, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const tidy = (v, dp = 3) => { const r = Math.round(v * 10 ** dp) / 10 ** dp; return Object.is(r, -0) ? 0 : r; };
  const dirFromYawPitch = (yaw, pitch) => { const y = yaw * D2R, p = pitch * D2R; return [Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), Math.sin(p)]; };

  // Newell normal (unnormalized: its length is twice the polygon's area).
  function newell(pts) {
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      x += (a[1] - b[1]) * (a[2] + b[2]); y += (a[2] - b[2]) * (a[0] + b[0]); z += (a[0] - b[0]) * (a[1] + b[1]);
    }
    return [x, y, z];
  }
  const centroid = (pts) => mul(pts.reduce((s, p) => add(s, p), [0, 0, 0]), 1 / pts.length);
  // Drop consecutive points closer than eps (and a closing duplicate).
  function dedupe(pts, eps = 1e-4) {
    const out = [];
    for (const p of pts) if (!out.length || len(sub(p, out[out.length - 1])) > eps) out.push(p);
    while (out.length > 1 && len(sub(out[0], out[out.length - 1])) <= eps) out.pop();
    return out;
  }

  // ---------------------------------------------------------------- rotators (Unreal's, as the Ship Designer)
  const Axes = {
    toThree: (v) => [v[0], v[2], v[1]],
    // Unreal's FRotationMatrix: columns are the rotated X (forward), Y (right) and Z (up) axes, row-major 3x3.
    rotatorToMatrix(r) {
      const P = num(r.Pitch) * D2R, Y = num(r.Yaw) * D2R, R = num(r.Roll) * D2R;
      const sp = Math.sin(P), cp = Math.cos(P), sy = Math.sin(Y), cy = Math.cos(Y), sr = Math.sin(R), cr = Math.cos(R);
      const X = [cp * cy, cp * sy, sp];
      const Yax = [sr * sp * cy - cr * sy, sr * sp * sy + cr * cy, -sr * cp];
      const Z = [-(cr * sp * cy + sr * sy), cy * sr - cr * sp * sy, cr * cp];
      return [[X[0], Yax[0], Z[0]], [X[1], Yax[1], Z[1]], [X[2], Yax[2], Z[2]]];
    },
    // Unreal's FMatrix::Rotator, from the X, Y and Z axes.
    axesToRotator(X, Yax, Z) {
      const pitch = Math.atan2(X[2], Math.hypot(X[0], X[1])) * R2D, yaw = Math.atan2(X[1], X[0]) * R2D;
      const sy = Axes.rotatorToMatrix({ Pitch: pitch, Yaw: yaw, Roll: 0 });
      const SY = [sy[0][1], sy[1][1], sy[2][1]];
      const roll = Math.atan2(dot(Z, SY), dot(Yax, SY)) * R2D;
      return { Pitch: pitch, Yaw: yaw, Roll: roll };
    },
    // A rotation (rows/cols in game axes) in three space: swap rows and columns 1 and 2.
    swap(m) { const p = [0, 2, 1]; return p.map((i) => p.map((j) => m[i][j])); },
  };
  // Quaternion [x, y, z, w] of a proper rotation matrix (row-major 3x3).
  function quatFromMatrix(m) {
    const t = m[0][0] + m[1][1] + m[2][2];
    let x, y, z, w;
    if (t > 0) { const s = 0.5 / Math.sqrt(t + 1); w = 0.25 / s; x = (m[2][1] - m[1][2]) * s; y = (m[0][2] - m[2][0]) * s; z = (m[1][0] - m[0][1]) * s; }
    else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) { const s = 2 * Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2]); w = (m[2][1] - m[1][2]) / s; x = 0.25 * s; y = (m[0][1] + m[1][0]) / s; z = (m[0][2] + m[2][0]) / s; }
    else if (m[1][1] > m[2][2]) { const s = 2 * Math.sqrt(1 + m[1][1] - m[0][0] - m[2][2]); w = (m[0][2] - m[2][0]) / s; x = (m[0][1] + m[1][0]) / s; y = 0.25 * s; z = (m[1][2] + m[2][1]) / s; }
    else { const s = 2 * Math.sqrt(1 + m[2][2] - m[0][0] - m[1][1]); w = (m[1][0] - m[0][1]) / s; x = (m[0][2] + m[2][0]) / s; y = (m[1][2] + m[2][1]) / s; z = 0.25 * s; }
    const l = Math.hypot(x, y, z, w);
    return [x / l, y / l, z / l, w / l];
  }
  const matApply = (m, v) => [m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2], m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2], m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]];

  // ---------------------------------------------------------------- 2D triangulation (ear clipping, with holes)
  const area2 = (pts) => { let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
  const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  function inTri(p, a, b, c) {
    const d1 = orient(a, b, p), d2 = orient(b, c, p), d3 = orient(c, a, p);
    return d1 >= -1e-9 && d2 >= -1e-9 && d3 >= -1e-9;
  }
  function pointInPoly(p, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  // Do segments ab and cd cross (touching at shared endpoints doesn't count)?
  function segCross(a, b, c, d) {
    const same = (p, q) => Math.abs(p[0] - q[0]) < 1e-9 && Math.abs(p[1] - q[1]) < 1e-9;
    if (same(a, c) || same(a, d) || same(b, c) || same(b, d)) return false;
    const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
    return ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0));
  }
  // outer: [[x, y]...], holes: [[[x, y]...]...]. Returns index triples into outer.concat(...holes), counter-clockwise.
  function triangulate(outer, holes = []) {
    const P = outer.slice();
    let ring = outer.map((_, i) => i);
    if (area2(outer) < 0) ring.reverse();
    const hs = holes.map((h) => {
      const base = P.length; h.forEach((p) => P.push(p));
      const idx = h.map((_, i) => base + i);
      if (area2(h) > 0) idx.reverse(); // holes clockwise
      return idx;
    });
    // Bridge each hole into the ring, rightmost hole first: from its rightmost point to the nearest ring point
    // that sees it (the bridge crosses no edge of the ring or of any hole).
    hs.sort((a, b) => Math.max(...b.map((i) => P[i][0])) - Math.max(...a.map((i) => P[i][0])));
    const pending = hs.slice();
    while (pending.length) {
      const h = pending.shift();
      let mi = 0; h.forEach((i, k) => { if (P[i][0] > P[h[mi]][0]) mi = k; });
      const M = P[h[mi]];
      const edges = [];
      for (let k = 0; k < ring.length; k++) edges.push([P[ring[k]], P[ring[(k + 1) % ring.length]]]);
      for (const o of [h, ...pending]) for (let k = 0; k < o.length; k++) edges.push([P[o[k]], P[o[(k + 1) % o.length]]]);
      const order = ring.map((v, k) => k).sort((a, b) => Math.hypot(P[ring[a]][0] - M[0], P[ring[a]][1] - M[1]) - Math.hypot(P[ring[b]][0] - M[0], P[ring[b]][1] - M[1]));
      let bk = order[0];
      for (const k of order) {
        const V = P[ring[k]];
        if (!edges.some(([a, b]) => segCross(M, V, a, b))) { bk = k; break; }
      }
      const hole = h.slice(mi).concat(h.slice(0, mi));
      ring = ring.slice(0, bk + 1).concat(hole, [hole[0], ring[bk]], ring.slice(bk + 1));
    }
    // Ear clipping.
    const tris = [];
    const V = ring.slice();
    let guard = 0;
    while (V.length > 3 && guard++ < 10000) {
      let clipped = false;
      for (let k = 0; k < V.length; k++) {
        const ia = V[(k + V.length - 1) % V.length], ib = V[k], ic = V[(k + 1) % V.length];
        const a = P[ia], b = P[ib], c = P[ic];
        const o = orient(a, b, c);
        if (Math.abs(o) <= 1e-12) { V.splice(k, 1); clipped = true; break; } // zero-area corner
        if (o < 0) continue; // reflex
        let ear = true;
        for (const j of V) {
          if (j === ia || j === ib || j === ic) continue;
          const p = P[j];
          if ((p[0] === a[0] && p[1] === a[1]) || (p[0] === b[0] && p[1] === b[1]) || (p[0] === c[0] && p[1] === c[1])) continue;
          if (inTri(p, a, b, c)) { ear = false; break; }
        }
        if (ear) { tris.push([ia, ib, ic]); V.splice(k, 1); clipped = true; break; }
      }
      if (!clipped) { // degenerate input: fan the rest
        for (let k = 1; k + 1 < V.length; k++) tris.push([V[0], V[k], V[k + 1]]);
        return tris;
      }
    }
    if (V.length === 3 && orient(P[V[0]], P[V[1]], P[V[2]]) > 1e-12) tris.push([V[0], V[1], V[2]]);
    return tris;
  }

  // ---------------------------------------------------------------- planes
  // A face's frame: n out of it, u along the ship (game X projected; Z for faces that look fore or aft), v = n x u.
  function frameOf(n, pref) {
    let u = sub(pref || [1, 0, 0], mul(n, dot(pref || [1, 0, 0], n)));
    if (len(u) < 0.2) u = sub([0, 0, 1], mul(n, n[2]));
    if (len(u) < 0.2) u = sub([0, 1, 0], mul(n, n[1]));
    u = norm(u);
    return { n, u, v: cross(n, u) };
  }
  const to2 = (f, o, p) => { const d = sub(p, o); return [dot(d, f.u), dot(d, f.v)]; };
  const from2 = (f, o, q) => add(o, add(mul(f.u, q[0]), mul(f.v, q[1])));

  // ---------------------------------------------------------------- project model
  // Version 2 (Hull Blockout 0.2): stations loft in list order (bow first) and may pitch; extra lofted bodies; more part
  // kinds and arrays; asymmetric hulls; several engines; character knobs (style); snapshots; a reference underlay.
  function newId(prefix) { return prefix + Math.random().toString(36).slice(2, 9); }
  const CLASSES = ["Frigate", "Destroyer", "Cruiser", "Battlecruiser", "Battleship", "Industrial", "Carrier", "Dreadnought", "Titan", "Other"];
  // Triangle targets per class: the detailed EVE low-detail references' medians, rounded (see the feature spec).
  const TRI_BUDGET = { Frigate: 1000, Destroyer: 2000, Cruiser: 2500, Battlecruiser: 3600, Battleship: 4000, Industrial: 2000, Carrier: 12000, Dreadnought: 6000, Titan: 15000, Other: 3000 };
  const LAYERS = ["Structure", "Detail", "Greebles"];
  const PART_KINDS = ["box", "block", "fin", "sponson", "wedge", "cylinder", "curvedFin", "strut", "ring", "plate"];
  // The character knobs: neutral values. Scales multiply; the rest add (each roughly -1..1).
  const STYLE_NEUTRAL = { length: 1, beam: 1, height: 1, bowSharp: 0, sternBlunt: 0, hook: 0, sag: 0, fullness: 0, pinchTop: 0, pinchBottom: 0 };
  const STYLE_RANGE = { length: [0.5, 2], beam: [0.4, 2.5], height: [0.4, 2.5], bowSharp: [-1, 1], sternBlunt: [-1, 1], hook: [-1, 1], sag: [-1, 1], fullness: [-1, 1], pinchTop: [-0.9, 0.9], pinchBottom: [-0.9, 0.9] };
  function defaultSettings() {
    return {
      gridUnit: 40,                 // cm; a socket's side is units x gridUnit
      sizeUnits: { Small_Weapon: 1, Medium_Weapon: 2, Large_Weapon: 4, Huge_Weapon: 8 },
      socketDepth: 0.5,             // x side
      rim: 0.2,                     // x side: flat margin round a socket, and a platform's lip
      spacing: 20,                  // cm between socket rims
      maxTilt: 70,                  // degrees a socket may face away from its arc's centre
      flatness: 0.04,               // x side: how far a face may bend and still take a flush socket
      sampleStep: 40,               // cm between candidate points
      rayStep: 15,                  // degrees between coverage rays
      minCoverage: 0.25,            // a hardpoint that sees less than this isn't placed
      platformPenalty: 0.08,        // coverage given up to avoid a raised platform
      turretHeight: 0.35,           // x side: the turret's pivot above the socket (where rays start)
      turretRadius: 0.6,            // x side: the rough turret volume other hardpoints' rays hit
      blockByHardpoints: true,
      autoSolve: true,
      triBudget: Object.assign({}, TRI_BUDGET),
    };
  }
  function newStation(x, w, h, z = 0, shape = "poly") { return { id: newId("st"), x, z, y: 0, w, h, top: 1, bottom: 1, pitch: 0, shape, pts: null }; }
  function newEngine(o = {}) { return Object.assign({ id: newId("en"), name: "Main", enabled: true, body: null, Y: 0, Z: 0, length: 150, width: 240, height: 180, mirror: false }, o); }
  function newHull(name) {
    return {
      id: newId("hull"), name: name || "Hull", sides: 8, notes: "", class: "Frigate", symmetric: true, followSpine: false,
      stations: [
        newStation(720, 120, 90, -10), newStation(500, 200, 150, 0), newStation(100, 300, 220, 10),
        newStation(-300, 320, 240, 10), newStation(-600, 280, 220, 0),
      ],
      style: Object.assign({}, STYLE_NEUTRAL),
      bodies: [],
      parts: [],
      arcs: [],
      pins: [],
      engines: [newEngine()],
      snapshots: [],
      ref: null,
      meshes: [],                   // models imported from GLB / glTF (mesh parts and base use them)
      base: null,                   // { mesh, pos, rot, size }: the main hull is that model, not the stations
    };
  }
  function newPart(kind, at) {
    const P = { id: newId("pt"), name: kind[0].toUpperCase() + kind.slice(1), kind, pos: at || { X: 0, Y: 0, Z: 0 }, size: { X: 200, Y: 120, Z: 80 }, taperX: 1, taperY: 1, sweep: 0, rot: { Pitch: 0, Yaw: 0, Roll: 0 }, mirror: false, layer: "Detail", group: "" };
    if (kind === "block") Object.assign(P, { name: "Superstructure", size: { X: 220, Y: 140, Z: 90 }, taperX: 0.75, taperY: 0.8, layer: "Structure" });
    if (kind === "fin") Object.assign(P, { name: "Fin", size: { X: 220, Y: 16, Z: 160 }, taperX: 0.4, taperY: 1, sweep: -60 });
    if (kind === "sponson") Object.assign(P, { name: "Sponson", size: { X: 200, Y: 90, Z: 70 }, taperX: 0.85, taperY: 0.9, mirror: true, layer: "Structure" });
    if (kind === "wedge") Object.assign(P, { name: "Wedge", size: { X: 240, Y: 140, Z: 70 }, taperX: 1, taperY: 0 });
    if (kind === "cylinder") Object.assign(P, { name: "Cylinder", size: { X: 200, Y: 60, Z: 60 }, radius2: 1, segments: 8 });
    if (kind === "curvedFin") Object.assign(P, { name: "Curved fin", size: { X: 260, Y: 14, Z: 200 }, taperX: 0.35, sweep: -80, bend: 50, segments: 6 });
    if (kind === "strut") Object.assign(P, { name: "Strut", from: { X: 0, Y: 0, Z: 0 }, to: { X: 0, Y: 200, Z: 0 }, size: { X: 24, Y: 24, Z: 24 }, segments: 4 });
    if (kind === "ring") Object.assign(P, { name: "Ring", size: { X: 40, Y: 300, Z: 30 }, arc: 360, segments: 16 });
    if (kind === "plate") Object.assign(P, { name: "Plate", size: { X: 160, Y: 100, Z: 8 }, taperX: 0.92, taperY: 0.92 });
    if (kind === "strut" && at) { P.from = { X: at.X, Y: at.Y, Z: at.Z }; P.to = { X: at.X, Y: at.Y + 200, Z: at.Z }; }
    return P;
  }
  // A lofted body beside the main hull: its own stations, placed, rotated and optionally mirrored like a part.
  function newBody(kind = "pod", at) {
    const B = { id: newId("bd"), name: "Pod", kind, sides: 8, symmetric: true, followSpine: false, pos: at || { X: 0, Y: 220, Z: 0 }, rot: { Pitch: 0, Yaw: 0, Roll: 0 }, mirror: true, layer: "Structure", stations: [] };
    if (kind === "pod") B.stations = [newStation(160, 0, 0), newStation(110, 70, 60), newStation(-120, 80, 70), newStation(-180, 50, 50)];
    if (kind === "boom") Object.assign(B, { name: "Boom", sides: 6, stations: [newStation(300, 0, 0), newStation(240, 40, 40), newStation(-300, 40, 40), newStation(-340, 60, 60)] });
    if (kind === "prong") Object.assign(B, { name: "Prong", sides: 6, pos: at || { X: 650, Y: 70, Z: 0 }, stations: [newStation(260, 0, 0), newStation(120, 50, 70), newStation(-80, 90, 110)] });
    if (kind === "nacelle") Object.assign(B, { name: "Nacelle", sides: 10, stations: [newStation(200, 40, 40), newStation(150, 90, 90), newStation(-150, 90, 90), newStation(-200, 70, 70)] });
    return B;
  }
  function newArc(name, dir = "Dorsal", o = {}) {
    const [yaw, pitch] = DIRECTIONS[dir] || [0, 0];
    return Object.assign({ id: newId("arc"), name: name || dir, dir, yaw, pitch, h: 270, v: 90, size: "Medium_Weapon", type: "Ballistic_Hardpoint", count: 1, priority: 0, mirror: true, enabled: true }, o);
  }
  function newProject() {
    const h = newHull("Frigate");
    h.arcs.push(newArc("Spinal", "Forward", { h: 15, v: 15, size: "Medium_Weapon", type: "Energy_Hardpoint", count: 1, priority: 2 }));
    h.arcs.push(newArc("DorsalTurret", "Dorsal", { count: 2 }));
    h.arcs.push(newArc("BroadsidePort", "Port", { h: 150, v: 70, size: "Small_Weapon", count: 2 }));
    return { format: FORMAT, version: VERSION, settings: defaultSettings(), hulls: [h] };
  }
  // Fill in what a hull may lack, and move a version 1 hull to version 2 (stations into bow-first order, one engine
  // into the engines list).
  function upgradeHull(h, fromVersion) {
    h.parts = h.parts || []; h.arcs = h.arcs || []; h.pins = h.pins || []; h.bodies = h.bodies || []; h.snapshots = h.snapshots || [];
    h.stations = h.stations || [];
    if (fromVersion < 2) h.stations.sort((a, b) => num(b.x) - num(a.x));
    for (const s of h.stations) { if (s.pitch === undefined) s.pitch = 0; if (s.y === undefined) s.y = 0; }
    if (h.symmetric === undefined) h.symmetric = true;
    if (h.followSpine === undefined) h.followSpine = false;
    if (!h.class) h.class = "Frigate";
    h.style = Object.assign({}, STYLE_NEUTRAL, h.style || {});
    if (!Array.isArray(h.engines)) {
      const e = h.engine || {};
      h.engines = [newEngine({ enabled: e.enabled !== false, length: num(e.length, 150), width: num(e.width, 240), height: num(e.height, 180), Z: num(e.z, 0) })];
    }
    delete h.engine;
    for (const p of h.parts) { if (!p.layer) p.layer = p.kind === "block" || p.kind === "sponson" ? "Structure" : "Detail"; if (p.group === undefined) p.group = ""; }
    for (const b of h.bodies) { b.stations = b.stations || []; if (!b.layer) b.layer = "Structure"; if (b.symmetric === undefined) b.symmetric = true; for (const s of b.stations) { if (s.pitch === undefined) s.pitch = 0; if (s.y === undefined) s.y = 0; } }
    if (h.ref === undefined) h.ref = null;
    h.meshes = Array.isArray(h.meshes) ? h.meshes.filter((m) => m && m.id && Array.isArray(m.V) && Array.isArray(m.faces)) : [];
    if (h.base === undefined) h.base = null;
    return h;
  }
  function load(text) {
    const d = JSON.parse(text);
    if (!d || d.format !== FORMAT) throw new Error("Not a Hull Blockout project.");
    const from = num(d.version, 1);
    if (from > VERSION) throw new Error(`This project was saved by a newer Hull Blockout (format ${from}).`);
    d.settings = Object.assign(defaultSettings(), d.settings || {});
    d.settings.sizeUnits = Object.assign(defaultSettings().sizeUnits, d.settings.sizeUnits || {});
    d.settings.triBudget = Object.assign({}, TRI_BUDGET, d.settings.triBudget || {});
    for (const h of d.hulls || []) upgradeHull(h, from);
    d.version = VERSION;
    return d;
  }
  const save = (P) => JSON.stringify(P, null, 2);
  function duplicateHull(P, h) {
    const c = clone(h); c.id = newId("hull"); c.name = uniqueName(P, h.name + "_Variant");
    for (const s of c.stations) s.id = newId("st");
    const arcIds = {};
    for (const a of c.arcs) { const o = a.id; a.id = newId("arc"); arcIds[o] = a.id; }
    for (const p of c.parts) p.id = newId("pt");
    for (const b of c.bodies || []) { b.id = newId("bd"); for (const s of b.stations) s.id = newId("st"); }
    for (const e of c.engines || []) e.id = newId("en");
    for (const p of c.pins) p.arcId = arcIds[p.arcId] || p.arcId;
    c.snapshots = [];
    return c;
  }
  function uniqueName(P, base) { const taken = new Set(P.hulls.map((h) => h.name)); let n = base, i = 2; while (taken.has(n)) n = base + i++; return n; }
  const sideOf = (S, size) => num(S.sizeUnits[size], 1) * num(S.gridUnit, 40);
  const safeName = (s) => String(s || "").replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "") || "Hardpoint";
  const typeShort = (t) => String(t || "").replace(/_Hardpoint$/, "");

  // ---------------------------------------------------------------- matrices
  const matMul = (A, B) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => A[i][0] * B[0][j] + A[i][1] * B[1][j] + A[i][2] * B[2][j]));
  const matT = (A) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => A[j][i]));
  const matCols = (X, Y, Z) => [[X[0], Y[0], Z[0]], [X[1], Y[1], Z[1]], [X[2], Y[2], Z[2]]];
  const colOf = (m, j) => [m[0][j], m[1][j], m[2][j]];
  const rotatorOf = (m) => { const r = Axes.axesToRotator(colOf(m, 0), colOf(m, 1), colOf(m, 2)); return { Pitch: tidy(r.Pitch, 2), Yaw: tidy(r.Yaw, 2), Roll: tidy(r.Roll, 2) }; };

  // ---------------------------------------------------------------- the hull: stations lofted along the spine
  // A station's half profile: K/2 points on the starboard side (y > 0), top to bottom, in [-1, 1] x [-1, 1]. The
  // port side mirrors it (or, on an asymmetric hull, may be its own: ptsPort), so the top and bottom are flat edges,
  // which take centreline sockets. fullness (-1..1) leans a poly or box profile toward a diamond (-) or a box (+).
  function boxHalf(m) {
    const c = 0.3;
    if (m === 2) return [[1, 1], [1, -1]];
    if (m === 3) return [[1 - c, 1], [1, 0], [1 - c, -1]];
    const out = [[1 - c, 1]];
    for (let j = 0; j < m - 2; j++) out.push([1, (1 - c) - (2 * (1 - c) * j) / (m - 3)]);
    out.push([1 - c, -1]);
    return out;
  }
  function polyHalf(K) {
    const m = K / 2, raw = [];
    for (let j = 0; j < m; j++) { const t = Math.PI / 2 - Math.PI / K - (j * 2 * Math.PI) / K; raw.push([Math.cos(t), Math.sin(t)]); }
    const my = Math.max(...raw.map((p) => Math.abs(p[0]))), mz = Math.max(...raw.map((p) => Math.abs(p[1])));
    return raw.map((p) => [p[0] / my, p[1] / mz]);
  }
  function halfProfile(st, K, fullness = 0) {
    const m = K / 2;
    if (st.shape === "custom" && Array.isArray(st.pts) && st.pts.length === m) return st.pts.map((p) => [clamp(num(p[0]), 0, 1), clamp(num(p[1]), -1, 1)]);
    let base = st.shape === "box" ? boxHalf(m) : polyHalf(K);
    const u = clamp(num(fullness), -1, 1);
    if (u > 0) { const bx = boxHalf(m); base = base.map((p, i) => [p[0] + (bx[i][0] - p[0]) * u, p[1] + (bx[i][1] - p[1]) * u]); }
    else if (u < 0) base = base.map(([y, z]) => [y * (1 + u * Math.abs(z) * 0.85), z]);
    return base;
  }
  // The port half of a station (asymmetric hulls): its own points if it has them, else the starboard half.
  function portHalf(st, K, fullness = 0) {
    const m = K / 2;
    if (Array.isArray(st.ptsPort) && st.ptsPort.length === m) return st.ptsPort.map((p) => [clamp(num(p[0]), 0, 1), clamp(num(p[1]), -1, 1)]);
    return halfProfile(st, K, fullness);
  }
  // A station's ring in game space: starboard top to bottom, then port bottom to top. The ring lies in the plane
  // through the station's centre (x, y, z) facing forward, tilted by pitch (degrees; + leans the top forward, which is
  // where a section stands when the keel climbs toward the bow).
  function ring(st, K, opts = {}) {
    const half = halfProfile(st, K, opts.fullness);
    const port = opts.asymmetric ? portHalf(st, K, opts.fullness) : half;
    const w = Math.max(0, num(st.w)), h = Math.max(0, num(st.h)), top = num(st.top, 1), bot = num(st.bottom, 1);
    const P = num(st.pitch) * D2R, cp = Math.cos(P), sp = Math.sin(P);
    const cx = num(st.x), cy = opts.asymmetric ? num(st.y) : 0, cz = num(st.z);
    const place = (yl, zn, sign) => {
      const s = bot + (top - bot) * (zn + 1) / 2;
      const y = sign * yl * s * w / 2, zl = zn * h / 2;
      return [cx - zl * sp, cy + y, cz + zl * cp];
    };
    const stb = half.map(([y, zn]) => place(y, zn, 1));
    const prt = port.slice().reverse().map(([y, zn]) => place(y, zn, -1));
    return stb.concat(prt);
  }
  // A point on a station's plane back to its profile coordinates [y (0..1 of the half width), zn (-1..1)], the inverse
  // of ring() (dragging a profile point in the viewport). side: 1 starboard, -1 port.
  function profileCoords(st, p, side = 1, asymmetric = false) {
    const P = num(st.pitch) * D2R, cp = Math.cos(P), sp = Math.sin(P);
    const d = [p[0] - num(st.x), p[1] - (asymmetric ? num(st.y) : 0), p[2] - num(st.z)];
    const zl = -d[0] * sp + d[2] * cp;
    const h = Math.max(1e-6, num(st.h)), w = Math.max(1e-6, num(st.w));
    const zn = clamp(zl / (h / 2), -1, 1);
    const s = num(st.bottom, 1) + (num(st.top, 1) - num(st.bottom, 1)) * (zn + 1) / 2;
    const y = clamp((side * d[1]) / Math.max(1e-6, s * w / 2), 0, 1);
    return [tidy(y), tidy(zn)];
  }
  // Flip a closed shell's faces if they point in (negative signed volume).
  function orientShell(faces) {
    let vol = 0;
    for (const f of faces) for (let i = 1; i + 1 < f.pts.length; i++) vol += dot(f.pts[0], cross(f.pts[i], f.pts[i + 1]));
    if (vol < 0) for (const f of faces) f.pts.reverse();
    return faces;
  }
  // Pitch for every station so its section stands square to the spine (the line through its neighbours' centres).
  function spinePitches(stations) {
    const c = stations.map((s) => [num(s.x), num(s.z)]);
    return stations.map((s, i) => {
      const a = c[Math.max(0, i - 1)], b = c[Math.min(c.length - 1, i + 1)];
      const t = [a[0] - b[0], a[1] - b[1]]; // toward the bow
      if (Math.hypot(t[0], t[1]) < 1e-6) return 0;
      return tidy(Math.atan2(t[1], t[0]) * R2D, 2);
    });
  }
  // Loft a list of stations (bow first) into side quads and end caps. opts: { sides, asymmetric, fullness, src, keyPrefix }
  function loftStations(stations, opts) {
    const K = clamp(Math.round(num(opts.sides, 8) / 2) * 2, 4, 32);
    if (stations.length < 2) return [];
    const rings = stations.map((s) => ring(s, K, opts));
    const faces = [];
    const pre = opts.keyPrefix || "";
    for (let i = 0; i + 1 < rings.length; i++) {
      const A = rings[i], B = rings[i + 1];
      for (let j = 0; j < K; j++) {
        const q = dedupe([A[j], A[(j + 1) % K], B[(j + 1) % K], B[j]]);
        if (q.length >= 3 && len(newell(q)) > 1e-6) faces.push({ pts: q, src: opts.src || "hull", key: `${pre}s${i}f${j}` });
      }
    }
    // Caps: each shares its ring's edges with the side quads, so it runs the other way round from them (the bow ring
    // reversed, the stern ring as is) for the shell to be consistently wound.
    for (const [r, k] of [[rings[0].slice().reverse(), "bow"], [rings[rings.length - 1], "stern"]]) {
      const c = dedupe(r);
      if (c.length >= 3 && len(newell(c)) > 1e-3) faces.push({ pts: c, src: opts.src || "hull", key: pre + k });
    }
    return orientShell(faces);
  }

  // ---------------------------------------------------------------- character knobs (style)
  // The effective stations of the main hull: the designer's stations with the style knobs applied (scales, bow and
  // stern shaping, keel hook and sag, section pinch), then pitched to follow the spine if asked. Knobs at neutral give
  // back the stations exactly.
  function styleOf(hull) { return Object.assign({}, STYLE_NEUTRAL, hull.style || {}); }
  function styleFrame(hull) {
    const br = baseXRange(hull);
    const xs = br || hull.stations.map((s) => num(s.x));
    const x0 = xs.length ? Math.min(...xs) : 0, x1 = xs.length ? Math.max(...xs) : 1;
    return { x0, x1, xc: (x0 + x1) / 2, L: Math.max(1, x1 - x0) };
  }
  // A point (game cm) from the designer's space into the styled space (the overall scales only: parts, bodies, engines).
  // The keel's vertical shift at designer x from the hook and sag knobs (cm).
  function keelShift(hull, x, frame) {
    const s = styleOf(hull), f = frame || styleFrame(hull), t = (x - f.x0) / f.L;
    let z = 0;
    if (t > 0.55) z -= s.hook * 0.22 * f.L * s.length * ((Math.min(t, 1.2) - 0.55) / 0.45) ** 2; // + droops the bow
    z += s.sag * 0.08 * f.L * s.length * Math.max(0, 1 - (2 * t - 1) ** 2);                      // + arches the middle up
    return z;
  }
  function styleScalePoint(hull, p, frame) {
    const s = styleOf(hull), f = frame || styleFrame(hull);
    return [f.xc + (p[0] - f.xc) * s.length, p[1] * s.beam, p[2] * s.height + keelShift(hull, p[0], f)];
  }
  function effectiveStations(hull) {
    const s = styleOf(hull), f = styleFrame(hull);
    const bowRamp = (t) => (t > 0.5 ? ((t - 0.5) / 0.5) ** 2 : 0);
    const sternRamp = (t) => (t < 0.5 ? ((0.5 - t) / 0.5) ** 2 : 0);
    const out = hull.stations.map((st) => {
      const t = (num(st.x) - f.x0) / f.L;
      const e = Object.assign({}, st);
      const k = clamp(1 - s.bowSharp * 0.9 * bowRamp(t), 0.02, 3) * clamp(1 + s.sternBlunt * 0.8 * sternRamp(t), 0.05, 3);
      e.w = num(st.w) * s.beam * k; e.h = num(st.h) * s.height * k;
      e.y = num(st.y) * s.beam;
      e.z = num(st.z) * s.height + keelShift(hull, num(st.x));
      e.x = f.xc + (num(st.x) - f.xc) * s.length;
      e.top = Math.max(0, num(st.top, 1) * (1 - s.pinchTop));
      e.bottom = Math.max(0, num(st.bottom, 1) * (1 - s.pinchBottom));
      return e;
    });
    if (hull.followSpine) spinePitches(out).forEach((p, i) => { out[i].pitch = p; });
    return out;
  }
  // Write the knobs into the stations, parts, bodies and engines, and set the knobs back to neutral.
  function bakeStyle(hull) {
    const eff = effectiveStations(hull);
    const sc = (p) => styleScalePoint(hull, [num(p.X), num(p.Y), num(p.Z)]);
    const s = styleOf(hull);
    const V = (a) => ({ X: tidy(a[0]), Y: tidy(a[1]), Z: tidy(a[2]) });
    for (const p of hull.parts) {
      p.pos = V(sc(p.pos));
      p.size = { X: tidy(num(p.size.X) * s.length), Y: tidy(num(p.size.Y) * s.beam), Z: tidy(num(p.size.Z) * s.height) };
      if (p.from) p.from = V(sc(p.from));
      if (p.to) p.to = V(sc(p.to));
    }
    for (const b of hull.bodies) {
      b.pos = V(sc(b.pos));
      for (const st of b.stations) { st.x = tidy(num(st.x) * s.length); st.w = tidy(num(st.w) * s.beam); st.h = tidy(num(st.h) * s.height); st.z = tidy(num(st.z) * s.height); }
    }
    if (hull.base && hull.base.size) {
      // a model hull: its size and place take the overall scales (the keel's hook and arch can't be baked into it)
      hull.base.pos = V(sc(hull.base.pos || {}));
      hull.base.size = { X: tidy(num(hull.base.size.X) * s.length), Y: tidy(num(hull.base.size.Y) * s.beam), Z: tidy(num(hull.base.size.Z) * s.height) };
    }
    for (const e of hull.engines) { e.Y = tidy(num(e.Y) * s.beam); e.Z = tidy(num(e.Z) * s.height); e.width = tidy(num(e.width) * s.beam); e.height = tidy(num(e.height) * s.height); e.length = tidy(num(e.length) * s.length); }
    for (const p of hull.pins) { const q = sc([num(p.Location.X), num(p.Location.Y), num(p.Location.Z)]); p.Location = V(q); }
    hull.stations = eff.map((e) => Object.assign(e, { x: tidy(e.x), y: tidy(e.y), z: tidy(e.z), w: tidy(e.w), h: tidy(e.h), top: tidy(e.top), bottom: tidy(e.bottom), pitch: tidy(num(e.pitch), 2) }));
    if (num(s.fullness) !== 0) {
      const K = clamp(Math.round(num(hull.sides, 8) / 2) * 2, 4, 32);
      for (const st of hull.stations) if (st.shape !== "custom") { st.pts = halfProfile(st, K, s.fullness).map((p) => p.map((v) => tidy(v))); st.shape = "custom"; }
    }
    hull.followSpine = false;
    hull.style = Object.assign({}, STYLE_NEUTRAL);
    return hull;
  }

  // ---------------------------------------------------------------- variations
  // A small seeded generator (mulberry32), so the same seed and settings give the same variations.
  function rng(seed) { let a = (num(seed, 1) * 2654435761) >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  // count copies of the hull with the unlocked knobs moved within range (0..1: a share of each knob's span), and
  // optionally the parts' sizes and positions. opts: { count, range, seed, locks: { knob: true }, parts }
  function variations(hull, opts = {}) {
    const count = clamp(Math.round(num(opts.count, 6)), 1, 24), range = clamp(num(opts.range, 0.2), 0, 1), seed = num(opts.seed, 1), locks = opts.locks || {};
    const out = [];
    for (let i = 0; i < count; i++) {
      const R = rng(seed * 1000 + i + 1), r = () => R() * 2 - 1;
      const v = clone(hull);
      const s = styleOf(v);
      for (const k of Object.keys(STYLE_NEUTRAL)) {
        if (locks[k]) continue;
        const [lo, hi] = STYLE_RANGE[k];
        if (k === "length" || k === "beam" || k === "height") s[k] = tidy(clamp(s[k] * (1 + r() * range * 0.6), lo, hi), 3);
        else s[k] = tidy(clamp(s[k] + r() * range * (hi - lo) * 0.5, lo, hi), 3);
      }
      v.style = s;
      if (opts.parts) for (const p of v.parts) {
        const g = 1 + r() * range * 0.5;
        p.size = { X: tidy(num(p.size.X) * g), Y: tidy(num(p.size.Y) * (1 + r() * range * 0.5)), Z: tidy(num(p.size.Z) * (1 + r() * range * 0.5)) };
        p.pos = { X: tidy(num(p.pos.X) + r() * range * num(p.size.X)), Y: num(p.pos.Y), Z: num(p.pos.Z) };
      }
      v.variation = { seed, index: i };
      out.push(v);
    }
    return out;
  }

  // ---------------------------------------------------------------- procedural hulls
  // A whole hull from a seed: stations from an archetype's silhouette (with noise), bodies, parts, engines and arcs for
  // its class, all ordinary and editable. The same options and seed always give the same hull.
  // Each archetype: a silhouette as keys [t (0 stern .. 1 bow), width, height, keel z] (shares of the beam and height),
  // beam and height as shares of the length, profile shape, sides, top / bottom scales, and the odds of its extras.
  const ARCHETYPES = {
    dagger: { label: "Dagger", keys: [[0, 0.82, 0.85, 0], [0.22, 1, 1, 0], [0.55, 0.72, 0.8, 0], [0.84, 0.32, 0.45, -0.05], [1, 0, 0, -0.1]], beam: [0.2, 0.3], height: [0.1, 0.16], shape: ["poly"], sides: [6, 8], top: [0.45, 0.75], bottom: [0.85, 1], pods: 0.35, nacelles: 0.25, dorsalFin: 0.45, sideFins: 0.4, island: 0.85 },
    brick: { label: "Brick (industrial)", keys: [[0, 0.95, 0.95, 0], [0.1, 1, 1, 0], [0.82, 1, 1, 0], [0.94, 0.85, 0.78, 0], [1, 0.6, 0.45, 0]], beam: [0.2, 0.28], height: [0.16, 0.24], shape: ["box"], sides: [8], top: [0.9, 1], bottom: [0.95, 1], pods: 0.2, booms: 0.3, containers: 0.8, island: 0.9, twinEngines: 0.6 },
    needle: { label: "Needle", keys: [[0, 0.7, 0.7, 0], [0.12, 1, 1, 0], [0.68, 0.82, 0.82, 0], [0.9, 0.38, 0.38, 0], [1, 0, 0, 0]], beam: [0.09, 0.13], height: [0.09, 0.13], shape: ["poly"], sides: [8, 10], top: [0.9, 1], bottom: [0.9, 1], nacelles: 0.9, ring: 0.45, sideFins: 0.3, island: 0.4 },
    hammer: { label: "Hammerhead", keys: [[0, 0.62, 0.85, 0], [0.2, 0.56, 0.78, 0], [0.55, 0.44, 0.62, 0], [0.74, 0.5, 0.7, 0], [0.8, 1, 0.92, 0], [0.94, 0.95, 0.8, 0], [1, 0.55, 0.4, 0]], beam: [0.28, 0.4], height: [0.1, 0.15], shape: ["poly", "box"], sides: [6, 8], top: [0.6, 0.9], bottom: [0.8, 1], pods: 0.3, dorsalFin: 0.5, island: 0.7 },
    split: { label: "Split prow", keys: [[0, 0.9, 0.9, 0], [0.28, 1, 1, 0], [0.58, 0.86, 0.85, 0], [0.7, 0.62, 0.6, 0]], beam: [0.22, 0.3], height: [0.12, 0.17], shape: ["poly", "box"], sides: [6, 8], top: [0.55, 0.85], bottom: [0.85, 1], prongs: 1, dorsalFin: 0.4, island: 0.8 },
    carrier: { label: "Carrier (flat deck)", keys: [[0, 0.9, 1, 0], [0.14, 1, 1, 0], [0.86, 1, 1, 0], [0.97, 0.72, 0.8, 0], [1, 0.42, 0.5, 0]], beam: [0.28, 0.38], height: [0.07, 0.11], shape: ["box"], sides: [8], top: [0.95, 1], bottom: [0.7, 0.9], booms: 0.25, sideIsland: 1, twinEngines: 0.7 },
    cathedral: { label: "Cathedral", keys: [[0, 0.8, 0.82, 0], [0.2, 1, 1, 0.02], [0.6, 0.85, 0.95, 0.04], [0.86, 0.45, 0.62, 0], [1, 0, 0.12, -0.1]], beam: [0.13, 0.19], height: [0.2, 0.28], shape: ["poly"], sides: [6, 8], top: [0.25, 0.5], bottom: [0.6, 0.9], hook: [0.2, 0.55], pods: 0.3, dorsalFin: 0.9, sideFins: 0.5, island: 0.6 },
  };
  // Length ranges (cm) and the weapons each class carries: turret size, dorsal / broadside (per side) / ventral counts,
  // the spinal mount's size (null: none, or a chance).
  const CLASS_GEN = {
    Frigate: { len: [1100, 1600], size: "Small_Weapon", dorsal: [1, 2], broad: [1, 1], ventral: [0, 0], spinal: "Medium_Weapon", spinalOdds: 0.6 },
    Destroyer: { len: [1600, 2400], size: "Small_Weapon", dorsal: [2, 3], broad: [1, 2], ventral: [0, 1], spinal: "Medium_Weapon", spinalOdds: 0.5 },
    Cruiser: { len: [2500, 3600], size: "Medium_Weapon", dorsal: [2, 3], broad: [1, 2], ventral: [1, 1], spinal: "Large_Weapon", spinalOdds: 0.4 },
    Battlecruiser: { len: [3500, 4800], size: "Large_Weapon", dorsal: [2, 3], broad: [1, 2], ventral: [0, 1], spinal: "Large_Weapon", spinalOdds: 0.6 },
    Battleship: { len: [4500, 6500], size: "Large_Weapon", dorsal: [3, 4], broad: [2, 2], ventral: [1, 2], spinal: "Huge_Weapon", spinalOdds: 0.4 },
    Industrial: { len: [2000, 3200], size: "Small_Weapon", dorsal: [1, 1], broad: [0, 1], ventral: [0, 0], spinal: null, spinalOdds: 0 },
    Carrier: { len: [6000, 8500], size: "Medium_Weapon", dorsal: [1, 2], broad: [2, 3], ventral: [0, 1], spinal: null, spinalOdds: 0 },
    Dreadnought: { len: [7000, 10000], size: "Huge_Weapon", dorsal: [3, 4], broad: [2, 3], ventral: [1, 2], spinal: "Huge_Weapon", spinalOdds: 0.7 },
    Titan: { len: [12000, 18000], size: "Huge_Weapon", dorsal: [4, 6], broad: [3, 4], ventral: [2, 3], spinal: "Huge_Weapon", spinalOdds: 0.9 },
    Other: { len: [2000, 3000], size: "Medium_Weapon", dorsal: [1, 2], broad: [1, 1], ventral: [0, 1], spinal: null, spinalOdds: 0.3 },
  };
  // Which archetypes suit a class (when "any" is asked for).
  const CLASS_ARCH = { Industrial: ["brick", "brick", "carrier", "dagger"], Carrier: ["carrier", "carrier", "brick", "hammer"], Titan: ["cathedral", "dagger", "hammer", "split", "brick"] };
  // opts: { seed, class, archetype ("any" or a key of ARCHETYPES), length (cm; 0: the class's range), detail (0..1:
  // stations, parts, greebles), weapons (arcs, default on), settings (for the triangle target) }
  function generateHull(opts = {}) {
    const seed = Math.max(1, Math.round(num(opts.seed, 1)));
    const cls = CLASSES.includes(opts.class) ? opts.class : "Frigate", CG = CLASS_GEN[cls];
    // the class is in the seed too, so seed 1 is a different design for a frigate and a dreadnought
    const R = rng(seed * 7919 + CLASSES.indexOf(cls) * 104729 + 13), rr = (a, b) => a + (b - a) * R(), ri = (a, b) => Math.floor(rr(a, b + 1 - 1e-9)), chance = (p) => R() < num(p);
    const pick = (arr) => arr[Math.min(arr.length - 1, Math.floor(R() * arr.length))];
    const archKey = ARCHETYPES[opts.archetype] ? opts.archetype : pick(CLASS_ARCH[cls] || Object.keys(ARCHETYPES));
    const A = ARCHETYPES[archKey];
    const detail = clamp(num(opts.detail, 0.5), 0, 1);
    const L = num(opts.length) > 0 ? num(opts.length) : Math.round(rr(CG.len[0], CG.len[1]) / 10) * 10;
    const B = L * rr(A.beam[0], A.beam[1]), H = L * rr(A.height[0], A.height[1]);
    const k = L / 1320; // part and body sizes are made for a frigate of 13.2 m
    const T = (v) => Math.round(v);
    const h = newHull(`${A.label.split(" ")[0]} ${seed}`);
    h.class = cls; h.sides = pick(A.sides); h.stations = []; h.engines = []; h.arcs = [];
    h.generated = { seed, class: cls, archetype: archKey, length: L, detail };
    // --- stations: the silhouette's keys (interior ones jittered), plus midpoints with a little bulge when detailed
    const shape = pick(A.shape), top = rr(A.top[0], A.top[1]), bottom = rr(A.bottom[0], A.bottom[1]);
    const keys = A.keys.map(([t, w, ht, z], i) => {
      const inner = i > 0 && i < A.keys.length - 1;
      return [clamp(t + (inner ? rr(-0.03, 0.03) : 0), 0, 1), w * (w > 0 ? rr(0.9, 1.1) : 1), ht * (ht > 0 ? rr(0.9, 1.1) : 1), z + (inner ? rr(-0.03, 0.03) : 0)];
    });
    const pts = keys.slice();
    if (detail > 0.35) for (let i = 0; i + 1 < keys.length; i++) {
      if (R() > detail) continue;
      const a = keys[i], b = keys[i + 1], u = rr(0.4, 0.6), bulge = rr(0.97, 1.08);
      if (b[0] - a[0] < 0.12) continue;
      pts.push([a[0] + (b[0] - a[0]) * u, (a[1] + (b[1] - a[1]) * u) * bulge, (a[2] + (b[2] - a[2]) * u) * bulge, a[3] + (b[3] - a[3]) * u]);
    }
    pts.sort((p, q) => q[0] - p[0]); // bow first
    const tMax = pts[0][0]; // under 1 when the main hull stops short (a split prow's prongs go on)
    const xOf = (t) => T(-L / 2 + L * t);
    for (const [t, w, ht, z] of pts) {
      const st = newStation(xOf(t), T(B * w), T(H * ht), T(H * z), shape);
      st.top = tidy(top, 2); st.bottom = tidy(bottom, 2);
      h.stations.push(st);
    }
    // stations must run strictly aft
    for (let i = 1; i < h.stations.length; i++) if (h.stations[i].x >= h.stations[i - 1].x) h.stations[i].x = h.stations[i - 1].x - 10;
    if (A.hook) h.style.hook = tidy(rr(A.hook[0], A.hook[1]), 2);
    if (h.style.hook) h.followSpine = true;
    const at = (t, sf) => surfaceAt(h, xOf(t), sf);
    const sternSt = h.stations[h.stations.length - 1];
    const scaleBody = (b, s) => { for (const q of b.stations) { q.x = T(q.x * s); q.w = T(q.w * s); q.h = T(q.h * s); q.z = T(q.z * s); } return b; };
    // --- bodies
    let nacelles = null;
    if (A.prongs) {
      const t0 = Math.min(0.62, tMax - 0.12), side = at(t0, "side");
      const len = L * (1 - t0) * rr(0.95, 1.1), w = B * rr(0.22, 0.32), ht = H * rr(0.55, 0.8);
      const b = newBody("prong", { X: T(xOf(t0)), Y: T(side[1] * rr(0.45, 0.6)), Z: T(side[2]) });
      b.stations = [newStation(T(len), 0, 0), newStation(T(len * 0.55), T(w * 0.8), T(ht * 0.8)), newStation(0, T(w), T(ht))];
      b.name = "Prong"; b.sides = h.sides; h.bodies.push(b);
    }
    if (chance(A.pods)) {
      const t = rr(0.3, 0.5), side = at(t, "side");
      const b = scaleBody(newBody("pod", { X: T(xOf(t)), Y: T(side[1] + 40 * k), Z: T(side[2] - H * rr(0, 0.15)) }), k * rr(0.8, 1.3));
      b.name = "Side pod"; h.bodies.push(b);
    }
    if (chance(A.booms)) {
      const t = rr(0.1, 0.25), side = at(t, "side");
      const b = scaleBody(newBody("boom", { X: T(xOf(t)), Y: T(side[1] + B * 0.4), Z: T(side[2]) }), k * rr(0.9, 1.3));
      b.name = "Boom"; h.bodies.push(b);
      h.parts.push(Object.assign(newPart("strut"), { name: "Boom strut", from: { X: T(xOf(t)), Y: T(side[1] * 0.7), Z: T(side[2]) }, to: { X: T(xOf(t)), Y: T(side[1] + B * 0.4), Z: T(side[2]) }, size: { X: T(30 * k), Y: T(30 * k), Z: T(30 * k) }, mirror: true, layer: "Structure" }));
    }
    if (chance(A.nacelles)) {
      const t = rr(0.02, 0.12), side = at(t + 0.08, "side");
      const y = side[1] + B * rr(0.25, 0.5), z = side[2] + H * rr(-0.3, 0.3);
      const b = scaleBody(newBody("nacelle", { X: T(xOf(t) + 200 * k), Y: T(y), Z: T(z) }), k * rr(0.8, 1.2));
      b.name = "Nacelle"; h.bodies.push(b); nacelles = b;
      h.parts.push(Object.assign(newPart("strut"), { name: "Nacelle pylon", from: { X: T(xOf(t) + 200 * k), Y: T(side[1] * 0.6), Z: T(side[2]) }, to: { X: T(xOf(t) + 200 * k), Y: T(y), Z: T(z) }, size: { X: T(28 * k), Y: T(60 * k), Z: T(28 * k) }, mirror: true, layer: "Structure" }));
    }
    // --- parts
    const P = (kind, o) => { const p = Object.assign(newPart(kind), o); p.name = uniqueIn(h.parts.map((x) => x.name), p.name); h.parts.push(p); return p; };
    if (chance(A.island)) {
      const t = rr(0.18, 0.4), tp = at(t, "top");
      const sx = L * rr(0.08, 0.14), sy = B * rr(0.25, 0.45), sz = H * rr(0.25, 0.45);
      P("block", { name: "Superstructure", pos: { X: T(tp[0]), Y: 0, Z: T(tp[2] + sz / 2 - H * 0.05) }, size: { X: T(sx), Y: T(sy), Z: T(sz) }, taperX: tidy(rr(0.6, 0.85), 2), taperY: tidy(rr(0.6, 0.9), 2), sweep: T(-sx * rr(0, 0.25)) });
      if (chance(detail)) P("block", { name: "Bridge", pos: { X: T(tp[0] - sx * 0.1), Y: 0, Z: T(tp[2] + sz * 1.2 - H * 0.05) }, size: { X: T(sx * 0.55), Y: T(sy * 0.7), Z: T(sz * 0.45) }, taperX: 0.8, taperY: 0.85, layer: "Detail" });
    }
    if (chance(A.sideIsland)) {
      const t = rr(0.25, 0.45), sd = at(t, "side"), tp = at(t, "top");
      const sx = L * rr(0.08, 0.12), sz = H * rr(0.6, 1.1);
      P("block", { name: "Island", pos: { X: T(tp[0]), Y: T(sd[1] * 0.75), Z: T(tp[2] + sz / 2 - H * 0.05) }, size: { X: T(sx), Y: T(B * 0.12), Z: T(sz) }, taperX: 0.7, taperY: 0.8, layer: "Structure" });
    }
    if (chance(A.dorsalFin)) {
      const t = rr(0.04, 0.16), tp = at(t, "top");
      P("fin", { name: "Dorsal fin", pos: { X: T(tp[0]), Y: 0, Z: T(tp[2] + H * 0.3) }, size: { X: T(L * rr(0.1, 0.16)), Y: T(16 * k), Z: T(H * rr(0.5, 0.8)) }, sweep: T(-L * rr(0.03, 0.07)) });
    }
    if (chance(A.sideFins)) {
      const t = rr(0.04, 0.2), sd = at(t, "side");
      P("curvedFin", { name: "Side fin", pos: { X: T(sd[0]), Y: T(sd[1] + H * 0.3), Z: T(sd[2]) }, rot: { Pitch: 0, Yaw: 0, Roll: T(rr(60, 100)) }, size: { X: T(L * rr(0.08, 0.13)), Y: T(14 * k), Z: T(H * rr(0.5, 0.8)) }, mirror: true });
    }
    if (chance(A.ring)) {
      const t = rr(0.3, 0.6), sd = at(t, "side");
      P("ring", { name: "Ring", pos: { X: T(sd[0]), Y: 0, Z: T(sd[2]) }, size: { X: T(40 * k), Y: T(sd[1] * 2 * rr(1.3, 1.7)), Z: T(30 * k) }, arc: chance(0.5) ? 360 : 200, segments: 12, layer: "Structure" });
    }
    if (chance(A.containers)) {
      const n = ri(3, 3 + Math.round(detail * 4)), t0 = rr(0.25, 0.4), t1 = Math.min(0.8, t0 + rr(0.25, 0.4)), sd = at((t0 + t1) / 2, "side");
      const c = P("box", { name: "Cargo", pos: { X: T(xOf(t1)), Y: T(sd[1]), Z: T(sd[2]) }, size: { X: T(L * (t1 - t0) / n * 0.8), Y: T(70 * k), Z: T(H * 0.4) }, mirror: true, layer: "Detail" });
      c.array = { kind: "spine", count: n, from: xOf(t1), to: xOf(t0), surface: "side", scaleStep: 0, rotStep: 0 };
    }
    // greebles: plates along the top, radiators, a ventral keel; more with detail
    if (detail > 0.2) {
      const t0 = rr(0.45, 0.6), t1 = Math.min(tMax - 0.1, t0 + rr(0.15, 0.3));
      const n = Math.max(2, Math.round(2 + detail * 4));
      const p = P("plate", { name: "Armour plates", pos: { X: T(xOf(t1)), Y: 0, Z: T(at(t1, "top")[2]) }, size: { X: T(L * (t1 - t0) / n * 0.85), Y: T(B * 0.3), Z: T(8 * k) }, layer: "Greebles" });
      if (t1 > t0 + 0.05) p.array = { kind: "spine", count: n, from: xOf(t1), to: xOf(t0), surface: "top", scaleStep: 0, rotStep: 0 }; else h.parts.pop();
    }
    if (detail > 0.55 && chance(0.6)) {
      const t = rr(0.12, 0.3), sd = at(t, "side");
      P("plate", { name: "Radiators", pos: { X: T(sd[0]), Y: T(sd[1] + 30 * k), Z: T(sd[2]) }, rot: { Pitch: 0, Yaw: 0, Roll: 90 }, size: { X: T(18 * k), Y: T(90 * k), Z: T(4 * k) }, taperX: 1, taperY: 1, mirror: true, layer: "Greebles", array: { kind: "line", count: ri(4, 7), step: { X: T(-36 * k), Y: 0, Z: 0 } } });
    }
    if (detail > 0.4 && chance(0.35)) {
      const t = rr(0.25, 0.5), bt = at(t, "bottom");
      P("fin", { name: "Keel", pos: { X: T(bt[0]), Y: 0, Z: T(bt[2] - H * 0.15) }, rot: { Pitch: 0, Yaw: 0, Roll: 180 }, size: { X: T(L * rr(0.15, 0.25)), Y: T(20 * k), Z: T(H * rr(0.25, 0.4)) }, taperX: 0.6, sweep: T(L * 0.02), layer: "Detail" });
    }
    // --- engines: at the stern (two side by side on wide sterns), and on the nacelles
    const twin = chance(A.twinEngines);
    if (twin) h.engines.push(newEngine({ name: "Main", Y: T(sternSt.w * 0.25), Z: sternSt.z, width: T(sternSt.w * 0.38), height: T(sternSt.h * 0.6), length: T(150 * k), mirror: true }));
    else h.engines.push(newEngine({ name: "Main", Y: 0, Z: sternSt.z, width: T(sternSt.w * 0.7), height: T(sternSt.h * 0.7), length: T(150 * k) }));
    if (nacelles) h.engines.push(newEngine({ name: "Nacelle", body: nacelles.id, Y: 0, Z: 0, width: T(nacelles.stations[nacelles.stations.length - 1].w * 0.8), height: T(nacelles.stations[nacelles.stations.length - 1].h * 0.8), length: T(80 * k), mirror: true }));
    // --- weapons: the class's loadout
    if (opts.weapons !== false) {
      const type = pick(["Ballistic_Hardpoint", "Energy_Hardpoint", "Missile_Hardpoint", "Ballistic_Hardpoint", "Energy_Hardpoint"]);
      const dn = ri(CG.dorsal[0], CG.dorsal[1]), bn = ri(CG.broad[0], CG.broad[1]), vn = ri(CG.ventral[0], CG.ventral[1]);
      if (CG.spinal && chance(CG.spinalOdds)) h.arcs.push(newArc("Spinal", "Forward", { h: 15, v: 15, size: CG.spinal, type: chance(0.5) ? "Energy_Hardpoint" : type, count: 1, priority: 2 }));
      if (dn) h.arcs.push(newArc("DorsalTurret", "Dorsal", { count: dn, size: CG.size, type, priority: 1 }));
      if (bn) h.arcs.push(newArc("BroadsidePort", "Port", { h: 150, v: 70, count: bn, size: SIZES[Math.max(0, SIZES.indexOf(CG.size) - 1)], type: chance(0.3) ? "Missile_Hardpoint" : type }));
      if (vn) h.arcs.push(newArc("VentralTurret", "Ventral", { count: vn, size: CG.size, type }));
    }
    // --- the triangle target: fill toward a share of it with greebles (more detail, more of the target), then trim
    // (greebles go first, then detail parts, then sides) if over
    const S = opts.settings || defaultSettings(), budget = triBudget(h, S);
    const triOf = (faces) => faces.reduce((s, f) => s + f.pts.length - 2, 0);
    const tris = () => triOf(buildFaces(h));
    const target = budget * (0.15 + 0.65 * detail), tLo = 0.08, tHi = Math.max(tLo + 0.1, tMax - 0.08);
    const greebles = [
      () => { // plates along the top
        const t0 = rr(tLo, tHi - 0.1), t1 = Math.min(tHi, t0 + rr(0.08, 0.25)), n = ri(2, 6), sd = at((t0 + t1) / 2, "side");
        return P("plate", { name: "Plating", pos: { X: xOf(t1), Y: 0, Z: T(at(t1, "top")[2]) }, size: { X: T(L * (t1 - t0) / n * rr(0.6, 0.9)), Y: T(sd[1] * top * rr(0.6, 1.4)), Z: T(rr(6, 12) * k) }, layer: "Greebles", array: { kind: "spine", count: n, from: xOf(t1), to: xOf(t0), surface: "top", scaleStep: 0, rotStep: 0 } });
      },
      () => { // plates along the side
        const t0 = rr(tLo, tHi - 0.1), t1 = Math.min(tHi, t0 + rr(0.08, 0.25)), n = ri(2, 5);
        return P("plate", { name: "Side plating", pos: { X: xOf(t1), Y: 0, Z: 0 }, rot: { Pitch: 0, Yaw: 0, Roll: 90 }, size: { X: T(L * (t1 - t0) / n * rr(0.6, 0.9)), Y: T(H * rr(0.2, 0.45)), Z: T(rr(6, 12) * k) }, mirror: true, layer: "Greebles", array: { kind: "spine", count: n, from: xOf(t1), to: xOf(t0), surface: "side", scaleStep: 0, rotStep: 0 } });
      },
      () => { // a housing on top, off the centreline
        const t = rr(tLo, tHi), tp = at(t, "top"), sd = at(t, "side"), sz = H * rr(0.08, 0.2);
        return P("box", { name: "Housing", pos: { X: T(tp[0]), Y: T(sd[1] * top * rr(0.15, 0.5)), Z: T(tp[2] + sz / 2 - sz * 0.25) }, size: { X: T(L * rr(0.03, 0.07)), Y: T(B * rr(0.06, 0.14)), Z: T(sz) }, taperX: tidy(rr(0.7, 1), 2), taperY: tidy(rr(0.7, 1), 2), mirror: true, layer: "Greebles" });
      },
      () => { // a radiator bank on the side
        const t = rr(tLo, tHi), sd = at(t, "side");
        return P("plate", { name: "Radiators", pos: { X: T(sd[0]), Y: T(sd[1] + 20 * k), Z: T(sd[2]) }, rot: { Pitch: 0, Yaw: 0, Roll: 90 }, size: { X: T(18 * k), Y: T(H * rr(0.3, 0.6)), Z: T(4 * k) }, taperX: 1, taperY: 1, mirror: true, layer: "Greebles", array: { kind: "line", count: ri(3, 7), step: { X: T(-36 * k), Y: 0, Z: 0 } } });
      },
      () => { // an antenna mast
        const t = rr(tLo, tHi), tp = at(t, "top"), hgt = H * rr(0.3, 0.7);
        return P("cylinder", { name: "Antenna", pos: { X: T(tp[0]), Y: 0, Z: T(tp[2] + hgt / 2) }, rot: { Pitch: 90, Yaw: 0, Roll: 0 }, size: { X: T(hgt), Y: T(10 * k), Z: T(10 * k) }, radius2: 0.4, segments: 4, layer: "Greebles" });
      },
      () => { // tanks along the side
        const t = rr(tLo, tHi), sd = at(t, "side"), d = H * rr(0.15, 0.3);
        return P("cylinder", { name: "Tank", pos: { X: T(sd[0]), Y: T(sd[1] + d * 0.3), Z: T(sd[2] - H * rr(0, 0.2)) }, size: { X: T(L * rr(0.06, 0.12)), Y: T(d), Z: T(d) }, radius2: 1, segments: 6, mirror: true, layer: "Greebles" });
      },
      () => { // plating underneath
        const t0 = rr(tLo, tHi - 0.1), t1 = Math.min(tHi, t0 + rr(0.08, 0.2)), n = ri(2, 4), sd = at((t0 + t1) / 2, "side");
        return P("plate", { name: "Belly plating", pos: { X: xOf(t1), Y: 0, Z: 0 }, rot: { Pitch: 0, Yaw: 0, Roll: 180 }, size: { X: T(L * (t1 - t0) / n * rr(0.6, 0.9)), Y: T(sd[1] * bottom * rr(0.5, 1.2)), Z: T(rr(6, 12) * k) }, layer: "Greebles", array: { kind: "spine", count: n, from: xOf(t1), to: xOf(t0), surface: "bottom", scaleStep: 0, rotStep: 0 } });
      },
    ];
    let count = tris();
    for (let tries = 0, misses = 0; tries < 200 && misses < 4 && count < target; tries++) {
      const p = greebles[Math.floor(R() * greebles.length)](), add = triOf(partFaces(p, h));
      if (count + add > target) { h.parts.pop(); misses++; } else count += add;
    }
    for (const layer of ["Greebles", "Detail"]) {
      while (tris() > budget && h.parts.some((p) => p.layer === layer)) { const i = h.parts.map((p) => p.layer).lastIndexOf(layer); h.parts.splice(i, 1); }
    }
    while (tris() > budget && h.sides > 6) h.sides -= 2;
    return h;
  }
  const uniqueIn = (names, base) => { const t = new Set(names); let n = base, i = 2; while (t.has(n)) n = base + " " + i++; return n; };

  // ---------------------------------------------------------------- profile tools
  // The stations strictly between two stations (list order) get profiles blended from the first to the second.
  function morphProfiles(owner, aId, bId, sides) {
    const st = owner.stations, ia = st.findIndex((s) => s.id === aId), ib = st.findIndex((s) => s.id === bId);
    if (ia < 0 || ib < 0 || Math.abs(ia - ib) < 2) return 0;
    const K = clamp(Math.round(num(sides, 8) / 2) * 2, 4, 32);
    const [i0, i1] = ia < ib ? [ia, ib] : [ib, ia];
    const A = halfProfile(st[i0], K), B = halfProfile(st[i1], K);
    let n = 0;
    for (let i = i0 + 1; i < i1; i++) {
      const t = (i - i0) / (i1 - i0);
      st[i].pts = A.map((p, j) => [tidy(p[0] + (B[j][0] - p[0]) * t), tidy(p[1] + (B[j][1] - p[1]) * t)]);
      st[i].shape = "custom";
      st[i].top = tidy(num(st[i0].top, 1) + (num(st[i1].top, 1) - num(st[i0].top, 1)) * t);
      st[i].bottom = tidy(num(st[i0].bottom, 1) + (num(st[i1].bottom, 1) - num(st[i0].bottom, 1)) * t);
      n++;
    }
    return n;
  }

  // ---------------------------------------------------------------- snapshots
  // (The models stay the hull's: a snapshot only points at them, and they're kept while one does.)
  const snapshotData = (hull) => { const c = clone(Object.assign({}, hull, { meshes: undefined, snapshots: undefined })); delete c.exportPath; delete c.shipDesigner; return c; };
  function takeSnapshot(hull, name) {
    hull.snapshots = hull.snapshots || [];
    const s = { id: newId("sn"), name: name || `Snapshot ${hull.snapshots.length + 1}`, data: snapshotData(hull) };
    hull.snapshots.push(s);
    return s;
  }
  // Put a snapshot's shape back (its id, name, snapshots, export settings stay the hull's).
  function restoreSnapshot(hull, snapId) {
    const s = (hull.snapshots || []).find((x) => x.id === snapId);
    if (!s) return false;
    const keep = { id: hull.id, name: hull.name, snapshots: hull.snapshots, exportPath: hull.exportPath, shipDesigner: hull.shipDesigner, meshes: hull.meshes };
    for (const k of Object.keys(hull)) delete hull[k];
    Object.assign(hull, clone(s.data), keep);
    if (keep.exportPath === undefined) delete hull.exportPath;
    if (keep.shipDesigner === undefined) delete hull.shipDesigner;
    upgradeHull(hull, VERSION);
    return true;
  }

  // ---------------------------------------------------------------- parts
  // Closed shell from rings of equal point count (each ring a polygon facing along the sweep): side quads, and end caps
  // unless the rings wrap round (wrap: the last ring joins the first, a torus).
  function ringShell(rings, wrap, tag) {
    const n = rings[0].length, faces = [];
    const last = wrap ? rings.length : rings.length - 1;
    for (let i = 0; i < last; i++) {
      const A = rings[i], B = rings[(i + 1) % rings.length];
      for (let j = 0; j < n; j++) {
        const q = dedupe([A[j], A[(j + 1) % n], B[(j + 1) % n], B[j]]);
        if (q.length >= 3 && len(newell(q)) > 1e-6) faces.push({ pts: q, key: `${tag}:${i * n + j}` });
      }
    }
    if (!wrap) {
      const c0 = dedupe(rings[0].slice().reverse()), c1 = dedupe(rings[rings.length - 1]);
      if (c0.length >= 3 && len(newell(c0)) > 1e-6) faces.push({ pts: c0, key: `${tag}:c0` });
      if (c1.length >= 3 && len(newell(c1)) > 1e-6) faces.push({ pts: c1, key: `${tag}:c1` });
    }
    return orientShell(faces);
  }
  // A polygon of n points round the X axis (radius ry by rz), as [x, y, z].
  const roundRing = (x, ry, rz, n, phase = 0) => Array.from({ length: n }, (_, i) => { const a = phase + (i * 2 * Math.PI) / n; return [x, Math.cos(a) * ry, Math.sin(a) * rz]; });
  // A part's shape in its own frame (centre at the origin): a list of polygon faces (unoriented; a closed shell).
  function partLocal(part, mesh) {
    const sx = num(part.size?.X, 100) / 2, sy = num(part.size?.Y, 100) / 2, sz = num(part.size?.Z, 100) / 2;
    const kind = part.kind;
    if (kind === "mesh") return meshLocal(mesh, part.size);
    if (kind === "cylinder") {
      const n = clamp(Math.round(num(part.segments, 8)), 3, 24), r2 = Math.max(0, num(part.radius2, 1));
      return ringShell([roundRing(-sx, sy, sz, n, Math.PI / n), roundRing(sx, sy * r2, sz * r2, n, Math.PI / n)], false, "cy");
    }
    if (kind === "curvedFin") {
      // A fin standing up from its root (Z = -sz), bent backwards along an arc of `bend` degrees as it rises, swept by
      // `sweep` cm at the tip, its chord tapering to taperX.
      const n = clamp(Math.round(num(part.segments, 6)), 2, 16), bend = num(part.bend, 40) * D2R, tx = num(part.taperX, 0.4), sw = num(part.sweep, 0);
      const rings = [];
      for (let i = 0; i <= n; i++) {
        const t = i / n, ch = sx * (1 + (tx - 1) * t), th = sy * (1 - 0.6 * t);
        const a = bend * t, H = 2 * sz;
        // the spine of the fin: an arc in the XZ plane from the root up
        const R = bend > 1e-4 ? H / bend : Infinity;
        const px = Number.isFinite(R) ? -R * (1 - Math.cos(a)) : 0, pz = Number.isFinite(R) ? R * Math.sin(a) : H * t;
        const cx = px + sw * t, cz = -sz + pz;
        const ca = Math.cos(a), sa = Math.sin(a);
        // the chord runs along the arc's tangent-perpendicular in XZ: (cos a, sin a) is along X tilted
        const corner = (u, v) => [cx + u * ch * ca, v * th, cz + u * ch * sa];
        rings.push([corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]);
      }
      return ringShell(rings, false, "cf");
    }
    if (kind === "ring") {
      // A ring (or arch, arc < 360) round the X axis: radius size.Y/2 to the tube's middle, the tube size.X long (along
      // X) and size.Z thick (radially).
      const n = clamp(Math.round(num(part.segments, 16)), 3, 64), arcD = clamp(num(part.arc, 360), 10, 360), R = sy, tl = sx, tt = sz;
      const full = arcD >= 359.999, steps = full ? n : n + 1;
      const a0 = (-arcD / 2 + 90) * D2R; // centred on the top (+Z)
      const rings = [];
      for (let i = 0; i < steps; i++) {
        const a = a0 + (arcD * D2R * i) / n, cy = Math.cos(a), cz = Math.sin(a);
        const pt = (dx, dr) => [dx, (R + dr) * cy, (R + dr) * cz];
        rings.push([pt(-tl, -tt), pt(tl, -tt), pt(tl, tt), pt(-tl, tt)]);
      }
      return ringShell(rings, full, "rg");
    }
    // box-like kinds: box, block, fin, sponson, wedge, plate. A box tapered at the top (taperX / taperY) and swept (top
    // shifted along X).
    const tx = num(part.taperX, 1), ty = num(part.taperY, 1), sw = num(part.sweep);
    const local = [[-sx, -sy, -sz], [sx, -sy, -sz], [sx, sy, -sz], [-sx, sy, -sz], [-sx * tx + sw, -sy * ty, sz], [sx * tx + sw, -sy * ty, sz], [sx * tx + sw, sy * ty, sz], [-sx * tx + sw, sy * ty, sz]];
    const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
    return quads.map((q, i) => ({ pts: dedupe(q.map((k) => local[k])), key: `bx:${i}` })).filter((f) => f.pts.length >= 3 && len(newell(f.pts)) > 1e-6);
  }
  // A strut: a prism of `segments` sides from `from` to `to` (game cm), size.Y wide and size.Z deep.
  function strutFaces(part) {
    const a = [num(part.from?.X), num(part.from?.Y), num(part.from?.Z)], b = [num(part.to?.X), num(part.to?.Y), num(part.to?.Z)];
    const d = sub(b, a); if (len(d) < 1e-3) return [];
    const X = norm(d);
    let up = Math.abs(X[2]) < 0.95 ? [0, 0, 1] : [1, 0, 0];
    const Y = norm(cross(up, X)), Z = cross(X, Y);
    const n = clamp(Math.round(num(part.segments, 4)), 3, 16), ry = num(part.size?.Y, 24) / 2, rz = num(part.size?.Z, 24) / 2;
    const ringAt = (o) => Array.from({ length: n }, (_, i) => { const t = Math.PI / n + (i * 2 * Math.PI) / n; return add(o, add(mul(Y, Math.cos(t) * ry), mul(Z, Math.sin(t) * rz))); });
    return ringShell([ringAt(a), ringAt(b)], false, "st");
  }
  // Copies of a part from its array: { kind: line | ring | spine, count, step: {X,Y,Z} (line), axisZ (ring centre's Z),
  // from / to (spine: X range), surface (spine: top | side | bottom), rotStep (degrees per copy), scaleStep (per copy) }
  function arrayCopies(part, hull) {
    const A = part.array;
    if (!A || num(A.count, 1) <= 1) return [Object.assign({}, part, { copy: 0 })];
    const n = clamp(Math.round(num(A.count, 1)), 1, 64);
    const out = [];
    const base = [num(part.pos?.X), num(part.pos?.Y), num(part.pos?.Z)];
    for (let i = 0; i < n; i++) {
      const c = clone(part); c.copy = i; delete c.array;
      const sc = 1 + num(A.scaleStep) * i;
      if (sc !== 1) c.size = { X: num(c.size.X) * sc, Y: num(c.size.Y) * sc, Z: num(c.size.Z) * sc };
      if (A.kind === "ring") {
        const zc = num(A.axisZ, 0), ang = (i * 360) / n;
        const a = ang * D2R, ry = base[1], rz = base[2] - zc;
        const y = ry * Math.cos(a) - rz * Math.sin(a), z = ry * Math.sin(a) + rz * Math.cos(a) + zc;
        c.pos = { X: base[0], Y: y, Z: z };
        c.rot = Object.assign({}, c.rot, { Roll: num(c.rot?.Roll) + ang });
      } else if (A.kind === "spine" && hull) {
        const x0 = num(A.from, base[0]), x1 = num(A.to, base[0] - 400);
        const x = n === 1 ? x0 : x0 + ((x1 - x0) * i) / (n - 1);
        const at = surfaceAt(hull, x, A.surface || "top");
        const sf = A.surface || "top";
        c.pos = sf === "side" ? { X: x, Y: at[1] + num(c.size?.Y, 0) / 2, Z: at[2] } : { X: x, Y: base[1], Z: at[2] + (sf === "bottom" ? -1 : 1) * num(c.size?.Z, 0) / 2 };
        c.rot = Object.assign({}, c.rot, { Yaw: num(c.rot?.Yaw) + num(A.rotStep) * i });
      } else {
        const st = A.step || { X: -100, Y: 0, Z: 0 };
        c.pos = { X: base[0] + num(st.X) * i, Y: base[1] + num(st.Y) * i, Z: base[2] + num(st.Z) * i };
        if (c.from && c.to) {
          c.from = { X: num(part.from.X) + num(st.X) * i, Y: num(part.from.Y) + num(st.Y) * i, Z: num(part.from.Z) + num(st.Z) * i };
          c.to = { X: num(part.to.X) + num(st.X) * i, Y: num(part.to.Y) + num(st.Y) * i, Z: num(part.to.Z) + num(st.Z) * i };
        }
        c.rot = Object.assign({}, c.rot, { Yaw: num(c.rot?.Yaw) + num(A.rotStep) * i });
      }
      out.push(c);
    }
    return out;
  }
  // The main hull's surface at x, in the designer's (unstyled) space: [x, half width (top / bottom: 0), z of the top,
  // bottom or centre]. Interpolates between the two stations either side of x.
  function surfaceAt(hull, x, surface = "top") {
    if (baseOf(hull)) {
      // a model hull: its cut at x; the top and bottom where the cut crosses the centreline (else its highest and lowest)
      const segs = sliceFaces(baseLocalFaces(hull), x);
      if (!segs.length) return [x, 0, 0];
      const zs = [];
      let yMax = -Infinity, zAt = 0, zLo = Infinity, zHi = -Infinity;
      for (const [a, b] of segs) {
        for (const p of [a, b]) { zLo = Math.min(zLo, p[1]); zHi = Math.max(zHi, p[1]); if (p[0] > yMax) { yMax = p[0]; zAt = p[1]; } }
        if ((a[0] <= 0 && b[0] >= 0) || (a[0] >= 0 && b[0] <= 0)) zs.push(Math.abs(b[0] - a[0]) < 1e-9 ? Math.max(a[1], b[1]) : a[1] + (b[1] - a[1]) * (-a[0] / (b[0] - a[0])));
      }
      if (surface === "side") return [x, yMax, zAt];
      if (surface === "bottom") return [x, 0, zs.length ? Math.min(...zs) : zLo];
      return [x, 0, zs.length ? Math.max(...zs) : zHi];
    }
    const st = hull.stations.slice().sort((a, b) => num(a.x) - num(b.x));
    if (!st.length) return [x, 0, 0];
    let a = st[0], b = st[st.length - 1];
    for (let i = 0; i + 1 < st.length; i++) if (x >= num(st[i].x) && x <= num(st[i + 1].x)) { a = st[i]; b = st[i + 1]; break; }
    const t = num(b.x) === num(a.x) ? 0 : clamp((x - num(a.x)) / (num(b.x) - num(a.x)), 0, 1);
    const L = (k, d = 0) => num(a[k], d) + (num(b[k], d) - num(a[k], d)) * t;
    const w = L("w"), h = L("h"), z = L("z");
    if (surface === "side") return [x, w / 2, z];
    if (surface === "bottom") return [x, 0, z - h / 2];
    return [x, 0, z + h / 2];
  }
  // A part's faces in game space (each copy of its array, and the mirror of each when mirrored). The overall style
  // scales apply (scale: the hull, for styleScalePoint).
  function partFaces(part, hull) {
    const out = [];
    const S = hull ? styleOf(hull) : STYLE_NEUTRAL;
    const scalePt = (p) => (hull ? styleScalePoint(hull, p) : p);
    for (const c of arrayCopies(part, hull)) {
      let faces;
      if (c.kind === "strut") {
        const cs = Object.assign({}, c, {
          from: (() => { const q = scalePt([num(c.from?.X), num(c.from?.Y), num(c.from?.Z)]); return { X: q[0], Y: q[1], Z: q[2] }; })(),
          to: (() => { const q = scalePt([num(c.to?.X), num(c.to?.Y), num(c.to?.Z)]); return { X: q[0], Y: q[1], Z: q[2] }; })(),
        });
        faces = strutFaces(cs).map((f) => ({ pts: f.pts, key: f.key }));
      } else {
        const sized = Object.assign({}, c, { size: { X: num(c.size?.X, 100) * S.length, Y: num(c.size?.Y, 100) * S.beam, Z: num(c.size?.Z, 100) * S.height } });
        if (c.kind === "ring") sized.size = { X: num(c.size?.X, 40) * S.length, Y: num(c.size?.Y, 300) * Math.min(S.beam, S.height), Z: num(c.size?.Z, 30) * Math.min(S.beam, S.height) };
        const R = Axes.rotatorToMatrix(c.rot || {});
        const ctr = scalePt([num(c.pos?.X), num(c.pos?.Y), num(c.pos?.Z)]);
        faces = partLocal(sized, c.kind === "mesh" ? meshOf(hull, c.mesh) : null).map((f) => ({ pts: f.pts.map((p) => add(ctr, matApply(R, p))), key: f.key }));
      }
      const tagged = (fs, m) => orientShell(fs.map((f) => ({ pts: m ? f.pts.map(mirrorY) : f.pts.slice(), src: "part", part: part.id, layer: part.layer || "Detail", key: `${part.id}#${c.copy}:${f.key}${m ? "m" : ""}`, mirrored: !!m, copy: c.copy })));
      out.push(...tagged(faces, false));
      const off = faces.some((f) => f.pts.some((p) => Math.abs(p[1]) > 1e-3));
      if (part.mirror && off) out.push(...tagged(faces, true));
    }
    return out;
  }

  // ---------------------------------------------------------------- bodies
  // A body's stations (the overall style scales applied), lofted in its own frame, then rotated and moved into place.
  function bodyFaces(body, hull) {
    const S = hull ? styleOf(hull) : STYLE_NEUTRAL;
    const st = body.stations.map((s) => Object.assign({}, s, { x: num(s.x) * S.length, w: num(s.w) * S.beam, h: num(s.h) * S.height, z: num(s.z) * S.height, y: num(s.y) * S.beam }));
    if (body.followSpine) spinePitches(st).forEach((p, i) => { st[i].pitch = p; });
    const local = loftStations(st, { sides: body.sides, asymmetric: body.symmetric === false, src: "body", keyPrefix: body.id + ":" });
    const R = Axes.rotatorToMatrix(body.rot || {});
    const c = hull ? styleScalePoint(hull, [num(body.pos?.X), num(body.pos?.Y), num(body.pos?.Z)]) : [num(body.pos?.X), num(body.pos?.Y), num(body.pos?.Z)];
    const world = local.map((f) => ({ pts: f.pts.map((p) => add(c, matApply(R, p))), key: f.key }));
    const tag = (fs, m) => orientShell(fs.map((f) => ({ pts: m ? f.pts.map(mirrorY) : f.pts.slice(), src: "body", body: body.id, layer: body.layer || "Structure", key: f.key + (m ? "m" : ""), mirrored: !!m })));
    const out = tag(world, false);
    if (body.mirror && Math.abs(c[1]) > 1e-3) out.push(...tag(world, true));
    return out;
  }
  // Each station's ring as drawn in the view (world space), for the main hull and every body: [{ owner, id, ring,
  // top, centre, station }]
  function stationRings(hull) {
    const out = [];
    const K = clamp(Math.round(num(hull.sides, 8) / 2) * 2, 4, 32);
    const eff = baseOf(hull) ? [] : effectiveStations(hull), asym = hull.symmetric === false, S = styleOf(hull);
    eff.forEach((e, i) => {
      const r = ring(e, K, { asymmetric: asym, fullness: S.fullness });
      out.push({ owner: null, id: hull.stations[i].id, ring: r, top: [e.x, asym ? num(e.y) : 0, Math.max(...r.map((p) => p[2]))], centre: [e.x, asym ? num(e.y) : 0, e.z], station: e, sides: K, asymmetric: asym });
    });
    for (const b of hull.bodies) {
      const Kb = clamp(Math.round(num(b.sides, 8) / 2) * 2, 4, 32);
      const st = b.stations.map((s) => Object.assign({}, s, { x: num(s.x) * S.length, w: num(s.w) * S.beam, h: num(s.h) * S.height, z: num(s.z) * S.height, y: num(s.y) * S.beam }));
      if (b.followSpine) spinePitches(st).forEach((p, i) => { st[i].pitch = p; });
      const R = Axes.rotatorToMatrix(b.rot || {}), c = styleScalePoint(hull, [num(b.pos?.X), num(b.pos?.Y), num(b.pos?.Z)]);
      const tw = (p) => add(c, matApply(R, p));
      st.forEach((e, i) => {
        const r = ring(e, Kb, { asymmetric: b.symmetric === false }).map(tw);
        out.push({ owner: b.id, id: b.stations[i].id, ring: r, top: r.reduce((m, p) => (p[2] > m[2] ? p : m), r[0]), centre: tw([e.x, 0, e.z]), station: e, sides: Kb, rot: R, origin: c, asymmetric: b.symmetric === false });
      });
    }
    return out;
  }

  // ---------------------------------------------------------------- engines
  // Each engine's keep-out box: from the stern of the main hull (or its body) forward, centred on (Y, Z). A mirrored
  // engine off the centreline has a twin.
  function engineBoxes(hull) {
    const out = [];
    const S = styleOf(hull);
    let mainAft = 0;
    if (baseOf(hull)) { let m = Infinity; for (const f of baseFaces(hull)) for (const p of f.pts) m = Math.min(m, p[0]); mainAft = Number.isFinite(m) ? m : 0; }
    else { const eff = effectiveStations(hull); mainAft = eff.length ? Math.min(...eff.map((s) => num(s.x))) : 0; }
    for (const e of hull.engines || []) {
      if (!e.enabled) continue;
      let aft = mainAft, yc = num(e.Y) * S.beam, zc = num(e.Z) * S.height;
      if (e.body) {
        const b = hull.bodies.find((x) => x.id === e.body);
        if (b && b.stations.length) {
          const R = Axes.rotatorToMatrix(b.rot || {}), c = styleScalePoint(hull, [num(b.pos?.X), num(b.pos?.Y), num(b.pos?.Z)]);
          const last = b.stations.reduce((m, s) => (num(s.x) < num(m.x) ? s : m), b.stations[0]);
          const p = add(c, matApply(R, [num(last.x) * S.length, 0, num(last.z) * S.height]));
          aft = p[0]; yc = p[1] + num(e.Y) * S.beam; zc = p[2] + num(e.Z) * S.height;
        }
      }
      const W = num(e.width) * S.beam, H = num(e.height) * S.height, Ln = num(e.length) * S.length;
      const box = (y) => ({ id: e.id, name: e.name, min: [aft - 1, y - W / 2, zc - H / 2], max: [aft + Ln, y + W / 2, zc + H / 2], aft, y, z: zc });
      out.push(box(yc));
      if (e.mirror && Math.abs(yc) > 1e-3) out.push(Object.assign(box(-yc), { twin: true }));
    }
    return out;
  }
  const engineBox = (hull) => engineBoxes(hull)[0] || null;
  const inBox = (p, b, pad = 0) => p[0] >= b.min[0] - pad && p[0] <= b.max[0] + pad && p[1] >= b.min[1] - pad && p[1] <= b.max[1] + pad && p[2] >= b.min[2] - pad && p[2] <= b.max[2] + pad;
  // Engine sockets: the first is EngineSocket (as the game's ShipClass expects), the rest EngineSocket_02, _03 ...
  function engineSockets(hull) {
    return engineBoxes(hull).map((b, i) => ({ Name: i === 0 ? "EngineSocket" : `EngineSocket_${String(i + 1).padStart(2, "0")}`, Location: { X: tidy(b.aft), Y: tidy(b.y), Z: tidy(b.z) }, Rotation: { Pitch: 0, Yaw: 0, Roll: 0 } }));
  }
  const engineSocket = (hull) => engineSockets(hull)[0] || null;

  // Every face of the blockout before sockets are cut, with its plane: n (unit), frame, 2D outline, flatness.
  function buildFaces(hull) {
    const S = styleOf(hull);
    const faces = baseOf(hull) ? baseFaces(hull) : loftStations(effectiveStations(hull), { sides: hull.sides, asymmetric: hull.symmetric === false, fullness: S.fullness, src: "hull" });
    for (const f of faces) f.layer = "Structure";
    for (const b of hull.bodies || []) faces.push(...bodyFaces(b, hull));
    for (const p of hull.parts) faces.push(...partFaces(p, hull));
    faces.forEach((f, i) => {
      f.index = i;
      const nn = newell(f.pts);
      f.area = len(nn) / 2;
      f.n = norm(nn);
      f.c = centroid(f.pts);
      f.frame = frameOf(f.n);
      f.poly = f.pts.map((p) => to2(f.frame, f.c, p));
      f.bend = Math.max(...f.pts.map((p) => Math.abs(dot(sub(p, f.c), f.n))));
    });
    return faces;
  }
  // The main hull's faces alone (tests, the station view).
  const loftFaces = (hull) => loftStations(effectiveStations(hull), { sides: hull.sides, asymmetric: hull.symmetric === false, fullness: styleOf(hull).fullness, src: "hull" });

  // ---------------------------------------------------------------- reference underlay (an OBJ, e.g. a converted EVE hull)
  // parseOBJ: positions and triangles (polygons fanned). Only v and f lines are read.
  function parseOBJ(text) {
    const V = [], F = [];
    for (const line of String(text).split(/\r?\n/)) {
      if (line.startsWith("v ")) { const p = line.split(/\s+/); V.push(+p[1], +p[2], +p[3]); }
      else if (line.startsWith("f ")) {
        const ix = line.trim().split(/\s+/).slice(1).map((t) => { const k = parseInt(t, 10); return k < 0 ? V.length / 3 + k : k - 1; });
        for (let i = 1; i + 1 < ix.length; i++) F.push(ix[0], ix[i], ix[i + 1]);
      }
    }
    return { V: Float64Array.from(V), F: Uint32Array.from(F) };
  }
  // The reference's triangles in game space. ref: { scale, offset: {X,Y,Z}, yaw, flip, axes: "eve" | "game" }. EVE models
  // are Y up, length along Z, in about metres: game X = EVE Z, Y = EVE X, Z = EVE Y, x 100 cm.
  function refTris(obj, ref) {
    const r = ref || {};
    const s = num(r.scale, 1) * (r.axes === "game" ? 1 : 100), o = [num(r.offset?.X), num(r.offset?.Y), num(r.offset?.Z)];
    const yaw = num(r.yaw) * D2R, cy = Math.cos(yaw), sy = Math.sin(yaw), flip = r.flip ? -1 : 1;
    const P = new Float64Array(obj.V.length);
    for (let i = 0; i < obj.V.length; i += 3) {
      let x, y, z;
      if (r.axes === "game") { x = obj.V[i]; y = obj.V[i + 1]; z = obj.V[i + 2]; }
      else { x = obj.V[i + 2]; y = obj.V[i]; z = obj.V[i + 1]; }
      x *= s * flip; y *= s * flip; z *= s;
      P[i] = o[0] + x * cy - y * sy; P[i + 1] = o[1] + x * sy + y * cy; P[i + 2] = o[2] + z;
    }
    return { P, F: obj.F };
  }
  function refBounds(rt) {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < rt.P.length; i += 3) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], rt.P[i + a]); mx[a] = Math.max(mx[a], rt.P[i + a]); }
    return { min: mn, max: mx };
  }
  // The reference cut at x: segments [[y, z], [y, z]] where triangles cross the plane.
  function refSlice(rt, x) {
    const segs = [], P = rt.P, F = rt.F;
    for (let t = 0; t < F.length; t += 3) {
      const ids = [F[t], F[t + 1], F[t + 2]], pts = ids.map((k) => [P[k * 3], P[k * 3 + 1], P[k * 3 + 2]]);
      const d = pts.map((p) => p[0] - x);
      if ((d[0] > 0 && d[1] > 0 && d[2] > 0) || (d[0] < 0 && d[1] < 0 && d[2] < 0)) continue;
      const hits = [];
      for (let i = 0; i < 3; i++) {
        const a = pts[i], b = pts[(i + 1) % 3], da = d[i], db = d[(i + 1) % 3];
        if ((da <= 0 && db > 0) || (da > 0 && db <= 0)) { const u = da / (da - db); hits.push([a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]); }
      }
      if (hits.length === 2) segs.push(hits);
    }
    return segs;
  }
  // A station fitted to the reference at x: the slice's width, height and centre, and (profile) a custom profile from
  // rays cast out from the centre on the starboard side, top to bottom, at the K/2 angles of a poly profile.
  function fitStation(rt, x, K, opts = {}) {
    const segs = refSlice(rt, x);
    if (!segs.length) return null;
    let ymax = 0, zmin = Infinity, zmax = -Infinity, ymin = Infinity, ymx = -Infinity;
    for (const s of segs) for (const [y, z] of s) { ymax = Math.max(ymax, Math.abs(y)); zmin = Math.min(zmin, z); zmax = Math.max(zmax, z); ymin = Math.min(ymin, y); ymx = Math.max(ymx, y); }
    const symmetric = opts.symmetric !== false;
    const yc = symmetric ? 0 : (ymin + ymx) / 2;
    const w = symmetric ? 2 * ymax : ymx - ymin, h = zmax - zmin, zc = (zmin + zmax) / 2;
    const st = { x: Math.round(x), y: Math.round(yc), z: Math.round(zc), w: Math.round(w), h: Math.round(h), top: 1, bottom: 1, pitch: 0 };
    if (opts.profile && w > 1 && h > 1) {
      const m = K / 2, cast = (sign) => {
        const out = [];
        for (let j = 0; j < m; j++) {
          const t = Math.PI / 2 - Math.PI / K - (j * 2 * Math.PI) / K; // same angles as polyHalf
          const dir = [Math.cos(t) * sign * (w / 2), Math.sin(t) * (h / 2)];
          const dl = Math.hypot(dir[0], dir[1]), d = [dir[0] / dl, dir[1] / dl];
          let best = 0;
          for (const [a, b] of segs) {
            const e = [b[0] - a[0], b[1] - a[1]], den = d[0] * e[1] - d[1] * e[0];
            if (Math.abs(den) < 1e-12) continue;
            const ax = a[0] - yc, az = a[1] - zc;
            const tt = (ax * e[1] - az * e[0]) / den, u = (ax * d[1] - az * d[0]) / den;
            if (tt > 0 && u >= -1e-9 && u <= 1 + 1e-9) best = Math.max(best, tt);
          }
          const py = (d[0] * best) * sign, pz = d[1] * best;
          out.push([tidy(clamp(py / (w / 2), 0, 1), 3), tidy(clamp(pz / (h / 2), -1, 1), 3)]);
        }
        return out;
      };
      st.shape = "custom"; st.pts = cast(1);
      if (!symmetric) st.ptsPort = cast(-1);
    }
    return st;
  }
  // n stations fitted along the reference, bow first, the ends inset by 3% of its length.
  function fitStations(rt, n, K, opts = {}) {
    const b = refBounds(rt), x0 = b.min[0], x1 = b.max[0], L = x1 - x0, inset = L * 0.03;
    const out = [];
    for (let i = 0; i < n; i++) {
      const x = x1 - inset - ((L - 2 * inset) * i) / Math.max(1, n - 1);
      const s = fitStation(rt, x, K, opts);
      if (s) out.push(Object.assign(newStation(s.x, s.w, s.h, s.z, s.shape || "poly"), s));
    }
    return out;
  }

  // ---------------------------------------------------------------- imported models (GLB / glTF, e.g. from Blender)
  // A model is read once, turned into game space and kept in the hull (hull.meshes): { id, name, V (flat [x, y, z...],
  // cm, centred on its bounding box), faces (polygons: index lists, wound out of the solid), size {X, Y, Z} (its
  // bounding box), tris (triangles read), open (edges with one face only: 0 for a closed shell), src (where it came
  // from, to reload it) }. A part of kind "mesh" places one (its size scales it), and hull.base may make one the main
  // hull in place of the lofted stations.
  const GLTF_COMP = { 5120: [1, 127], 5121: [1, 255], 5122: [2, 32767], 5123: [2, 65535], 5125: [4, 0], 5126: [4, 0] };
  const GLTF_N = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
  function b64bytes(s) { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  // count elements of n components from a buffer view.
  function gltfView(json, bufs, viewIx, byteOffset, comp, n, count, normalized) {
    const spec = GLTF_COMP[comp];
    if (!spec) throw new Error(`unsupported component type ${comp}`);
    const [size, max] = spec;
    const v = (json.bufferViews || [])[viewIx];
    if (!v) throw new Error(`buffer view ${viewIx} is missing`);
    const buf = bufs[v.buffer];
    if (!buf) throw new Error("a buffer the file points to wasn't found (a .gltf needs its .bin beside it)");
    const stride = v.byteStride || size * n, base = buf.byteOffset + num(v.byteOffset) + num(byteOffset);
    if (count > 0 && base + (count - 1) * stride + n * size > buf.byteOffset + buf.byteLength) throw new Error("an accessor runs past the end of its buffer");
    const dv = new DataView(buf.buffer);
    const get = { 5120: (o) => dv.getInt8(o), 5121: (o) => dv.getUint8(o), 5122: (o) => dv.getInt16(o, true), 5123: (o) => dv.getUint16(o, true), 5125: (o) => dv.getUint32(o, true), 5126: (o) => dv.getFloat32(o, true) }[comp];
    const out = new Float64Array(count * n);
    for (let i = 0; i < count; i++) for (let k = 0; k < n; k++) {
      let x = get(base + i * stride + k * size);
      if (normalized && max) x = Math.max(x / max, -1);
      out[i * n + k] = x;
    }
    return out;
  }
  function gltfAccessor(json, bufs, ix) {
    const a = (json.accessors || [])[ix];
    if (!a) throw new Error(`accessor ${ix} is missing`);
    const n = GLTF_N[a.type] || 1;
    const out = a.bufferView !== undefined ? gltfView(json, bufs, a.bufferView, a.byteOffset, a.componentType, n, a.count, a.normalized) : new Float64Array(a.count * n);
    const sp = a.sparse;
    if (sp && sp.count) {
      const idx = gltfView(json, bufs, sp.indices.bufferView, sp.indices.byteOffset, sp.indices.componentType, 1, sp.count, false);
      const val = gltfView(json, bufs, sp.values.bufferView, sp.values.byteOffset, a.componentType, n, sp.count, a.normalized);
      for (let i = 0; i < sp.count; i++) for (let k = 0; k < n; k++) out[idx[i] * n + k] = val[i * n + k];
    }
    return out;
  }
  // 4x4 matrices, column-major as glTF writes them.
  const m4mul = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };
  const m4det3 = (m) => m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
  function gltfNodeMatrix(nd) {
    if (Array.isArray(nd.matrix) && nd.matrix.length === 16) return nd.matrix.slice();
    const [x, y, z, w] = nd.rotation || [0, 0, 0, 1], [sx, sy, sz] = nd.scale || [1, 1, 1], [tx, ty, tz] = nd.translation || [0, 0, 0];
    return [
      (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
      2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
      2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
      tx, ty, tz, 1,
    ];
  }
  // One node's mesh in the file's world space (glTF: metres, Y up): positions V (flat) and triangles F (flat), wound
  // counter-clockwise seen from outside, as glTF has them. Points and lines are skipped.
  function gltfMeshAt(json, bufs, meshIx, M) {
    const mesh = (json.meshes || [])[meshIx];
    const V = [], F = [];
    if (!mesh) return { V, F };
    const flip = m4det3(M) < 0; // a mirrored node turns its triangles inside out
    for (const p of mesh.primitives || []) {
      const mode = p.mode === undefined ? 4 : p.mode;
      if (mode < 4 || !p.attributes || p.attributes.POSITION === undefined) continue;
      const pos = gltfAccessor(json, bufs, p.attributes.POSITION), nv = pos.length / 3, b0 = V.length / 3;
      for (let i = 0; i < nv; i++) {
        const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
        V.push(M[0] * x + M[4] * y + M[8] * z + M[12], M[1] * x + M[5] * y + M[9] * z + M[13], M[2] * x + M[6] * y + M[10] * z + M[14]);
      }
      const ix = p.indices !== undefined ? gltfAccessor(json, bufs, p.indices) : Float64Array.from({ length: nv }, (_, i) => i);
      const tri = (a, b, c) => { if (a >= nv || b >= nv || c >= nv) return; if (flip) F.push(b0 + a, b0 + c, b0 + b); else F.push(b0 + a, b0 + b, b0 + c); };
      if (mode === 4) for (let i = 0; i + 2 < ix.length; i += 3) tri(ix[i], ix[i + 1], ix[i + 2]);
      else if (mode === 5) for (let i = 0; i + 2 < ix.length; i++) { if (i % 2) tri(ix[i + 1], ix[i], ix[i + 2]); else tri(ix[i], ix[i + 1], ix[i + 2]); }
      else if (mode === 6) for (let i = 1; i + 1 < ix.length; i++) tri(ix[0], ix[i], ix[i + 1]);
    }
    return { V, F };
  }
  // The objects of a GLB or glTF: [{ name, V, F }] in the file's space, every node's transform applied. file: { bytes }
  // (a GLB) or { text, buffers: { uri: bytes } } (a .gltf and the external buffers it names).
  function readModel(file) {
    let json, bin = null;
    if (file.bytes) {
      const u8 = file.bytes instanceof Uint8Array ? file.bytes : new Uint8Array(file.bytes);
      const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
      if (u8.length < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error("not a GLB file");
      const jl = dv.getUint32(12, true);
      json = JSON.parse(new TextDecoder().decode(u8.subarray(20, 20 + jl)));
      if (28 + jl <= u8.length) { const bl = dv.getUint32(20 + jl, true); bin = u8.subarray(28 + jl, Math.min(u8.length, 28 + jl + bl)); }
    } else json = JSON.parse(file.text);
    for (const ext of json.extensionsRequired || []) if (/draco|meshopt/i.test(ext)) throw new Error(`The file is compressed (${ext}). Export it again from Blender with compression off.`);
    const bufs = (json.buffers || []).map((b, i) => {
      if (b.uri === undefined) return i === 0 ? bin : null;
      const m = /^data:[^,]*;base64,(.*)$/.exec(b.uri);
      if (m) return b64bytes(m[1]);
      return (file.buffers && file.buffers[b.uri]) || null;
    });
    const nodes = json.nodes || [], out = [];
    const sc = (json.scenes || [])[json.scene || 0];
    let roots = sc && sc.nodes;
    if (!roots) { const kids = new Set(nodes.flatMap((n) => n.children || [])); roots = nodes.map((_, i) => i).filter((i) => !kids.has(i)); }
    const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const seen = new Set();
    const visit = (i, parent) => {
      const nd = nodes[i]; if (!nd || seen.has(i)) return; seen.add(i);
      const M = m4mul(parent, gltfNodeMatrix(nd));
      if (nd.mesh !== undefined) {
        const o = gltfMeshAt(json, bufs, nd.mesh, M);
        if (o.F.length) out.push({ name: nd.name || ((json.meshes || [])[nd.mesh] || {}).name || `Object ${out.length + 1}`, V: o.V, F: o.F });
      }
      for (const c of nd.children || []) visit(c, M);
    };
    for (const r of roots) visit(r, I);
    return out;
  }
  // Blender's axes for the model's front (it's Z up either way). glTF stores Blender (x, y, z) as (x, z, -y).
  const MODEL_FORWARD = { "+X": [1, 0, 0], "-X": [-1, 0, 0], "+Y": [0, 1, 0], "-Y": [0, -1, 0] };
  // Positions in the file's space (glTF: metres, Y up) into game cm: X the model's front, Y its right (front x up), Z up.
  // With the front on Blender's +X this is exactly how this tool's own GLB export reads back. The change of axes is a
  // mirror (the game's axes are left-handed), so triangles are turned round to stay wound out of the solid.
  function modelToGame(V, F, opts = {}) {
    const f = MODEL_FORWARD[opts.forward] || MODEL_FORWARD["+X"], r = cross(f, [0, 0, 1]);
    const s = (opts.units === "cm" ? 1 : 100) * (num(opts.scale, 1) > 0 ? num(opts.scale, 1) : 1);
    const P = new Float64Array(V.length);
    for (let i = 0; i < V.length; i += 3) {
      const b = [V[i], -V[i + 2], V[i + 1]];
      P[i] = dot(b, f) * s; P[i + 1] = dot(b, r) * s; P[i + 2] = b[2] * s;
    }
    const T = new Uint32Array(F.length);
    for (let i = 0; i < F.length; i += 3) { T[i] = F[i]; T[i + 1] = F[i + 2]; T[i + 2] = F[i + 1]; }
    return { P, F: T };
  }
  // Triangles (game cm) into a model: points welded (0.01 cm), degenerate triangles dropped, turned out if the whole is
  // inside out, open edges counted, and flat neighbouring triangles merged into polygons (so a flat panel is one face a
  // socket can be cut into, as on a lofted hull). Returns { mesh, centre } (centre: where the model's box centre was).
  function meshFromTris(name, P, F) {
    const q = 100, map = new Map(), V = [], remap = new Int32Array(P.length / 3);
    for (let i = 0; i < P.length / 3; i++) {
      const k = Math.round(P[i * 3] * q) + "," + Math.round(P[i * 3 + 1] * q) + "," + Math.round(P[i * 3 + 2] * q);
      let j = map.get(k);
      if (j === undefined) { j = V.length; map.set(k, j); V.push([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]); }
      remap[i] = j;
    }
    let T = [];
    const seenTri = new Set();
    for (let t = 0; t + 2 < F.length; t += 3) {
      const a = remap[F[t]], b = remap[F[t + 1]], c = remap[F[t + 2]];
      if (a === b || b === c || a === c) continue;
      const nn = cross(sub(V[b], V[a]), sub(V[c], V[a]));
      if (len(nn) < 1e-6) continue;
      const r = a < b && a < c ? [a, b, c] : b < c ? [b, c, a] : [c, a, b], k = r.join(","); // same winding, same key
      if (seenTri.has(k)) continue; seenTri.add(k);
      T.push([a, b, c]);
    }
    let vol = 0;
    for (const [a, b, c] of T) vol += dot(V[a], cross(V[b], V[c]));
    if (vol < 0) T = T.map(([a, b, c]) => [a, c, b]);
    // edges: directed a>b -> triangle; open = undirected edges not used exactly twice
    const ekey = (a, b) => a + ">" + b, dir = new Map(), und = new Map();
    T.forEach((t, i) => { for (let e = 0; e < 3; e++) { const a = t[e], b = t[(e + 1) % 3]; dir.set(ekey(a, b), i); const u = a < b ? a + "," + b : b + "," + a; und.set(u, (und.get(u) || 0) + 1); } });
    let open = 0; for (const c of und.values()) if (c !== 2) open++;
    // flat regions: flood fill from a seed across shared edges while a neighbour lies in the seed's plane
    const tn = T.map(([a, b, c]) => norm(cross(sub(V[b], V[a]), sub(V[c], V[a]))));
    const group = new Int32Array(T.length).fill(-1), groups = [];
    const COS = Math.cos(0.5 * D2R), TOL = 0.05;
    for (let s = 0; s < T.length; s++) {
      if (group[s] >= 0) continue;
      const g = groups.length, list = [s], n0 = tn[s], o0 = V[T[s][0]];
      group[s] = g;
      for (let k = 0; k < list.length; k++) {
        const t = T[list[k]];
        for (let e = 0; e < 3; e++) {
          const nb = dir.get(ekey(t[(e + 1) % 3], t[e]));
          if (nb === undefined || group[nb] >= 0 || dot(tn[nb], n0) < COS) continue;
          if (T[nb].some((v) => Math.abs(dot(sub(V[v], o0), n0)) > TOL)) continue;
          group[nb] = g; list.push(nb);
        }
      }
      groups.push(list);
    }
    const faces = [];
    const asTris = (list) => { for (const i of list) faces.push(T[i].slice()); };
    for (const list of groups) {
      if (list.length === 1) { asTris(list); continue; }
      // boundary: a triangle edge whose twin isn't in the group; one simple loop becomes a polygon
      const inG = new Set(list), next = new Map();
      let bad = false, area = 0;
      for (const i of list) {
        const t = T[i];
        area += len(cross(sub(V[t[1]], V[t[0]]), sub(V[t[2]], V[t[0]]))) / 2;
        for (let e = 0; e < 3; e++) {
          const a = t[e], b = t[(e + 1) % 3], tw = dir.get(ekey(b, a));
          if (tw !== undefined && inG.has(tw)) continue;
          if (next.has(a)) bad = true;
          next.set(a, b);
        }
      }
      if (bad || !next.size) { asTris(list); continue; }
      const start = next.keys().next().value, loop = [start];
      for (let v = next.get(start), guard = 0; v !== start && v !== undefined && guard <= next.size; v = next.get(v), guard++) loop.push(v);
      if (loop.length !== next.size || next.get(loop[loop.length - 1]) !== start) { asTris(list); continue; }
      // drop points where the outline runs straight on
      let poly = loop.slice();
      for (let changed = true; changed && poly.length > 3;) {
        changed = false;
        for (let i = 0; i < poly.length && poly.length > 3; i++) {
          const a = V[poly[(i + poly.length - 1) % poly.length]], b = V[poly[i]], c = V[poly[(i + 1) % poly.length]];
          const u = sub(b, a), w = sub(c, b);
          if (dot(u, w) > 0 && len(cross(u, w)) <= 1e-5 * len(u) * len(w)) { poly.splice(i, 1); changed = true; i--; }
        }
      }
      const fr = frameOf(tn[list[0]]), pts = poly.map((k) => to2(fr, V[poly[0]], V[k]));
      const tri = area2(pts) > 0 ? triangulate(pts) : [];
      const got = tri.reduce((s, t) => s + Math.abs(area2([pts[t[0]], pts[t[1]], pts[t[2]]])), 0);
      if (poly.length < 3 || area2(pts) <= 0 || Math.abs(got - area) > Math.max(1e-3, area * 0.005)) { asTris(list); continue; }
      faces.push(poly);
    }
    // keep the points used, centred on the bounding box
    const used = new Map(), out = [];
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const f of faces) for (const k of f) if (!used.has(k)) { used.set(k, out.length); out.push(V[k]); for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], V[k][a]); mx[a] = Math.max(mx[a], V[k][a]); } }
    if (!out.length) return null;
    const c = [0, 1, 2].map((a) => (mn[a] + mx[a]) / 2);
    const flat = [];
    for (const p of out) flat.push(tidy(p[0] - c[0], 2), tidy(p[1] - c[1], 2), tidy(p[2] - c[2], 2));
    const mesh = {
      id: newId("ms"), name: name || "Model", V: flat, faces: faces.map((f) => f.map((k) => used.get(k))),
      size: { X: tidy(mx[0] - mn[0], 2), Y: tidy(mx[1] - mn[1], 2), Z: tidy(mx[2] - mn[2], 2) }, tris: T.length, open,
    };
    return { mesh, centre: c.map((v) => tidy(v, 2)) };
  }
  // A model file into models ready to place: [{ name, mesh, centre }] in game cm. opts: { forward ("+X" | "-X" | "+Y" |
  // "-Y", Blender's axis the model's front faces), units ("m" | "cm"), scale, merge (all objects as one model), only
  // (just the object with this name) }.
  function importModel(file, opts = {}) {
    let objs = readModel(file);
    if (opts.only) objs = objs.filter((o) => o.name === opts.only);
    if (!objs.length) throw new Error(opts.only ? `The file has no object named ${opts.only} any more.` : "The file has no triangle meshes in it.");
    if (opts.merge && objs.length > 1) {
      const V = [], F = [];
      for (const o of objs) { const b = V.length / 3; for (const v of o.V) V.push(v); for (const k of o.F) F.push(k + b); }
      objs = [{ name: opts.name || objs[0].name, V, F }];
    }
    const out = [];
    for (const o of objs) {
      const g = modelToGame(o.V, o.F, opts);
      const m = meshFromTris(o.name, g.P, g.F);
      if (m) out.push({ name: o.name, mesh: m.mesh, centre: m.centre });
    }
    if (!out.length) throw new Error("The file's meshes have no area (every triangle is degenerate).");
    return out;
  }
  const meshOf = (hull, id) => (hull && hull.meshes || []).find((m) => m.id === id) || null;
  // A model's faces in its own frame, stretched to size (each axis its own scale), as partLocal gives them.
  function meshLocal(mesh, size) {
    if (!mesh) return [];
    const k = (a) => { const ms = num(mesh.size && mesh.size[a]); return ms > 1e-6 ? num(size && size[a], ms) / ms : 1; };
    const kx = k("X"), ky = k("Y"), kz = k("Z"), V = mesh.V;
    return mesh.faces.map((f, i) => ({ pts: dedupe(f.map((j) => [V[j * 3] * kx, V[j * 3 + 1] * ky, V[j * 3 + 2] * kz])), key: `ms:${i}` })).filter((f) => f.pts.length >= 3 && len(newell(f.pts)) > 1e-6);
  }
  // The main hull from a model (hull.base: { mesh, pos, rot, size }), or null when the hull is lofted from its stations.
  function baseOf(hull) {
    const b = hull && hull.base;
    if (!b || !b.mesh) return null;
    const m = meshOf(hull, b.mesh);
    return m ? { base: b, mesh: m } : null;
  }
  // Its faces in the designer's space (before the style knobs).
  function baseLocalFaces(hull) {
    const bm = baseOf(hull); if (!bm) return [];
    const R = Axes.rotatorToMatrix(bm.base.rot || {}), c = [num(bm.base.pos?.X), num(bm.base.pos?.Y), num(bm.base.pos?.Z)];
    return meshLocal(bm.mesh, bm.base.size || bm.mesh.size).map((f) => ({ pts: f.pts.map((p) => add(c, matApply(R, p))), key: "base:" + f.key }));
  }
  // The X range of the model hull (designer's space), from its box's corners.
  function baseXRange(hull) {
    const bm = baseOf(hull); if (!bm) return null;
    const sz = bm.base.size || bm.mesh.size, R = Axes.rotatorToMatrix(bm.base.rot || {});
    const xs = [];
    for (const a of [-1, 1]) for (const b of [-1, 1]) for (const c of [-1, 1]) xs.push(num(bm.base.pos?.X) + matApply(R, [a * num(sz.X) / 2, b * num(sz.Y) / 2, c * num(sz.Z) / 2])[0]);
    return [Math.min(...xs), Math.max(...xs)];
  }
  // Its faces in game space: the style's overall scales and keel shift apply (the knobs that shape stations don't).
  function baseFaces(hull) {
    const f = styleFrame(hull);
    return orientShell(baseLocalFaces(hull).map((x) => ({ pts: x.pts.map((p) => styleScalePoint(hull, p, f)), src: "hull", layer: "Structure", key: x.key })));
  }
  // Every model the hull uses: its parts, its base (and the one it had before going back to stations), and those its
  // snapshots would bring back.
  function meshesUsed(hull) {
    const ids = new Set();
    const scan = (h) => { if (!h) return; for (const p of h.parts || []) if (p.kind === "mesh" && p.mesh) ids.add(p.mesh); if (h.base && h.base.mesh) ids.add(h.base.mesh); if (h.lastBase && h.lastBase.mesh) ids.add(h.lastBase.mesh); };
    scan(hull);
    for (const s of hull.snapshots || []) scan(s.data);
    return ids;
  }
  // Drop the models nothing uses any more (a deleted part's). Returns how many went.
  function pruneMeshes(hull) {
    const used = meshesUsed(hull), before = (hull.meshes || []).length;
    hull.meshes = (hull.meshes || []).filter((m) => used.has(m.id));
    return before - hull.meshes.length;
  }
  // A part placing a model: its centre at pos, its box's size, unrotated.
  function newMeshPart(mesh, pos, o = {}) {
    return Object.assign({ id: newId("pt"), name: mesh.name || "Model", kind: "mesh", mesh: mesh.id, pos: { X: tidy(num(pos[0]), 2), Y: tidy(num(pos[1]), 2), Z: tidy(num(pos[2]), 2) }, size: clone(mesh.size), rot: { Pitch: 0, Yaw: 0, Roll: 0 }, mirror: false, layer: "Detail", group: "" }, o);
  }
  // The cut through some faces at x: segments [[y, z], [y, z]].
  function sliceFaces(faces, x) {
    const segs = [];
    for (const f of faces) {
      const hits = [];
      for (let i = 0; i < f.pts.length; i++) {
        const a = f.pts[i], b = f.pts[(i + 1) % f.pts.length], da = a[0] - x, db = b[0] - x;
        if ((da <= 0 && db > 0) || (da > 0 && db <= 0)) { const u = da / (da - db); hits.push([a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]); }
      }
      for (let i = 0; i + 1 < hits.length; i += 2) segs.push([hits[i], hits[i + 1]]);
    }
    return segs;
  }

  // ---------------------------------------------------------------- library pieces (the kitbash palette)
  // A piece: parts and bodies in a frame whose origin sits on the hull and whose Z points out of it (and the models its
  // mesh parts place).
  function makePiece(name, items) {
    const P = { id: newId("pc"), name, parts: clone(items.parts || []), bodies: clone(items.bodies || []) };
    if (items.meshes && items.meshes.length) P.meshes = clone(items.meshes);
    return P;
  }
  // A piece's parts and bodies placed at point p on a surface with normal n (game space): copies with new ids, their
  // positions and rotations turned so the piece's Z follows n (and its X the ship's X as near as it can).
  function placePiece(hull, piece, p, n, opts = {}) {
    const Z = norm(n);
    let X = sub([1, 0, 0], mul(Z, Z[0]));
    if (len(X) < 0.2) X = sub([0, 0, 1], mul(Z, Z[2]));
    X = norm(X);
    const Y = cross(Z, X);
    const A = matCols(X, Y, Z);
    const at = (q) => add(p, matApply(A, [num(q.X), num(q.Y), num(q.Z)]));
    const V = (a) => ({ X: tidy(a[0]), Y: tidy(a[1]), Z: tidy(a[2]) });
    const mirror = opts.mirror !== undefined ? opts.mirror : Math.abs(p[1]) > 1;
    const group = opts.group || safeName(piece.name) + "_" + Math.random().toString(36).slice(2, 5);
    const parts = (piece.parts || []).map((src) => {
      const c = clone(src); c.id = newId("pt");
      c.pos = V(at(c.pos || {}));
      if (c.from) c.from = V(at(c.from));
      if (c.to) c.to = V(at(c.to));
      c.rot = rotatorOf(matMul(A, Axes.rotatorToMatrix(c.rot || {})));
      c.mirror = mirror; c.group = group;
      return c;
    });
    const bodies = (piece.bodies || []).map((src) => {
      const c = clone(src); c.id = newId("bd");
      for (const s of c.stations) s.id = newId("st");
      c.pos = V(at(c.pos || {}));
      c.rot = rotatorOf(matMul(A, Axes.rotatorToMatrix(c.rot || {})));
      c.mirror = mirror;
      return c;
    });
    hull.parts.push(...parts); hull.bodies.push(...bodies);
    hull.meshes = hull.meshes || [];
    for (const m of piece.meshes || []) if (!meshOf(hull, m.id)) hull.meshes.push(clone(m));
    return { parts, bodies, group };
  }
  // Parts and bodies of the hull saved as a piece, moved so `origin` (game cm) is the piece's origin (no rotation).
  function pieceFrom(hull, name, partIds, bodyIds, origin) {
    const o = origin || [0, 0, 0];
    const rel = (q) => ({ X: tidy(num(q.X) - o[0]), Y: tidy(num(q.Y) - o[1]), Z: tidy(num(q.Z) - o[2]) });
    const parts = hull.parts.filter((x) => partIds.includes(x.id)).map((x) => { const c = clone(x); c.pos = rel(c.pos); if (c.from) c.from = rel(c.from); if (c.to) c.to = rel(c.to); c.mirror = false; c.group = ""; return c; });
    const bodies = hull.bodies.filter((x) => bodyIds.includes(x.id)).map((x) => { const c = clone(x); c.pos = rel(c.pos); c.mirror = false; return c; });
    const meshes = [...new Set(parts.filter((p) => p.kind === "mesh").map((p) => p.mesh))].map((id) => meshOf(hull, id)).filter(Boolean);
    return makePiece(name, { parts, bodies, meshes });
  }
  // The starter pieces (their own frames: origin on the hull, Z out of it).
  function starterPieces() {
    const P = (kind, o) => Object.assign(newPart(kind, { X: 0, Y: 0, Z: 0 }), o);
    return [
      makePiece("Engine nozzle", { parts: [P("cylinder", { name: "Nozzle", pos: { X: -60, Y: 0, Z: 50 }, size: { X: 120, Y: 70, Z: 70 }, radius2: 1.3, segments: 10, layer: "Detail" })] }),
      makePiece("Turret barbette", { parts: [P("cylinder", { name: "Barbette", pos: { X: 0, Y: 0, Z: 20 }, rot: { Pitch: 90, Yaw: 0, Roll: 0 }, size: { X: 40, Y: 90, Z: 90 }, segments: 8, layer: "Detail" })] }),
      makePiece("Cargo container", { parts: [P("box", { name: "Container", pos: { X: 0, Y: 0, Z: 45 }, size: { X: 240, Y: 90, Z: 90 }, layer: "Detail" })] }),
      makePiece("Armour plate", { parts: [P("plate", { name: "Armour plate", pos: { X: 0, Y: 0, Z: 6 }, size: { X: 200, Y: 120, Z: 10 }, layer: "Detail" })] }),
      makePiece("Fin", { parts: [P("curvedFin", { name: "Fin", pos: { X: 0, Y: 0, Z: 90 }, size: { X: 200, Y: 12, Z: 180 }, layer: "Detail" })] }),
      makePiece("Truss segment", { parts: [
        P("strut", { name: "Truss A", from: { X: -100, Y: 0, Z: 0 }, to: { X: 100, Y: 0, Z: 80 }, size: { X: 16, Y: 16, Z: 16 }, layer: "Greebles" }),
        P("strut", { name: "Truss B", from: { X: 100, Y: 0, Z: 0 }, to: { X: -100, Y: 0, Z: 80 }, size: { X: 16, Y: 16, Z: 16 }, layer: "Greebles" }),
        P("strut", { name: "Truss top", from: { X: -100, Y: 0, Z: 80 }, to: { X: 100, Y: 0, Z: 80 }, size: { X: 16, Y: 16, Z: 16 }, layer: "Greebles" }),
      ] }),
      makePiece("Ring frame", { parts: [P("ring", { name: "Ring frame", pos: { X: 0, Y: 0, Z: 0 }, size: { X: 40, Y: 400, Z: 30 }, arc: 200, segments: 12, layer: "Structure" })] }),
      makePiece("Radiator fins", { parts: [P("plate", { name: "Radiator", pos: { X: 0, Y: 0, Z: 60 }, size: { X: 20, Y: 4, Z: 110 }, taperX: 1, taperY: 1, layer: "Greebles", array: { kind: "line", count: 6, step: { X: -40, Y: 0, Z: 0 } } })] }),
    ];
  }

  // ---------------------------------------------------------------- triangle budget
  function triBudget(hull, S) { const t = (S && S.triBudget) || TRI_BUDGET; return num(t[hull.class], num(t.Other, 3000)); }

  // ---------------------------------------------------------------- ray casting
  // Every face's triangles in one group with a bounding volume hierarchy, so a ray only tests the few triangles near
  // it (a greebled hull has thousands of parts).
  function makeScene(faces) {
    const tris = [];
    for (const f of faces) for (const t of triangulate(f.poly)) tris.push([f.pts[t[0]], f.pts[t[1]], f.pts[t[2]]]);
    const g = toGroup(tris);
    g.bvh = buildBVH(g.flat, g.n);
    return [g];
  }
  // Nodes over the triangles of a flat array: box (min, max), and either two children or a run of triangles (ix).
  function buildBVH(flat, n) {
    const ix = new Uint32Array(n), cen = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) { ix[i] = i; for (let a = 0; a < 3; a++) cen[i * 3 + a] = (flat[i * 9 + a] + flat[i * 9 + 3 + a] + flat[i * 9 + 6 + a]) / 3; }
    // per node: box[6] (min xyz, max xyz); a < 0: a leaf of triangles ix[-a - 1 .. b); else children a and b
    const cap = Math.max(1, 2 * n); // a binary tree over n leaves-worth has under 2n nodes
    const box = new Float64Array(cap * 6), A = new Int32Array(cap), Bk = new Int32Array(cap);
    let count = 0;
    const make = (lo, hi) => {
      const id = count++;
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let k = lo; k < hi; k++) { const b = ix[k] * 9; for (let v = 0; v < 9; v += 3) for (let a = 0; a < 3; a++) { const x = flat[b + v + a]; if (x < mn[a]) mn[a] = x; if (x > mx[a]) mx[a] = x; } }
      box.set([mn[0], mn[1], mn[2], mx[0], mx[1], mx[2]], id * 6);
      if (hi - lo <= 4) { A[id] = -lo - 1; Bk[id] = hi; return id; }
      let ax = 0; const ext = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]];
      if (ext[1] > ext[ax]) ax = 1; if (ext[2] > ext[ax]) ax = 2;
      const part = Array.from(ix.subarray(lo, hi)).sort((p, q) => cen[p * 3 + ax] - cen[q * 3 + ax]);
      ix.set(part, lo);
      const mid = (lo + hi) >> 1;
      const l = make(lo, mid), r = make(mid, hi);
      A[id] = l; Bk[id] = r;
      return id;
    };
    if (n) make(0, n);
    return { ix, box, A, B: Bk };
  }
  function toGroup(tris) {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    const flat = new Float64Array(tris.length * 9);
    tris.forEach((t, i) => t.forEach((p, k) => { for (let a = 0; a < 3; a++) { flat[i * 9 + k * 3 + a] = p[a]; mn[a] = Math.min(mn[a], p[a]); mx[a] = Math.max(mx[a], p[a]); } }));
    return { flat, n: tris.length, mn, mx };
  }
  function rayBox(o, d, mn, mx, tmax) {
    let t0 = 1e-6, t1 = tmax;
    for (let a = 0; a < 3; a++) {
      if (Math.abs(d[a]) < 1e-12) { if (o[a] < mn[a] - 1e-6 || o[a] > mx[a] + 1e-6) return false; continue; }
      let ta = (mn[a] - o[a]) / d[a], tb = (mx[a] - o[a]) / d[a];
      if (ta > tb) { const t = ta; ta = tb; tb = t; }
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
      if (t0 > t1 + 1e-6) return false;
    }
    return true;
  }
  // Nearest hit distance along d (unit) from o, or Infinity. eps skips hits right at the start.
  function rayHit(groups, o, d, tmax = Infinity, eps = 0.05) {
    let best = tmax, hit = false;
    const test = (f, i) => {
      const b = i * 9;
      const e1x = f[b + 3] - f[b], e1y = f[b + 4] - f[b + 1], e1z = f[b + 5] - f[b + 2];
      const e2x = f[b + 6] - f[b], e2y = f[b + 7] - f[b + 1], e2z = f[b + 8] - f[b + 2];
      const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-12) return;
      const inv = 1 / det;
      const tx = o[0] - f[b], ty = o[1] - f[b + 1], tz = o[2] - f[b + 2];
      const u = (tx * px + ty * py + tz * pz) * inv;
      if (u < 0 || u > 1) return;
      const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
      const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
      if (v < 0 || u + v > 1) return;
      const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (t > eps && t < best) { best = t; hit = true; }
    };
    for (const g of groups) {
      if (!rayBox(o, d, g.mn, g.mx, best)) continue;
      const f = g.flat;
      if (g.bvh) {
        const { box, A, B, ix } = g.bvh, ox = o[0], oy = o[1], oz = o[2];
        const ix0 = 1 / d[0], iy0 = 1 / d[1], iz0 = 1 / d[2];
        const stack = [0];
        while (stack.length) {
          const id = stack.pop(), q = id * 6;
          // slab test against the node's box (an axis the ray runs along: 1/0 is +-Infinity, and the products sort it)
          let t0 = 1e-6, t1 = best, ta, tb, t;
          ta = (box[q] - ox) * ix0; tb = (box[q + 3] - ox) * ix0; if (ta > tb) { t = ta; ta = tb; tb = t; }
          if (ta === ta) t0 = Math.max(t0, ta); if (tb === tb) t1 = Math.min(t1, tb);
          ta = (box[q + 1] - oy) * iy0; tb = (box[q + 4] - oy) * iy0; if (ta > tb) { t = ta; ta = tb; tb = t; }
          if (ta === ta) t0 = Math.max(t0, ta); if (tb === tb) t1 = Math.min(t1, tb);
          ta = (box[q + 2] - oz) * iz0; tb = (box[q + 5] - oz) * iz0; if (ta > tb) { t = ta; ta = tb; tb = t; }
          if (ta === ta) t0 = Math.max(t0, ta); if (tb === tb) t1 = Math.min(t1, tb);
          if (t0 > t1 + 1e-6) continue;
          const a = A[id];
          if (a < 0) { for (let k = -a - 1; k < B[id]; k++) test(f, ix[k]); }
          else stack.push(a, B[id]);
        }
        continue;
      }
      for (let i = 0; i < g.n; i++) {
        const b = i * 9;
        const e1x = f[b + 3] - f[b], e1y = f[b + 4] - f[b + 1], e1z = f[b + 5] - f[b + 2];
        const e2x = f[b + 6] - f[b], e2y = f[b + 7] - f[b + 1], e2z = f[b + 8] - f[b + 2];
        const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-12) continue;
        const inv = 1 / det;
        const tx = o[0] - f[b], ty = o[1] - f[b + 1], tz = o[2] - f[b + 2];
        const u = (tx * px + ty * py + tz * pz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
        const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
        if (v < 0 || u + v > 1) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (t > eps && t < best) { best = t; hit = true; }
      }
    }
    return hit ? best : Infinity;
  }
  const raySphere = (o, d, c, r) => { const oc = sub(o, c), b = dot(oc, d), q = dot(oc, oc) - r * r; if (q < 0) return true; const disc = b * b - q; return disc >= 0 && -b - Math.sqrt(disc) > 0; };
  // Is p inside the closed shells (odd number of crossings along +Z and along +X agree)?
  function inside(groups, p) {
    let k = 0;
    for (const d of [[0.0013, 0.0007, 1], [1, 0.0011, 0.0009]]) {
      const dn = norm(d); let o = p, hits = 0, guard = 0;
      for (;;) { const t = rayHit(groups, o, dn, Infinity, 1e-4); if (!Number.isFinite(t) || guard++ > 64) break; hits++; o = add(o, mul(dn, t + 1e-3)); }
      if (hits % 2) k++;
    }
    return k === 2;
  }

  // ---------------------------------------------------------------- arcs
  const mirrorArc = (a) => Object.assign({}, a, { yaw: -num(a.yaw), mirrored: true });
  // An arc mirrors onto itself when its centre is on the centreline (forward, aft, dorsal, ventral).
  const selfSymmetric = (a) => { const y = ((num(a.yaw) % 360) + 360) % 360; return Math.abs(Math.sin(y * D2R)) < 1e-6; };
  // Coverage rays across the arc (yaw x pitch grid, weighted by cos pitch so the poles don't count extra).
  function arcRays(a, step) {
    const H = clamp(num(a.h, 90), 0, 360), Vs = clamp(num(a.v, 45), 0, 180);
    const nh = H >= 360 ? clamp(Math.ceil(H / step), 4, 48) : clamp(Math.ceil(H / step) + 1, 1, 48);
    const nv = clamp(Math.ceil(Vs / step) + 1, 1, 24);
    const rays = [];
    for (let i = 0; i < nh; i++) {
      const yaw = num(a.yaw) + (nh === 1 ? 0 : H >= 360 ? (i * 360) / nh : -H / 2 + (H * i) / (nh - 1));
      for (let j = 0; j < nv; j++) {
        const pitch = clamp(num(a.pitch) + (nv === 1 ? 0 : -Vs / 2 + (Vs * j) / (nv - 1)), -90, 90);
        rays.push({ d: dirFromYawPitch(yaw, pitch), w: Math.max(0.05, Math.cos(pitch * D2R)) });
      }
    }
    const W = rays.reduce((s, r) => s + r.w, 0);
    rays.forEach((r) => (r.w /= W));
    return rays;
  }
  const arcCentre = (a) => dirFromYawPitch(num(a.yaw), num(a.pitch));

  // ---------------------------------------------------------------- candidates
  // Points on the faces, a sampleStep grid in each face's frame plus its centre, and centreline points on faces that
  // span it. Each knows whether a flush socket of a given side fits there.
  // On a large hull the step widens so there are about MAX_CANDIDATES at most (a frigate keeps the set step; a titan at
  // 40 cm would have millions, and its sockets are metres wide anyway).
  const MAX_CANDIDATES = 6000;
  function candidates(faces, S) {
    const area = faces.reduce((a, f) => a + (f.area || 0), 0);
    const step = Math.max(5, num(S.sampleStep, 40), Math.sqrt(area / MAX_CANDIDATES));
    const out = [];
    for (const f of faces) {
      if (f.area < 1) continue;
      const xs = f.poly.map((p) => p[0]), ys = f.poly.map((p) => p[1]);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      // a face under a step across (a greeble's) has its centre only
      const nx = Math.min(40, Math.floor((x1 - x0) / step)), ny = Math.min(40, Math.floor((y1 - y0) / step));
      const pts = [[0, 0]];
      if (nx + ny > 0) for (let i = 0; i <= Math.max(1, nx); i++) for (let j = 0; j <= Math.max(1, ny); j++) pts.push([x0 + ((x1 - x0) * (i + 0.5)) / (Math.max(1, nx) + 1), y0 + ((y1 - y0) * (j + 0.5)) / (Math.max(1, ny) + 1)]);
      // Centreline: where the face crosses y = 0, along u.
      const fr = f.frame;
      if (Math.abs(fr.v[1]) > 1e-3 && f.pts.some((p) => p[1] > 1) && f.pts.some((p) => p[1] < -1)) {
        for (let i = 0; i <= nx; i++) {
          const q0 = x0 + ((x1 - x0) * (i + 0.5)) / (nx + 1);
          const base = from2(fr, f.c, [q0, 0]);
          pts.push([q0, -base[1] / fr.v[1]]);
        }
      }
      for (const q of pts) {
        if (!pointInPoly(q, f.poly)) continue;
        const p = from2(fr, f.c, q);
        if (Math.abs(p[1]) < 0.5) p[1] = 0;
        out.push({ face: f.index, p, q, n: f.n });
      }
    }
    // many small faces (a greebled capital ship) still give too many: keep every k-th, evenly
    if (out.length > MAX_CANDIDATES) { const k = out.length / MAX_CANDIDATES; return Array.from({ length: MAX_CANDIDATES }, (_, i) => out[Math.floor(i * k)]); }
    return out;
  }
  // Does a flush socket (side s plus rim) fit on face f at 2D point q?
  function flushFits(f, q, s, S) {
    if (f.bend > num(S.flatness, 0.04) * s + 0.5) return false;
    const h = s / 2 + num(S.rim, 0.2) * s;
    const sq = [[q[0] - h, q[1] - h], [q[0] + h, q[1] - h], [q[0] + h, q[1] + h], [q[0] - h, q[1] + h]];
    if (!sq.every((c) => pointInPoly(c, f.poly))) return false;
    if (f.poly.some((c) => c[0] > q[0] - h && c[0] < q[0] + h && c[1] > q[1] - h && c[1] < q[1] + h)) return false;
    for (let i = 0; i < 4; i++) for (let k = 0; k < f.poly.length; k++) if (segCross(sq[i], sq[(i + 1) % 4], f.poly[k], f.poly[(k + 1) % f.poly.length])) return false;
    return true;
  }

  // ---------------------------------------------------------------- the solver
  // Places every arc's hardpoints: pins first, then arcs by priority (then size), each hardpoint at the candidate
  // that sees the most of its arc, within the constraints (spacing, engine keep-out, socket depth). A spot with no
  // face big and flat enough gets a raised platform (barbette) under the socket.
  function solve(hull, S, faces, opts = {}) {
    faces = faces || buildFaces(hull);
    const groups = makeScene(faces);
    const cands = candidates(faces, S);
    const engs = engineBoxes(hull);
    const placed = [], problems = [];
    // An asymmetric hull has no mirror image to pair hardpoints across: each is placed on its own.
    const symmetricHull = hull.symmetric !== false;
    const obstacles = { spheres: [], groups: [] };
    const bb = groups.reduce((b, g) => [Math.min(b[0], ...g.mn), Math.max(b[1], ...g.mx)], [Infinity, -Infinity]);
    const reach = Math.max(1000, (bb[1] - bb[0]) * 3);

    const frameAt = (c, s) => {
      const f = faces[c.face];
      const up = c.n;
      const flush = flushFits(f, c.q, s, S);
      return { up, flush };
    };
    // A hardpoint's socket axes: Z out of the surface, X toward the arc's centre in the socket plane.
    const socketAxes = (up, arc) => {
      let x = sub(arcCentre(arc), mul(up, dot(arcCentre(arc), up)));
      if (len(x) < 0.15) x = sub([1, 0, 0], mul(up, up[0]));
      if (len(x) < 0.15) x = sub([0, 0, 1], mul(up, up[2]));
      x = norm(x);
      return { X: x, Y: cross(up, x), Z: up };
    };
    // Static coverage: the fraction of the arc's rays (weighted) the hull and parts don't block, per ray.
    const staticCache = new Map();
    const staticRays = (c, arc, s, mode) => {
      const key = c.face + ":" + c.p.join(",") + ":" + arc.yaw + ":" + arc.pitch + ":" + arc.h + ":" + arc.v + ":" + s + ":" + mode;
      if (staticCache.has(key)) return staticCache.get(key);
      const lift = mode === "platform" ? platformLift(s) : 0;
      const o = add(c.p, mul(c.n, lift + num(S.turretHeight, 0.35) * s));
      const rays = arcRays(arc, Math.max(3, num(S.rayStep, 15)));
      const free = rays.map((r) => (dot(r.d, c.n) < -0.999 ? false : !Number.isFinite(rayHit(groups, o, r.d, reach))));
      const v = { o, rays, free };
      staticCache.set(key, v);
      return v;
    };
    const platformLift = (s) => num(S.rim, 0.2) * s + 0.25 * s;
    const coverage = (sr) => {
      let c = 0;
      sr.rays.forEach((r, i) => {
        if (!sr.free[i]) return;
        if (S.blockByHardpoints && obstacles.spheres.some((sp) => raySphere(sr.o, r.d, sp.c, sp.r))) return;
        if (obstacles.groups.length && Number.isFinite(rayHit(obstacles.groups, sr.o, r.d, reach))) return;
        c += r.w;
      });
      return c;
    };
    const depthOk = (c, s) => {
      const d = num(S.socketDepth, 0.5) * s;
      const t = rayHit(groups, add(c.p, mul(c.n, -0.01)), mul(c.n, -1), d * 1.25 + 2, 0.001);
      return !Number.isFinite(t);
    };
    const spacingOk = (p, s) => placed.every((h) => {
      const k = Math.SQRT2 * (1 + 2 * num(S.rim, 0.2));
      return len(sub(p, h.pos)) >= (k * (s + h.side)) / 2 + num(S.spacing, 20);
    });
    const allowed = (c, s) => !engs.some((e) => inBox(c.p, e, s / 2)) && spacingOk(c.p, s);
    // The best spot for one hardpoint, or null.
    const evaluate = (c, arc, s) => {
      if (dot(c.n, arcCentre(arc)) < Math.cos(num(S.maxTilt, 70) * D2R)) return null;
      if (!allowed(c, s)) return null;
      const fr = frameAt(c, s);
      let mode = fr.flush && depthOk(c, s) ? "flush" : "platform";
      const sr = staticRays(c, arc, s, mode);
      const cov = coverage(sr);
      return { c, mode, cov, score: cov - (mode === "platform" ? num(S.platformPenalty, 0.08) : 0), o: sr.o };
    };
    const commit = (best, arc, s, pinned) => {
      const { c, mode } = best;
      const ax = socketAxes(c.n, arc);
      const lift = mode === "platform" ? platformLift(s) : 0;
      const pos = add(c.p, mul(c.n, lift));
      const h = { arcId: arc.id, arc: arc.name, mirrored: !!arc.mirrored, size: arc.size, type: arc.type, side: s, mode, face: c.face, q: c.q, base: c.p, pos, n: c.n, axes: ax, coverage: best.cov, pinned: !!pinned, turret: best.o };
      if (mode === "platform") {
        h.platform = platformShell(c.p, ax, s, S);
        obstacles.groups.push(toGroup(h.platform.flatMap((f) => triangulate(f.pts.map((p) => to2(frameOf(norm(newell(f.pts))), centroid(f.pts), p))).map((t) => t.map((k) => f.pts[k])))));
      }
      obstacles.spheres.push({ c: best.o, r: num(S.turretRadius, 0.6) * s });
      placed.push(h);
      return h;
    };
    // Mirror twins: the candidate grid is symmetric (a mirrored face's frame mirrors too), so look them up by position.
    const keyOf = (p) => Math.round(p[0]) + "," + Math.round(p[1]) + "," + Math.round(p[2]);
    const byPos = new Map();
    for (const k of cands) byPos.set(keyOf(k.p), k);
    const twinOf = (c) => {
      const mp = mirrorY(c.p), hit = byPos.get(keyOf(mp));
      if (hit && len(sub(hit.p, mp)) < 1) return hit;
      let best = null, bd = 1;
      for (const k of cands) { const d = len(sub(k.p, mp)); if (d < bd) { bd = d; best = k; } }
      return best;
    };

    const arcs = hull.arcs.filter((a) => a.enabled !== false && num(a.count, 0) > 0);
    const counts = new Map(arcs.map((a) => [a.id, 0]));
    const twinCounts = new Map(arcs.map((a) => [a.id, 0]));
    const want = (a) => Math.max(0, Math.round(num(a.count, 1)));

    // Pins: a spot the designer clicked, snapped onto the nearest face.
    for (const pin of hull.pins || []) {
      const arc = arcs.find((a) => a.id === pin.arcId);
      if (!arc) continue;
      const s = sideOf(S, arc.size);
      const p = [num(pin.Location?.X), num(pin.Location?.Y), num(pin.Location?.Z)];
      let bestC = null, bd = Infinity;
      for (const f of faces) {
        const dist = dot(sub(p, f.c), f.n);
        const proj = sub(p, mul(f.n, dist));
        const q = to2(f.frame, f.c, proj);
        if (!pointInPoly(q, f.poly)) continue;
        if (Math.abs(dist) < bd) { bd = Math.abs(dist); bestC = { face: f.index, p: proj, q, n: f.n }; }
      }
      if (!bestC || bd > 200) { problems.push({ arcId: arc.id, msg: `${arc.name}: a pinned hardpoint is off the hull.` }); continue; }
      const fr = frameAt(bestC, s);
      const mode = fr.flush && depthOk(bestC, s) ? "flush" : "platform";
      const sr = staticRays(bestC, arc, s, mode);
      commit({ c: bestC, mode, cov: coverage(sr), o: sr.o }, arc, s, true);
      counts.set(arc.id, counts.get(arc.id) + 1);
    }

    const order = arcs.slice().sort((a, b) => num(b.priority) - num(a.priority) || SIZES.indexOf(b.size) - SIZES.indexOf(a.size));
    for (const arc of order) {
      const s = sideOf(S, arc.size);
      const self = selfSymmetric(arc);
      while (counts.get(arc.id) < want(arc)) {
        const left = want(arc) - counts.get(arc.id);
        let best = null, bestTwin = null;
        for (const c of cands) {
          // Symmetry: a hardpoint on the centreline is its own mirror; one off it comes with its twin (for an arc
          // on the centreline the twin counts toward the arc, so it needs two left to place).
          const onCL = Math.abs(c.p[1]) < 0.5;
          const pair = arc.mirror && !onCL && symmetricHull;
          if (pair && self && left < 2) continue;
          if (pair && Math.abs(c.p[1]) < s / 2) continue;
          const e = evaluate(c, arc, s);
          if (!e) continue;
          if (best && e.score <= best.score + 1e-9) continue;
          let tw = null;
          if (pair) {
            const tc = twinOf(c);
            if (!tc) continue;
            const ta = self ? arc : mirrorArc(arc);
            // the twin must keep its distance from the first, too
            if (len(sub(tc.p, c.p)) < Math.SQRT2 * (1 + 2 * num(S.rim, 0.2)) * s + num(S.spacing, 20)) continue;
            tw = evaluate(tc, ta, s);
            if (!tw) continue;
            e.score = (e.score + tw.score) / 2;
            if (best && e.score <= best.score + 1e-9) continue;
          }
          best = e; bestTwin = tw;
        }
        if (!best || best.cov < num(S.minCoverage, 0.25)) {
          problems.push({ arcId: arc.id, msg: `${arc.name}: placed ${counts.get(arc.id)} of ${want(arc)}${best ? ` (the best spot left sees ${Math.round(best.cov * 100)}% of the arc)` : " (no spot faces the arc)"}.` });
          break;
        }
        commit(best, arc, s);
        counts.set(arc.id, counts.get(arc.id) + 1);
        if (bestTwin) {
          const ta = self ? arc : mirrorArc(arc);
          commit(bestTwin, ta, s);
          if (self) counts.set(arc.id, counts.get(arc.id) + 1); else twinCounts.set(arc.id, twinCounts.get(arc.id) + 1);
        }
      }
    }
    nameHardpoints(hull, placed);
    return { hardpoints: placed, problems, faces, cands };
  }
  // Socket names: <Arc>_<Type><NN>, the type in the name like the game's sockets ("LMountMissile01"); a sided arc's
  // mirror twin gets the other side's name (Port -> Starboard).
  function nameHardpoints(hull, hps) {
    const seen = new Map();
    const swapSide = (n) => n.replace(/Port|Starboard|Left|Right/g, (m) => ({ Port: "Starboard", Starboard: "Port", Left: "Right", Right: "Left" })[m]);
    for (const h of hps) {
      let base = safeName(h.arc);
      if (h.mirrored) { const sw = swapSide(base); base = sw !== base ? sw : base + "_Mirror"; }
      base += "_" + typeShort(h.type);
      const k = (seen.get(base) || 0) + 1; seen.set(base, k);
      h.name = base + String(k).padStart(2, "0");
      h.socket = { Name: h.name, Location: { X: tidy(h.pos[0]), Y: tidy(h.pos[1]), Z: tidy(h.pos[2]) }, Rotation: roundRot(Axes.axesToRotator(h.axes.X, h.axes.Y, h.axes.Z)) };
    }
  }
  const roundRot = (r) => ({ Pitch: tidy(r.Pitch, 2), Yaw: tidy(r.Yaw, 2), Roll: tidy(r.Roll, 2) });

  // Heatmap: every candidate's coverage of one arc (before other hardpoints), 0..1, or -1 where it can't go.
  function heat(hull, S, arcId, faces) {
    faces = faces || buildFaces(hull);
    const arc = hull.arcs.find((a) => a.id === arcId);
    if (!arc) return [];
    const groups = makeScene(faces);
    const cands = candidates(faces, S);
    const s = sideOf(S, arc.size);
    const engs = engineBoxes(hull);
    const bb = groups.reduce((b, g) => [Math.min(b[0], ...g.mn), Math.max(b[1], ...g.mx)], [Infinity, -Infinity]);
    const reach = Math.max(1000, (bb[1] - bb[0]) * 3);
    const rays = arcRays(arc, Math.max(3, num(S.rayStep, 15)) * 1.5);
    const cosT = Math.cos(num(S.maxTilt, 70) * D2R), ctr = arcCentre(arc);
    return cands.map((c) => {
      if (dot(c.n, ctr) < cosT || engs.some((e) => inBox(c.p, e, s / 2))) return { p: c.p, n: c.n, face: c.face, v: -1 };
      const flush = flushFits(faces[c.face], c.q, s, S);
      const o = add(c.p, mul(c.n, (flush ? 0 : num(S.rim, 0.2) * s + 0.25 * s) + num(S.turretHeight, 0.35) * s));
      let v = 0;
      for (const r of rays) if (!Number.isFinite(rayHit(groups, o, r.d, reach))) v += r.w;
      return { p: c.p, n: c.n, face: c.face, v, flush };
    });
  }

  // ---------------------------------------------------------------- the final mesh
  // A raised platform (barbette) under a socket: a box, its top a rim wider than the socket, sunk into the hull.
  function platformShell(base, ax, s, S) {
    const h = s / 2 + num(S.rim, 0.2) * s, lift = num(S.rim, 0.2) * s + 0.25 * s, sink = 0.6 * s;
    const corner = (a, b, up) => add(base, add(add(mul(ax.X, a * h), mul(ax.Y, b * h)), mul(ax.Z, up)));
    const B = [corner(-1, -1, -sink), corner(1, -1, -sink), corner(1, 1, -sink), corner(-1, 1, -sink)];
    const T = [corner(-1, -1, lift), corner(1, -1, lift), corner(1, 1, lift), corner(-1, 1, lift)];
    const V = B.concat(T);
    const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
    return orientShell(quads.map((q, i) => ({ pts: q.map((k) => V[k]), src: "platform", key: "pl" + i, top: i === 1 })));
  }
  // Triangles of the finished blockout: faces with their socket holes, socket walls and floors, platforms.
  // Each triangle: { a, b, c (game cm), n, kind: "hull" | "part" | "platform" | "socket", face }.
  function buildMesh(hull, S, faces, hardpoints) {
    const tris = [];
    const holes = new Map();
    const push = (a, b, c, n, kind, face) => tris.push({ a, b, c, n, kind, face });
    const polyTris = (pts, fr, o, holeSqs, kind, face) => {
      const outer = pts.map((p) => to2(fr, o, p));
      const hs = holeSqs.map((sq) => sq.map((p) => to2(fr, o, p)));
      const all = pts.concat(...holeSqs);
      for (const t of triangulate(outer, hs)) push(all[t[0]], all[t[1]], all[t[2]], fr.n, kind, face);
    };
    const socketSquare = (h) => { const r = h.side / 2; return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => add(h.pos, add(mul(h.axes.X, a * r), mul(h.axes.Y, b * r)))); };
    const cut = (h, sq) => {
      const d = Math.min(num(S.socketDepth, 0.5) * h.side, h.mode === "platform" ? 0.25 * h.side + num(S.rim, 0.2) * h.side + 0.5 * h.side : Infinity);
      const down = sq.map((p) => sub(p, mul(h.axes.Z, d)));
      // walls face the socket's axis (seen from the opening)
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4, wall = [sq[j], sq[i], down[i], down[j]];
        const mid = mul(add(sq[i], sq[j]), 0.5), n = norm(sub(h.pos, mid));
        push(wall[0], wall[1], wall[2], n, "socket", -1); push(wall[0], wall[2], wall[3], n, "socket", -1);
      }
      push(down[0], down[1], down[2], h.axes.Z, "socket", -1); push(down[0], down[2], down[3], h.axes.Z, "socket", -1);
    };
    for (const h of hardpoints) {
      if (h.mode !== "flush") continue;
      if (!holes.has(h.face)) holes.set(h.face, []);
      holes.get(h.face).push(h);
    }
    for (const f of faces) {
      const hs = (holes.get(f.index) || []).map((h) => {
        // the hole lies on the face's own plane
        return socketSquare(h).map((p) => sub(p, mul(f.n, dot(sub(p, f.c), f.n))));
      });
      polyTris(f.pts, f.frame, f.c, hs, f.src, f.index);
    }
    for (const h of hardpoints) {
      if (h.mode === "platform") {
        for (const pf of h.platform) {
          const n = norm(newell(pf.pts)), fr = frameOf(n), c = centroid(pf.pts);
          polyTris(pf.pts, fr, c, pf.top ? [socketSquare(h)] : [], "platform", -1);
        }
      }
      cut(h, socketSquare(h));
    }
    // Every triangle's winding matches its normal.
    for (const t of tris) { const nn = cross(sub(t.b, t.a), sub(t.c, t.a)); if (dot(nn, t.n) < 0) { const x = t.b; t.b = t.c; t.c = x; } }
    return tris;
  }

  // Everything for one hull: faces, hardpoints, triangles, the sockets for the game.
  function build(hull, S) {
    const faces = buildFaces(hull);
    const r = solve(hull, S, faces);
    const tris = buildMesh(hull, S, faces, r.hardpoints);
    const engines = engineSockets(hull);
    const eng = engines[0] || null;
    const sockets = r.hardpoints.map((h) => h.socket).concat(engines);
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const t of tris) for (const p of [t.a, t.b, t.c]) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], p[a]); mx[a] = Math.max(mx[a], p[a]); }
    const bounds = tris.length ? { min: mn, max: mx } : { min: [0, 0, 0], max: [0, 0, 0] };
    const shells = new Set(faces.map((f) => (f.src === "hull" ? "hull" : f.src === "body" ? f.key.split(":")[0] + (f.mirrored ? "m" : "") : f.key.replace(/:[^:]*$/, "")))).size;
    return { faces, hardpoints: r.hardpoints, problems: r.problems, tris, sockets, engine: eng, engines, engineBox: engineBox(hull), engineBoxes: engineBoxes(hull), bounds, shells, budget: triBudget(hull, S) };
  }

  // The game's hardpoints for these sockets (DEData::Ship_Weapon_Hardpoint).
  function gameHardpoints(hps) {
    return hps.map((h) => ({ HardpointName: h.name, SocketName: h.name, HardpointType: h.type, MaxWeaponSize: h.size, DefaultWeaponClass: "" }));
  }
  // The hull's bounds as the game's MeshBoundsOrigin / MeshBoundsExtent (centre, half size; cm).
  function boundsOf(b) {
    const v = (a) => ({ X: tidy(a[0]), Y: tidy(a[1]), Z: tidy(a[2]) });
    const o = [0, 1, 2].map((a) => (b.bounds.min[a] + b.bounds.max[a]) / 2), e = [0, 1, 2].map((a) => (b.bounds.max[a] - b.bounds.min[a]) / 2);
    return { MeshBoundsOrigin: v(o), MeshBoundsExtent: v(e) };
  }
  // Everything a DE::ShipClass needs from the blockout.
  function shipData(hull, b) {
    return Object.assign({ Sockets: b.sockets, WeaponHardpoints: gameHardpoints(b.hardpoints), EngineSocketName: b.engine ? b.engine.Name : null }, boundsOf(b));
  }
  function sidecar(hull, b, S) {
    return {
      format: FORMAT + "-sockets", version: VERSION, hull: hull.name,
      units: "cm; X forward, Y right, Z up (Unreal / DE::ShipClass)",
      Sockets: b.sockets, WeaponHardpoints: gameHardpoints(b.hardpoints), ...boundsOf(b),
      arcs: b.hardpoints.map((h) => ({ socket: h.name, arc: h.arc, size: h.size, side: h.side, type: h.type, mode: h.mode, coverage: tidy(h.coverage, 3), ...arcInfo(hull, h) })),
    };
  }
  function arcInfo(hull, h) {
    const a = hull.arcs.find((x) => x.id === h.arcId) || {};
    return { yaw: h.mirrored ? -num(a.yaw) : num(a.yaw), pitch: num(a.pitch), h: num(a.h), v: num(a.v) };
  }

  // ---------------------------------------------------------------- GLB
  // glTF is metres, Y up, right-handed: three space / 100. The hull is one node (two primitives: hull, sockets); each
  // socket is a child node (an empty) whose transform is the socket's and whose extras carry the game's socket, the
  // hardpoint and its arc. The Ship Designer reads glTF at scale 100, no rotation, so the model lands in place.
  function toGLB(hull, b, S) {
    const groups = { hull: [], socket: [] };
    for (const t of b.tris) (t.kind === "socket" ? groups.socket : groups.hull).push(t);
    const chunks = [];
    let byteLen = 0;
    const views = [], accessors = [];
    const addView = (arr, target) => {
      const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
      const pad = (4 - (byteLen % 4)) % 4; if (pad) { chunks.push(new Uint8Array(pad)); byteLen += pad; }
      views.push({ buffer: 0, byteOffset: byteLen, byteLength: bytes.length, target });
      chunks.push(bytes); byteLen += bytes.length;
      return views.length - 1;
    };
    const g2t = (p) => [p[0] / 100, p[2] / 100, p[1] / 100];
    const prims = [];
    const materials = [
      { name: "Hull", pbrMetallicRoughness: { baseColorFactor: [0.56, 0.58, 0.62, 1], metallicFactor: 0.4, roughnessFactor: 0.65 } },
      { name: "Socket", pbrMetallicRoughness: { baseColorFactor: [0.16, 0.17, 0.19, 1], metallicFactor: 0.2, roughnessFactor: 0.8 } },
    ];
    [["hull", 0], ["socket", 1]].forEach(([k, mat]) => {
      const T = groups[k];
      if (!T.length) return;
      const pos = new Float32Array(T.length * 9), nrm = new Float32Array(T.length * 9);
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      T.forEach((t, i) => {
        const n = [t.n[0], t.n[2], t.n[1]];
        [t.a, t.c, t.b].forEach((p, k2) => { // reversed: the axis swap is a mirror
          const q = g2t(p);
          for (let a = 0; a < 3; a++) { pos[i * 9 + k2 * 3 + a] = q[a]; nrm[i * 9 + k2 * 3 + a] = n[a]; }
        });
      });
      for (let i = 0; i < pos.length; i++) { const a = i % 3; mn[a] = Math.min(mn[a], pos[i]); mx[a] = Math.max(mx[a], pos[i]); }
      const pv = addView(pos, 34962), nv = addView(nrm, 34962);
      accessors.push({ bufferView: pv, componentType: 5126, count: T.length * 3, type: "VEC3", min: mn, max: mx });
      accessors.push({ bufferView: nv, componentType: 5126, count: T.length * 3, type: "VEC3" });
      prims.push({ attributes: { POSITION: accessors.length - 2, NORMAL: accessors.length - 1 }, material: mat, mode: 4 });
    });
    const nodes = [{ name: safeName(hull.name), mesh: 0, children: [] }];
    const socketNode = (sock, extras) => {
      const m = Axes.swap(Axes.rotatorToMatrix(sock.Rotation));
      nodes.push({ name: sock.Name, translation: g2t([sock.Location.X, sock.Location.Y, sock.Location.Z]), rotation: quatFromMatrix(m), extras });
      nodes[0].children.push(nodes.length - 1);
    };
    for (const h of b.hardpoints) socketNode(h.socket, { de_socket: h.socket, de_hardpoint: { type: h.type, size: h.size, side_cm: h.side, mode: h.mode, coverage: tidy(h.coverage, 3), arc: Object.assign({ name: h.arc }, arcInfo(hull, h)) } });
    (b.engines || (b.engine ? [b.engine] : [])).forEach((es, i) => { const bx = (b.engineBoxes || [])[i] || (i === 0 ? b.engineBox : null); socketNode(es, { de_socket: es, de_engine: { keepOut: bx ? { min: bx.min, max: bx.max } : null } }); });
    if (!nodes[0].children.length) delete nodes[0].children;
    const json = {
      asset: { version: "2.0", generator: "Derelict Empires Hull Blockout" },
      scene: 0, scenes: [{ name: safeName(hull.name), nodes: [0] }], nodes,
      meshes: [{ name: safeName(hull.name), primitives: prims }], materials, accessors, bufferViews: views,
      buffers: [{ byteLength: byteLen }],
      // Everything in one file: the ship data (sockets, hardpoints, bounds, arcs) and the blockout itself (the hull and
      // the project settings it was solved with), so the tool can open the hull again from the GLB alone.
      extras: {
        de_ship: Object.assign(shipData(hull, b), { arcs: sidecar(hull, b, S).arcs }),
        de_hull_blockout: { format: FORMAT, version: VERSION, hull: clone(hull), settings: clone(S) },
      },
    };
    const jraw = new TextEncoder().encode(JSON.stringify(json));
    const jlen = jraw.length + ((4 - (jraw.length % 4)) % 4), blen = byteLen + ((4 - (byteLen % 4)) % 4);
    const out = new Uint8Array(12 + 8 + jlen + 8 + blen);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
    dv.setUint32(12, jlen, true); dv.setUint32(16, 0x4e4f534a, true);
    out.set(jraw, 20); out.fill(0x20, 20 + jraw.length, 20 + jlen);
    dv.setUint32(20 + jlen, blen, true); dv.setUint32(24 + jlen, 0x004e4942, true);
    let off = 28 + jlen;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    return out;
  }
  // Read a GLB's JSON and binary chunks (tests, and checking an export).
  function readGLB(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (dv.getUint32(0, true) !== 0x46546c67) throw new Error("not a GLB");
    const jl = dv.getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(u8.subarray(20, 20 + jl)));
    const bl = dv.getUint32(20 + jl, true);
    return { json, bin: u8.subarray(28 + jl, 28 + jl + bl) };
  }

  // A hull back from a GLB this tool exported: { hull, settings } (null if the GLB isn't one of ours).
  function fromGLB(bytes) {
    const { json } = readGLB(bytes);
    const d = json.extras && json.extras.de_hull_blockout;
    if (!d || !d.hull || d.format !== FORMAT) return null;
    const P = load(JSON.stringify({ format: FORMAT, version: VERSION, settings: d.settings, hulls: [d.hull] }));
    return { hull: P.hulls[0], settings: P.settings };
  }

  // Neighbouring station rings that cross (a hull folded inside out): each ring's points must lie aft of the ring before
  // it, measured along the two sections' mean facing.
  function crossings(hull) {
    const msgs = [];
    const rings = stationRings(hull);
    const check = (list, label) => {
      for (let i = 0; i + 1 < list.length; i++) {
        const A = list[i], B = list[i + 1];
        const nA = facing(A), nB = facing(B), n = norm(add(nA, nB));
        if (len(n) < 1e-6) continue;
        const bad = A.ring.some((p, j) => { const q = B.ring[j]; return q && len(sub(q, p)) > 1e-3 && dot(sub(q, p), n) > 1e-3; });
        if (bad) msgs.push(`${label}stations ${i + 1} and ${i + 2} cross (the hull folds over there).`);
      }
    };
    const facing = (r) => { const P = num(r.station.pitch) * D2R; const f = [Math.cos(P), 0, Math.sin(P)]; return r.rot ? matApply(r.rot, f) : f; };
    if (!baseOf(hull)) check(rings.filter((r) => r.owner === null), "");
    for (const b of hull.bodies || []) check(rings.filter((r) => r.owner === b.id), `body ${b.name}: `);
    return msgs;
  }
  // Validation of a project (the status bar).
  function validate(P, builds) {
    const out = [];
    for (const h of P.hulls) {
      if (h.base && h.base.mesh && !baseOf(h)) out.push({ level: "error", hull: h.id, msg: `${h.name}: its main hull's model is missing from the project.` });
      else if (!baseOf(h) && h.stations.length < 2) out.push({ level: "error", hull: h.id, msg: `${h.name}: needs at least two stations.` });
      for (const p of h.parts) if (p.kind === "mesh" && !meshOf(h, p.mesh)) out.push({ level: "error", hull: h.id, msg: `${h.name}: part ${p.name}'s model is missing from the project.` });
      for (const id of meshesUsed(h)) { const m = meshOf(h, id); if (m && m.open) out.push({ level: "warn", hull: h.id, msg: `${h.name}: model ${m.name} isn't closed (${m.open} open edge${m.open === 1 ? "" : "s"}): hardpoints on it may be placed wrong. Close it in Blender (fill holes, merge by distance).` }); }
      for (const msg of crossings(h)) out.push({ level: "warn", hull: h.id, msg: `${h.name}: ${msg}` });
      for (const bd of h.bodies || []) if (bd.stations.length < 2) out.push({ level: "error", hull: h.id, msg: `${h.name}: body ${bd.name} needs at least two stations.` });
      const b0 = builds && builds.get(h.id);
      if (b0 && b0.tris && b0.budget && b0.tris.length > 2 * b0.budget) out.push({ level: "warn", hull: h.id, msg: `${h.name}: ${b0.tris.length} triangles, over twice the ${h.class} target (${b0.budget}).` });
      const b = builds && builds.get(h.id);
      if (b) for (const p of b.problems) out.push({ level: "warn", hull: h.id, arc: p.arcId, msg: p.msg });
      const names = new Set();
      for (const a of h.arcs) { if (names.has(a.name)) out.push({ level: "warn", hull: h.id, arc: a.id, msg: `${h.name}: two arcs named ${a.name}.` }); names.add(a.name); }
    }
    return out;
  }

  const Geom = {
    FORMAT, VERSION, SIZES, SIZE_SHORT, TYPES, DIRECTIONS, Axes, quatFromMatrix,
    add, sub, mul, dot, cross, len, norm, newell, triangulate, pointInPoly, area2, dirFromYawPitch, tidy, clone, num,
    defaultSettings, newProject, newHull, newStation, newPart, newArc, newId, load, save, duplicateHull, uniqueName, sideOf,
    halfProfile, portHalf, ring, profileCoords, loftFaces, loftStations, partFaces, partLocal, bodyFaces, buildFaces, engineBox, engineBoxes, engineSocket, engineSockets, makeScene, rayHit, inside,
    CLASSES, TRI_BUDGET, LAYERS, PART_KINDS, STYLE_NEUTRAL, STYLE_RANGE, newBody, newEngine, upgradeHull, styleOf, effectiveStations, styleScalePoint, keelShift,
    spinePitches, bakeStyle, variations, generateHull, ARCHETYPES, CLASS_GEN, morphProfiles, takeSnapshot, restoreSnapshot, stationRings, surfaceAt, arrayCopies, crossings,
    parseOBJ, refTris, refBounds, refSlice, fitStation, fitStations, makePiece,
    readModel, modelToGame, meshFromTris, importModel, meshOf, meshLocal, baseOf, baseFaces, baseLocalFaces, meshesUsed, pruneMeshes, newMeshPart, sliceFaces, MODEL_FORWARD, placePiece, pieceFrom, starterPieces, triBudget,
    matMul, matT, matCols, rotatorOf, matApply,
    arcRays, arcCentre, selfSymmetric, candidates, flushFits, solve, heat, buildMesh, build, platformShell,
    gameHardpoints, sidecar, shipData, boundsOf, toGLB, readGLB, fromGLB, validate, safeName,
  };
  root.Geom = Geom;
  if (typeof module !== "undefined" && module.exports) module.exports = Geom;
})(typeof window !== "undefined" ? window : globalThis);
