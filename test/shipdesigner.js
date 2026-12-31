// Export to the Ship Designer (npm test): a new project, an update that keeps chosen weapons and hand-made
// sockets, and the result read back by the Ship Designer's own model code without data errors.
const fs = require("fs"), os = require("os"), path = require("path");
const G = require("../app/js/geom.js");
const sd = require("../shipdesigner.js");
let fails = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
const f = sd.findDesigner(path.join(__dirname, ".."));
if (!f) { console.log("skip: no Ship Designer next to this tool"); process.exit(0); }
console.log("Ship Designer model code:", f.js);
const M = sd.loadModel(f.js);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hb-sd-"));
const ds = path.join(dir, "Fleet.deships"), glb = path.join(dir, "Frigate.glb");
const P = G.newProject(), h = P.hulls[0], S = P.settings;
let b = G.build(h, S);
fs.writeFileSync(glb, G.toGLB(h, b, S));
const opts = () => ({ deships: ds, create: true, ship: "Frigate", hullId: h.id, hullName: h.name, glb, data: G.shipData(h, b) });

const r1 = sd.exportToDeships(opts(), M);
ok(r1.created && r1.createdProject && fs.existsSync(ds), "a new project with the ship");
let D = M.load(fs.readFileSync(ds, "utf8"));
let ship = D.ships[0];
ok(D.ships.length === 1 && ship.name === "Frigate" && ship.file === "data/Ships/Frigate.hbdata", "ship named and filed like the designer's own");
ok(ship.data.Sockets.length === b.sockets.length && ship.data.WeaponHardpoints.length === b.hardpoints.length, "sockets and hardpoints written");
ok(ship.data.Mesh === "Frigate.mesh" && ship.editor.model.path === glb && ship.editor.model.scale === 100, "model: the GLB at scale 100, Mesh Frigate.mesh");
ok(JSON.stringify(ship.data.MeshBoundsExtent) === JSON.stringify(G.boundsOf(b).MeshBoundsExtent) && JSON.stringify(ship.data.MovementCollisionExtent) === JSON.stringify(G.boundsOf(b).MeshBoundsExtent), "bounds and collision box from the hull");
ok(ship.data.Pawn.EngineSocketName === "EngineSocket", "engine socket name");
ok(Object.keys(ship.data)[0] === "Ship_Stats" && ship.data.Ship_Stats.Hull_HitPointsMax !== undefined, "the rest of the ship at the designer's defaults");
const errs = M.validate(D, null).filter((x) => x.level === "error");
ok(!errs.length, "the designer finds no data errors: " + errs.map((x) => x.msg).join("; "));

// The user picks a weapon, adds a socket by hand, changes collision; then the hull changes and exports again.
const hp0 = ship.data.WeaponHardpoints[0];
hp0.DefaultWeaponClass = "data/Ships/Weapons/Test.hbdata";
ship.data.Sockets.push({ Name: "MyLight", Location: { X: 1, Y: 2, Z: 3 }, Rotation: { Pitch: 0, Yaw: 0, Roll: 0 } });
ship.data.MovementCollisionExtent = { X: 1, Y: 2, Z: 3 };
fs.writeFileSync(ds, M.save(D));
h.arcs.find((a) => a.name === "BroadsidePort").count = 1;
b = G.build(h, S);
const r2 = sd.exportToDeships(Object.assign(opts(), { ship: "Renamed" }), M);
D = M.load(fs.readFileSync(ds, "utf8")); ship = D.ships[0];
ok(!r2.created && D.ships.length === 1, "the same hull updates its ship (found by hull, even under another name)");
ok(fs.existsSync(ds + ".prev"), "backup written");
ok(ship.data.Sockets.some((s) => s.Name === "MyLight") && ship.data.Sockets.length === b.sockets.length + 1, "hand-made socket kept, the blockout's replaced");
ok(!ship.data.Sockets.some((s) => s.Name === "BroadsidePort_Ballistic02"), "a socket the hull no longer has is gone");
ok(ship.data.WeaponHardpoints.find((m) => m.SocketName === hp0.SocketName).DefaultWeaponClass === "data/Ships/Weapons/Test.hbdata" && r2.keptWeapons === 1, "a chosen weapon survives the update");
ok(ship.data.MovementCollisionExtent.X === 1, "collision box left as the user set it");
// The hull is scaled up and exported again: what was set by hand grows with it, once.
const eng0 = ship.data.EngineMeshScale.X;
G.scaleHull(h, 10); G.scaleSettings(S, 10); b = G.build(h, S);
const up = () => sd.exportToDeships(Object.assign(opts(), { unit: G.unitOf(h) }), M);
const r4 = up(); D = M.load(fs.readFileSync(ds, "utf8")); ship = D.ships[0];
ok(r4.scaled === 10 && ship.data.MovementCollisionExtent.X === 10 && ship.data.Sockets.find((s) => s.Name === "MyLight").Location.Z === 30 && ship.data.EngineMeshScale.X === eng0 * 10, "a scaled hull scales the collision box, hand-made sockets and engine mesh");
const r5 = up(); ship = M.load(fs.readFileSync(ds, "utf8")).ships[0];
ok(!r5.scaled && ship.data.MovementCollisionExtent.X === 10, "exporting again doesn't scale twice");
// Another hull goes in beside it.
const h2 = G.duplicateHull(P, h); P.hulls.push(h2);
const r3 = sd.exportToDeships(Object.assign(opts(), { ship: "Destroyer", hullId: h2.id, hullName: h2.name }), M);
D = M.load(fs.readFileSync(ds, "utf8"));
ok(r3.created && D.ships.length === 2, "a second hull adds a second ship");
// Installed by the Tool Manager: <install folder>/<tool id>/<app folder>, whatever the install folder is called.
const inst = path.join(dir, "Apps"), sdDir = path.join(inst, "some-id", "Derelict Empires Ship Designer-win32-x64"), hbDir = path.join(inst, "hull-id", "Derelict Empires Hull Blockout-win32-x64", "resources", "app");
fs.cpSync(f.js, path.join(sdDir, "resources", "app", "app", "js"), { recursive: true }); fs.writeFileSync(path.join(sdDir, "Derelict Empires Ship Designer.exe"), ""); fs.mkdirSync(hbDir, { recursive: true });
const g = sd.findDesigner(hbDir);
ok(g && g.dir === sdDir && g.exe, "a Ship Designer the Tool Manager installed is found");
console.log(`\n${n - fails}/${n} passed`);
process.exit(fails ? 1 : 0);
