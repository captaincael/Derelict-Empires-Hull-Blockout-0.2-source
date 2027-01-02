// Builds "Reference Test - Split Prow Battlecruiser.dehull" from three screenshots of one ship (three-quarter from port,
// starboard side, stern): a long hull whose bow splits into two hollow prongs, a central tower above and below, four
// canted main nacelles, eight small ones on stub wings, X winglets, and a bridge pod on a strut, starboard only.
//
// Sizes were measured: the three cameras were solved together from features seen in more than one picture, using the
// ship's symmetry (port / starboard and top / bottom). Units here: x = forward of the stern (the ship is 1000 long),
// y = starboard, z = up from the middle. K turns them into cm; the real size isn't in the pictures, so 460 m is a guess.
// node examples/make_splitprow_battlecruiser.js [out.dehull]
const path = require("path"), fs = require("fs");
const G = require("../app/js/geom.js");
const out = process.argv[2] || path.join(__dirname, "Reference Test - Split Prow Battlecruiser.dehull");

const K = 46;
const V = (x, y, z) => ({ X: (x - 500) * K, Y: y * K, Z: z * K });   // a place
const D = (x, y, z) => ({ X: x * K, Y: y * K, Z: z * K });           // a size or a step
const R = (Pitch, Yaw, Roll) => ({ Pitch, Yaw, Roll });
const h = G.newHull("Split Prow Battlecruiser");
h.class = "Battlecruiser";
h.sides = 16;
h.notes = "Test: built from three screenshots, sizes measured from them. Overall size (460 m) is a guess.";

const part = (kind, name, o) => { const p = Object.assign(G.newPart(kind, o.pos || D(0, 0, 0)), { name }, o); h.parts.push(p); return p; };
const box = (name, at, size, o = {}) => part("box", name, Object.assign({ pos: V(...at), size: D(...size), layer: "Detail" }, o));
const strut = (name, a, b, t, o = {}) => part("strut", name, Object.assign({ from: V(...a), to: V(...b), size: D(t, t, t), segments: 4, layer: "Greebles" }, o));
const line = (count, x, y = 0, z = 0) => ({ kind: "line", count, step: D(x, y, z) });
// The ship is the same above and below: make a thing twice, the second time with z the other way up.
const both = (f) => [f(1, ""), f(-1, ", lower")];
const flip = (pts) => pts.map(([y, z]) => [y, -z]).reverse();

// A lofted body. Stations: [x, inner y, outer y, top z, bottom z, pitch], or with sym: [x, width, top z, bottom z, pitch]
function body(name, list, pts, o = {}) {
  const { at = [list[0][0], 0, 0], ptsPort, s = 1, sym = true, ...rest } = o;
  const b = Object.assign(G.newBody("pod", V(at[0], at[1], at[2] * s)), { name, mirror: false, symmetric: sym, sides: pts.length * 2 }, rest);
  b.stations = list.map((q) => {
    const [x, yi, yo, t, bt, pitch = 0] = sym ? [q[0], -q[1] / 2, q[1] / 2, ...q.slice(2)] : q;
    const a = Object.assign(G.newStation((x - at[0]) * K, (yo - yi) * K, (t - bt) * K, (s * (t + bt) / 2) * K), { y: ((yi + yo) / 2 - (sym ? 0 : at[1])) * K, pitch: pitch * s, shape: "custom" });
    a.pts = (s > 0 ? pts : flip(pts)).map((p) => p.slice());
    if (ptsPort) a.ptsPort = (s > 0 ? ptsPort : flip(ptsPort)).map((p) => p.slice());
    return a;
  });
  h.bodies.push(b); return b;
}
// A solid between two rings of points [x, y, z] (same count), as a mesh part: for shapes no part kind makes.
function solid(name, A, B, o = {}) {
  const n = A.length, P = [...A, ...B].flatMap(([x, y, z]) => [(x - 500) * K, y * K, z * K]), F = [];
  for (let i = 1; i + 1 < n; i++) F.push(0, i + 1, i, n, n + i, n + i + 1);
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; F.push(i, j, n + j, i, n + j, n + i); }
  let vol = 0; // outward faces, whichever way the rings were drawn
  const q = (i) => P.slice(i * 3, i * 3 + 3);
  for (let i = 0; i < F.length; i += 3) { const [a, b, c] = [q(F[i]), q(F[i + 1]), q(F[i + 2])]; vol += a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]); }
  if (vol < 0) for (let i = 0; i < F.length; i += 3) [F[i], F[i + 1]] = [F[i + 1], F[i]];
  const m = G.meshFromTris(name, P, F);
  if (!m || m.mesh.open) throw new Error(`${name}: ${m ? m.mesh.open + " open edges" : "no faces"}`);
  h.meshes.push(m.mesh);
  const p = G.newMeshPart(m.mesh, m.centre, Object.assign({ name, layer: "Structure", mirror: true }, o));
  h.parts.push(p); return p;
}

