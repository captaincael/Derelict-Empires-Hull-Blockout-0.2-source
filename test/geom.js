// Core tests (npm test): triangulation, the lofted shell, the solver's rules, socket frames, the GLB.
const G = require("../app/js/geom.js");
let fails = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
const near = (a, b, e = 1e-3) => Math.abs(a - b) <= e;
const fresh = () => { const P = G.newProject(); return { P, h: P.hulls[0], S: P.settings }; };
// Every edge used exactly twice, in opposite directions: a closed, consistently wound shell.
function closedShell(polys) {
  const key = (p) => p.map((x) => Math.round(x * 1000)).join(",");
  const edges = new Map();
  for (const f of polys) for (let i = 0; i < f.length; i++) {
    const a = key(f[i]), b = key(f[(i + 1) % f.length]);
    edges.set(a + "|" + b, (edges.get(a + "|" + b) || 0) + 1);
  }
  for (const [e, c] of edges) { const [a, b] = e.split("|"); if (c !== 1 || edges.get(b + "|" + a) !== 1) return false; }
  return true;
}
const vol = (tris) => tris.reduce((s, t) => s + G.dot(t.a, G.cross(t.b, t.c)) / 6, 0);

// --- triangulation
{
  const outer = [[0, 0], [10, 0], [10, 6], [0, 6]], h1 = [[2, 2], [4, 2], [4, 4], [2, 4]], h2 = [[6, 1], [8, 1], [8, 3], [6, 3]];
  const pts = outer.concat(h1, h2);
  const tris = G.triangulate(outer, [h1, h2]);
  const area = tris.reduce((s, t) => s + G.area2([pts[t[0]], pts[t[1]], pts[t[2]]]), 0);
  ok(near(area, 60 - 4 - 4), `triangulate with two holes covers the area (${area})`);
  ok(tris.every((t) => G.area2([pts[t[0]], pts[t[1]], pts[t[2]]]) > 0), "every triangle counter-clockwise");
  const L = [[0, 0], [6, 0], [6, 2], [2, 2], [2, 6], [0, 6]];
  const lt = G.triangulate(L);
  ok(near(lt.reduce((s, t) => s + G.area2([L[t[0]], L[t[1]], L[t[2]]]), 0), 20), "concave L triangulates");
}

// --- the loft
{
  const { h } = fresh();
  for (const sides of [4, 6, 8, 12]) {
    h.sides = sides;
    const f = G.loftFaces(h);
    ok(closedShell(f.map((x) => x.pts)), `${sides}-sided hull is a closed, consistently wound shell`);
  }
  h.sides = 8;
  const f = G.buildFaces(h);
  const bow = f.find((x) => x.key === "bow"), stern = f.find((x) => x.key === "stern");
  ok(bow.n[0] > 0.99 && stern.n[0] < -0.99, "bow cap faces forward, stern cap aft");
  ok(f.every((x) => G.dot(x.n, G.sub(x.c, [x.c[0], 0, 0])) > -1e-6 || x.key === "bow" || x.key === "stern"), "side faces point outward");
  // A pointed bow (a zero-size station) has no cap.
  h.stations[0].w = 0; h.stations[0].h = 0;
  const f2 = G.loftFaces(h);
  ok(!f2.some((x) => x.key === "bow") && closedShell(f2.map((x) => x.pts)), "a point bow closes without a cap");
  for (const kind of ["poly", "box"]) {
    const s = { shape: kind, w: 2, h: 2, x: 0, z: 0, top: 1, bottom: 1 };
    const r = G.ring(s, 8);
    ok(r.every((p) => Math.abs(p[1]) <= 1 + 1e-9 && Math.abs(p[2]) <= 1 + 1e-9) && r.some((p) => near(Math.abs(p[2]), 1)), `${kind} profile fills its width × height`);
  }
  const part = G.partFaces(Object.assign(G.newPart("sponson", { X: 0, Y: 200, Z: 0 })));
  ok(part.length === 12, "a mirrored sponson builds both sides");
  ok(closedShell(part.slice(0, 6).map((x) => x.pts)) && closedShell(part.slice(6).map((x) => x.pts)), "both sponson shells closed");
}

// --- the solver and the mesh
{
  const { h, S } = fresh();
  const b = G.build(h, S);
  ok(!b.problems.length, "default frigate places every arc: " + JSON.stringify(b.problems));
  const want = h.arcs.reduce((s, a) => s + G.arcWant(h, a), 0);
  ok(b.hardpoints.length === want, `hardpoint count matches the arcs (${b.hardpoints.length}/${want})`);
  // Sockets: Z out of the surface, X toward the arc's centre, a proper rotation.
  for (const hp of b.hardpoints) {
    const m = G.Axes.rotatorToMatrix(hp.socket.Rotation);
    const X = [m[0][0], m[1][0], m[2][0]], Z = [m[0][2], m[1][2], m[2][2]];
    ok(G.dot(Z, hp.n) > 0.999, `${hp.name}: socket Z is the surface normal`);
    const a = h.arcs.find((x) => x.id === hp.arcId), c = G.arcCentre(hp.aim);
    const proj = G.norm(G.sub(c, G.mul(hp.n, G.dot(c, hp.n))));
    if (G.len(G.sub(c, G.mul(hp.n, G.dot(c, hp.n)))) > 0.2) ok(G.dot(X, proj) > 0.999, `${hp.name}: socket X toward the arc`);
  }
  // Symmetry: every off-centre hardpoint has a twin.
  const off = b.hardpoints.filter((x) => Math.abs(x.pos[1]) > 0.5);
  ok(off.every((x) => b.hardpoints.some((y) => y !== x && G.len(G.sub(y.pos, [x.pos[0], -x.pos[1], x.pos[2]])) < 0.5)), "off-centre hardpoints come in mirrored pairs");
  ok(b.hardpoints.some((x) => x.name.startsWith("BroadsideStarboard")), "a Port arc's twin is named Starboard");
  // Spacing.
  const k = Math.SQRT2 * (1 + 2 * S.rim);
  ok(b.hardpoints.every((x, i) => b.hardpoints.every((y, j) => i === j || G.len(G.sub(x.pos, y.pos)) >= (k * (x.side + y.side)) / 2 + S.spacing - 1e-6)), "hardpoints keep their spacing");
  // Engine keep-out.
  const e = b.engineBox;
  ok(b.hardpoints.every((x) => !(x.base[0] <= e.max[0] + x.side / 2 && x.base[0] >= e.min[0] && Math.abs(x.base[1]) <= e.max[1] + x.side / 2 && x.base[2] >= e.min[2] - x.side / 2 && x.base[2] <= e.max[2] + x.side / 2)), "no hardpoint in the engine box");
  ok(b.engine && b.engine.Name === "EngineSocket" && near(b.engine.Location.X, Math.min(...h.stations.map((s) => s.x))), "EngineSocket at the stern");
  // The spinal mount goes on the bow.
  const sp = b.hardpoints.find((x) => x.arc === "Spinal");
  ok(sp && b.faces[sp.face].key === "bow", "the spinal mount goes on the bow face");
  // Mesh: closed with flush sockets cut (no parts, no platforms on this check).
  const flushOnly = G.solve(h, S).hardpoints.filter((x) => x.mode === "flush");
  const faces = G.buildFaces(h);
  const tris = G.buildMesh(h, S, faces, flushOnly);
  ok(closedShell(tris.map((t) => [t.a, t.b, t.c])), `hull with ${flushOnly.length} flush sockets cut stays closed`);
  const v0 = vol(G.buildMesh(h, S, faces, [])), v1 = vol(tris);
  const cut = flushOnly.reduce((s, x) => s + x.side * x.side * S.socketDepth * x.side, 0);
  ok(near(v0 - v1, cut, cut * 0.01), `sockets remove their volume (${Math.round(v0 - v1)} vs ${Math.round(cut)} cm³)`);
  ok(tris.every((t) => G.dot(G.cross(G.sub(t.b, t.a), G.sub(t.c, t.a)), t.n) >= 0), "triangle winding matches its normal");
}

// --- spatial awareness: a tall block in front of the dorsal turret's spot cuts its coverage
{
  const { h, S } = fresh();
  h.arcs = [G.newArc("Fwd", "Forward", { h: 60, v: 30, count: 1, size: "Small_Weapon" })];
  h.pins = [];
  const faces = G.buildFaces(h);
  const top = faces.find((f) => f.key === "s2f7");
  h.pins.push({ arcId: h.arcs[0].id, Location: { X: top.c[0] - 100, Y: 0, Z: top.c[2] } });
  const c0 = G.build(h, S).hardpoints[0].coverage;
  h.parts.push(Object.assign(G.newPart("block", { X: top.c[0] + 60, Y: 0, Z: top.c[2] + 100 }), { size: { X: 80, Y: 300, Z: 260 } }));
  const c1 = G.build(h, S).hardpoints[0].coverage;
  ok(c1 < c0 - 0.4, `a block ahead blocks the forward arc (${Math.round(c0 * 100)}% -> ${Math.round(c1 * 100)}%)`);
  // and the solver, unpinned, moves forward of it
  h.pins = [];
  const b = G.build(h, S);
  ok(b.hardpoints[0].coverage > c0 && b.hardpoints[0].pos[0] > top.c[0] + 60, `unpinned, the solver finds a clearer spot ahead of the block (${Math.round(b.hardpoints[0].coverage * 100)}%)`);
}

// --- sockets among overlapping shells: open all the way down, whatever else is there
{
  const fs = require("fs"), path = require("path");
  // closed, where shells may share an edge or a wall: each edge is used as often one way as the other
  const balanced = (tris) => {
    const key = (p) => p.map((x) => Math.round(x * 100)).join(","), m = new Map();
    for (const t of tris) { const q = [t.a, t.b, t.c].map(key); q.forEach((a, i) => { const b = q[(i + 1) % 3]; if (a !== b) { const k = a < b ? a + "|" + b : b + "|" + a; m.set(k, (m.get(k) || 0) + (a < b ? 1 : -1)); } }); }
    return [...m.values()].every((v) => v === 0);
  };
  const file = (n) => G.load(fs.readFileSync(path.join(__dirname, "../examples", n), "utf8"));
  // how much of a socket's mouth is open to its floor, looking down into the finished mesh
  const openness = (b, x, S) => {
    const flat = [], mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const t of b.tris) for (const p of [t.a, t.b, t.c]) { flat.push(...p); p.forEach((v, i) => { mn[i] = Math.min(mn[i], v); mx[i] = Math.max(mx[i], v); }); }
    const g = [{ flat: Float64Array.from(flat), n: b.tris.length, mn, mx }], s = x.side;
    let n = 0, all = 0; // the rays keep off the floor's diagonal: one right down a seam can slip through
    for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
      const o = G.add(x.pos, G.add(G.add(G.mul(x.axes.X, (i + 0.07) * s * 0.15), G.mul(x.axes.Y, j * s * 0.15)), G.mul(x.n, s * 0.3)));
      all++; if (Math.abs(G.rayHit(g, o, G.mul(x.n, -1), s * 3) - s * (0.3 + S.socketDepth)) < 0.02 * s) n++;
    }
    return n / all;
  };
  for (const n of ["Reference Test - Split Prow Battlecruiser.dehull", "Derelict Empires - Fleet Concepts.dehull"]) {
    const P = file(n);
    for (const h of P.hulls) {
      const b = G.build(h, P.settings), bad = b.hardpoints.filter((x) => openness(b, x, P.settings) < 1).map((x) => x.name);
      ok(b.hardpoints.length > 0 && !bad.length, `${h.name}: every socket is open to its floor${bad.length ? " (not " + bad.join(", ") + ")" : ""}`);
      ok(balanced(b.tris), `${h.name}: still closed with its sockets cut`);
      if (/Split/.test(h.name)) ok(b.hardpoints.filter((x) => x.pinned).every((x) => x.mode === "flush"), "a pin on a thin part over the hull sits flush, not on a platform");
    }
  }
  const sq = (x, y, r) => [[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]];
  const outer = sq(0, 0, 100), holes = [sq(-60, 0, 10), sq(-20, 30, 8), sq(-20, -30, 8), sq(50, 0, 10)], all = outer.concat(...holes);
  const area = G.triangulate(outer, holes).reduce((n, t) => n + G.area2(t.map((i) => all[i])) , 0), area1 = (q) => Math.abs(G.area2(q));
  ok(near(Math.abs(area), area1(outer) - holes.reduce((n, q) => n + area1(q), 0), 1e-6), "a face takes four sockets");
}

