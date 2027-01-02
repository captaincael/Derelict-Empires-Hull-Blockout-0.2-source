// Builds "Magino Diktat - Mid-Line Frigate 02 Freighter.dehull" from the commissioned sketch (Ships_MD_sketch_03,
// "Mid-Line Frigate 02 (Civilian/Freighter)"): a command head with searchlights, a spine and chassis racked with two
// rows of containers a side, a shouldered drive block with twin engines, and a manipulator arm under each bow platform.
//
// Proportions were read off the sketch by undoing its three-quarter view (and the perspective along its length).
// Everything below is in sketch units: x = forward of the head's front face (so mostly negative), y = starboard, z = up
// from the big searchlights. K turns them into cm. Needs a Hull Blockout build with mesh parts (the model importer).
// node examples/make_diktat_freighter.js [out.dehull]
const path = require("path"), fs = require("fs");
const G = require("../app/js/geom.js");
const out = process.argv[2] || path.join(__dirname, "Magino Diktat - Mid-Line Frigate 02 Freighter.dehull");

const K = 1.5, X = (x) => (x + 505) * K;
const V = (x, y, z) => ({ X: X(x), Y: y * K, Z: z * K });
const D = (x, y, z) => ({ X: x * K, Y: y * K, Z: z * K });   // a size or a step, not a place
const R = (Pitch, Yaw, Roll) => ({ Pitch, Yaw, Roll });

const h = G.newHull("Diktat Mid-Line Freighter 02");
h.class = "Industrial";
h.sides = 8;
h.notes = "Magino Diktat. Civilian freighter, after Ships_MD_sketch_03 'Mid-Line Frigate 02 (Civilian/Freighter)'. Frigate sized, classed Industrial. The port side mirrors the starboard; the underside and stern face aren't in the sketch and are guesses.";

const part = (kind, name, o) => { const p = Object.assign(G.newPart(kind, o.pos || D(0, 0, 0)), { name }, o); h.parts.push(p); return p; };
const box = (name, x, y, z, sx, sy, sz, o = {}) => part("box", name, Object.assign({ pos: V(x, y, z), size: D(sx, sy, sz), layer: "Detail", mirror: y !== 0 }, o));
const strut = (name, from, to, t, o = {}) => part("strut", name, Object.assign({ from: V(...from), to: V(...to), size: D(t, t, t), segments: 3, layer: "Greebles", mirror: from[1] !== 0 }, o));
// Stations: [x, width, height, z of the middle]; pts: a custom half profile, or "box" / "poly"
const st = (list, x0, pts) => list.map(([x, w, ht, z]) => Object.assign(G.newStation(X(x) - x0, w * K, ht * K, (z || 0) * K), Array.isArray(pts) ? { shape: "custom", pts: pts.map((p) => p.slice()) } : { shape: pts || "poly" }));
const body = (name, sides, list, pts, y = 0, z = 0) => {
  const x0 = list[Math.floor(list.length / 2)][0];
  const b = Object.assign(G.newBody("pod", V(x0, y, z)), { name, sides, mirror: y !== 0, stations: st(list, X(x0), pts) });
  h.bodies.push(b); return b;
};
const addMesh = (name, P, F, o) => {
  const m = G.meshFromTris(name, P.map((v) => v), F);
  if (!m || m.mesh.open) throw new Error(`${name}: ${m ? m.mesh.open + " open edges" : "no faces"}`);
  h.meshes.push(m.mesh);
  const p = G.newMeshPart(m.mesh, m.centre, Object.assign({ name, layer: "Structure", mirror: true }, o));
  h.parts.push(p); return p;
};
// An outline [[p, q]] cut from a sheet t thick; at(p, q, d) -> [x, y, z] places a point d off its middle.
function slab(name, t, outline, at, o) {
  if (G.area2(outline) < 0) outline = outline.slice().reverse();
  const n = outline.length, P = [], F = [];
  for (const s of [-1, 1]) for (const [p, q] of outline) { const [x, y, z] = at(p, q, (s * t) / 2); P.push(X(x), y * K, z * K); }
  for (const [i, j, k] of G.triangulate(outline)) F.push(i, k, j, n + i, n + j, n + k);
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; F.push(i, j, n + j, i, n + j, n + i); }
  // wind it outward whichever way at() maps the plane
  let vol = 0; const v = (i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
  for (let i = 0; i < F.length; i += 3) vol += G.dot(v(F[i]), G.cross(v(F[i + 1]), v(F[i + 2])));
  if (vol < 0) for (let i = 0; i < F.length; i += 3) [F[i + 1], F[i + 2]] = [F[i + 2], F[i + 1]];
  return addMesh(name, P, F, o);
}
const flat = (z) => (x, y, d) => [x, y, z + d];
function sphere(name, x, y, z, r, seg, bands, o) {
  const P = [X(x), y * K, (z + r) * K], F = [], id = (b, s) => 1 + (b - 1) * seg + (s % seg);
  for (let b = 1; b < bands; b++) for (let s = 0; s < seg; s++) { const t = (Math.PI * b) / bands, u = (2 * Math.PI * s) / seg; P.push(X(x + r * Math.sin(t) * Math.cos(u)), (y + r * Math.sin(t) * Math.sin(u)) * K, (z + r * Math.cos(t)) * K); }
  const end = P.length / 3; P.push(X(x), y * K, (z - r) * K);
  for (let s = 0; s < seg; s++) {
    F.push(0, id(1, s), id(1, s + 1));
    for (let b = 1; b < bands - 1; b++) F.push(id(b, s), id(b + 1, s), id(b + 1, s + 1), id(b, s), id(b + 1, s + 1), id(b, s + 1));
    F.push(end, id(bands - 1, s + 1), id(bands - 1, s));
  }
  return addMesh(name, P, F, o);
}

