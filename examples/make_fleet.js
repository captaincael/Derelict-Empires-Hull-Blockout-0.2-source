// Builds "Derelict Empires - Fleet Concepts.dehull": original hull blockouts for the setting's factions, made with
// Hull Blockout 0.2's features (bodies, tilted stations, character knobs, new part kinds, arrays, asymmetry,
// engine clusters). Units: cm, X forward, Y starboard, Z up.
const G = require(process.argv[2] || "../app/js/geom.js");
const out = process.argv[3] || "Derelict Empires - Fleet Concepts.dehull";

const st = (x, w, h, z = 0, o = {}) => Object.assign(G.newStation(x, w, h, z, o.shape || "poly"), o);
const V = (X, Y, Z) => ({ X, Y, Z });
const R = (Pitch, Yaw, Roll) => ({ Pitch, Yaw, Roll });
const part = (kind, o) => Object.assign(G.newPart(kind, o.pos || V(0, 0, 0)), o);
const body = (kind, o) => Object.assign(G.newBody(kind, o.pos), o);
const arc = (name, dir, o) => G.newArc(name, dir, o);
const eng = (o) => G.newEngine(o);
function hull(name, cls, o) {
  const h = G.newHull(name);
  h.class = cls;
  h.engines = [];
  Object.assign(h, o);
  h.style = Object.assign({}, G.STYLE_NEUTRAL, o.style || {});
  h.notes = o.notes || "";
  return h;
}
const hulls = [];

// ---------------------------------------------------------------- Magino Diktat: Estoc-pattern Bastion Cruiser
// A garrison navy's idea of a warship: a wall that moves. Box sections, a blunt armoured ram, a stepped citadel
// superstructure, casemate batteries along both flanks, and bolted-on armour plates from its fourth refit.
{
  const h = hull("Diktat Bastion Cruiser", "Cruiser", {
    notes: "Magino Diktat. Estoc-pattern bastion cruiser: box sections, blunt ram, stepped citadel, casemates, refit armour plates.",
    sides: 8,
    stations: [
      st(1800, 360, 300, -40, { shape: "box" }), st(1480, 720, 540, 0, { shape: "box" }), st(900, 900, 640, 20, { shape: "box" }),
      st(0, 980, 700, 30, { shape: "box" }), st(-900, 960, 680, 30, { shape: "box" }), st(-1500, 860, 600, 10, { shape: "box" }), st(-1800, 760, 520, 0, { shape: "box" }),
    ],
    style: { pinchTop: 0.22, fullness: 0.35 },
  });
  h.parts.push(
    part("block", { name: "Citadel", pos: V(-300, 0, 470), size: V(1100, 560, 240), taperX: 0.82, taperY: 0.72, layer: "Structure", group: "Citadel" }),
    part("block", { name: "Citadel tier 2", pos: V(-480, 0, 680), size: V(620, 380, 200), taperX: 0.75, taperY: 0.7, layer: "Structure", group: "Citadel" }),
    part("block", { name: "Bridge tower", pos: V(-600, 0, 860), size: V(240, 200, 200), taperX: 0.6, taperY: 0.6, layer: "Structure", group: "Citadel" }),
    part("sponson", { name: "Casemate", pos: V(250, 540, -60), size: V(700, 180, 260), taperX: 0.9, taperY: 0.85, mirror: true, layer: "Structure" }),
    part("plate", { name: "Refit plates", pos: V(1150, 505, 120), rot: R(0, 0, 90), size: V(320, 280, 22), taperX: 0.95, taperY: 0.95, mirror: true, layer: "Detail", array: { kind: "line", count: 6, step: V(-420, 0, 0) } }),
    part("fin", { name: "Keel", pos: V(-250, 0, -420), rot: R(0, 0, 180), size: V(1500, 60, 180), taperX: 0.55, sweep: 250, layer: "Structure" }),
    part("cylinder", { name: "Sensor mast", pos: V(-600, 0, 1060), rot: R(90, 0, 0), size: V(220, 40, 40), radius2: 0.4, segments: 6, layer: "Greebles", group: "Citadel" }),
  );
  h.arcs = [
    arc("Spinal", "Forward", { h: 15, v: 15, size: "Large_Weapon", type: "Energy_Hardpoint", count: 1, priority: 3, mirror: false }),
    arc("DorsalBattery", "Dorsal", { size: "Large_Weapon", type: "Ballistic_Hardpoint", count: 2, priority: 2 }),
    arc("BroadsidePort", "Port", { h: 150, v: 70, size: "Medium_Weapon", type: "Ballistic_Hardpoint", count: 2, priority: 1 }),
    arc("VentralDefence", "Ventral", { size: "Small_Weapon", type: "Missile_Hardpoint", count: 2 }),
  ];
  h.engines = [eng({ name: "Main", width: 380, height: 340, length: 160 }), eng({ name: "Flank", Y: 330, Z: -150, width: 200, height: 160, length: 140, mirror: true })];
  hulls.push(h);
}