// --- platforms when nothing is flat enough
{
  const { h, S } = fresh();
  h.sides = 16; // round: narrow faces
  h.arcs = [G.newArc("Big", "Dorsal", { size: "Huge_Weapon", count: 1 })];
  const b = G.build(h, S);
  ok(b.hardpoints.length === 1 && b.hardpoints[0].mode === "platform", "a huge socket on a round hull gets a platform");
  ok(b.tris.some((t) => t.kind === "platform"), "the platform is in the mesh");
}

// --- pins, files, variants
{
  const { P, h, S } = fresh();
  const a = h.arcs.find((x) => x.name === "DorsalTurret");
  h.pins.push(G.newPin(a.id, [-400, 0, 200]));
  const b = G.build(h, S);
  const pinned = b.hardpoints.filter((x) => x.pinned);
  ok(pinned.length === 1 && Math.abs(pinned[0].base[0] + 400) < 10 && Math.abs(pinned[0].base[1]) < 1 && pinned[0].base[2] < 200, "a pin snaps onto the hull below it");
  const P2 = G.load(G.save(P));
  ok(JSON.stringify(P2) === JSON.stringify(P), "save / load round trip");
  const v = G.duplicateHull(P, h);
  ok(v.id !== h.id && v.arcs.every((x) => !h.arcs.some((y) => y.id === x.id)) && v.pins.every((p) => v.arcs.some((x) => x.id === p.arcId)), "a variant gets its own ids, pins follow its arcs");
  let threw = false; try { G.load('{"format":"other"}'); } catch (e) { threw = true; }
  ok(threw, "load refuses other files");
}

// --- GLB
{
  const { h, S } = fresh();
  const b = G.build(h, S);
  const glb = G.toGLB(h, b, S);
  ok(glb.length % 4 === 0 && new DataView(glb.buffer).getUint32(8, true) === glb.length, "GLB header length");
  const { json, bin } = G.readGLB(glb);
  ok(json.asset.version === "2.0" && json.buffers[0].byteLength <= bin.length, "glTF 2.0 with its binary chunk");
  const tri = b.tris.length;
  const counts = json.meshes[0].primitives.map((p) => json.accessors[p.attributes.POSITION].count);
  ok(counts.reduce((s, c) => s + c, 0) === tri * 3, "every triangle exported");
  for (const acc of json.accessors) {
    const bv = json.bufferViews[acc.bufferView];
    ok(bv.byteOffset % 4 === 0 && bv.byteOffset + bv.byteLength <= bin.length && bv.byteLength === acc.count * 12, "accessor fits its buffer view");
  }
  const pa = json.accessors[json.meshes[0].primitives[0].attributes.POSITION];
  const pos = new Float32Array(bin.buffer.slice(bin.byteOffset + json.bufferViews[pa.bufferView].byteOffset, bin.byteOffset + json.bufferViews[pa.bufferView].byteOffset + json.bufferViews[pa.bufferView].byteLength));
  let inb = true; for (let i = 0; i < pos.length; i++) if (pos[i] < pa.min[i % 3] - 1e-6 || pos[i] > pa.max[i % 3] + 1e-6) inb = false;
  ok(inb, "positions inside the accessor's min / max");
  // In glTF (right-handed), the exported winding's normal must agree with the stored normal.
  const na = json.accessors[json.meshes[0].primitives[0].attributes.NORMAL];
  const nrm = new Float32Array(bin.buffer.slice(bin.byteOffset + json.bufferViews[na.bufferView].byteOffset, bin.byteOffset + json.bufferViews[na.bufferView].byteOffset + json.bufferViews[na.bufferView].byteLength));
  let agree = 0;
  for (let i = 0; i < pos.length; i += 9) {
    const a = [pos[i], pos[i + 1], pos[i + 2]], bb = [pos[i + 3], pos[i + 4], pos[i + 5]], c = [pos[i + 6], pos[i + 7], pos[i + 8]];
    if (G.dot(G.cross(G.sub(bb, a), G.sub(c, a)), [nrm[i], nrm[i + 1], nrm[i + 2]]) >= 0) agree++;
  }
  ok(agree === pos.length / 9, `glTF winding faces out (${agree}/${pos.length / 9})`);
  const nodes = json.nodes.slice(1);
  ok(nodes.length === b.sockets.length && json.nodes[0].children.length === nodes.length, "a child node per socket");
  for (const nd of nodes) {
    const s = b.sockets.find((x) => x.Name === nd.name);
    ok(s && near(nd.translation[0], s.Location.X / 100) && near(nd.translation[1], s.Location.Z / 100) && near(nd.translation[2], s.Location.Y / 100), `${nd.name}: node at the socket (m, Y up)`);
    const q = nd.rotation; ok(near(Math.hypot(...q), 1, 1e-6), `${nd.name}: unit quaternion`);
    ok(nd.extras && nd.extras.de_socket && nd.extras.de_socket.Name === nd.name, `${nd.name}: extras carry the game socket`);
  }
  ok(json.extras.de_ship.Sockets.length === b.sockets.length && json.extras.de_ship.WeaponHardpoints.length === b.hardpoints.length && json.extras.de_ship.MeshBoundsExtent, "the GLB carries the ship's sockets, hardpoints and bounds");
  const back = G.fromGLB(glb);
  ok(back && JSON.stringify(back.hull) === JSON.stringify(h) && JSON.stringify(back.settings) === JSON.stringify(S), "the GLB carries the hull: it reads back identical");
  const b2 = G.build(back.hull, back.settings);
  ok(JSON.stringify(b2.sockets) === JSON.stringify(b.sockets), "a hull read back from its GLB solves to the same sockets");
  const sc = G.sidecar(h, b, S);
  ok(sc.WeaponHardpoints.length === b.hardpoints.length && sc.WeaponHardpoints.every((w) => G.TYPES.includes(w.HardpointType) && G.SIZES.includes(w.MaxWeaponSize)), "sidecar hardpoints use the game's enums");
}

// --- rotators match Unreal's (the Ship Designer's) convention
{
  const r = { Pitch: 30, Yaw: -60, Roll: 20 };
  const m = G.Axes.rotatorToMatrix(r);
  const X = [m[0][0], m[1][0], m[2][0]], Y = [m[0][1], m[1][1], m[2][1]], Z = [m[0][2], m[1][2], m[2][2]];
  const back = G.Axes.axesToRotator(X, Y, Z);
  ok(near(back.Pitch, 30) && near(back.Yaw, -60) && near(back.Roll, 20), "rotator round trip");
  ok(near(G.dot(G.cross(Z, X), Y), 1), "Y = Z × X (Unreal's axes)");
}

// ================================================================ 0.2 features
const faceKeyShell = (faces, pred) => faces.filter(pred).map((f) => f.pts);
// Closed shells grouped by key prefix (everything before the last ':')
const shellsOf = (faces) => { const m = new Map(); for (const f of faces) { const k = f.key.replace(/:[^:]*$/, ""); if (!m.has(k)) m.set(k, []); m.get(k).push(f.pts); } return m; };

// --- version 1 files load, migrate, and build the same
{
  const v1 = { format: "de-hull-blockout", version: 1, settings: G.defaultSettings(), hulls: [{ id: "h1", name: "Old", sides: 8, stations: [
    { id: "a", x: -600, z: 0, w: 280, h: 220, top: 1, bottom: 1, shape: "poly", pts: null }, { id: "b", x: 720, z: -10, w: 120, h: 90, top: 1, bottom: 1, shape: "poly", pts: null },
    { id: "c", x: 100, z: 10, w: 300, h: 220, top: 1, bottom: 1, shape: "poly", pts: null }], parts: [], arcs: [], pins: [], engine: { enabled: true, length: 150, width: 240, height: 180, z: 5 } }] };
  delete v1.settings.triBudget;
  const P = G.load(JSON.stringify(v1)), h = P.hulls[0];
  ok(P.version === G.VERSION && h.stations.map((s) => s.id).join("") === "bca", "a version 1 hull's stations are put bow first");
  ok(h.engines.length === 1 && h.engines[0].Z === 5 && !h.engine, "its engine becomes the engines list");
  ok(JSON.stringify(h.style) === JSON.stringify(G.STYLE_NEUTRAL) && h.symmetry.planes.length === 1 && G.isCentre(h.symmetry.planes[0]) && Array.isArray(h.bodies), "new fields get their defaults");
  const b = G.build(h, P.settings);
  ok(b.engine.Name === "EngineSocket" && b.engine.Location.X === -600 && b.engine.Location.Z === 5, "EngineSocket where version 1 put it");
  ok(JSON.stringify(G.load(G.save(P))) === JSON.stringify(P), "a migrated project round-trips");
}

// --- tilted stations and follow spine
{
  const { h } = fresh();
  h.stations[0].pitch = -40; h.stations[1].pitch = -20;
  ok(closedShell(G.loftFaces(h).map((f) => f.pts)), "a hull with pitched stations is a closed shell");
  const r = G.ring(h.stations[0], 8), cx = r.reduce((s, p) => s + p[0], 0) / r.length;
  ok(Math.abs(cx - h.stations[0].x) < 1e-6 && Math.max(...r.map((p) => p[0])) - Math.min(...r.map((p) => p[0])) > 10, "a pitched ring tilts about its centre");
  const up = G.ring(Object.assign(G.newStation(0, 100, 100), { pitch: 30 }), 8).reduce((m, p) => (p[2] > m[2] ? p : m));
  ok(up[0] < -10, "+ pitch leans a section's top aft (as the hint and README say)");
  // a hooked prow: the keel drops steeply at the bow; following the spine keeps the rings from crossing
  const { h: k } = fresh();
  k.stations = [G.newStation(560, 40, 40, -420), G.newStation(640, 110, 90, -220), G.newStation(560, 200, 150, 0), G.newStation(100, 300, 220, 10), G.newStation(-600, 280, 220, 0)];
  ok(G.crossings(k).length > 0, "upright sections on a hooked prow fold (the crossing check fires)");
  k.followSpine = true;
  ok(G.crossings(k).length === 0, "following the spine, the hooked prow's rings don't cross");
  ok(closedShell(G.loftFaces(k).map((f) => f.pts)), "the hooked prow is a closed shell");
  const pc = G.profileCoords(Object.assign({}, k.stations[1], { pitch: 30, top: 0.6 }), G.ring(Object.assign({}, k.stations[1], { pitch: 30, top: 0.6 }), 8)[1]);
  const hp = G.halfProfile(k.stations[1], 8)[1];
  ok(near(pc[0], hp[0], 1e-3) && near(pc[1], hp[1], 1e-3), "profileCoords inverts ring (a dragged point lands where it was)");
}

