// Builds "Magino Diktat - Mid-Line Frigate 01B.dehull" from the commissioned sketch (Ships_MD_sketch_03, "Mid-Line
// Frigate 01", variant B): a long dagger spine, a notched armour deck riding over it on two prongs, a citadel
// and bridge, tanks slung under the deck, and a pair of jagged ventral blades.
//
// Proportions were read off the sketch by undoing its three-quarter view, so positions below are "cm aft of the prow
// tip" (a), with Y starboard and Z up; X = 850 - a. node examples/make_diktat_frigate.js [out.dehull]
const path = require("path"), fs = require("fs");
const G = require("../app/js/geom.js");
const out = process.argv[2] || path.join(__dirname, "Magino Diktat - Mid-Line Frigate 01B.dehull");

const X = (a) => 850 - a;
const V = (a, Y, Z) => ({ X: X(a), Y, Z });
const D = (dx, Y, Z) => ({ X: dx, Y, Z });          // a size or a step, not a place
const R = (Pitch, Yaw, Roll) => ({ Pitch, Yaw, Roll });

const h = G.newHull("Diktat Mid-Line Frigate 01B");
h.class = "Frigate";
h.sides = 8;
h.notes = "Magino Diktat. Mid-line frigate, after Ships_MD_sketch_03 'Mid-Line Frigate 01' B. Boxes to port of the citadel and tanks to starboard are as drawn; the rest is mirrored. The stern and underside aren't in the sketch and are guesses.";

const part = (kind, name, o) => { const p = Object.assign(G.newPart(kind, o.pos || D(0, 0, 0)), { name }, o); h.parts.push(p); return p; };
const strut = (name, from, to, t, o = {}) => part("strut", name, Object.assign({ from, to, size: D(t, t, t), segments: 3, layer: "Greebles" }, o));
// Stations: [a, width, height, z of the middle]
const st = (list, x0, pts) => list.map(([a, w, ht, z]) => Object.assign(G.newStation(x0 === null ? X(a) : x0 - a, w, ht, z), pts ? { shape: "custom", pts: pts.map((p) => p.slice()) } : {}));
const body = (name, sides, list, pts, o = {}) => {
  const a0 = list[Math.floor(list.length / 2)][0], z0 = o.z || 0;
  const b = Object.assign(G.newBody("pod", V(a0, o.y || 0, z0)), { name, sides, mirror: !!o.y, stations: st(list, a0, pts), group: o.group || "" });
  h.bodies.push(b); return b;
};
const addMesh = (name, P, F, o) => {
  const m = G.meshFromTris(name, P, F);
  if (!m || m.mesh.open) throw new Error(`${name}: ${m ? m.mesh.open + " open edges" : "no faces"}`);
  h.meshes.push(m.mesh);
  const p = G.newMeshPart(m.mesh, m.centre, Object.assign({ name, layer: "Structure" }, o));
  h.parts.push(p); return p;
};
// A jagged plate: an outline [[p, q]] cut from a sheet t thick; at(p, q, d) places a point d off the middle surface
// (keep it linear, so each side stays one flat face).
function slab(name, t, outline, at, o = {}) {
  if (G.area2(outline) < 0) outline = outline.slice().reverse();
  const n = outline.length, P = [], F = [];
  for (const s of [-1, 1]) for (const [p, q] of outline) P.push(...at(p, q, (s * t) / 2));
  for (const [i, j, k] of G.triangulate(outline.map((v) => [v[0], v[1]]))) F.push(i, k, j, n + i, n + j, n + k);
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; F.push(i, j, n + j, i, n + j, n + i); }
  return addMesh(name, P, F, o);
}
function sphere(name, a, Y, Z, r, seg, bands, o) {
  const P = [X(a) + r, Y, Z], F = [], c = [X(a), Y, Z], id = (b, s) => 1 + (b - 1) * seg + (s % seg);
  for (let b = 1; b < bands; b++) for (let s = 0; s < seg; s++) { const t = (Math.PI * b) / bands, u = (2 * Math.PI * (s + 0.5)) / seg; P.push(c[0] + r * Math.cos(t), c[1] + r * Math.sin(t) * Math.cos(u), c[2] + r * Math.sin(t) * Math.sin(u)); }
  const end = P.length / 3; P.push(c[0] - r, Y, Z);
  for (let s = 0; s < seg; s++) {
    F.push(0, id(1, s), id(1, s + 1));
    for (let b = 1; b < bands - 1; b++) F.push(id(b, s), id(b + 1, s), id(b + 1, s + 1), id(b, s), id(b + 1, s + 1), id(b, s + 1));
    F.push(end, id(bands - 1, s + 1), id(bands - 1, s));
  }
  return addMesh(name, P, F, o);
}