// ---------------------------------------------------------------- Magino Diktat: Praefect Lancet frigate
// The inquisitors' courier. A needle with the old imperial hooked prow (follow spine), a single tall banner sail,
// and short swept vanes. Built to arrive, pass sentence, and leave.
{
  const h = hull("Praefect Lancet", "Frigate", {
    notes: "Magino Diktat. Praefect Corps frigate: needle hull, hooked imperial prow, banner sail, swept vanes.",
    sides: 6, followSpine: true,
    stations: [st(800, 130, 120, -40), st(680, 170, 160, -10), st(360, 230, 210, 0), st(0, 280, 240, 10), st(-400, 300, 240, 10), st(-740, 260, 200, 0)],
    style: { hook: 0.75, pinchBottom: 0.35 },
  });
  h.parts.push(
    part("curvedFin", { name: "Banner sail", pos: V(-380, 0, 230), size: V(420, 18, 280), taperX: 0.35, sweep: -160, bend: 40, segments: 6, layer: "Structure" }),
    part("plate", { name: "Vane", pos: V(-330, 230, -10), size: V(380, 240, 24), taperX: 0.4, taperY: 0.9, sweep: -150, rot: R(0, 0, -12), mirror: true, layer: "Structure" }),
  );
  h.arcs = [
    arc("Spinal", "Forward", { h: 15, v: 15, size: "Medium_Weapon", type: "Energy_Hardpoint", count: 1, priority: 2, mirror: false }),
    arc("DorsalTurret", "Dorsal", { size: "Small_Weapon", type: "Ballistic_Hardpoint", count: 1, mirror: false, priority: 1 }),
  ];
  h.engines = [eng({ name: "Main", width: 220, height: 170, length: 120 })];
  hulls.push(h);
}