// ---------------------------------------------------------------- chassis: chin block, container frame, drive block
h.stations = st([
  [-28, 104, 96, -98], [-310, 116, 104, -98], [-385, 132, 134, -163], [-728, 132, 134, -163], [-744, 252, 158, -138], [-890, 248, 152, -136], [-968, 206, 122, -126],
], 0, "box");
// the spine over it, swelling into the drive block's shoulder
body("Spine", 8, [[-350, 116, 176, -10], [-724, 116, 176, -10], [-742, 150, 186, -4], [-880, 146, 176, -8], [-952, 96, 120, -28]], [[0.5, 1], [1, 0.55], [1, -0.7], [0.8, -1]]);
slab("Drive skid", 14, [[-742, 96], [-900, 100], [-1010, 62], [-1010, 0], [-742, 0]], (x, y, d) => [x, y, -214 - (x + 742) * 0.08 + d], {});

// ---------------------------------------------------------------- command head
body("Command head", 10, [[0, 134, 108, 14], [-26, 158, 134, 14], [-120, 166, 148, 14], [-364, 168, 152, 15], [-388, 138, 126, 14]], [[0.5, 1], [0.9, 0.74], [1, 0.25], [1, -0.62], [0.8, -1]]);
body("Cheek blister", 6, [[-252, 10, 10], [-282, 32, 38], [-340, 38, 46], [-374, 26, 30]], "poly", 82, -34);
// searchlights: tapered housings that flare to the lens
part("cylinder", "Searchlight, main", { pos: V(-34, 74, -8), size: D(84, 34, 34), radius2: 1.5, segments: 8, mirror: true, layer: "Structure" });
part("cylinder", "Searchlight, upper", { pos: V(-22, 74, 48), size: D(58, 20, 20), radius2: 1.45, segments: 8, mirror: true, layer: "Detail" });
part("cylinder", "Lens", { pos: V(9, 74, -8), size: D(4, 40, 40), segments: 8, mirror: true, layer: "Detail" });
box("Window strips", -330, 83, 40, 34, 4, 5, { layer: "Greebles", array: { kind: "line", count: 4, step: D(66, 0, 0) } });
box("Bridge window", 0, 0, 34, 4, 60, 9);
strut("Nose probe", [-4, -34, -12], [92, -34, -12], 4, { mirror: false });
part("cylinder", "Blister prongs", { pos: V(-262, 74, -74), rot: R(-90, 0, 0), size: D(34, 10, 10), radius2: 0, segments: 4, mirror: true, layer: "Greebles", array: { kind: "line", count: 2, step: D(-46, 0, 0) } });