// ---------------------------------------------------------------- spine: the dagger prow, running aft under the deck
h.stations = st([
  [0, 0, 0, -14], [235, 112, 106, 0], [560, 138, 138, 4], [800, 156, 166, 2], [1100, 182, 190, 6], [1330, 172, 160, 28], [1500, 160, 126, 50], [1600, 136, 104, 58],
], null, [[0.42, 1], [1, 0.2], [0.8, -0.5], [0.22, -1]]);
// the keel the ventral blades hang from, swelling down out of the spine
body("Keel", 6, [[610, 0, 0, -40], [760, 40, 76, -68], [900, 84, 150, -95], [1060, 88, 158, -96], [1170, 64, 128, -84], [1250, 24, 50, -56]], [[0.9, 1], [1, 0], [0.3, -1]]);

// ---------------------------------------------------------------- armour deck: a shallow roof, widest at the citadel
const DECK = [[830, 176, 42, 136], [1000, 238, 54, 135], [1317, 326, 62, 132], [1480, 306, 58, 130], [1600, 232, 44, 126]];
const DPTS = [[0.44, 1], [1, -0.1], [1, -0.5], [0.6, -1]];
body("Armour deck", 8, DECK, DPTS);
const deckTop = (a, y) => {
  let i = 0; while (i < DECK.length - 2 && a > DECK[i + 1][0]) i++;
  const [A, B] = [DECK[i], DECK[i + 1]], t = (a - A[0]) / (B[0] - A[0]), L = (k) => A[k] + (B[k] - A[k]) * t;
  const u = Math.abs(y) / (L(1) / 2);
  return L(3) + (L(2) / 2) * (u <= 0.44 ? 1 : 1 - (1.1 * (u - 0.44)) / 0.56);
};
// a flat sheet laid on the deck's slope between a0 and a1, just proud of it
const onDeck = (a0, a1) => {
  const y0 = 70, y1 = 105, z = deckTop(a0, y0), ka = (deckTop(a1, y0) - z) / (a1 - a0), ky = (deckTop(a0, y1) - z) / (y1 - y0);
  return (a, y, d) => [X(a), y, z + ka * (a - a0) + ky * (y - y0) + 2 + d];
};
// two tines carry the deck's front edge forward, either side of the notch
slab("Deck prong", 20, [[880, 22], [832, 22], [790, 46], [672, 68], [812, 98], [880, 102]], (a, y, d) => [X(a), y, 128 + (a - 830) * 0.08 - (y - 60) * 0.2 + d], { mirror: true });
// overlapping armour, broken-edged
slab("Deck plate fore", 10, [[850, 50], [826, 82], [960, 108], [1010, 102], [996, 60]], onDeck(850, 1000), { mirror: true, layer: "Detail" });
slab("Deck plate mid", 10, [[1034, 62], [1022, 110], [1130, 128], [1150, 116], [1230, 130], [1206, 74]], onDeck(1030, 1230), { mirror: true, layer: "Detail" });
slab("Deck plate aft", 10, [[1496, 74], [1496, 126], [1592, 98], [1580, 62]], onDeck(1490, 1590), { mirror: true, layer: "Detail" });
// the dark bore in the notch
part("cylinder", "Bore shroud", { pos: V(850, 0, 100), size: D(90, 70, 60), segments: 8, layer: "Structure" });
part("ring", "Bore rim", { pos: V(802, 0, 100), size: D(14, 58, 14), segments: 6, layer: "Detail" });