// --- character knobs
{
  const { h, S } = fresh();
  const b0 = G.build(h, S);
  h.style = Object.assign({}, G.STYLE_NEUTRAL);
  ok(JSON.stringify(G.build(h, S).sockets) === JSON.stringify(b0.sockets), "neutral knobs change nothing");
  h.style.length = 1.5; h.style.beam = 0.8;
  const e = G.effectiveStations(h);
  const L0 = Math.max(...h.stations.map((s) => s.x)) - Math.min(...h.stations.map((s) => s.x)), L1 = Math.max(...e.map((s) => s.x)) - Math.min(...e.map((s) => s.x));
  ok(near(L1 / L0, 1.5) && near(e[2].w, h.stations[2].w * 0.8), "length and beam scale the stations");
  h.style.hook = 1;
  const e2 = G.effectiveStations(h);
  ok(e2[0].z < h.stations[0].z - 50 && near(e2[4].z, h.stations[4].z), "hook droops the bow, leaves the stern");
  h.parts.push(G.newPart("block", { X: 0, Y: 0, Z: 120 }));
  const before = G.buildFaces(h).map((f) => f.pts.map((p) => p.map((v) => Math.round(v))).join(";")).sort().join("|");
  const baked = G.bakeStyle(G.clone(h));
  ok(JSON.stringify(baked.style) === JSON.stringify(G.STYLE_NEUTRAL), "bake resets the knobs");
  const after = G.buildFaces(baked).map((f) => f.pts.map((p) => p.map((v) => Math.round(v))).join(";")).sort().join("|");
  ok(before === after, "baking writes the knobs into the hull without changing its shape");
  h.style = Object.assign({}, G.STYLE_NEUTRAL, { fullness: 0.6, pinchTop: 0.4 });
  ok(closedShell(G.loftFaces(h).map((f) => f.pts)), "fullness and pinch keep the shell closed");
}

// --- variations
{
  const { h } = fresh();
  const a = G.variations(h, { count: 6, range: 0.3, seed: 7, locks: { length: true } });
  const b = G.variations(h, { count: 6, range: 0.3, seed: 7, locks: { length: true } });
  ok(a.length === 6 && JSON.stringify(a) === JSON.stringify(b), "the same seed gives the same variations");
  ok(a.every((v) => v.style.length === 1) && new Set(a.map((v) => v.style.beam)).size === 6, "a locked knob stays; the others vary");
  ok(JSON.stringify(G.variations(h, { seed: 8 })) !== JSON.stringify(a), "another seed, other variations");
  ok(a.every((v) => G.STYLE_RANGE.beam[0] <= v.style.beam && v.style.beam <= G.STYLE_RANGE.beam[1]), "variations stay in the knobs' ranges");
}

// --- bodies
{
  const { h, S } = fresh();
  h.bodies.push(G.newBody("pod", { X: -100, Y: 260, Z: 0 }), G.newBody("prong"), G.newBody("boom", { X: -200, Y: 0, Z: -200 }));
  const faces = G.buildFaces(h);
  const pods = faces.filter((f) => f.src === "body");
  const groups = new Map(); for (const f of pods) { const k = f.body + (f.mirrored ? "m" : ""); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(f.pts); }
  ok(groups.size === 5, `mirrored bodies off the centreline get twins; a centred one doesn't (${groups.size} shells)`);
  ok([...groups.values()].every(closedShell), "every body is a closed shell");
  h.bodies[0].rot = { Pitch: 10, Yaw: 20, Roll: 0 };
  ok(closedShell(G.buildFaces(h).filter((f) => f.body === h.bodies[0].id && !f.mirrored).map((f) => f.pts)), "a rotated body stays closed");
  const b = G.build(h, S);
  ok(b.shells >= 6 && b.tris.length > 0, `bodies build into the mesh (${b.shells} shells)`);
}

// --- new part kinds and arrays
{
  for (const kind of G.PART_KINDS) {
    const p = G.newPart(kind, { X: 0, Y: 150, Z: 100 });
    const f = G.partFaces(p);
    ok(f.length >= 4 && closedShell(f.filter((x) => !x.mirrored).map((x) => x.pts)), `${kind} is a closed shell`);
  }
  const arch = Object.assign(G.newPart("ring", { X: 0, Y: 0, Z: 0 }), { arc: 180 });
  ok(closedShell(G.partFaces(arch).map((x) => x.pts)), "an arch (half ring) is closed with end caps");
  const ap = Object.assign(G.newPart("box", { X: 200, Y: 0, Z: 100 }), { array: { kind: "line", count: 5, step: { X: -80, Y: 0, Z: 0 } } });
  const af = G.partFaces(ap);
  const copies = new Set(af.map((f) => f.copy));
  ok(copies.size === 5 && af.every((f) => f.part === ap.id), "a line array makes its copies, all one part");
  const sh = shellsOf(af); ok([...sh.values()].every(closedShell), "every copy is closed");
  const rp = Object.assign(G.newPart("box", { X: 0, Y: 0, Z: 300 }), { size: { X: 40, Y: 40, Z: 40 }, array: { kind: "ring", count: 4, axisZ: 0 } });
  const rc = G.arrayCopies(rp).map((c) => [Math.round(c.pos.Y), Math.round(c.pos.Z)]);
  ok(JSON.stringify(rc) === JSON.stringify([[0, 300], [-300, 0], [0, -300], [300, 0]]), "a ring array spaces copies round the X axis");
  const { h } = fresh();
  const spn = Object.assign(G.newPart("box", { X: 0, Y: 0, Z: 0 }), { size: { X: 60, Y: 60, Z: 40 }, array: { kind: "spine", count: 3, from: 400, to: -400, surface: "top" } });
  const cs = G.arrayCopies(spn, h);
  ok(cs.every((c) => near(c.pos.Z, G.surfaceAt(h, c.pos.X, "top")[2] + 20, 1e-6)), "a spine array sits its copies on the hull's top");
}

// --- asymmetric hulls
{
  const { h, S } = fresh();
  G.setFollow(h, [G.HULL_ID, ...h.arcs.map((a) => a.id)], false);
  h.stations[2].y = 60;
  h.stations[3].ptsPort = G.halfProfile(h.stations[3], 8).map(([y, z]) => [y * 0.5, z]);
  const lf = G.loftFaces(h);
  ok(closedShell(lf.map((f) => f.pts)), "an asymmetric hull is a closed shell");
  const ys = lf.flatMap((f) => f.pts.map((p) => p[1]));
  ok(Math.max(...ys) + Math.min(...ys) > 20, "it is wider to starboard than to port");
  const b = G.build(h, S);
  const want = h.arcs.reduce((s, a) => s + a.count, 0);
  ok(b.hardpoints.length === want && !b.hardpoints.some((x) => x.mirrored), `arcs left out of the symmetry aren't paired (${b.hardpoints.length}/${want})`);
}

// --- engines
{
  const { h, S } = fresh();
  h.engines.push(G.newEngine({ name: "Side", Y: 90, Z: -40, width: 60, height: 60 }));
  const b = G.build(h, S);
  ok(b.engines.map((e) => e.Name).join(",") === "EngineSocket,EngineSocket_02,EngineSocket_03", "engine sockets: EngineSocket, then _02, _03");
  ok(b.engines[1].Location.Y === 90 && b.engines[2].Location.Y === -90, "a mirrored engine gets its twin");
  ok(b.hardpoints.every((x) => !b.engineBoxes.some((e) => x.base[0] <= e.max[0] + x.side / 2 && x.base[0] >= e.min[0] && x.base[1] >= e.min[1] - x.side / 2 && x.base[1] <= e.max[1] + x.side / 2 && x.base[2] >= e.min[2] - x.side / 2 && x.base[2] <= e.max[2] + x.side / 2)), "no hardpoint in any engine box");
  const { json } = G.readGLB(G.toGLB(h, b, S));
  ok(["EngineSocket", "EngineSocket_02", "EngineSocket_03"].every((n) => json.nodes.some((nd) => nd.name === n)), "every engine socket is a node in the GLB");
  ok(G.shipData(h, b).EngineSocketName === "EngineSocket", "the ShipClass engine socket name stays EngineSocket");
  const pod = G.newBody("nacelle", { X: -300, Y: 200, Z: 0 }); h.bodies.push(pod);
  h.engines.push(G.newEngine({ name: "Nacelle", body: pod.id, width: 80, height: 80 }));
  const be = G.engineBoxes(h).find((e) => e.name === "Nacelle");
  ok(be && near(be.aft, -300 - 200) && near(be.y, 200), "an engine on a body sits at the body's stern");
}
// --- a main hull engine follows the stern's height; format 2 files (Z from zero) keep theirs where they were
{
  const { P, h } = fresh();
  h.stations.at(-1).z = -300; h.engines[0].Z = 20;
  ok(near(G.engineBoxes(h)[0].z, -280), "a main hull engine's Z is measured from the stern");
  h.style.height = 1.5; h.style.sag = 0.4;
  const z0 = G.engineBoxes(h)[0].z;
  G.bakeStyle(h);
  ok(near(G.engineBoxes(h)[0].z, z0, 0.01), "baking the knobs leaves it there");
  h.style.height = 2; h.engines[0].Z = 50; // as format 2: 50 x 2 up from zero
  G.takeSnapshot(h, "Old"); P.version = 2;
  const q = G.load(G.save(P)), k = q.hulls[0];
  ok(q.version === G.VERSION && near(G.engineBoxes(k)[0].z, 100, 0.01), "a format 2 engine stays where it was");
  ok(near(G.engineBoxes(G.load(G.save(q)).hulls[0])[0].z, 100, 0.01), "and isn't moved again by a second load");
  G.restoreSnapshot(k, k.snapshots[0].id);
  ok(near(G.engineBoxes(k)[0].z, 100, 0.01), "nor by going back to an old snapshot");
}
// --- hollow mouths aren't folds; real folds still are
{
  const list = (...a) => { const h = G.newHull("t"); h.stations = a.map(([x, w, z]) => G.newStation(x, w, w, z || 0)); return G.crossings(h).length; };
  ok(list([-50, 60], [50, 66], [50, 90], [-100, 90]) === 0, "a hollow mouth at the bow is fine");
  ok(list([200, 90], [-100, 90], [-100, 70], [0, 60]) === 0, "and a hollow nozzle at the stern");
  ok(list([0, 0], [50, 80], [-100, 90]) === 0, "and a cone-shaped pit with a knife edge");
  ok(list([-50, 120], [50, 66], [50, 90], [-100, 90]) > 0, "a mouth wider inside than the hull round it is a fold");
  ok(list([-50, 60, 40], [50, 66], [50, 90], [-100, 90]) > 0, "so is one that breaks out of the side");
  ok(list([-300, 60], [50, 66], [50, 90], [-100, 90]) > 0, "and one that comes out of the back");
  ok(list([720, 120], [100, 300], [500, 200], [-600, 280]) > 0, "stations out of order still warn");
  ok(list([500, 200], [720, 120], [100, 300], [-600, 280]) > 0, "at the bow too");
}