// ---------------------------------------------------------------- the main hull: a trench along each flank, widest at the winglets
const HULL = [[0.36, 1], [0.8, 0.7], [1, 0.24], [0.9, 0.17], [0.9, -0.17], [1, -0.24], [0.8, -0.7], [0.36, -1]];
h.stations = [[745, 176, 62], [700, 206, 74], [640, 212, 86], [440, 214, 88], [400, 226, 80], [342, 250, 72], [266, 240, 68], [250, 150, 56], [195, 138, 48]]
  .map(([x, w, ht]) => Object.assign(G.newStation((x - 500) * K, w * K, ht * K, 0), { shape: "custom", pts: HULL.map((p) => p.slice()) }));

both((s, n) => {
  // the big raised deck on each shoulder, and the spine strip ahead of it
  const deck = [[446, 34], [428, 76], [372, 117], [311, 126], [264, 113], [254, 34]];
  solid("Shoulder deck" + n, deck.map(([x, y]) => [x, y, 22 * s]), deck.map(([x, y]) => [350 + (x - 350) * 0.93, 75 + (y - 75) * 0.92, 42 * s]));
  part("plate", "Spine strip" + n, { pos: V(545, 0, 44.5 * s), rot: R(0, 0, s > 0 ? 0 : 180), size: D(270, 66, 5), taperX: 0.96, taperY: 0.8, layer: "Structure" });
  // the numbered buttresses down each flank
  const rib = [[62, 40, 8], [86, 35, 10], [110, 14, 18], [109, 7, 18], [76, 7, 18]];
  solid("Flank buttress" + n, rib.map(([y, z, l]) => [613 - l, y, z * s]), rib.map(([y, z, l]) => [613 + l, y, z * s]), { layer: "Detail", array: line(4, -57) });
});
box("Flank machinery", [650, 97, 0], [22, 10, 11], { mirror: true, layer: "Greebles", array: line(5, -44) });

// ---------------------------------------------------------------- the prow: two prongs, hollow on the inside, under a slotted deck
const OUTER = [[0.3, 1], [0.85, 0.5], [1, 0.2], [1, -0.2], [0.85, -0.5], [0.3, -1]];
const HOLLOW = [[1, 1], [1, 0.55], [0.1, 0.45], [0.1, -0.45], [1, -0.55], [1, -1]];
body("Prong", [[1000, 45, 55, 3.5, -3.5], [990, 44, 58, 5, -5], [922, 43, 74, 10.5, -10.5], [825, 40, 98, 17, -17], [783, 38, 102, 21, -21], [690, 34, 102, 30, -30]],
  OUTER, { at: [825, 70, 0], sym: false, ptsPort: HOLLOW, mirror: true });
both((s, n) => {
  body("Prow deck" + n, [[813, 20, 46, 24, 14], [806, 18, 52, 25.5, 11], [745, 14, 70, 33, 10], [690, 12, 78, 39, 12], [655, 12, 76, 43, 20]],
    [[0.55, 1], [1, 0.1], [1, -1]], { at: [745, 42, 0], sym: false, ptsPort: [[1, 1], [1, 0], [1, -1]], mirror: true, s });
});
box("Prong machinery", [810, 58, 0], [16, 24, 10], { mirror: true, layer: "Greebles", array: line(4, 27, -0.6) });
part("cylinder", "Spinal gun", { pos: V(775, 0, 0), size: D(90, 20, 20), radius2: 0.7, segments: 8, layer: "Structure" });
strut("Spinal gun rails", [735, 13, 0], [838, 13, 0], 5, { mirror: true, layer: "Detail" });
part("sponson", "Prow side module", { pos: V(783, 103, 0), size: D(38, 14, 17), taperX: 0.75, taperY: 0.8, mirror: true, layer: "Detail" });