// ---------------------------------------------------------------- House of Commons: Compact convoy escort
// A civilian freight frame turned warship: a thin spine carrying containers, a bow module with the command deck, an
// aft drive block, and two engine booms on pylons. Every part could be unbolted and sold.
{
  const h = hull("Commons Convoy Escort", "Destroyer", {
    notes: "House of Commons. Convoy escort on a civilian container frame: spine, cargo racks, bow module, pylons, twin booms.",
    sides: 8,
    stations: [
      st(1300, 300, 260, 0, { shape: "box" }), st(1170, 440, 380, 0, { shape: "box" }), st(720, 440, 380, 0, { shape: "box" }),
      st(640, 200, 200, 0, { shape: "box" }), st(-880, 200, 200, 0, { shape: "box" }),
      st(-960, 400, 360, 0, { shape: "box" }), st(-1300, 400, 360, 0, { shape: "box" }),
    ],
  });
  const boom = body("boom", { name: "Engine boom", pos: V(-700, 380, -60), sides: 8, mirror: true, stations: [st(420, 0, 0), st(330, 90, 90), st(-420, 90, 90), st(-480, 130, 130)] });
  h.bodies.push(boom);
  h.parts.push(
    part("block", { name: "Command deck", pos: V(940, 0, 250), size: V(380, 280, 130), taperX: 0.7, taperY: 0.8, layer: "Structure" }),
    part("box", { name: "Container (top)", pos: V(430, 0, 175), size: V(260, 150, 150), layer: "Detail", group: "Cargo rack", array: { kind: "line", count: 5, step: V(-290, 0, 0) } }),
    part("box", { name: "Container (side)", pos: V(430, 175, 0), size: V(260, 150, 150), mirror: true, layer: "Detail", group: "Cargo rack", array: { kind: "line", count: 5, step: V(-290, 0, 0) } }),
    part("strut", { name: "Pylon fore", from: V(-450, 100, 0), to: V(-450, 330, -60), size: V(40, 50, 50), mirror: true, layer: "Structure" }),
    part("strut", { name: "Pylon aft", from: V(-1000, 200, 0), to: V(-900, 330, -60), size: V(40, 50, 50), mirror: true, layer: "Structure" }),
    part("plate", { name: "Radiator", pos: V(-1130, 0, 230), size: V(20, 6, 120), taperX: 1, taperY: 1, layer: "Greebles", array: { kind: "line", count: 5, step: V(-40, 0, 0) } }),
  );
  h.arcs = [
    arc("DorsalTurret", "Dorsal", { size: "Medium_Weapon", type: "Ballistic_Hardpoint", count: 2, priority: 1 }),
    arc("BowGun", "Forward", { h: 40, v: 30, size: "Small_Weapon", type: "Energy_Hardpoint", count: 1, mirror: false, priority: 2 }),
    arc("PointDefencePort", "Port", { h: 140, v: 80, size: "Small_Weapon", type: "Missile_Hardpoint", count: 1 }),
  ];
  h.engines = [eng({ name: "Main", width: 300, height: 260, length: 120 }), eng({ name: "Boom", body: boom.id, width: 110, height: 110, length: 100, mirror: true })];
  hulls.push(h);
}