// --- reference fitting
{
  // a box 600 long (EVE Z), 200 wide (EVE X), 100 high (EVE Y), centred at EVE Y = 30, in "game" axes off: eve axes, cm
  const corners = []; for (const x of [-100, 100]) for (const y of [-20, 80]) for (const z of [-300, 300]) corners.push([x, y, z]);
  const idx = (x, y, z) => corners.findIndex((c) => c[0] === x && c[1] === y && c[2] === z) + 1;
  const quads = [[[-100, -20, -300], [100, -20, -300], [100, 80, -300], [-100, 80, -300]], [[-100, -20, 300], [-100, 80, 300], [100, 80, 300], [100, -20, 300]],
    [[-100, -20, -300], [-100, -20, 300], [100, -20, 300], [100, -20, -300]], [[-100, 80, -300], [100, 80, -300], [100, 80, 300], [-100, 80, 300]],
    [[-100, -20, -300], [-100, 80, -300], [-100, 80, 300], [-100, -20, 300]], [[100, -20, -300], [100, -20, 300], [100, 80, 300], [100, 80, -300]]];
  const obj = corners.map((c) => `v ${c[0]} ${c[1]} ${c[2]}`).join("\n") + "\n" + quads.map((q) => "f " + q.map((c) => idx(...c)).join(" ")).join("\n");
  const rt = G.refTris(G.parseOBJ(obj), { scale: 0.01 }); // EVE units -> cm x100, so 0.01 keeps these as cm
  const s = G.fitStation(rt, 0, 8, { profile: true });
  ok(s && near(s.w, 200, 1) && near(s.h, 100, 1) && near(s.z, 30, 1), `a station fitted to a box gets its width, height and centre (${s && [s.w, s.h, s.z]})`);
  ok(s.pts.every(([y, z]) => y > 0.95 || Math.abs(z) > 0.95), "its fitted profile hugs the box's sides");
  const fs = G.fitStations(rt, 5, 8, { profile: true });
  ok(fs.length === 5 && fs[0].x > fs[4].x && near(fs[0].x, 300 - 18, 1), "fit N stations runs bow first, inset from the ends");
}

// --- library pieces
{
  const { h } = fresh();
  const piece = G.starterPieces().find((p) => p.name === "Turret barbette");
  const r = G.placePiece(h, piece, [0, 0, 150], [0, 0, 1]);
  ok(r.parts.length === 1 && h.parts.includes(r.parts[0]) && near(r.parts[0].pos.Z, 170), "a piece placed on top sits on the surface");
  const r2 = G.placePiece(h, piece, [0, 150, 0], [0, 1, 0]);
  const m = G.Axes.rotatorToMatrix(r2.parts[0].rot), ax = [m[0][0], m[1][0], m[2][0]];
  ok(near(r2.parts[0].pos.Y, 170) && G.hasTwin(h, r2.parts[0]), "a piece placed on the side turns to face out, and mirrors");
  ok(Math.abs(G.dot(ax, [0, 1, 0])) > 0.99, "the barbette's axis follows the surface normal");
  const back = G.pieceFrom(h, "Mine", [r.parts[0].id], [], [0, 0, 150]);
  ok(back.parts.length === 1 && near(back.parts[0].pos.Z, 20) && back.parts[0].id === r.parts[0].id, "a part saved as a piece is stored relative to its origin");
  ok(G.starterPieces().every((p) => p.parts.every((q) => G.PART_KINDS.includes(q.kind))), "starter pieces use known part kinds");
}

// --- morph, snapshots, budget
{
  const { h, S } = fresh();
  h.stations[0].shape = "box"; h.stations[4].shape = "custom"; h.stations[4].pts = [[0.2, 1], [1, 0.3], [1, -0.3], [0.2, -1]];
  ok(G.morphProfiles(h, h.stations[0].id, h.stations[4].id, 8) === 3 && h.stations[2].shape === "custom", "morph blends the three stations between");
  const mid = h.stations[2].pts, A = G.halfProfile(h.stations[0], 8), B = h.stations[4].pts;
  ok(mid.every((p, j) => near(p[0], (A[j][0] + B[j][0]) / 2, 1e-3)), "the middle station is halfway");
  const snap = G.takeSnapshot(h, "A");
  h.stations[1].w = 999; h.style.beam = 2;
  ok(G.restoreSnapshot(h, snap.id) && h.stations[1].w !== 999 && h.style.beam === 1 && h.snapshots.length === 1, "a snapshot puts the shape back and keeps the snapshots");
  const b = G.build(h, S);
  ok(b.budget === 1000 && b.shells === 1, "a frigate's triangle target and shell count");
}

// --- imported models (GLB / glTF)
const { makeGLB, boxObj } = require("./gltf-fixture.js");
const meshVol = (m) => { let v = 0; for (const f of m.faces) { const P = f.map((j) => [m.V[j * 3], m.V[j * 3 + 1], m.V[j * 3 + 2]]); for (let i = 1; i + 1 < P.length; i++) v += G.dot(P[0], G.cross(P[i], P[i + 1])) / 6; } return v; };
{
  // a 4 x 2 x 1 m box (glTF: 4 along X, 2 up Y, 1 along Z), moved 3 m forward
  const file = makeGLB([boxObj("Hull", 2, 1, 0.5, { translation: [3, 0, 0] })]);
  const objs = G.readModel(file);
  ok(objs.length === 1 && objs[0].name === "Hull" && objs[0].F.length === 36, "a GLB's object is read with its triangles");
  const [m] = G.importModel(file, {});
  ok(m.mesh.faces.length === 6 && m.mesh.faces.every((f) => f.length === 4), "a box's split vertices weld and its triangle pairs merge into 6 quads");
  ok(m.mesh.open === 0 && m.mesh.tris === 12, "the welded box is closed");
  ok(near(m.mesh.size.X, 400) && near(m.mesh.size.Y, 100) && near(m.mesh.size.Z, 200), "metres to cm, and glTF's Y up becomes the game's Z (glTF Z is the game's Y)");
  ok(near(m.centre[0], 300) && near(m.centre[1], 0) && near(m.centre[2], 0), "the node's translation places it (3 m forward)");
  ok(near(meshVol(m.mesh), 400 * 100 * 200, 1), "the faces wind out of the solid (positive volume)");
  const [r] = G.importModel(file, { forward: "-Y" });
  ok(near(r.mesh.size.X, 100) && near(r.mesh.size.Y, 400) && near(r.centre[1], -300), "Blender front -Y: the model's -Y becomes the game's X (its +X is to port)");
  const [c] = G.importModel(file, { units: "cm", scale: 2 });
  ok(near(c.mesh.size.X, 8) && near(c.centre[0], 6), "units in cm and a scale");
  const [mir] = G.importModel(makeGLB([boxObj("Mir", 1, 1, 1, { scale: [-1, 1, 1] })]), {});
  ok(meshVol(mir.mesh) > 0, "a mirrored node (negative scale) still winds out");
  const [rot] = G.importModel(makeGLB([boxObj("Rot", 2, 0.5, 0.5, { rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2] })]), {});
  ok(near(rot.mesh.size.X, 100) && near(rot.mesh.size.Y, 400), "a node's rotation applies (90° about glTF Y turns X toward the game's Y)");
  const [u8] = G.importModel(makeGLB([boxObj("U8", 1, 1, 1)], { u8: true }), {});
  ok(u8.mesh.faces.length === 6, "8-bit indices");
  const flat = boxObj("Flat", 1, 1, 1); const unidx = { name: "Flat", pos: flat.idx.flatMap((i) => flat.pos.slice(i * 3, i * 3 + 3)), idx: null };
  const [ni] = G.importModel(makeGLB([unidx]), {});
  ok(ni.mesh.faces.length === 6 && ni.mesh.open === 0, "an unindexed mesh");
  const [gl] = G.importModel(makeGLB([boxObj("G", 1, 1, 1)], { gltf: true }), {});
  ok(gl.mesh.faces.length === 6, "a .gltf with its buffer as a data URI");
  const two = makeGLB([boxObj("A", 1, 1, 1), boxObj("B", 1, 1, 1, { translation: [0, 0, 5] })]);
  ok(G.importModel(two, {}).length === 2 && G.importModel(two, { merge: true }).length === 1, "objects one by one, or merged into one model");
  ok(G.importModel(two, { only: "B" })[0].centre[1] === 500, "one object by name (reloading it)");
  const open = boxObj("Open", 1, 1, 1); open.idx = open.idx.slice(0, 30);
  ok(G.importModel(makeGLB([open]), {})[0].mesh.open === 4, "a box with a face missing has 4 open edges");
  let threw = false; try { G.importModel({ bytes: new Uint8Array(40) }, {}); } catch (e) { threw = /not a GLB/.test(e.message); }
  ok(threw, "a file that isn't a GLB is refused");
}
{
  // this tool's own export reads back as the same solid
  const { h, S } = fresh();
  const b = G.build(h, S), glb = G.toGLB(h, b, S);
  const [m] = G.importModel({ bytes: glb }, { merge: true });
  const hv = vol(b.tris);
  ok(m.mesh.open === 0, "an exported hull (sockets cut) imports closed");
  ok(near(meshVol(m.mesh), hv, Math.abs(hv) * 1e-4), "an exported hull imports with the same volume");
  ok(m.mesh.faces.length < b.tris.length, "its flat triangles merge back into fewer faces");
  const cx = (b.bounds.min[0] + b.bounds.max[0]) / 2;
  ok(near(m.centre[0], cx, 0.05), "and lands where it was (forward +X matches the export)");
}
{
  // a model as a part and as the main hull
  const { P, h, S } = fresh();
  const [m] = G.importModel(makeGLB([boxObj("Bridge", 1, 0.5, 0.75)]), {});
  h.meshes.push(m.mesh);
  const part = G.newMeshPart(m.mesh, [-100, 0, 200]);
  h.parts.push(part);
  let f = G.buildFaces(h).filter((x) => x.part === part.id);
  ok(f.length === 6 && closedShell(f.map((x) => x.pts)), "a mesh part is a closed shell");
  part.size = { X: 400, Y: 150, Z: 100 };
  f = G.buildFaces(h).filter((x) => x.part === part.id);
  const xs = f.flatMap((x) => x.pts.map((p) => p[0]));
  ok(near(Math.max(...xs) - Math.min(...xs), 400), "its size stretches it");
  part.pos.Y = 300;
  ok(G.buildFaces(h).filter((x) => x.part === part.id).length === 12, "a mirrored mesh part off the centreline has a twin");
  const big = G.importModel(makeGLB([boxObj("Slab", 6, 1.5, 2)]), {})[0];
  h.meshes.push(big.mesh);
  h.base = { mesh: big.mesh.id, pos: { X: 0, Y: 0, Z: 0 }, rot: { Pitch: 0, Yaw: 0, Roll: 0 }, size: G.clone(big.mesh.size) };
  h.parts = []; h.pins = [];
  const b = G.build(h, S);
  ok(b.faces.filter((x) => x.src === "hull").length === 6, "a model as the main hull replaces the lofted stations");
  ok(b.hardpoints.some((x) => x.arc === "DorsalTurret" && x.mode === "flush"), "hardpoints are cut flush into the model hull's flat top");
  ok(near(b.engineBoxes[0].aft, -600), "the engine sits at the model hull's stern");
  ok(G.stationRings(h).every((r) => r.owner !== null), "the main hull's stations aren't drawn on a model hull");
  ok(near(G.surfaceAt(h, 0, "top")[2], 150) && near(G.surfaceAt(h, 0, "side")[1], 200), "the surface of a model hull (arrays along it)");
  h.style.length = 1.5;
  const xs2 = G.buildFaces(h).filter((x) => x.src === "hull").flatMap((x) => x.pts.map((p) => p[0]));
  ok(near(Math.max(...xs2) - Math.min(...xs2), 1800), "the Length knob stretches a model hull");
  ok(!G.validate(P, new Map()).some((x) => x.level === "error"), "a model hull with no stations to speak of validates");
  const P2 = G.load(G.save(P));
  ok(JSON.stringify(P2) === JSON.stringify(P), "models save and load with the project");
  const back = G.fromGLB(G.toGLB(h, G.build(h, S), S));
  ok(back && back.hull.meshes.length === 2 && G.baseOf(back.hull), "an exported GLB carries its models (Open reads the hull back)");
  const sn = G.takeSnapshot(h, "S");
  ok(!sn.data.meshes && G.meshesUsed(h).has(big.mesh.id), "a snapshot points at the models instead of copying them");
  h.base = null;
  ok(G.pruneMeshes(h) === 1 && h.meshes.length === 1, "a model only a snapshot uses is kept; an unused one goes");
  h.snapshots = [];
  ok(G.pruneMeshes(h) === 1 && h.meshes.length === 0, "and when the snapshot goes, so does its model");
  h.base = { mesh: "gone", pos: {}, rot: {}, size: {} };
  ok(G.validate(P, new Map()).some((x) => x.level === "error" && /model is missing/.test(x.msg)), "a missing model is an error");
}
{
  // library pieces carry their models
  const { h } = fresh();
  const [m] = G.importModel(makeGLB([boxObj("Greeble", 0.3, 0.3, 0.3)]), {});
  h.meshes.push(m.mesh);
  const p = G.newMeshPart(m.mesh, [0, 0, 150]); h.parts.push(p);
  const pc = G.pieceFrom(h, "Greeble", [p.id], [], [0, 0, 120]);
  ok(pc.meshes && pc.meshes.length === 1 && pc.meshes[0].id === m.mesh.id, "a piece saved from a mesh part carries its model");
  const other = fresh().h;
  G.placePiece(other, pc, [0, 0, 150], [0, 0, 1]);
  ok(other.meshes.length === 1 && G.buildFaces(other).some((x) => x.src === "part"), "placing it on another hull brings the model along");
}

