// Builds "Magino Diktat - Mid-Line Cruiser 02B.dehull" from the commissioned sketch (Ships_MD_sketch_03, "Mid-Line
// Cruiser 02", variant B): a slim gun-nosed fuselage under a widening dorsal mantle, a bridge pod riding on top, a
// blunt tail, two strut-mounted engine pods, and two pairs of blade wings.
//
// Proportions were read off the sketch by undoing its three-quarter view, so everything below is in sketch units: a =
// aft of the nose face, y = out from the centreline, z = up. K turns them into cm. Needs a Hull Blockout build with
// mesh parts (the model importer). node examples/make_diktat_cruiser.js [out.dehull]
const path = require("path"), fs = require("fs");
const G = require("../app/js/geom.js");
const out = process.argv[2] || path.join(__dirname, "Magino Diktat - Mid-Line Cruiser 02B.dehull");

const K = 2.75, X = (a) => (520 - a) * K;
const V = (a, y, z) => ({ X: X(a), Y: y * K, Z: z * K });
const D = (x, y, z) => ({ X: x * K, Y: y * K, Z: z * K });   // a size or a step, not a place
const R = (Pitch, Yaw, Roll) => ({ Pitch, Yaw, Roll });

const h = G.newHull("Diktat Mid-Line Cruiser 02B");
h.class = "Cruiser";
h.sides = 8;
h.notes = "Magino Diktat. Mid-line cruiser, after Ships_MD_sketch_03 'Mid-Line Cruiser 02' B. The underside and stern face aren't in the sketch and are guesses.";

const part = (kind, name, o) => { const p = Object.assign(G.newPart(kind, o.pos || D(0, 0, 0)), { name }, o); h.parts.push(p); return p; };
const strut = (name, from, to, t, o = {}) => part("strut", name, Object.assign({ from: V(...from), to: V(...to), size: D(t, t, t), segments: 3, layer: "Greebles" }, o));
// Stations: [a, width, height, z of the middle]
const st = (list, x0, pts) => list.map(([a, w, ht, z]) => Object.assign(G.newStation(X(a) - x0, w * K, ht * K, z * K), pts ? { shape: "custom", pts: pts.map((p) => p.slice()) } : {}));
const body = (name, sides, list, pts, o = {}) => {
  const a0 = list[Math.floor(list.length / 2)][0];
  const b = Object.assign(G.newBody("pod", V(a0, o.y || 0, o.z || 0)), { name, sides, mirror: !!o.y, stations: st(list, X(a0), pts) });
  h.bodies.push(b); return b;
};
// A jagged plate: an outline [[a, y]] cut from a sheet t thick, lying on the plane z(a, y).
function slab(name, t, outline, z, o = {}) {
  if (G.area2(outline) < 0) outline = outline.slice().reverse();
  const n = outline.length, P = [], F = [];
  for (const s of [-1, 1]) for (const [a, y] of outline) P.push(X(a), y * K, (z(a, y) + (s * t) / 2) * K);
  for (const [i, j, k] of G.triangulate(outline)) F.push(i, k, j, n + i, n + j, n + k);
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; F.push(i, j, n + j, i, n + j, n + i); }
  const m = G.meshFromTris(name, P, F);
  if (!m || m.mesh.open) throw new Error(`${name}: ${m ? m.mesh.open + " open edges" : "no faces"}`);
  h.meshes.push(m.mesh);
  const p = G.newMeshPart(m.mesh, m.centre, Object.assign({ name, layer: "Structure", mirror: true }, o));
  h.parts.push(p); return p;
}