// ---------------------------------------------------------------- citadel and bridge
part("wedge", "Citadel ramp", { pos: V(1300, 0, 170), size: D(130, 74, 30), taperX: 0.45, taperY: 0.6, sweep: -34, layer: "Structure", group: "Citadel" });
part("block", "Citadel", { pos: V(1432, 0, 196), size: D(210, 112, 84), taperX: 0.55, taperY: 0.55, sweep: -26, layer: "Structure", group: "Citadel" });
part("block", "Bridge neck", { pos: V(1462, 0, 252), size: D(52, 36, 40), taperX: 0.85, taperY: 0.8, layer: "Structure", group: "Citadel" });
body("Bridge", 6, [[1384, 14, 8, -6], [1412, 60, 28, -2], [1478, 86, 44, 0], [1538, 52, 34, 2]], [[0.5, 1], [1, -0.3], [0.6, -1]], { z: 288, group: "Citadel" });
body("Bridge visor", 4, [[1378, 20, 7, 0], [1410, 70, 7, 0], [1470, 92, 7, 0]], [[1, 1], [1, -1]], { z: 281, group: "Citadel" });
slab("Bridge crest", 8, [[1500, 296], [1535, 316], [1640, 352], [1624, 322], [1575, 306], [1535, 284]], (a, z, d) => [X(a), d, z], { layer: "Detail", group: "Citadel" });
strut("Bridge mast", V(1488, 0, 300), V(1500, 0, 378), 5, { group: "Citadel" });
// as drawn, the citadel's two flanks differ: lockers to port, tanks to starboard
part("box", "Lockers", { pos: V(1338, -84, 160), size: D(30, 42, 34), layer: "Detail", array: { kind: "line", count: 5, step: D(-38, 0, 0) } });
sphere("Deck tanks", 1336, 78, 172, 23, 6, 4, { layer: "Detail", array: { kind: "line", count: 3, step: D(-42, 0, 0) } });

// ---------------------------------------------------------------- slung under the deck: magazine and three tanks a side
part("block", "Magazine", { pos: V(1018, 115, 80), size: D(168, 78, 68), taperX: 1, taperY: 0.94, mirror: true, layer: "Structure" });
sphere("Tanks", 1148, 112, 64, 46, 8, 4, { mirror: true, array: { kind: "line", count: 3, step: D(-74, 0, 0) } });
strut("Tank brace", V(1352, 132, 118), V(1338, 128, 34), 10, { mirror: true });
// flank sponsons with their lances
body("Lance sponson", 6, [[628, 8, 8, -4], [700, 34, 30, 0], [850, 50, 46, 0], [945, 46, 42, 4]], null, { y: 84, z: 26 });
strut("Lance", V(660, 84, 22), V(470, 84, 20), 7, { mirror: true });

// ---------------------------------------------------------------- the ventral blades: outline traced from the sketch
const bladeAt = (a, z, d) => [X(a), 46 + (-50 - z) * 0.27 + d, z + d * 0.27];
slab("Ventral blade", 12, [
  [872, -24], [862, -62], [889, -161], [938, -158], [924, -190], [896, -192], [926, -286], [836, -318],
  [990, -304], [1014, -186], [990, -190], [992, -104], [1020, -88], [1034, -24],
], bladeAt, { mirror: true });
strut("Blade needle", { X: X(880), Y: 115.5, Z: -307 }, { X: X(700), Y: 118, Z: -326 }, 5, { mirror: true });
part("cylinder", "Keel sensor", { pos: V(872, 0, -168), size: D(66, 18, 18), radius2: 0.3, segments: 6, layer: "Detail" });