// --- procedural hulls
{
  const S = G.defaultSettings();
  const a = G.generateHull({ seed: 5, class: "Destroyer", archetype: "dagger", settings: S }), b = G.generateHull({ seed: 5, class: "Destroyer", archetype: "dagger", settings: S });
  const strip = (h) => JSON.stringify(h, (k, v) => (k === "id" || k === "arcId" || k === "mesh" || k === "body" ? undefined : v));
  ok(strip(a) === strip(b), "the same seed and options give the same hull");
  ok(strip(a) !== strip(G.generateHull({ seed: 6, class: "Destroyer", archetype: "dagger", settings: S })), "another seed gives another hull");
  const L = a.generated.length;
  ok(L >= G.CLASS_GEN.Destroyer.len[0] && L <= G.CLASS_GEN.Destroyer.len[1] && a.class === "Destroyer", `the length is in the class's range (${L} cm)`);
  ok(G.generateHull({ seed: 1, length: 2000, settings: S }).generated.length === 2000, "a length asked for is kept");
  for (const arch of Object.keys(G.ARCHETYPES)) {
    const h = G.generateHull({ seed: 3, class: "Frigate", archetype: arch, detail: 0.7, settings: S });
    const bd = G.build(h, S);
    const errs = G.validate({ hulls: [h], settings: S }, new Map([[h.id, bd]])).filter((x) => x.level === "error");
    const hullFaces = bd.faces.filter((f) => f.src === "hull");
    const want = h.arcs.reduce((s2, x) => s2 + G.arcWant(h, x), 0);
    ok(!errs.length && !G.crossings(h).length && closedShell(hullFaces.map((f) => f.pts)), `${arch}: builds, validates, no crossings, closed main hull`);
    ok(bd.hardpoints.length === want && bd.engines.length >= 1, `${arch}: every hardpoint placed (${bd.hardpoints.length}/${want}), an engine socket`);
    ok(bd.tris.length <= bd.budget, `${arch}: under the triangle target (${bd.tris.length}/${bd.budget})`);
  }
  const lo = G.generateHull({ seed: 2, class: "Cruiser", archetype: "brick", detail: 0, settings: S }), hi = G.generateHull({ seed: 2, class: "Cruiser", archetype: "brick", detail: 1, settings: S });
  const triN = (h) => G.buildFaces(h).reduce((s2, f) => s2 + f.pts.length - 2, 0);
  ok(triN(hi) > triN(lo) * 1.5, `more detail, more of the target (${triN(lo)} -> ${triN(hi)} triangles)`);
  ok(G.generateHull({ seed: 2, class: "Frigate", weapons: false, settings: S }).arcs.length === 0, "weapons off: no arcs");
  const big = G.generateHull({ seed: 4, class: "Battleship", settings: S }), t0 = Date.now(), bb = G.build(big, S), dt = Date.now() - t0;
  ok(bb.hardpoints.length > 0 && dt < 8000, `a battleship builds and solves in reasonable time (${dt} ms, ${bb.hardpoints.length} hardpoints)`);
  ok(G.candidates(G.buildFaces(G.generateHull({ seed: 1, class: "Titan", settings: S })), S).length <= 6000, "a titan's candidate spots are capped");
  // every seated part touches what it sits on (some vertex inside the hull or its bodies)
  for (const [cls, arch] of [["Battleship", "hammer"], ["Dreadnought", "cathedral"], ["Carrier", "carrier"]]) {
    const h = G.generateHull({ seed: 7, class: cls, archetype: arch, detail: 1, settings: S }), ctx = G.surfaceCtx(h);
    const loose = h.parts.filter((p) => p.conform || (p.array && p.array.fit)).filter((p) => {
      const byCopy = new Map();
      for (const f of G.partFaces(p, h)) { if (f.mirrored) continue; const a = byCopy.get(f.copy) || []; a.push(...f.pts); byCopy.set(f.copy, a); }
      return [...byCopy.values()].some((pts) => !pts.some((q) => G.inside(ctx.scene, q)));
    });
    ok(!loose.length, `${cls} ${arch}: every fitted part touches the hull (${loose.map((p) => p.name).join(", ") || "all"})`);
  }
}

// --- fitting parts to the hull: ray cast seats, conforming undersides, fitted spine arrays
{
  const { h } = fresh();
  h.style.hook = 0.3; // the cast must see the styled hull and give back designer space
  const ctx = G.surfaceCtx(h);
  ok(G.surfaceCtx(h) === ctx, "the surface is cached while the shape is the same");
  const top = G.castAt(h, ctx, 100, 90), side = G.castAt(h, ctx, 100, 0), low = G.castAt(h, ctx, 100, -90);
  ok(top && top.n[2] > 0.9 && side && side.n[1] > 0.7 && low && low.n[2] < -0.9, "casts find the top, the side and the bottom, normals out");
  ok(Math.abs(top.p[2] - (10 + 110)) < 25 && Math.abs(side.p[1] - 150) < 25, `points in the designer's space (top z ${top.p[2].toFixed(0)}, side y ${side.p[1].toFixed(0)})`);
  const off = G.castAt(h, ctx, 100, 90, 100);
  ok(off && off.p[1] > 80 && off.p[1] < 120, "an offset slides the cast sideways");
  const s = G.seatAt(h, ctx, -300, 30, 20);
  const z = [0, 1, 2].map((i) => G.Axes.rotatorToMatrix(s.rot)[i][2]);
  ok(z[1] * s.n[1] + z[2] * s.n[2] + z[0] * s.n[0] > 0.999, "a seated part's Z is the surface normal");
  // a box on the shoulder, conformed: its underside follows the hull (each corner a little into it)
  const p = Object.assign(G.newPart("box"), { pos: s.pos, rot: s.rot, size: { X: 300, Y: 200, Z: 40 }, conform: true });
  h.parts.push(p);
  const faces = G.partFaces(p, h), pts = faces.flatMap((f) => f.pts);
  ok(closedShell(faces.map((f) => f.pts)), "a conformed part is a closed shell");
  const inn = pts.filter((q) => G.inside(ctx.scene, q)).length;
  ok(inn >= 4 && inn < pts.length, `its underside is in the hull, its top out (${inn}/${pts.length} corners in)`);
  // a fitted spine array: the copies follow the hull's height and turn with it
  h.parts.length = 0;
  const pl = Object.assign(G.newPart("plate"), { size: { X: 80, Y: 100, Z: 10 }, conform: true, array: { kind: "spine", count: 5, from: 650, to: -550, surface: "top", fit: true } });
  h.parts.push(pl);
  const cs = G.arrayCopies(pl, h);
  ok(cs.length === 5 && new Set(cs.map((c) => Math.round(c.pos.Z))).size >= 3 && cs.some((c) => Math.abs(c.rot.Pitch) > 3), "fitted copies follow the hull's height and pitch with it");
  ok(G.build(h, G.defaultSettings()).faces.some((f) => f.src === "part"), "a hull with fitted parts builds");
}

