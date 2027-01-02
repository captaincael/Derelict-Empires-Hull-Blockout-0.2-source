// Builds "Reference Test - Long Prow Battlecruiser.dehull" from a grey-shaded concept render (Images/Ship Sets/
// bb28ab47....jpg): a humped, segmented hull whose stern hooks down, a long slab prow over an open launch trough, and
// two drooping wings with open, split leading edges.
//
// Sizes were measured: the render's camera was recovered from the ship's symmetry (12 degree lens, 27 degrees down), so
// mirrored pairs of pixels give places in 3D. Everything is in those units: x forward from the trough's mouth, y to
// starboard, z up. K turns them into cm. The far side, the stern face and the underside aren't in the picture: guesses.
// node examples/make_longprow_battlecruiser.js [out.dehull]
const path = require("path"), fs = require("fs");
const G = require("../app/js/geom.js");
const out = process.argv[2] || path.join(__dirname, "Reference Test - Long Prow Battlecruiser.dehull");

const K = 36;
const D = (x, y, z) => ({ X: x * K, Y: y * K, Z: z * K });
const R = (Pitch, Yaw, Roll) => ({ Pitch, Yaw, Roll });
const h = G.newHull("Long Prow Battlecruiser");
h.class = "Battlecruiser";
h.sides = 10;
h.notes = "Test: built from one concept render. The long prow is taken as the bow. Red-lit mouths are modelled as weapon / launch tubes; the stern engine is a guess (not visible).";

const part = (kind, name, o) => { const p = Object.assign(G.newPart(kind, o.pos || D(0, 0, 0)), { name }, o); h.parts.push(p); return p; };
const box = (name, x, y, z, sx, sy, sz, o = {}) => part("box", name, Object.assign({ pos: D(x, y, z), size: D(sx, sy, sz), layer: "Detail" }, o));
const strut = (name, a, b, t, o = {}) => part("strut", name, Object.assign({ from: D(...a), to: D(...b), size: D(t, t, t), segments: 3, layer: "Greebles" }, o));
const line = (count, x, y = 0, z = 0) => ({ kind: "line", count, step: D(x, y, z) });
// A station from its top and bottom: [x, width, top, bottom, profile, pitch]
const st = (list, x0, pts) => list.map(([x, w, t, b, p, pitch]) => Object.assign(G.newStation((x - x0) * K, w * K, (t - b) * K, ((t + b) / 2) * K), { shape: "custom", pts: (p || pts).map((q) => q.slice()), pitch: pitch || 0 }));
const body = (name, list, pts, o = {}) => {
  const x0 = list[Math.floor(list.length / 2)][0];
  const b = Object.assign(G.newBody("pod", D(x0, 0, 0)), { name, mirror: false, sides: pts.length * 2, stations: st(list, x0, pts) }, o);
  h.bodies.push(b); return b;
};
// A body open along its front (a wing's split leading edge, an oval mouth): it lofts along Y (yawed 90), so its
// "port" half is the front, pulled in between two lips. Stations: [y, aft x, front x, top, bottom, open 0..1, back 0..1]
const AFT = [[0.35, 1], [0.8, 0.8], [1, 0.35], [1, -0.35], [0.8, -0.8], [0.35, -1]];
function openFront(name, list, o = {}) {
  const y0 = list[Math.floor(list.length / 2)][0] || 1e-9, m = o.mirror !== false;
  const b = Object.assign(G.newBody("pod", D(0, y0, 0)), { name, sides: 12, symmetric: false, rot: R(0, 90, 0), mirror: m }, o);
  b.stations = list.map(([y, a, f, t, bt, open, back = 0]) => Object.assign(G.newStation((y - y0) * K, (f - a) * K, (t - bt) * K, ((t + bt) / 2) * K), {
    y: (-(a + f) / 2) * K, shape: "custom", pts: AFT.map((q) => q.slice()),
    ptsPort: open > 0 ? [[1, 1], [1, open], [back, open], [back, -open], [1, -open], [1, -1]] : [[0.8, 1], [1, 0.6], [1, 0.2], [1, -0.2], [1, -0.6], [0.8, -1]],
  }));
  h.bodies.push(b); return b;
}