// ---------------------------------------------------------------- fuselage and gun nose
h.stations = st([
  [0, 32, 30, -2], [110, 88, 70, 6], [200, 94, 80, 10], [310, 86, 66, 4], [600, 86, 60, 2], [730, 80, 60, 8],
], 0, [[0.4, 1], [1, 0.15], [0.9, -0.5], [0.58, -1]]);
strut("Nose gun, centre", [12, 0, -10], [-118, 0, -10], 6, { segments: 6, layer: "Detail" });
strut("Nose guns", [12, 10, 4], [-142, 10, 4], 6, { segments: 6, layer: "Detail", mirror: true });
part("block", "Shoulder housing", { pos: V(200, 0, 54), size: D(120, 50, 20), taperX: 0.8, taperY: 0.75, sweep: -6 * K, layer: "Structure" });
part("cylinder", "Shoulder gun ports", { pos: V(138, 15, 48), size: D(26, 11, 11), segments: 6, mirror: true, layer: "Detail" });
part("sponson", "Cheek blister", { pos: V(150, 42, 12), size: D(60, 14, 16), taperX: 0.7, taperY: 0.7, layer: "Detail" });

// ---------------------------------------------------------------- the dorsal mantle, widening aft
body("Dorsal mantle", 8, [[250, 78, 20, 44], [300, 104, 32, 45], [430, 142, 40, 45], [540, 170, 42, 42], [604, 178, 38, 38]], [[0.42, 1], [1, -0.2], [0.98, -0.6], [0.6, -1]]);
part("block", "Mantle channel", { pos: V(470, 0, 66), size: D(110, 34, 12), taperX: 0.92, taperY: 0.8, layer: "Detail" });
part("box", "Channel vents", { pos: V(484, 0, 73), size: D(5, 24, 8), layer: "Greebles", array: { kind: "line", count: 4, step: D(-10, 0, 0) } });

// ---------------------------------------------------------------- bridge pod
part("block", "Bridge neck", { pos: V(590, 0, 62), size: D(110, 52, 24), taperX: 0.9, taperY: 0.9, layer: "Structure" });
body("Bridge pod", 8, [[514, 58, 26, 84], [530, 82, 40, 86], [640, 102, 48, 88], [780, 88, 40, 80], [836, 50, 20, 73]], [[0.6, 1], [1, 0.2], [0.94, -0.5], [0.6, -1]]);
body("Bridge windows", 4, [[510, 58, 8, 80], [527, 86, 8, 80], [572, 96, 8, 80]], [[1, 1], [1, -1]]);
part("cylinder", "Bridge hatch", { pos: V(676, -14, 110), rot: R(90, 0, 0), size: D(8, 22, 22), segments: 8, layer: "Detail" });
part("box", "Bridge chin", { pos: V(552, 32, 62), size: D(34, 14, 12), mirror: true, layer: "Greebles" });

// ---------------------------------------------------------------- tail
const TAIL = [[0.46, 1], [1, 0.45], [1, -0.45], [0.46, -1]];
const tail = body("Tail", 8, [[692, 134, 92, 14], [716, 150, 104, 14], [880, 134, 94, 12], [1000, 98, 68, 2], [1040, 76, 50, -4]], TAIL);
strut("Tail whips", [1030, 28, 8], [1086, 28, 8], 4, { mirror: true });
strut("Tail pipes", [680, 60, 56], [765, 64, 50], 9, { mirror: true, segments: 4 });
part("box", "Tail vent", { pos: V(935, 58, 6), size: D(34, 10, 10), mirror: true, layer: "Greebles" });

// ---------------------------------------------------------------- engine pods on struts
const pod = body("Engine pod", 10, [[532, 42, 42, 0], [556, 60, 60, 0], [588, 60, 60, 0], [594, 88, 88, 0], [672, 88, 88, 0], [679, 76, 76, 0], [712, 62, 62, 0], [738, 30, 30, 0]], null, { y: 119, z: 5 });
part("cylinder", "Pod bands", { pos: V(614, 119, 5), rot: R(0, 0, 18), size: D(6, 97, 97), segments: 10, mirror: true, layer: "Detail", array: { kind: "line", count: 2, step: D(-40, 0, 0) } });
strut("Engine strut", [600, 58, 36], [634, 108, 24], 13, { mirror: true, segments: 4, layer: "Structure" });
strut("Engine strut, aft", [700, 56, 24], [648, 112, 14], 13, { mirror: true, segments: 4, layer: "Structure" });
// the run of plant along the wing root, feeding the pod
strut("Feed conduit", [312, 46, 8], [552, 112, 6], 20, { mirror: true, segments: 6, layer: "Structure" });
part("box", "Root machinery", { pos: V(330, 56, 16), rot: R(0, 15.4, 0), size: D(32, 18, 15), mirror: true, layer: "Greebles", array: { kind: "line", count: 5, step: D(-42, 11.5, 0) } });