// --- tidying parts: clipping parts merge into one sanded solid, floating parts move onto the hull or go
{
  const { h, S } = fresh();
  const mk = (o, kind = "box") => { const p = Object.assign(G.newPart(kind), { rot: { Pitch: 0, Yaw: 0, Roll: 0 } }, o); h.parts.push(p); return p; };
  const block = mk({ name: "Block", pos: { X: 0, Y: 0, Z: 140 }, size: { X: 200, Y: 120, Z: 80 } });
  const bridge = mk({ name: "Bridge", pos: { X: 40, Y: 0, Z: 190 }, size: { X: 90, Y: 70, Z: 40 }, rot: { Pitch: 0, Yaw: 15, Roll: 0 } });
  const lone = mk({ name: "Lone", pos: { X: -300, Y: 0, Z: 135 }, size: { X: 60, Y: 60, Z: 30 } }); // sits on the hull, clips nothing
  const flyer = mk({ name: "Flyer", pos: { X: -480, Y: 0, Z: 420 }, size: { X: 60, Y: 60, Z: 30 } }); // well above the top
  const lost = mk({ name: "Lost", pos: { X: 5000, Y: 0, Z: 3000 }, size: { X: 60, Y: 60, Z: 30 } }); // nowhere near
  const triOfPart = (p) => G.partFaces(p, h).reduce((s2, f) => s2 + f.pts.length - 2, 0);
  const before = triOfPart(block) + triOfPart(bridge);
  G.setFollow(h, [bridge.id], false); // (turned on the centreline: one of it, not a pair crossing)
  const r = G.tidyParts(h);
  ok(r.merged.length === 1 && r.merged[0].includes("Block") && r.merged[0].includes("Bridge"), `the bridge sunk into the block merges with it (${JSON.stringify(r.merged)})`);
  const merged = h.parts.find((p) => p.kind === "mesh"), mesh = merged && G.meshOf(h, merged.mesh);
  ok(merged && mesh && mesh.open === 0 && closedShell(G.partFaces(merged, h).map((f) => f.pts)), "the merge is one closed shell");
  ok(triOfPart(merged) <= before * 1.5, `and sanded: ${before} -> ${triOfPart(merged)} triangles`);
  const mb = G.partFaces(merged, h).flatMap((f) => f.pts), zTop = Math.max(...mb.map((p) => p[2])), xMax = Math.max(...mb.map((p) => p[0]));
  ok(Math.abs(zTop - 210) < 1 && Math.abs(xMax - 100) < 1, "it keeps the shape of both (the bridge's top, the block's end)");
  ok(r.moved.includes("Flyer") && r.deleted.includes("Lost") && h.parts.includes(lone) && !h.parts.includes(lost), `the floating part moves onto the hull, the lost one goes (${JSON.stringify(r)})`);
  const ctx = G.surfaceCtx(h);
  ok(G.partFaces(flyer, h).some((f) => f.pts.some((p) => G.inside(ctx.scene, p))) && flyer.pos.Z < 200, `the moved part touches the hull (Z ${flyer.pos.Z})`);
  const again = G.tidyParts(h);
  ok(!again.merged.length && !again.moved.length && !again.deleted.length, "tidying again changes nothing");
  ok(!G.validate({ hulls: [h], settings: S }, new Map([[h.id, G.build(h, S)]])).some((x) => x.level === "error"), "the tidied hull builds and validates");
  // a mirrored pair merges into one mirrored model; arrays are baked first
  const { h: h2 } = fresh();
  const a1 = Object.assign(G.newPart("box"), { name: "Pod box", pos: { X: 0, Y: 120, Z: 100 }, size: { X: 120, Y: 60, Z: 60 } });
  const a2 = Object.assign(G.newPart("box"), { name: "Pod fin", pos: { X: 0, Y: 140, Z: 140 }, size: { X: 60, Y: 20, Z: 60 } });
  const ar = Object.assign(G.newPart("box"), { name: "Studs", pos: { X: 300, Y: 0, Z: 125 }, size: { X: 30, Y: 30, Z: 30 }, array: { kind: "line", count: 3, step: { X: -20, Y: 0, Z: 0 } } });
  h2.parts.push(a1, a2, ar);
  const r2 = G.tidyParts(h2, { floating: "keep" });
  const mm = h2.parts.filter((p) => p.kind === "mesh");
  ok(mm.some((p) => G.hasTwin(h2, p)) && r2.merged.length === 2, `a mirrored pair merges into one mirrored model, the overlapping array's copies into one (${JSON.stringify(r2.merged)})`);
  // the generator leaves nothing floating and little clipping
  for (const [cls, arch, seed] of [["Carrier", "hammer", 27], ["Titan", "brick", 1]]) {
    const g = G.generateHull({ seed, class: cls, archetype: arch, detail: 1, settings: S });
    const rr = G.tidyParts(G.clone(g), { merge: false });
    ok(!rr.moved.length && !rr.deleted.length, `${cls} ${arch} ${seed}: nothing generated floats`);
  }
}

// --- units and uniform scale
{
  const U = require("../app/js/scale.js");
  ok(U.toM(13200) === 132 && U.toCm(4.25) === 425 && U.sizeText([13200, 3200, 425]) === "132.0 × 32.0 × 4.25 m", "cm in the data, metres on screen");
  const d = U.dimensions([-100, -20, -10], [100, 20, 10]);
  ok(d.lines.map((l) => l.text).join() === "Length 2 m,Beam 0.4 m,Height 0.2 m", "dimension lines: length X, beam Y, height Z");
  const c = U.compareBox("Aegis Javelin", [-100, -20, -10], [100, 20, 10]);
  ok(near(c.max[0] - c.min[0], 46990) && c.max[1] < -20 && c.min[2] === -10, "the reference ship's box sits beside the ship, on its floor");

  // A hull with one of everything, scaled: the same build, only bigger.
  const { P, h, S } = fresh();
  h.bodies.push(G.newBody("pod", { X: -100, Y: 260, Z: 0 }));
  h.parts.push(Object.assign(G.newPart("block", { X: -100, Y: 0, Z: 140 }), { conform: true }), G.newPart("strut", { X: 0, Y: 100, Z: 0 }));
  h.parts.push(Object.assign(G.newPart("plate", { X: 200, Y: 0, Z: 130 }), { array: { kind: "spine", count: 4, from: 300, to: -200, surface: "top", fit: true, offset: 40 } }));
  h.parts.push(Object.assign(G.newPart("fin", { X: -300, Y: 0, Z: 160 }), { array: { kind: "line", count: 3, step: { X: -60, Y: 0, Z: 0 } } }));
  h.style.hook = 0.2; h.style.beam = 1.1;
  h.pins.push({ arcId: h.arcs[1].id, Location: { X: 0, Y: 0, Z: 125 } });
  G.takeSnapshot(h, "Before");
  const b0 = G.build(h, S), h10 = G.scaleHull(G.clone(h), 10), S10 = G.scaleSettings(G.clone(S), 10), b10 = G.build(h10, S10);
  const same = (a, b, e) => [0, 1, 2].every((k) => Math.abs(a[k] * 10 - b[k]) <= e);
  ok(same(b0.bounds.min, b10.bounds.min, 0.5) && same(b0.bounds.max, b10.bounds.max, 0.5), "x10: length, beam and height all x10");
  ok(b0.faces.length === b10.faces.length && b0.faces.every((f, i) => f.pts.every((q, j) => same(q, b10.faces[i].pts[j], 1.5))), "x10: every point of every face, fitted and conformed parts too");
  ok(b0.hardpoints.length === b10.hardpoints.length && b0.hardpoints.every((q, i) => q.name === b10.hardpoints[i].name && same(q.pos, b10.hardpoints[i].pos, 5)), "x10 with its sockets: the same hardpoints in the same places");
  ok(h10.unit === 10 && h10.snapshots[0].data.stations[0].x === h.stations[0].x * 10, "snapshots scale too");
  const back = G.scaleHull(G.clone(h10), 0.1); delete back.unit; delete back.snapshots[0].data.unit;
  ok(JSON.stringify(back) === JSON.stringify(h), "x0.1 gives the hull back");
  for (const seed of [1, 3, 5]) { // Tidy merges and moves the same parts at either size
    const g = G.generateHull({ seed, class: "Cruiser", tidy: false, weapons: false, detail: 0.4 }), k = G.templateScale(g);
    for (const [name, X, Z, size] of [["TidyA", -100, 150, { X: 160, Y: 80, Z: 60 }], ["TidyB", -40, 190, { X: 80, Y: 50, Z: 50 }], ["TidyFloat", -450, 380, { X: 40, Y: 40, Z: 20 }]]) g.parts.push(G.scalePart(Object.assign(G.newPart("box"), { name, pos: { X, Y: 0, Z }, size }), k));
    const g10 = G.scaleHull(G.clone(g), 10), r1 = G.tidyParts(g, {}), r10 = G.tidyParts(g10, {});
    const b1 = G.boundsOf({ bounds: G.build(g, S).bounds }).MeshBoundsExtent, b2 = G.boundsOf({ bounds: G.build(g10, S10).bounds }).MeshBoundsExtent;
    ok(JSON.stringify(r1) === JSON.stringify(r10) && near(b1.X * 10, b2.X, 1) && near(b1.Z * 10, b2.Z, 1), `Tidy does the same at x10 (seed ${seed}: ${r1.merged.length} merged)`);
  }
  let threw = 0; for (const f of [0, -1, NaN, Infinity]) try { G.scaleHull(G.clone(h), f); } catch (e) { threw++; }
  ok(threw === 4, "a scale of zero or less is refused");
  const small = G.validate(P, new Map([[h.id, b0]])).some((x) => x.size), big = G.validate({ hulls: [h10] }, new Map([[h10.id, b10]])).some((x) => x.size);
  ok(small && !big, "a hull well under 100 m gets a warning, a full size one doesn't");
  const F = G.fullScaleProject(), fb = G.build(F.hulls[0], F.settings), L = (fb.bounds.max[0] - fb.bounds.min[0]) / 100;
  ok(L > 100 && L < 160 && fb.hardpoints.length >= 4, `a new project's frigate is ${L} m`);
  ok(Object.values(G.CLASS_GEN).every((x) => x.len[0] >= 10000), "every generated class starts at 100 m or more");
}

// --- several at once, and prefabs
{
  const { h, S } = fresh(), box = (name, X, Y, Z, o) => Object.assign(G.newPart("box", { X, Y, Z }), { name, size: { X: 40, Y: 20, Z: 20 } }, o);
  const a = box("A", 0, 0, 200), b = box("B", 100, 0, 200, { array: { kind: "spine", count: 3, from: 100, to: -100, surface: "top" } }), c = box("C", -100, 0, 200, { array: { kind: "line", count: 2, step: { X: 0, Y: 50, Z: 0 } } }), pod = G.newBody("pod", { X: 0, Y: 260, Z: 0 });
  h.parts = [a, b, c]; h.bodies = [pod]; h.engines[0].body = pod.id; a.group = pod.group = "G";
  ok(G.withMates(h, [a.id]).length === 2, "a group holds parts and bodies");
  const d = G.duplicateItems(h, [a.id, pod.id, b.id], [-50, 0, 0]), da = d.find((x) => x.name === "A 2"), dp = d.find((x) => x.stations), db = d.find((x) => x.name === "B 2");
  ok(d.length === 3 && da.group === "G 2" && dp.group === "G 2" && dp.stations[0].id !== pod.stations[0].id && new Set(h.parts.map((x) => x.id)).size === 5, "duplicated: new ids and names, a whole group a group of its own");
  ok(db.pos.X === 50 && db.array.from === 50 && db.array.to === -150 && b.array.from === 100, "an array along the hull goes with its part");
  ok(G.duplicateItems(h, [a.id], [0, 0, 0])[0].group === "G", "one part of a group stays in it");
  G.removeItems(h, [pod.id, b.id]); ok(!h.parts.includes(b) && !h.bodies.includes(pod) && h.engines[0].body === null, "deleted, and its engine is back on the hull");
}
{
  // one side: the parts keep their places to each other, and it's mirrored off the centreline as pieces are
  const { h } = fresh(), P = (X, Y, Z, o) => Object.assign(G.newPart("box", { X, Y, Z }), { size: { X: 40, Y: 20, Z: 20 } }, o), a = P(0, 300, 110), b = P(100, 340, 130, { array: { kind: "spine", count: 2, from: 100, to: 0, surface: "top" } }), bd = G.newBody("pod", { X: 50, Y: 320, Z: 200 }); h.parts = [a, b]; h.bodies = [bd];
  const pc = G.bundlePiece(h, "Kit", [a.id, b.id, bd.id]); ok(pc.parts.length === 2 && pc.bodies.length === 1 && !pc.symmetric && !pc.solo, "parts and a body bundled");
  const o = fresh().h, r = G.placePiece(o, pc, [500, 80, 60], [0, 0, 1]), [x, y] = r.parts;
  ok(near(y.pos.X - x.pos.X, 100) && near(y.pos.Y - x.pos.Y, 40) && near(y.pos.Z - x.pos.Z, 20) && near(r.bodies[0].pos.X - x.pos.X, 50) && r.bodies[0].group === x.group && G.hasTwin(o, x) && G.hasTwin(o, r.bodies[0]), "placed as it was made, one group, mirrored");
  ok(near(y.array.from, y.pos.X) && near(y.array.from - y.array.to, 100) && y.array.rel === undefined && b.array.rel === undefined, "its array goes along");
  ok(G.placePiece(o, G.scalePiece(pc, 2), [500, 80, 60], [0, 0, 1]).parts[1].array.from - 500 === 2 * (y.array.from - 500), "and to scale");
}
{
  // a set about the centreline: what's mirrored stays mirrored, the rest stays single, and it's put on the centreline
  const { h, S } = fresh(), mid = Object.assign(G.newPart("block", { X: 0, Y: 0, Z: 200 }), { size: { X: 100, Y: 60, Z: 60 } }), pod = G.newBody("pod", { X: 0, Y: 260, Z: 200 }); h.parts = [mid]; h.bodies = [pod];
  const pc = JSON.parse(JSON.stringify(G.bundlePiece(h, "Bridge", [mid.id, pod.id]))), o = fresh().h, top = G.build(o, S), z0 = Math.max(...top.tris.flatMap((t) => [t.a, t.b, t.c]).filter((q) => Math.abs(q[0]) < 400).map((q) => q[2]));
  ok(pc.symmetric && !pc.solo.length && pc.bodies[0].pos.Y === 260, "a bridge and a pair of pods is a set");
  const at = G.onCentreline(top.tris, [0, 40, 0], [0, 0.5, 0.86]); ok(at.p[1] === 0 && at.p[2] > 0 && at.p[2] <= z0 + 1 && near(at.n[2], 1), `a click off to the side finds the top of the hull at the centreline (${at.p[2].toFixed(1)})`);
  const under = G.onCentreline(top.tris, [0, 40, -at.p[2]], [0, -0.3, -0.95]); ok(under.p[2] < 0 && near(under.n[2], -1), "and from below, its underside");
  const r = G.placePiece(o, pc, [0, 40, 0], [0, 0.5, 0.86], { tris: top.tris }); ok(r.parts[0].pos.Y === 0 && !G.hasTwin(o, r.parts[0]) && G.hasTwin(o, r.bodies[0]) && near(r.bodies[0].pos.Y, 260) && near(r.parts[0].pos.Z, at.p[2] + 30, 0.1), "placed on the centreline, sitting on the hull");
  ok(!G.hasTwin(o, G.placePiece(o, pc, [0, 40, 0], [0, 0, 1], { single: true }).bodies[0]), "Alt still places one side only"); const b = G.build(o, S); ok(b.faces.some((f) => f.body === r.bodies[0].id && f.mirrored) && !b.error, "and it builds");
}