// ---------------------------------------------------------------- the core: a hump whose stern hooks down (sections square to it)
h.stations = st([
  [-40, 92, 112, -30], [-90, 110, 118, -34], [-170, 112, 116, -34, null, 12], [-262, 98, 94, -34, null, 24], [-350, 80, 54, -44, null, 32], [-440, 58, -2, -66, null, 34], [-524, 36, -50, -88, null, 26],
], 0, [[0.55, 1], [0.86, 0.72], [1, 0.2], [0.94, -0.45], [0.6, -1]]);

// ---------------------------------------------------------------- armour segments over it, gaps between
const SHELL = [[0.62, 1], [0.8, 0.86], [1, 0.3], [0.97, -0.35], [0.8, -1]];
body("Shell 1", [[-78, 164, 114, -8, null, 6], [-122, 172, 112, -16, null, 6]], SHELL);
body("Shell 2", [[-140, 162, 122, -28, null, 20], [-226, 156, 84, -42, null, 24]], SHELL);
body("Shell 3", [[-246, 124, 100, -28, null, 28], [-334, 112, 52, -42, null, 30]], SHELL);
body("Shell 4", [[-352, 98, 58, -46, null, 32], [-398, 84, 28, -56, null, 32]], SHELL);
body("Stern shell", [[-414, 72, 14, -62, null, 32], [-470, 58, -20, -78, null, 30], [-520, 42, -48, -88, null, 24]], SHELL);
part("block", "Spine deck, aft", { pos: D(-296, 0, 87), rot: R(27, 0, 0), size: D(70, 46, 16), taperX: 0.86, taperY: 0.8, layer: "Structure" });
part("block", "Spine deck", { pos: D(-190, 0, 115), rot: R(16, 0, 0), size: D(84, 60, 18), taperX: 0.9, taperY: 0.8, layer: "Structure" });
part("block", "Spine deck, fore", { pos: D(-104, 0, 121), rot: R(3, 0, 0), size: D(62, 74, 14), taperX: 0.9, taperY: 0.82, layer: "Structure" });
box("Spine blocks", -122, 24, 128, 20, 14, 8, { rot: R(4, 0, 0), mirror: true, layer: "Greebles", array: line(3, -32, 0, -4) });
for (const [i, x, w, z, p] of [[1, -100, 85, 50, 6], [2, -184, 79, 38, 22], [3, -290, 59, 24, 29]]) {
  part("plate", `Shell ${i} cheek plate`, { pos: D(x, w - 1, z), rot: R(p, 0, 0), size: D(i === 1 ? 30 : 58, 8, 44), taperX: 0.85, taperY: 0.7, mirror: true, layer: "Detail" });
}
box("Stern window slots", -448, 31, -28, 11, 6, 15, { rot: R(32, 0, 0), mirror: true, layer: "Greebles", array: line(4, -19, -2.6, -12) });

// ---------------------------------------------------------------- shoulders: a pauldron each side, its front face raked
const sh = Object.assign(G.newBody("pod", D(0, 48, 0)), { name: "Shoulder pauldron", mirror: true, sides: 8, symmetric: false });
sh.stations = [[50, 46, 70, 112, 66, 27], [-14, 26, 88, 100, 44, 12], [-76, 20, 97, 90, 20, 4]].map(([x, yi, yo, t, b, pitch]) => Object.assign(G.newStation(x * K, (yo - yi) * K, (t - b) * K, ((t + b) / 2) * K), {
  y: ((yi + yo) / 2 - 48) * K, pitch, shape: "custom", pts: [[0.86, 1], [1, 0.6], [1, -0.8], [0.9, -1]], ptsPort: [[1, 1], [1, 0.4], [1, -0.4], [1, -1]],
}));
h.bodies.push(sh);
box("Shoulder louvre", -16, 32, 102, 54, 24, 18, { mirror: true, rot: R(-3, 0, 0) });
part("cylinder", "Prow trunk", { pos: D(22, 25, 84), rot: R(-3, 0, 0), size: D(116, 26, 26), segments: 8, mirror: true, layer: "Structure" });