// ---------------------------------------------------------------- cargo: two containers a side on each of two racks
for (const [tag, y, z, sy, sz, x0] of [["upper", 58, -30, 62, 116, -466], ["lower", 106, -168, 88, 130, -478]]) {
  const row = { kind: "line", count: 2, step: D(-164, 0, 0) }, o = (l) => ({ layer: l, group: `Cargo, ${tag}`, array: row });
  box(`Container, ${tag}`, x0, y, z, 156, sy, sz, o("Structure"));
  box(`Container rim, ${tag}`, x0 + 66, y + 1, z, 12, sy + 6, sz + 6, o("Detail"));
  box(`Container lock bar, ${tag}`, x0 - 8, y + sy / 2, z, 8, 6, 62, o("Greebles"));
  box(`Container handwheel, ${tag}`, x0 - 8, y + sy / 2 + 2, z, 24, 6, 8, o("Greebles"));
  for (const dx of [-46, 34]) box(`Container latch, ${tag}`, x0 + dx, y + sy / 2 - 5, z + sz / 2, 20, 16, 7, o("Greebles"));
}
// the shelf between the racks, and the bulkhead that closes the lower one off at the front
slab("Rack shelf", 18, [[-744, 50], [-744, 152], [-404, 156], [-388, 156], [-312, 52]], flat(-95), {});
slab("Shelf lip", 32, [[-402, 50], [-402, 157], [-387, 157], [-311, 52]], flat(-118), {});
slab("Rack bulkhead", 98, [[-402, 50], [-402, 146], [-388, 146], [-328, 52]], flat(-182), {});
sphere("Ballast tank", -306, 84, -204, 42, 8, 5, {});

// ---------------------------------------------------------------- spine top: tanks, masts, dish ball
part("cylinder", "Spine tank", { pos: V(-548, 0, 74), size: D(106, 62, 50), segments: 8, layer: "Structure" });
part("cylinder", "Spine tank, fore", { pos: V(-436, 0, 74), size: D(86, 72, 58), segments: 8, layer: "Structure" });
box("Mast plinth", -664, 0, 80, 84, 50, 14);
strut("Main mast", [-664, 0, 84], [-664, 0, 168], 8, { segments: 4 });
strut("Main mast, whip", [-664, 0, 166], [-664, 0, 236], 4);
box("Main mast, vane", -664, 0, 140, 5, 34, 16, { layer: "Greebles" });
strut("Yagi post", [-560, 0, 92], [-560, 0, 162], 9, { segments: 4 });
strut("Yagi boom", [-606, 38, 126], [-512, -38, 142], 6, { segments: 4, mirror: false });
box("Yagi vane", -516, -35, 144, 22, 5, 18, { mirror: false, layer: "Greebles" });
sphere("Radome", -330, 0, 102, 18, 6, 4, { mirror: false, layer: "Detail" });
part("fin", "Mast bracket", { pos: V(-364, 0, 106), size: D(40, 10, 40), taperX: 0.25, sweep: -13 * K, layer: "Detail" });
strut("Head mast", [-376, 0, 100], [-376, 0, 172], 8, { segments: 4 });
strut("Head mast, whip", [-376, 0, 170], [-376, 0, 256], 4);
strut("Leaning whip", [-378, 30, 74], [-410, 34, 188], 5, { mirror: false });