// ---------------------------------------------------------------- Marcher Presidium: Salvage Monitor
// A captured Diktat hull that kept being added to: off-centre spine, a second wreck welded to port on struts, a
// casemate bolted to starboard only, plates on one flank, a superstructure that no longer lines up. Slow, durable,
// over-crewed, and not symmetric.
{
  const box = (o) => Object.assign({ shape: "box" }, o);
  const h = hull("Marcher Salvage Monitor", "Battleship", {
    notes: "Marcher Presidium. Monitor built on a captured Diktat hull: off-centre spine, welded port hulk on struts, starboard-only casemate, mismatched superstructure.",
    sides: 8, symmetric: false,
    stations: [
      st(2600, 520, 440, -60, box({})), st(2100, 1000, 760, 0, box({})), st(1000, 1300, 900, 0, box({})),
      st(-400, 1350, 920, 0, box({ y: 80 })), st(-1700, 1250, 880, 0, box({ y: 120 })), st(-2600, 1100, 800, 0, box({ y: 120 })),
    ],
    style: { fullness: 0.3 },
  });
  // the port side of the midships is flattened where the hulk was welded on
  h.stations[3].shape = "custom";
  h.stations[3].pts = G.halfProfile(Object.assign({}, h.stations[3], { shape: "box" }), 8);
  h.stations[3].ptsPort = h.stations[3].pts.map(([y, z]) => [Math.min(y, 0.82), z]);
  const hulk = body("pod", { name: "Welded hulk", pos: V(300, -1020, -120), sides: 6, mirror: false, rot: R(0, 3, 4), stations: [st(950, 0, 0), st(720, 380, 420), st(-850, 440, 470), st(-1050, 300, 320)] });
  h.bodies.push(hulk);
  h.parts.push(
    part("strut", { name: "Weld strut", from: V(1100, -620, 40), to: V(1050, -830, -60), size: V(90, 90, 90), layer: "Structure", array: { kind: "line", count: 3, step: V(-700, 0, 0) } }),
    part("sponson", { name: "Starboard casemate", pos: V(400, 720, -100), size: V(1700, 280, 400), taperX: 0.88, taperY: 0.85, mirror: false, layer: "Structure" }),
    part("block", { name: "Superstructure", pos: V(-900, 160, 620), size: V(1500, 720, 300), taperX: 0.8, taperY: 0.78, layer: "Structure" }),
    part("block", { name: "Salvaged tower", pos: V(-1250, 330, 880), rot: R(0, 6, 0), size: V(420, 320, 320), taperX: 0.7, taperY: 0.7, layer: "Structure" }),
    part("plate", { name: "Patch plates", pos: V(1500, 700, 160), rot: R(0, 0, 90), size: V(380, 320, 26), taperX: 0.94, taperY: 0.94, layer: "Detail", array: { kind: "line", count: 5, step: V(-430, 15, 0) } }),
    part("cylinder", { name: "Exposed reactor", pos: V(-2000, -540, 300), size: V(500, 260, 260), radius2: 0.9, segments: 8, layer: "Detail" }),
  );
  h.arcs = [
    arc("SpinalMain", "Forward", { h: 10, v: 10, size: "Huge_Weapon", type: "Ballistic_Hardpoint", count: 1, priority: 3, mirror: false }),
    arc("DorsalBattery", "Dorsal", { size: "Large_Weapon", type: "Ballistic_Hardpoint", count: 3, priority: 2, mirror: false }),
    arc("BroadsideStarboard", "Starboard", { h: 150, v: 70, size: "Large_Weapon", type: "Ballistic_Hardpoint", count: 2, priority: 1, mirror: false }),
    arc("BroadsidePort", "Port", { h: 150, v: 70, size: "Medium_Weapon", type: "Missile_Hardpoint", count: 2, priority: 1, mirror: false }),
    arc("VentralDefence", "Ventral", { size: "Small_Weapon", type: "Energy_Hardpoint", count: 3, mirror: false }),
  ];
  h.engines = [eng({ name: "Main", Y: 120, width: 720, height: 520, length: 200 }), eng({ name: "Hulk drive", body: hulk.id, width: 260, height: 260, length: 140 })];
  hulls.push(h);
}

// ---------------------------------------------------------------- Corsair Clans: Free Captain raider
// Two stripped-down hull spars as prongs, a small crew pod between them on pylons, and a ring frame broken at the top:
// the Emperor's Grave, worn as the ship's own shape. Big drives for its size; little armour.
{
  const h = hull("Corsair Broken-Ring Raider", "Frigate", {
    notes: "Corsair Clans. Free Captain raider: twin spar prongs, crew pod on pylons, a ring frame broken at the top (the Emperor's Grave).",
    sides: 6,
    stations: [st(700, 0, 0), st(500, 150, 130), st(0, 240, 190, 10), st(-500, 260, 200), st(-650, 220, 180)],
    style: { bowSharp: 0.2 },
  });
  const spar = body("prong", { name: "Spar", pos: V(250, 280, -20), rot: R(0, -6, 0), sides: 6, mirror: true, stations: [st(560, 0, 0), st(330, 80, 70), st(-420, 120, 110), st(-580, 150, 130)] });
  h.bodies.push(spar);
  h.parts.push(
    part("strut", { name: "Pylon", from: V(150, 100, 0), to: V(150, 240, -20), size: V(30, 34, 34), mirror: true, layer: "Structure" }),
    part("strut", { name: "Pylon aft", from: V(-350, 120, 0), to: V(-330, 240, -20), size: V(30, 34, 34), mirror: true, layer: "Structure" }),
    part("ring", { name: "Broken ring", pos: V(-120, 0, -10), rot: R(0, 0, 180), size: V(50, 760, 36), arc: 300, segments: 18, layer: "Structure" }),
    part("curvedFin", { name: "Spar fin", pos: V(-430, 300, 120), size: V(260, 12, 170), taperX: 0.35, sweep: -110, bend: 35, segments: 5, mirror: true, layer: "Detail" }),
  );
  h.arcs = [
    arc("ForwardGuns", "Forward", { h: 30, v: 30, size: "Small_Weapon", type: "Ballistic_Hardpoint", count: 2, priority: 2 }),
    arc("DorsalLauncher", "Dorsal", { size: "Small_Weapon", type: "Missile_Hardpoint", count: 1, mirror: false }),
  ];
  h.engines = [eng({ name: "Pod drive", width: 180, height: 150, length: 100 }), eng({ name: "Spar drive", body: spar.id, width: 140, height: 120, length: 110, mirror: true })];
  hulls.push(h);
}