// ---------------------------------------------------------------- the prow: a slab with a turret well and a dropped chin
// CH: a channel sunk into the top (the profile's top edge pulled down between two rails)
const P = [[0.6, 1], [0.7, 1], [1, 0.84], [1, -0.94], [0.8, -1]], CH = [[0.58, 0.78], [0.6, 1], [1, 0.84], [1, -0.94], [0.8, -1]];
const prow = body("Prow", [
  [640, 17, 69, 45], [630, 17, 70, 44], [629, 17, 70, 27], [609, 18, 72, 26], [606, 19, 72, 14], [492, 25, 85, 19], [474, 26, 87, 33], [446, 26, 90, 33], [438, 26, 80, 33], [372, 28, 80, 33], [360, 28, 100, 33],
  [312, 28, 103, 33], [311, 28, 103, 33, CH], [274, 28, 105, 33, CH], [273, 28, 105, 33], [236, 29, 107, 34], [235, 29, 107, 34, CH], [196, 29, 110, 36, CH], [195, 29, 110, 36],
  [148, 30, 113, 40], [147, 30, 113, 40, CH], [92, 32, 116, 43, CH], [91, 32, 116, 43], [-100, 42, 127, 50],
], P, { sides: 10 });
box("Prow fork", 648, 6.6, 58, 32, 4, 14, { mirror: true, layer: "Structure" });
part("plate", "Prow roof plates", { pos: D(42, 0, 120.5), rot: R(-3.2, 0, 0), size: D(56, 22, 4), layer: "Detail", array: line(3, -66, 0, 3.9) });
part("plate", "Prow nose plates", { pos: D(618, 0, 72), rot: R(-6.4, 0, 0), size: D(30, 11, 4), layer: "Detail", array: line(4, -39, 0, 4.4) });
for (const [i, x, z, hh] of [[1, 100, 78, 36], [2, 206, 74, 40]]) box(`Flank niche ${i}`, x, 15, z, 22, 5, hh, { mirror: true });
for (const x of [250, 262]) part("cylinder", "Flank sensor", { pos: D(x, 15, 70), rot: R(0, 90, 0), size: D(7, 13, 13), segments: 8, mirror: true, layer: "Greebles" });
box("Flank plates", 330, 13.6, 62, 44, 3, 26, { mirror: true, array: line(3, 82, -1.1, -2) });
box("Well vents", 430, 0, 82, 3, 20, 6, { layer: "Greebles", array: line(4, -6) });

// ---------------------------------------------------------------- the trough under it: a U section, ribbed, two gun blocks at the lip
const U = [[0.5, -0.3], [0.74, 1], [1, 1], [1, -0.3], [0.62, -1]];
body("Launch trough", [[336, 36, -10, -31], [222, 40, -5, -34], [217, 42, -5, -38], [106, 44, 0, -39], [100, 47, 0, -42], [2, 54, 3, -42]], U);
box("Trough ribs", 326, 0, -21, 3, 26, 7, { layer: "Greebles", array: line(12, -25, 0, -0.3) });
box("Trough vents", 208, 20, -24, 6, 6, 18, { mirror: true, layer: "Greebles", array: line(8, -12.5, 0.2, 0.2) });
part("wedge", "Trough skirt", { pos: D(-4, 38, -30), rot: R(6, -12, 0), size: D(100, 46, 12), taperX: 0.9, taperY: 0.6, mirror: true, layer: "Structure" });
part("block", "Lip gun block", { pos: D(326, 23, -16), size: D(44, 18, 15), taperX: 0.8, taperY: 0.8, mirror: true, layer: "Structure" });
for (const y of [19, 23, 27]) strut("Lip guns", [342, y, -18], [358, y, -18], 2.5, { mirror: true });

// ---------------------------------------------------------------- the great mouth at the trough's head, and the wings' mouths
openFront("Great mouth", [[43, -46, 2, 14, -6, 0], [38, -48, 6, 21, -13, 0.45], [24, -50, 8, 25, -17, 0.68], [-24, -50, 8, 25, -17, 0.68], [-38, -48, 6, 21, -13, 0.45], [-43, -46, 2, 14, -6, 0]], { mirror: false });
for (const [i, y, x, z] of [[1, 100, 32, 18], [2, 142, 36, 13]]) openFront(`Wing mouth ${i}`, [[y + 19, x - 40, x, z + 4, z - 5, 0], [y + 12, x - 42, x + 4, z + 10, z - 11, 0.6], [y - 12, x - 42, x + 4, z + 12, z - 9, 0.6], [y - 19, x - 40, x, z + 6, z - 3, 0]]);
openFront("Wing", [[214, 14, 50, 23, -7, 0.8], [180, -4, 42, 29, -7, 0.8], [140, -22, 34, 34, -6, 0.8], [96, -40, 26, 38, -4, 0.8], [40, -58, 16, 42, -2, 0.8]]);
openFront("Wing tip, upper", [[247, 38, 48, 13, 10, 0], [228, 24, 50, 19, 13, 0], [206, 12, 50, 24, 18, 0]]);
openFront("Wing tip, lower", [[244, 38, 50, -2, -5, 0], [226, 24, 56, -2, -7, 0], [206, 12, 56, -3, -8, 0]]);