// ---------------------------------------------------------------- bow platforms and the arms they carry
const deckZ = (x, y, d) => [x, y, -136 - (y - 50) * 0.3 + d];
slab("Arm platform", 15, [[-262, 46], [-60, 46], [66, 76], [8, 148], [-200, 148], [-292, 134], [-318, 112], [-300, 84]], deckZ, {});
part("block", "Platform housing", { pos: V(-206, 94, -138), size: D(134, 62, 30), taperX: 0.72, taperY: 0.7, mirror: true, layer: "Structure" });
box("Platform hinges", -170, 64, -122, 9, 12, 14, { layer: "Greebles", array: { kind: "line", count: 2, step: D(-62, 0, 0) } });
part("sponson", "Arm drive", { pos: V(-92, 108, -180), rot: R(0, 0, 180), size: D(76, 46, 40), taperX: 0.7, taperY: 0.7, layer: "Structure" });
part("cylinder", "Arm shoulder", { pos: V(-14, 108, -182), size: D(100, 36, 36), segments: 8, mirror: true, layer: "Structure", group: "Arm" });
const side = (x, z, d) => [x, 108 + d, z];
slab("Upper arm", 22, [[14, -180], [34, -160], [50, -166], [64, -196], [116, -262], [118, -282], [100, -284], [36, -224], [20, -204]], side, { group: "Arm" });
strut("Forearm", [114, 108, -286], [-2, 108, -294], 17, { segments: 4, layer: "Structure", group: "Arm" });
strut("Forearm ram", [92, 108, -268], [8, 108, -282], 6, { group: "Arm" });
for (const dy of [-8, 8]) strut("Gripper", [2, 108 + dy, -292], [-16, 108 + dy * 1.7, -250], 10, { segments: 4, layer: "Detail", group: "Arm" });
strut("Landing strut", [-222, 104, -154], [-252, 118, -236], 10, { segments: 4 });
strut("Landing foot", [-262, 118, -236], [-216, 118, -240], 9, { segments: 4 });

// ---------------------------------------------------------------- drives
const drive = body("Drive", 10, [[-930, 70, 70], [-974, 78, 78], [-982, 98, 98], [-1002, 94, 94], [-1008, 118, 118], [-1062, 120, 120], [-1070, 106, 106]], "poly", 78, -92);
box("Drive block handrail", -808, 126, -92, 54, 10, 16);
part("fin", "Drive fin", { pos: V(-900, 94, -48), size: D(24, 6, 50), taperX: 0.6, sweep: -6 * K, mirror: true, layer: "Detail" });
for (const [x, z] of [[-398, -228], [-560, -228], [-790, -208]]) strut("Ventral whip", [x, 128, z], [x - 22, 188, z - 58], 5);

// ---------------------------------------------------------------- a civilian's point defence, and the engines
h.arcs = [
  G.newArc("PointDefenceDorsal", "Dorsal", { size: "Small_Weapon", type: "Ballistic_Hardpoint", count: 1, priority: 2, mirror: false }),
  G.newArc("PointDefenceVentral", "Ventral", { size: "Small_Weapon", type: "Ballistic_Hardpoint", count: 1, priority: 1, mirror: false }),
];
h.pins = [[0, -200, 0, 88], [1, -560, 0, -230]].map(([i, x, y, z]) => ({ arcId: h.arcs[i].id, Location: V(x, y, z) }));
h.engines = [G.newEngine({ name: "Main", body: drive.id, width: 170, height: 170, length: 160, mirror: true })];

const P = { format: G.FORMAT, version: G.VERSION, settings: G.defaultSettings(), hulls: [h] };
// The mirror flags above are this script's shorthand: they become the hull's centreline plane and what's left out of it.
G.adoptMirrors(h, G.oldMirror);
const b = G.build(h, P.settings);
const issues = G.validate(P, new Map([[h.id, b]]));
console.log(`${h.name}: ${b.tris.length} tris (target ${b.budget}) · ${b.shells} shells · engines ${b.engines.map((e) => e.Name)}`);
for (const p of b.hardpoints) console.log(" ", p.name, p.mode, p.pos.map(Math.round).join(","), `sees ${Math.round(p.coverage * 100)}%`);
console.log("  half extents", JSON.stringify(G.boundsOf(b).MeshBoundsExtent));
for (const i of issues) console.log(i.level + ":", i.msg);
fs.writeFileSync(out, G.save(P));
console.log("->", out);
if (issues.length) process.exitCode = 1;