// ---------------------------------------------------------------- Portatus Systems: Ark-hauler
// Corporate, efficient, round: a tapered cylinder spine, a forward habitat bulb, full ring frames at even spacing, and
// two cargo nacelles riding inside the rings. Nothing on it is there for show.
{
  const h = hull("Portatus Ark-Hauler", "Industrial", {
    notes: "Portatus Systems. Ark-hauler: round spine, habitat bulb, ring frames at even spacing, twin cargo nacelles inside them.",
    sides: 12,
    stations: [st(2000, 0, 0), st(1830, 320, 320), st(1450, 620, 620), st(1050, 380, 380), st(-1400, 380, 380), st(-1700, 720, 720), st(-2000, 660, 660)],
    style: { fullness: -0.15 },
  });
  const pod = body("nacelle", { name: "Cargo nacelle", pos: V(-200, 430, 0), sides: 10, mirror: true, stations: [st(1050, 0, 0), st(900, 360, 360), st(-950, 420, 420), st(-1100, 320, 320)] });
  h.bodies.push(pod);
  h.parts.push(
    part("ring", { name: "Ring frame", pos: V(850, 0, 0), size: V(70, 1500, 60), arc: 360, segments: 20, layer: "Structure", array: { kind: "line", count: 5, step: V(-470, 0, 0) } }),
    part("strut", { name: "Spoke", from: V(850, 0, 190), to: V(850, 0, 720), size: V(30, 30, 30), layer: "Greebles", array: { kind: "line", count: 5, step: V(-470, 0, 0) } }),
    part("cylinder", { name: "Docking collar", pos: V(2050, 0, 0), size: V(120, 140, 140), radius2: 1, segments: 10, layer: "Detail" }),
  );
  h.arcs = [
    arc("PointDefenceDorsal", "Dorsal", { size: "Small_Weapon", type: "Energy_Hardpoint", count: 2 }),
    arc("PointDefenceVentral", "Ventral", { size: "Small_Weapon", type: "Energy_Hardpoint", count: 2 }),
  ];
  h.engines = [eng({ name: "Main", width: 520, height: 520, length: 200 }), eng({ name: "Nacelle", body: pod.id, width: 280, height: 280, length: 140, mirror: true })];
  hulls.push(h);
}