// ---------------------------------------------------------------- masts
strut("Shoulder mast", [-42, -92, 84], [-28, -95, 214], 3);
strut("Shoulder mast, short", [-52, -92, 84], [-42, -95, 180], 3);
strut("Shoulder mast root", [-46, -92, 78], [-42, -92, 122], 8, { segments: 4 });
strut("Spine mast", [-101, -55, 104], [-98, -55, 195], 3);
strut("Spine mast, short", [-108, -55, 104], [-108, -55, 170], 3);
strut("Prow masts", [288, 3, 96], [290, 3, 172], 1.8, { mirror: true });
strut("Belly mast, aft", [-342, 46, -30], [-339, 50, -147], 3, { mirror: true });
strut("Belly mast, fore", [-200, 56, -28], [-221, 65, -133], 4, { mirror: true });
part("cylinder", "Belly mast pods", { pos: D(-200, 57, -40), rot: R(70, 0, 0), size: D(26, 16, 16), segments: 6, mirror: true, layer: "Detail" });
part("cylinder", "Belly mast pods, aft", { pos: D(-342, 46, -40), rot: R(70, 0, 0), size: D(24, 14, 14), segments: 6, mirror: true, layer: "Detail" });
strut("Stern whips", [-445, 24, -4], [-480, 20, 36], 2, { mirror: true });
strut("Stern whips, fore", [-368, 34, 30], [-396, 30, 63], 2, { mirror: true });
strut("Wing tip whip", [50, 232, -4], [50, 232, -24], 1.5, { mirror: true });

// ---------------------------------------------------------------- weapons where the picture has turrets, and drives
const S = Object.assign(G.defaultSettings(), { gridUnit: 9 * K, spacing: 4 * K, sampleStep: 10 * K });
h.arcs = [
  G.newArc("ProwTurret", "Dorsal", { count: 1, size: "Medium_Weapon", priority: 5, mirror: false }),
  G.newArc("SpineTurret", "Dorsal", { count: 1, size: "Medium_Weapon", priority: 4, mirror: false }),
  G.newArc("ShoulderStarboard", "Dorsal", { count: 1, size: "Medium_Weapon", priority: 3, mirror: false }),
  G.newArc("ShoulderPort", "Dorsal", { count: 1, size: "Medium_Weapon", priority: 3, mirror: false }),
  G.newArc("SpinalTrough", "Forward", { h: 15, v: 15, count: 1, size: "Medium_Weapon", type: "Energy_Hardpoint", priority: 6, mirror: false }),
];
// a pin must lie on the hull: drop each dorsal one onto whatever is under it; the spinal one goes in the great mouth
// The mirror flags above are this script's shorthand: they become the hull's centreline plane and what's left out of it.
G.adoptMirrors(h, G.oldMirror);
const scene = G.makeScene(G.buildFaces(h)), drop = (x, y) => 300 - G.rayHit(scene, [x * K, y * K, 300 * K], [0, 0, -1]) / K;
h.pins = [[0, 398, 0], [1, -286, 0], [2, -46, 66], [3, -46, -66], [4, -21, 0, 4]].map(([i, x, y, z]) => ({ arcId: h.arcs[i].id, Location: D(x, y, z ?? drop(x, y)) }));
h.engines = [G.newEngine({ name: "Main", width: 30 * K, height: 30 * K, length: 24 * K })];

const proj = { format: G.FORMAT, version: G.VERSION, settings: S, hulls: [h] };
const b = G.build(h, S), issues = G.validate(proj, new Map([[h.id, b]]));
console.log(`${h.name}: ${b.tris.length} tris (target ${b.budget}) · ${b.shells} shells`);
for (const p of b.hardpoints) console.log(" ", p.name, p.mode, p.pos.map((v) => Math.round(v / K)).join(","), `sees ${Math.round(p.coverage * 100)}%`);
console.log("  size (m)", b.bounds.max.map((v, i) => Math.round((v - b.bounds.min[i]) / 100)).join(" x "));
for (const i of issues) console.log(i.level + ":", i.msg);
fs.writeFileSync(out, G.save(proj));
console.log("->", out);