// ---------------------------------------------------------------- the tower, above and below, with the masts at its aft end
const TOWER = [[0.75, 1], [1, 0.75], [1, -0.8], [0.8, -1]];
const nac = [], wing = [];
both((s, n) => {
  body("Tower" + n, [[276, 34, 70, 60], [262, 42, 71.5, 56], [240, 44, 73, 14], [112, 46, 79, 8], [100, 40, 86, 8], [72, 40, 90, 14], [52, 30, 81, 26]], TOWER, { at: [160, 0, 0], s });
  box("Tower deck vents" + n, [185, 8, 77 * s], [120, 5, 4], { mirror: true, rot: R(-2.6 * s, 0, 0), layer: "Greebles" });
  box("Mast base, aft" + n, [60, 27, 72 * s], [7, 7, 34], { mirror: true });
  box("Mast base, fore" + n, [81, 26, 72 * s], [6, 6, 30], { mirror: true });
  strut("Mast, aft" + n, [60, 29, 86 * s], [60, 30, 117 * s], 2.6, { mirror: true });
  strut("Mast, fore" + n, [81, 27, 84 * s], [81, 28, 110 * s], 2.2, { mirror: true });

  // main nacelles, canted 30 degrees: an open intake, a fat middle, a long flat nozzle (stations in the nacelle's own frame)
  const c = [72, 45], roll = 30 * s, a = (30 * Math.PI) / 180;
  const pod = Object.assign(G.newBody("pod", V(100, c[0], c[1] * s)), { name: "Main nacelle" + n, mirror: true, sides: 8, rot: R(0, 0, roll) });
  pod.stations = [[190, 52, 28], [202, 58, 36], [188, 72, 47], [140, 76, 50], [78, 74, 46], [34, 63, 30], [0, 60, 21], [22, 52, 14]]
    .map(([x, w, t]) => Object.assign(G.newStation((x - 100) * K, w * K, t * K, 0), { shape: "custom", pts: [[0.74, 1], [1, 0.45], [1, -0.45], [0.74, -1]] }));
  h.bodies.push(pod); nac.push(pod);
  // a place on the nacelle: u across it (outboard and down), v out of its upper face
  const on = (x, u, v) => [x, c[0] + u * Math.cos(a) + v * Math.sin(a), (c[1] - u * Math.sin(a) + v * Math.cos(a)) * s];
  part("plate", "Nacelle cheek plate" + n, { pos: V(...on(148, 4, 25.5)), rot: R(0, 0, s > 0 ? 30 : 150), size: D(62, 40, 4), taperX: 0.85, taperY: 0.75, mirror: true });
  for (const [i, u] of [[1, -16], [2, 0], [3, 16]]) box(`Nozzle ${i}` + n, on(17, u, 0), [14, 12, 8], { rot: R(0, 0, roll), mirror: true });
  part("block", "Nacelle root" + n, { pos: V(215, 48, 30 * s), rot: R(0, 0, s > 0 ? 0 : 180), size: D(66, 44, 34), taperX: 0.8, taperY: 0.8, mirror: true, layer: "Structure" });

  // eight small nacelles in pairs on the stub wings
  for (const [w, y, x] of [["inner", 147, 10], ["outer", 187, 0]]) {
    wing.push(body(`Wing nacelle, ${w}` + n, [[240 + x, 26, 25, 9, -35], [205 + x, 36, 28, 6], [150 + x, 36, 28, 6], [98 + x, 28, 22, 8]],
      [[0.6, 1], [1, 0.2], [1, -0.4], [0.7, -1]], { at: [165, y, 0], s, mirror: true }));
  }
  // winglets, canted up and out (and down and out)
  const e = [0, -1.6, 2], blade = [[266, 122, 2], [342, 122, 2], [300, 171, 39], [270, 171, 39]];
  solid("Winglet" + n, blade.map(([x, y, z]) => [x, y + e[1], (z + e[2]) * s]), blade.map(([x, y, z]) => [x, y - e[1], (z - e[2]) * s]));
});
solid("Stub wing", [[122, 60, -4], [225, 60, -4], [225, 60, 4], [122, 60, 4]], [[125, 192, -6.5], [200, 192, -6.5], [200, 192, 6.5], [125, 192, 6.5]]);
part("block", "Wing root", { pos: V(222, 94, 0), size: D(74, 66, 30), taperX: 0.85, taperY: 0.8, mirror: true, layer: "Structure" });
box("Winglet hub", [306, 125, 0], [80, 16, 13], { mirror: true, layer: "Structure" });