// ---------------------------------------------------------------- stern: outriggers, tail vanes, whips
strut("Outrigger", V(1556, 84, 126), V(1602, 254, 122), 11, { mirror: true, segments: 4 });
strut("Outrigger hook", V(1608, 250, 122), V(1530, 258, 112), 8, { mirror: true });
slab("Tail vane", 9, [[1585, 22], [1585, 66], [1690, 72], [1724, 50], [1650, 26]], (a, y, d) => [X(a), y, 128 + (a - 1585) * 0.08 + d], { mirror: true });
strut("Whips", V(1540, 92, 136), V(1700, 100, 166), 5, { mirror: true });
strut("Deck whip", V(1150, 60, 150), V(1290, 72, 282), 5);

// ---------------------------------------------------------------- the open spine ahead of the notch
strut("Trench rail", V(490, 24, 72), V(840, 27, 84), 12, { mirror: true, layer: "Detail", segments: 4 });
part("box", "Trench machinery", { pos: V(570, 0, 74), size: D(34, 36, 14), layer: "Greebles", array: { kind: "line", count: 5, step: D(-50, 0, 2) } });
part("cylinder", "Capstan", { pos: V(515, 0, 70), rot: R(90, 0, 0), size: D(18, 34, 34), segments: 8, layer: "Greebles" });
part("box", "Flank vent", { pos: V(470, 58, -8), size: D(46, 22, 14), mirror: true, layer: "Greebles" });

// ---------------------------------------------------------------- weapons and drive
h.arcs = [
  G.newArc("DorsalTurret", "Dorsal", { size: "Medium_Weapon", type: "Ballistic_Hardpoint", count: 1, priority: 3, mirror: false }),
  G.newArc("ForwardGuns", "Forward", { h: 30, v: 30, size: "Small_Weapon", type: "Energy_Hardpoint", count: 2, priority: 2 }),
  G.newArc("BroadsidePort", "Port", { h: 140, v: 70, size: "Small_Weapon", type: "Missile_Hardpoint", count: 1, priority: 1, mirror: false }),
  G.newArc("BroadsideStarboard", "Starboard", { h: 140, v: 70, size: "Small_Weapon", type: "Missile_Hardpoint", count: 1, priority: 1, mirror: false }),
];
// the forward pair and the broadside launchers sit in the magazines' front and outer faces (a pin places one socket,
// without its mirror twin, so each side has its own)
h.pins = [[1, 934, -115], [1, 934, 115], [2, 1052, -152.8], [3, 1052, 152.8]].map(([i, a, y]) => ({ arcId: h.arcs[i].id, Location: V(a, y, 80) }));
h.engines = [G.newEngine({ name: "Main", width: 130, height: 100, length: 140 })];

const P = { format: G.FORMAT, version: G.VERSION, settings: G.defaultSettings(), hulls: [h] };
// The mirror flags above are this script's shorthand: they become the hull's centreline plane and what's left out of it.
G.adoptMirrors(h, G.oldMirror);
const b = G.build(h, P.settings);
const issues = G.validate(P, new Map([[h.id, b]]));
const bb = G.boundsOf(b);
console.log(`${h.name}: ${b.tris.length} tris (target ${b.budget}) · ${b.shells} shells · hardpoints`, b.hardpoints.map((p) => `${p.name} ${p.mode} (${p.pos.map(Math.round)}) ${(p.coverage || 0).toFixed(2)}`).join("; "));
console.log("bounds", JSON.stringify(bb));
const by = {}; for (const t of b.tris) { const f = b.faces[t.face]; const k = f ? (f.part ? h.parts.find((p) => p.id === f.part).name : f.body ? h.bodies.find((p) => p.id === f.body).name : "spine") : t.kind; by[k] = (by[k] || 0) + 1; }
if (process.env.VERBOSE) console.log(by);
for (const i of issues) console.log(i.level + ":", i.msg);
fs.writeFileSync(out, G.save(P));
console.log("->", out);
if (issues.length) process.exitCode = 1;