// ---------------------------------------------------------------- main wings: two overlapping sheets a side
const wingZ = (a, y) => 12 - (y - 54) * 0.15;
slab("Main wing", 7, [[239, 119], [300, 40], [578, 100], [574, 112], [473, 195], [384, 186], [330, 160]], wingZ);
slab("Main wing, lower sheet", 7, [[168, 148], [240, 96], [400, 130], [398, 182], [316, 240]], (a, y) => wingZ(a, y) - 9);
part("cylinder", "Wing capsule", { pos: V(352, 176, -6), rot: R(0, -20, 0), size: D(64, 11, 11), segments: 6, mirror: true, layer: "Detail" });
// the claws raked across it
part("cylinder", "Wing claws", { pos: V(384, 99, 16), rot: R(-6, 84, 0), size: D(84, 14, 9), radius2: 0, segments: 4, mirror: true, layer: "Detail", array: { kind: "line", count: 3, step: D(-30, 4, 0) } });
strut("Wing whip", [380, 180, -6], [516, 263, -34], 5, { mirror: true });

// ---------------------------------------------------------------- forward winglets, canted down and out on a yoke
const glideZ = (a, y) => 8 + 0.3 * a - 0.3 * y;
slab("Winglet", 7, [[-14, 156], [45, 140], [105, 84], [230, 86], [267, 182], [152, 183], [140, 171], [103, 177]], glideZ);
strut("Winglet yoke", [160, 36, 10], [150, 100, 15], 13, { mirror: true, segments: 4, layer: "Structure" });
strut("Winglet yoke, aft", [252, 36, 14], [204, 104, 30], 11, { mirror: true, segments: 4, layer: "Structure" });
strut("Yoke brace", [205, 40, 6], [168, 98, 22], 7, { mirror: true });
strut("Winglet whip", [140, 172, -2], [266, 295, -18], 5, { mirror: true });

// ---------------------------------------------------------------- weapons and drives
h.arcs = [
  G.newArc("DorsalTurret", "Dorsal", { size: "Medium_Weapon", type: "Ballistic_Hardpoint", count: 2, priority: 3, mirror: false }),
  G.newArc("BroadsidePort", "Port", { h: 140, v: 70, size: "Medium_Weapon", type: "Ballistic_Hardpoint", count: 1, priority: 2, mirror: false }),
  G.newArc("BroadsideStarboard", "Starboard", { h: 140, v: 70, size: "Medium_Weapon", type: "Ballistic_Hardpoint", count: 1, priority: 2, mirror: false }),
  G.newArc("VentralTurret", "Ventral", { size: "Medium_Weapon", type: "Missile_Hardpoint", count: 1, priority: 1, mirror: false }),
];
// left to itself the solver puts both dorsal turrets on the bridge roof; pinned to the mantle and the tail instead (a
// pin places one socket, without its mirror twin, so each broadside has its own)
h.pins = [[0, 356, 0, 64], [0, 915, 0, 56], [1, 800, -71, 13], [2, 800, 71, 13], [3, 420, 0, -29]].map(([i, a, y, z]) => ({ arcId: h.arcs[i].id, Location: V(a, y, z) }));
h.engines = [
  G.newEngine({ name: "Main", body: tail.id, width: 180, height: 120, length: 200 }),
  G.newEngine({ name: "Pod", body: pod.id, width: 150, height: 150, length: 160, mirror: true }),
];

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