// --- turning and scaling (the gizmo)
{
  const pts = (h) => G.buildFaces(h).filter((f) => f.src !== "hull").flatMap((f) => f.pts), M = (r) => G.Axes.rotatorToMatrix(r);
  // every corner of a has gone where f sends it (whatever order the faces come in)
  const went = (a, b, f, e = 0.05) => a.length === b.length && a.every((p) => { const q = f(p); return b.some((r) => q.every((v, i) => near(v, r[i], e))); });
  const about = (m, p) => (q) => G.add(p, G.matApply(m, G.sub(q, p)));
  const kit = () => {
    const { h } = fresh(), box = Object.assign(G.newPart("box", { X: 100, Y: 300, Z: 200 }), { size: { X: 80, Y: 40, Z: 20 }, rot: { Pitch: 10, Yaw: 20, Roll: 30 } });
    const run = Object.assign(G.newPart("block", { X: 0, Y: 300, Z: 260 }), { sweep: 15, array: { kind: "line", count: 3, step: { X: -50, Y: 10, Z: 0 } } });
    const strut = Object.assign(G.newPart("strut", { X: 0, Y: 300, Z: 100 }), { segments: 8 }), pod = Object.assign(G.newBody("pod", { X: 50, Y: 400, Z: 150 }), { rot: { Pitch: 5, Yaw: 15, Roll: -20 } });
    pod.stations.forEach((s, i) => { s.pitch = i * 8; s.z = i * 5; });
    h.parts = [box, run, strut]; h.bodies = [pod]; G.setFollow(h, [box, run, strut, pod].map((x) => x.id), false); return { h, box, run, strut, pod };
  };
  const only = (h, x) => { h.parts = h.parts.filter((y) => y === x); h.bodies = h.bodies.filter((y) => y === x); };
  const R = M({ Pitch: 25, Yaw: -40, Roll: 70 });
  for (const w of ["box", "run", "pod"]) {
    const k = kit(), x = k[w]; only(k.h, x); const a = pts(k.h), x0 = G.clone(x), pv = G.pivotOf(k.h, [x.id]);
    G.turnItem(k.h, x, x0, R, pv.p); ok(went(a, pts(k.h), about(R, pv.p), 0.2), `a ${w} turns as a solid thing`);
  }
  for (const w of ["box", "run", "pod"]) for (const s of [[2, 1, 1], [1, 0.5, 3]]) {
    if (w === "run") continue;
    const k = kit(), x = k[w]; only(k.h, x); const a = pts(k.h), pv = G.pivotOf(k.h, [x.id]), W = G.matMul(G.matMul(pv.R, [[s[0], 0, 0], [0, s[1], 0], [0, 0, s[2]]]), G.matT(pv.R));
    G.stretchItem(k.h, x, G.clone(x), s, pv.R, pv.p); ok(went(a, pts(k.h), about(W, pv.p), 0.2), `a ${w} stretches along its own axes (${s})`);
  }
  {
    // all together, evenly: the same thing, bigger, about their middle
    const { h } = kit(), all = G.itemsOf(h), a = pts(h), pv = G.pivotOf(h, all.map((x) => x.id)), was = G.clone(all);
    all.forEach((x, i) => G.stretchItem(h, x, was[i], [1.5, 1.5, 1.5], pv.R, pv.p)); ok(went(a, pts(h), (p) => G.add(pv.p, G.mul(G.sub(p, pv.p), 1.5)), 0.2), "several scale evenly about their middle");
  }
  {
    const { h, strut, box, pod } = kit(), s0 = G.clone(strut), pv = G.pivotOf(h, [strut.id]); ok(near(pv.p[1], (s0.from.Y + s0.to.Y) / 2), "a strut's pivot is its middle");
    G.stretchItem(h, strut, s0, [1, 2, 1], pv.R, pv.p); ok(near(strut.to.Y - strut.from.Y, 2 * (s0.to.Y - s0.from.Y)) && strut.size.Y === s0.size.Y, "stretched, a strut gets longer, not thicker");
    const ring = G.newPart("ring", { X: 0, Y: 0, Z: 0 }), r0 = G.clone(ring); G.stretchItem(h, ring, r0, [1, 1, 2], M({}), [0, 0, 0]); ok(ring.size.Y === 2 * r0.size.Y && ring.size.X === r0.size.X, "a ring stays round");
    h.engines[0].body = pod.id; const e0 = G.clone(h.engines), p0 = G.clone(pod); G.stretchItem(h, pod, p0, [2, 3, 1], M(pod.rot), [50, 400, 150], e0); ok(h.engines[0].width === 3 * e0[0].width && h.engines[0].height === e0[0].height && h.engines[0].length === 2 * e0[0].length, "a body's engine is scaled with it");
    G.stretchItem(h, box, G.clone(box), [-3, 0, 1], M(box.rot), [100, 300, 200]); ok(box.size.X > 0 && box.size.Y > 0, "nothing scales through zero");
    G.setFollow(h, [box.id], true); ok(G.pivotOf(h, [box.id, strut.id]).p[1] === 0, "a set about the centreline turns about the centreline");
  }
  {
    // on a reshaped hull it still turns in place
    const { h, box } = kit(); only(h, box); Object.assign(h.style, { length: 1.4, beam: 0.8, hook: 0.5 }); const pv = G.pivotOf(h, [box.id]), p0 = G.clone(box.pos); G.turnItem(h, box, G.clone(box), R, pv.p);
    ok(["X", "Y", "Z"].every((q) => near(box.pos[q], p0[q], 0.01)), "with the character knobs on, it turns where it stands");
  }
}