// ---------------------------------------------------------------- the bridge pod: starboard only
body("Bridge pod", [[428, 8, 64, 59], [404, 27, 72, 52], [380, 32, 75, 50.5], [345, 31, 75, 51], [320, 22, 71, 55], [311, 12, 67, 58]], [[0.55, 1], [1, 0.1], [0.9, -0.5], [0.5, -1]], { at: [370, 66, 0] });
solid("Bridge strut", [[345, 60, 55], [395, 60, 55], [395, 72, 55], [345, 72, 55]], [[320, 70, 34], [372, 70, 34], [372, 90, 34], [320, 90, 34]], { mirror: false });

// ---------------------------------------------------------------- weapons where the pictures have turrets, and the drives
const S = Object.assign(G.defaultSettings(), { gridUnit: 320, spacing: 150, sampleStep: 460 });
const arc = (name, dir, o) => { const a = G.newArc(name, dir, Object.assign({ count: 1, mirror: false }, o)); h.arcs.push(a); return a; };
// The mirror flags above are this script's shorthand: they become the hull's centreline plane and what's left out of it.
G.adoptMirrors(h, G.oldMirror);
const scene = G.makeScene(G.buildFaces(h));
// a pin lies on the hull: drop it onto whatever is there, from above or below
const pin = (a, x, y, s) => h.pins.push({ arcId: a.id, Location: V(x, y, s * (300 - G.rayHit(scene, [(x - 500) * K, y * K, s * 300 * K], [0, 0, -s]) / K)) });
const spinal = arc("SpinalGun", "Forward", { h: 15, v: 15, size: "Medium_Weapon", type: "Energy_Hardpoint", priority: 6 });
h.pins.push({ arcId: spinal.id, Location: V(820, 0, 0) });
pin(arc("SpineTurret", "Dorsal", { priority: 5 }), 660, 0, 1);
for (const [side, y] of [["Starboard", 58], ["Port", -58]]) {
  pin(arc("ForeDorsal" + side, "Dorsal", { priority: 4 }), 700, y, 1);
  pin(arc("ForeVentral" + side, "Ventral", { priority: 3 }), 700, y, -1);
}
const keel = arc("KeelTurret", "Ventral", { count: 3, priority: 2 });
for (const x of [428, 474, 520]) pin(keel, x, 0, -1);
h.engines = [
  ...nac.map((b, i) => G.newEngine({ name: `Main ${i + 1}`, body: b.id, width: 50 * K, height: 34 * K, length: 20 * K, mirror: true })),
  ...wing.map((b, i) => G.newEngine({ name: `Wing ${i + 1}`, body: b.id, width: 26 * K, height: 18 * K, length: 20 * K, mirror: true })),
];

const proj = { format: G.FORMAT, version: G.VERSION, settings: S, hulls: [h] };
G.adoptMirrors(h); // the arcs and engines
const b = G.build(h, S), issues = G.validate(proj, new Map([[h.id, b]]));
console.log(`${h.name}: ${b.tris.length} tris (target ${b.budget}) · ${b.shells} shells · ${b.engines.length} engine sockets`);
for (const p of b.hardpoints) console.log(" ", p.name, p.mode, p.pos.map((v, i) => Math.round(v / K) + (i ? 0 : 500)).join(","), `sees ${Math.round(p.coverage * 100)}%`);
console.log("  size (m)", b.bounds.max.map((v, i) => Math.round((v - b.bounds.min[i]) / 100)).join(" x "));
for (const i of issues) console.log(i.level + ":", i.msg);
fs.writeFileSync(out, G.save(proj));
console.log("->", out);
if (issues.length) process.exitCode = 1;