// ---------------------------------------------------------------- Concordian Empire: Throne-Line cruiser (relic)
// What the Empire built when it could still build anything: a long hull curving down into the imperial hooked prow,
// two forward prongs either side of it, a tall crescent sail and a smaller one below, and crescent wings swept out.
{
  const h = hull("Concordian Throne-Line Relic", "Battlecruiser", {
    notes: "Concordian Empire (pre-Fall relic). Throne-line cruiser: long hooked prow, flanking prongs, crescent sails above and below, swept crescent wings.",
    sides: 8, followSpine: true,
    stations: [st(3000, 520, 560), st(2750, 640, 720), st(2000, 760, 860), st(800, 1000, 1000), st(-800, 1100, 1000), st(-2200, 900, 900), st(-3000, 700, 700)],
    style: { hook: 0.85, pinchTop: 0.35, pinchBottom: 0.25 },
  });
  const prong = body("prong", { name: "Prong", pos: V(1500, 560, -180), rot: R(-4, 4, 0), sides: 8, mirror: true, stations: [st(1400, 0, 0), st(900, 160, 220), st(-300, 260, 320), st(-650, 200, 260)] });
  h.bodies.push(prong);
  h.parts.push(
    part("curvedFin", { name: "Crescent sail", pos: V(-400, 0, 1050), size: V(2000, 40, 1300), taperX: 0.3, sweep: -900, bend: 60, segments: 8, layer: "Structure" }),
    part("curvedFin", { name: "Keel sail", pos: V(-600, 0, -900), rot: R(0, 0, 180), size: V(1400, 40, 800), taperX: 0.35, sweep: -500, bend: 50, segments: 6, layer: "Structure" }),
    part("curvedFin", { name: "Crescent wing", pos: V(-1500, 750, 0), rot: R(0, 0, 78), size: V(1200, 30, 800), taperX: 0.3, sweep: -500, bend: 40, segments: 6, mirror: true, layer: "Structure" }),
    part("strut", { name: "Prong brace", from: V(1600, 300, -120), to: V(1650, 500, -200), size: V(60, 80, 80), mirror: true, layer: "Structure", array: { kind: "line", count: 2, step: V(-700, 30, 0) } }),
    part("block", { name: "Throne deck", pos: V(-1200, 0, 560), size: V(1500, 560, 260), taperX: 0.7, taperY: 0.6, sweep: -200, layer: "Structure" }),
  );
  h.arcs = [
    arc("SpinalLance", "Forward", { h: 10, v: 10, size: "Huge_Weapon", type: "Energy_Hardpoint", count: 1, priority: 3, mirror: false }),
    arc("DorsalBattery", "Dorsal", { size: "Large_Weapon", type: "Energy_Hardpoint", count: 2, priority: 2 }),
    arc("BroadsidePort", "Port", { h: 150, v: 70, size: "Medium_Weapon", type: "Energy_Hardpoint", count: 3, priority: 1 }),
    arc("VentralDefence", "Ventral", { size: "Small_Weapon", type: "Missile_Hardpoint", count: 2 }),
  ];
  h.engines = [eng({ name: "Main", width: 620, height: 520, length: 220 }), eng({ name: "Prong drive", body: prong.id, width: 180, height: 200, length: 120, mirror: true })];
  hulls.push(h);
}

const P = { format: G.FORMAT, version: G.VERSION, settings: G.defaultSettings(), hulls };
// Check: each builds, its arcs are filled, nothing folds, within reason of its triangle target.
let bad = 0;
for (const h of hulls) {
  G.adoptMirrors(h, G.oldMirror); // (the mirror flags above: the centreline plane and what's left out of it)
  const b = G.build(h, P.settings);
  const want = h.arcs.reduce((s, a) => s + G.arcWant(h, a), 0);
  const cross = G.crossings(h);
  const L = (() => { const xs = b.tris.flatMap((t) => [t.a[0], t.b[0], t.c[0]]); return Math.max(...xs) - Math.min(...xs); })();
  console.log(`${h.name.padEnd(30)} ${h.class.padEnd(13)} L ${(L / 100).toFixed(1)} m · ${b.tris.length} tris (target ${b.budget}) · ${b.shells} shells · hardpoints ${b.hardpoints.length}/${want} (${b.hardpoints.filter((x) => x.mode === "platform").length} platforms) · engines ${b.engines.map((e) => e.Name).join(",")}${cross.length ? " · FOLDS: " + cross.join("; ") : ""}${b.problems.length ? "\n    " + b.problems.map((p) => p.msg).join("\n    ") : ""}`);
  if (b.problems.length || cross.length) bad++;
}
require("fs").writeFileSync(out, G.save(P));
console.log(bad ? `${bad} hull(s) need attention` : "all hulls clean", "->", out);