// --- symmetry: the hull's planes
{
  const shells = (h, id) => { const m = new Map(); for (const f of G.buildFaces(h)) if ((f.part || f.body) === id) { const k = f.copy + ":" + f.image; if (!m.has(k)) m.set(k, []); m.get(k).push(f.pts); } return m; };
  const mid = (s) => { const p = s.flat(), u = [0, 1, 2].map((a) => (Math.min(...p.map((q) => q[a])) + Math.max(...p.map((q) => q[a]))) / 2); return u.map((v) => Math.round(v) + 0); };
  const box = (X, Y, Z, o = {}) => Object.assign(G.newPart("box", { X, Y, Z }), { size: { X: 40, Y: 30, Z: 20 } }, o);
  const cloud = (h) => G.buildFaces(h).filter((f) => f.src !== "hull").flatMap((f) => f.pts);
  const same = (a, b, e = 0.1) => a.length === b.length && a.every((p) => b.some((q) => G.len(G.sub(p, q)) < e));
  const level = () => G.newPlane("level"), fore = (offset) => G.newPlane("mid", { offset });
  {
    const { h } = fresh(), a = box(0, 200, 150), c = box(100, 0, 150), t = box(200, 0, 150, { rot: { Pitch: 0, Yaw: 30, Roll: 0 } }), rod = Object.assign(G.newPart("cylinder", { X: 0, Y: 0, Z: 200 }), { segments: 5 }), row = box(-100, -60, 200, { array: { kind: "line", count: 3, step: { X: 0, Y: 60, Z: 0 } } });
    h.parts = [a, c, t, rod, row];
    ok(shells(h, a.id).size === 2 && shells(h, c.id).size === 1 && shells(h, t.id).size === 2, "off the plane: a twin; its own mirror image: none; turned on the plane: a twin");
    ok(shells(h, rod.id).size === 1 && shells(h, row.id).size === 3, "a round part on the plane is one, whatever its facets; an array across it isn't doubled");
    ok(G.straddling(h, G.buildFaces(h)).join() === t.name, "the one that runs into its own twin is named");
    h.symmetry.planes.push(level()); const m = [...shells(h, a.id).values()];
    ok(m.length === 4 && m.every(closedShell) && m.map(mid).map((p) => p.join()).sort().join(" ") === ["0,-200,-150", "0,-200,150", "0,200,-150", "0,200,150"].join(" "), "two planes give four, each a closed shell wound out");
    ok(m.every((s) => s.reduce((v, f) => { for (let i = 1; i + 1 < f.length; i++) v += G.dot(f[0], G.cross(f[i], f[i + 1])); return v; }, 0) > 0), "and none inside out");
    h.symmetry.planes.push(fore(50)); ok(shells(h, a.id).size === 8 && [...shells(h, a.id).values()].some((s) => mid(s)[0] === 100), "three give eight, about a plane's own offset");
    h.symmetry.on = false; ok(shells(h, a.id).size === 1 && G.hullFree(h), "symmetry off: one of each");
    h.symmetry.on = true; h.symmetry.planes = [G.newPlane("angled", { pitch: 45 })]; ok([...shells(h, a.id).values()].some((s) => mid(s).join() === "0,-150,-200"), "an angled plane");
  }
  {
    // leaving out, and what comes of things that are left out
    const { h, P } = fresh(), a = box(0, 200, 150), pod = G.newBody("pod", { X: 0, Y: 300, Z: 0 }), en = G.newEngine({ body: pod.id }); h.parts = [a]; h.bodies = [pod]; h.engines.push(en);
    const n = () => G.engineBoxes(h).length; ok(n() === 3, "a body's engine has its twin"); G.setFollow(h, [a.id, pod.id], false);
    ok(shells(h, a.id).size === 1 && shells(h, pod.id).size === 1 && n() === 2, "left out: one of it, and of its engine");
    const d = G.duplicateItems(h, [a.id], [10, 0, 0])[0]; ok(G.isOut(h, d.id), "a copy is left out too");
    const v = G.duplicateHull(P, h); ok(v.parts.every((p) => G.isOut(v, p.id)) && v.engines[1].body === v.bodies[0].id && v.symmetry.planes[0].skip.every((id) => !h.symmetry.planes[0].skip.includes(id)), "and in a duplicated hull, whose engine is on its own body");
    G.removeItems(h, [d.id]); ok(!h.symmetry.planes[0].skip.includes(d.id), "deleted, it's forgotten"); G.setFollow(h, [a.id], true); ok(shells(h, a.id).size === 2, "put back");
  }
  {
    // twins made real, flipped: the same shape
    const { h } = fresh(), R = { Pitch: 10, Yaw: 25, Roll: 40 };
    const m = { id: "msh1", name: "M", V: [-20, -15, -10, 20, -15, -10, 20, 15, -10, 0, 5, 30], faces: [[0, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3]], size: { X: 40, Y: 30, Z: 40 }, open: 0 };
    h.meshes = [m];
    const pod = G.newBody("pod", { X: 50, Y: 300, Z: 60 }); pod.rot = R; pod.stations[1].y = 20; pod.stations[2].ptsPort = G.halfProfile(pod.stations[2], 8).map(([y, z]) => [y * 0.5, z]);
    h.parts = [box(0, 200, 150, { rot: R, sweep: 12, taperY: 0.5, name: "Port box" }), Object.assign(G.newPart("curvedFin", { X: 100, Y: 220, Z: 100 }), { rot: R }), Object.assign(G.newMeshPart(m, [-100, 200, 100]), { rot: R }), box(-200, 180, 200, { rot: R, array: { kind: "line", count: 3, step: { X: -50, Y: 20, Z: 5 }, rotStep: 10 } }), Object.assign(G.newPart("strut"), { from: { X: 0, Y: 100, Z: 100 }, to: { X: 50, Y: 300, Z: 60 }, pos: { X: 0, Y: 0, Z: 0 } }), box(0, 0, 0, { array: { kind: "spine", count: 4, from: 400, to: -400, fit: true, surface: "side", angle: 30, offset: 10 }, rot: { Pitch: 0, Yaw: 20, Roll: 0 } })];
    h.bodies = [pod]; h.engines = [G.newEngine({ body: pod.id, Y: 20, Z: 5 })];
    for (const style of [{}, { beam: 1.3, length: 0.8, hook: 0.2 }]) for (const pls of [() => [G.newPlane("centre")], () => [G.newPlane("centre"), level()]]) {
      const k = G.clone(h); Object.assign(k.style, style); k.symmetry.planes = pls(); const was = cloud(k), eng = G.engineBoxes(k).map((b) => [b.aft, b.y, b.z]), r = G.makeReal(k, G.itemsOf(k).map((x) => x.id)), now = cloud(k), ne = G.engineBoxes(k).map((b) => [b.aft, b.y, b.z]);
      const tol = 3; // (rotations are kept to a hundredth of a degree; fitted copies to a millimetre)
      ok(was.length === now.length && same(was, now, tol) && same(now, was, tol) && !r.kept.length && !G.buildFaces(k).some((f) => f.mirrored), `twins made real keep the shape (${k.symmetry.planes.length} plane(s), ${Object.keys(style).length ? "reshaped" : "plain"})`);
      ok(same(eng, ne, 1), "and its engines theirs");
    }
    { const k = G.clone(h); G.makeReal(k, [k.parts[0].id]); ok(k.parts.at(-1).name === "Starboard box", "a Port thing's twin is named Starboard"); }
    { const k = G.clone(h); G.setFollow(k, G.itemsOf(k).map((x) => x.id), false); const was = cloud(k).map((p) => [p[0], -p[1], p[2]]); G.flipItems(k, G.itemsOf(k).map((x) => x.id), k.symmetry.planes[0]); ok(same(was, cloud(k), 3), "flipped, they're on the other side"); G.ontoPlane(k, [k.parts[0].id], k.symmetry.planes[0]); ok(near(k.parts[0].pos.Y, 0), "and moved onto the plane"); }
    { const k = G.clone(h); k.parts = k.parts.slice(0, 3); k.bodies = []; k.engines = []; const was = cloud(k); G.makeReal(k, k.parts.map((x) => x.id)); ok(k.parts.length === 6, "three more parts"); const gone = G.pairUp(k, k.symmetry.planes[0].id); ok(gone.length === 3 && k.parts.length === 3 && same(was, cloud(k), 1), "pairs found again: half of them go, and the shape stays"); }
    { const k = fresh().h; k.parts = [box(0, 200, 150), box(0, -200, 150), box(0, 100, 150)]; G.settlePairs(k, k.parts); ok(k.parts.map((p) => shells(k, p.id).size).join() === "1,1,2", "a model with both sides in it isn't doubled"); }
  }
  {
    // hardpoints and pins
    const { h, S } = fresh(); h.parts = []; h.symmetry.planes.push(level()); h.arcs = [G.newArc("DorsalTurret", "Dorsal", { count: 2, size: "Small_Weapon" })];
    const b = G.build(h, S), names = b.hardpoints.map((x) => x.name.replace(/_.*/, "")); ok(names.filter((x) => x === "DorsalTurret").length === 2 && names.filter((x) => x === "VentralTurret").length === 2 && G.arcWant(h, h.arcs[0]) === 4, "a dorsal arc through the top / bottom plane asks for ventral ones: " + names);
    ok(b.hardpoints.filter((x) => x.mirrored).every((x) => x.pos[2] < 0 && x.n[2] < 0 && x.aim.pitch === -45), "on the underside, facing down");
    const r = G.makeReal(h, [h.arcs[0].id]); ok(h.arcs.length === 2 && h.arcs[1].dir === "Ventral" && h.arcs[1].name === "VentralTurret" && !r.kept.length, "made real, it's an arc of its own");
    const k = fresh(); k.h.arcs = [G.newArc("BroadsidePort", "Port", { count: 1, h: 150, v: 70, size: "Small_Weapon" })]; const at = G.build(k.h, k.S).hardpoints[0].base; k.h.pins = [G.newPin(k.h.arcs[0].id, at)];
    const pinned = G.build(k.h, k.S).hardpoints; ok(pinned.length === 2 && pinned.every((x) => x.pinned) && near(pinned[0].pos[1], -pinned[1].pos[1]), "a pin has its twin"); G.setFollow(k.h, [k.h.pins[0].id], false); ok(G.build(k.h, k.S).hardpoints.length === 1, "unless it's left out");
  }
  {
    // an engine through a fore and aft plane faces the other way
    const { h } = fresh(); h.symmetry.planes.push(fore(60)); const s = G.engineSockets(h); ok(s.length === 2 && near(s[1].Location.X, 720) && near(Math.abs(s[1].Rotation.Yaw), 180) && s[0].Rotation.Yaw === 0, "a fore / aft plane puts an engine at the bow, facing the other way");
    { const k = fresh(); k.h.parts = []; k.h.symmetry.planes = [fore(0)]; k.h.arcs = [G.newArc("Bow", "Forward", { count: 1, yaw: 30, pitch: 60, h: 120, v: 60, size: "Small_Weapon" })]; const nm = G.build(k.h, k.S).hardpoints.map((x) => x.name.replace(/_[A-Z][a-z]+\d+$/, "")).sort(); ok(nm.length === 2 && new Set(nm).size === 2 && !nm.some((x) => /Mirror\d/.test(x)), "a twin with no side to be named for is the arc's mirror: " + nm); }
    G.scaleHull(h, 10); ok(h.symmetry.planes[1].offset === 600, "a plane's offset scales with the hull");
  }
  {
    // format 3: the flags become the centreline plane and what's left out of it, in snapshots too
    const { h, P } = fresh(); delete h.symmetry; P.version = 3; const a = box(0, 200, 150, { mirror: true }), c = box(0, 200, 250, { mirror: false }), mid0 = box(0, 0, 200, { mirror: false }); h.parts = [a, c, mid0]; h.symmetric = true; h.arcs[2].mirror = false; h.bodies = [Object.assign(G.newBody("pod"), { mirror: false, symmetric: true })];
    h.snapshots = [{ id: "s", name: "S", data: JSON.parse(JSON.stringify(Object.assign({}, h, { meshes: undefined, snapshots: undefined }))) }]; h.arcs[0].mirror = h.arcs[1].mirror = true;
    const g = G.load(JSON.stringify(P)).hulls[0]; ok(g.symmetry.planes[0].skip.slice().sort().join() === [c.id, g.bodies[0].id, g.arcs[2].id].sort().join(), "what had no mirror and would get one now is left out; nothing else is");
    ok(!/"mirror"|"symmetric"/.test(JSON.stringify(g)) && g.snapshots[0].data.symmetry.planes[0].skip.includes(c.id), "no flags are left, and the snapshot is brought along");
    ok(G.newPart("sponson").mirror === undefined && G.newBody("pod").mirror === undefined && G.newArc("A").mirror === undefined && G.newEngine().mirror === undefined, "nothing has a mirror switch of its own");
    const old = { name: "Old", symmetric: true, parts: [box(0, 0, 20, { mirror: false }), box(50, 0, 20, { mirror: false, rot: { Pitch: 0, Yaw: 30, Roll: 0 } })], bodies: [Object.assign(G.newBody("pod"), { mirror: true })] }, r = G.placePiece(g, old, [0, 0, 120], [0, 0, 1]); ok(!G.hasTwin(g, r.parts[1]) && G.hasTwin(g, r.bodies[0]) && old.bodies[0].mirror, "an old prefab is placed as it was");
  }
}

// --- a build while something is dragged: hardpoints stay put, those on what moved are left out
{
  const { h, S } = fresh(), box = Object.assign(G.newPart("box", { X: 0, Y: 0, Z: 180 }), { size: { X: 300, Y: 200, Z: 120 } }); h.parts = [box]; h.arcs = [G.newArc("Top", "Dorsal", { count: 1, size: "Small_Weapon" }), G.newArc("BroadsidePort", "Port", { count: 1, size: "Small_Weapon" })]; h.pins = [G.newPin(h.arcs[0].id, [0, 0, 240])];
  const b = G.build(h, S), same = G.build(h, S, b); ok(JSON.stringify(same.tris) === JSON.stringify(b.tris) && same.hardpoints.length === b.hardpoints.length, "nothing moved: the held build is the real one");
  const on = b.hardpoints.filter((x) => b.faces[x.face].part === box.id).length; box.pos.X += 40; const m = G.build(h, S, b);
  ok(on > 0 && m.hardpoints.length === b.hardpoints.length - on && m.hardpoints.every((x) => m.faces[x.face].part !== box.id) && m.faces.some((f) => f.part === box.id && f.pts.some((p) => near(p[0], 190))), "moved: the part is where it was dragged, its hardpoints left out for now");
}

console.log(`\n${n - fails}/${n} passed`);
process.exit(fails ? 1 : 0);
