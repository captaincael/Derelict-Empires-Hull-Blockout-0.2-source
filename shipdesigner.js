// Export to the Ship Designer (main process): add or update a ship in a .deships project, and launch the designer.
//
// The ship is built with the Ship Designer's own model code (its app/js/model.js and schema.js, found next to this
// tool), so a new ship has every field at the designer's defaults in the game's key order, exactly as if it had been
// made there. What the blockout writes into the ship:
//   Sockets           the blockout's sockets replace the ones it wrote last time; sockets added by hand are kept
//   WeaponHardpoints  one per hardpoint socket; a hardpoint already on a socket keeps its weapon and name
//   Mesh              <glb name>.mesh (what the Hyperborea editor builds from the GLB)
//   MeshBounds*       the hull's bounds; MovementCollision* too, but only for a new ship (scaled when the hull was)
//   Pawn.EngineSocketName
//   editor.model      the GLB at scale 100, no rotation (it lands in place)
//   editor.blockout   which hull it came from and which sockets it owns (so the next export finds and updates it)
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

// The Ship Designer near this tool: one the Tool Manager installed (<install folder>/<tool id>/Derelict Empires Ship
// Designer-win32-x64), an installed copy (Tools/Derelict-Empires-Ship-Designer-<v>-win64, newest first), else its source. { exe, js } (js: the folder with model.js and schema.js).
function findDesigner(fromDir, override) {
  const tryDir = (d) => {
    for (const js of [path.join(d, "resources", "app", "app", "js"), path.join(d, "app", "js")]) {
      if (fs.existsSync(path.join(js, "model.js")) && fs.existsSync(path.join(js, "schema.js"))) {
        const exe = fs.existsSync(d) ? fs.readdirSync(d).find((f) => /^Derelict Empires Ship Designer\.exe$/i.test(f)) : null;
        return { dir: d, js, exe: exe ? path.join(d, exe) : null };
      }
    }
    return null;
  };
  if (override) { const r = tryDir(override); if (r) return r; }
  let d = fromDir;
  for (let i = 0; i < 8; i++) {
    const managed = subdirs(d).map((n) => tryDir(path.join(d, n, "Derelict Empires Ship Designer-win32-x64"))).find((r) => r && r.exe);
    if (managed) return managed;
    const tools = path.basename(d).toLowerCase() === "tools" ? d : path.join(d, "Tools");
    if (fs.existsSync(tools)) {
      const names = fs.readdirSync(tools).filter((n) => /^Derelict-Empires-Ship-Designer-/i.test(n));
      const installed = names.filter((n) => /-win64$/i.test(n)).sort().reverse();
      const found = installed.map((n) => tryDir(path.join(tools, n))).find(Boolean) || names.filter((n) => /-source$/i.test(n)).map((n) => tryDir(path.join(tools, n))).find(Boolean);
      if (found) return found;
    }
    const up = path.dirname(d); if (up === d) break; d = up;
  }
  return null;
}
function subdirs(d) {
  try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name); } catch (e) { return []; }
}
function loadModel(js) {
  // model.js reads Schema from the global (as in the page) or requires it beside itself.
  const schema = require(path.join(js, "schema.js"));
  globalThis.Schema = schema;
  return require(path.join(js, "model.js"));
}

// o: { deships, create, ship (name), hullId, hullName, unit (Geom.unitOf), glb (path), data: Geom.shipData, designerDir }
function exportToDeships(o, M) {
  let P, existed = fs.existsSync(o.deships);
  if (existed) P = M.load(fs.readFileSync(o.deships, "utf8"));
  else if (o.create) P = M.newProject();
  else throw new Error("No Ship Designer project at " + o.deships);
  const want = M.safeStem(o.ship) || "NewShip";
  let it = P.ships.find((s) => s.editor && s.editor.blockout && s.editor.blockout.hullId === o.hullId)
    || P.ships.find((s) => s.name.toLowerCase() === want.toLowerCase());
  const created = !it;
  if (!it) it = M.newItem(P, "ship", want);
  const d = it.data;
  const prev = new Set(((it.editor.blockout && it.editor.blockout.sockets) || []).map((n) => n.toLowerCase()));
  const now = new Set(o.data.Sockets.map((s) => s.Name.toLowerCase()));
  const mine = (name) => prev.has(String(name).toLowerCase()) || now.has(String(name).toLowerCase());
  // The hull was scaled since its last export (unit: all its uniform scales, multiplied): what the blockout doesn't
  // write is scaled with it, so the ship stays in proportion.
  const unit = o.unit > 0 ? o.unit : 1, was = it.editor.blockout && it.editor.blockout.hullId === o.hullId ? it.editor.blockout.unit || 1 : unit;
  const grow = unit / was, scaled = !created && Math.abs(grow - 1) > 1e-6 ? grow : 0;
  if (scaled) {
    const by = (v) => { if (v) for (const c of ["X", "Y", "Z"]) if (typeof v[c] === "number") v[c] = +(v[c] * scaled).toFixed(3); };
    by(d.MovementCollisionCenter); by(d.MovementCollisionExtent); by(d.EngineMeshScale);
    for (const s of d.Sockets || []) if (!mine(s.Name)) by(s.Location);
  }
  // Sockets: hand-made ones stay, the blockout's are replaced.
  const ownSockets = (d.Sockets || []).filter((s) => !mine(s.Name));
  M.set(d, "Sockets", ownSockets.concat(o.data.Sockets.map((s) => JSON.parse(JSON.stringify(s)))), "ship");
  // Hardpoints: keep weapons already chosen for a socket.
  const old = d.WeaponHardpoints || [];
  const ownHps = old.filter((m) => !mine(m.SocketName));
  let keptWeapons = 0;
  const hps = o.data.WeaponHardpoints.map((n) => {
    const was = old.find((m) => String(m.SocketName).toLowerCase() === n.SocketName.toLowerCase());
    if (!was) return Object.assign({}, n);
    if (was.DefaultWeaponClass) keptWeapons++;
    return Object.assign({}, n, { HardpointName: was.HardpointName || n.HardpointName, DefaultWeaponClass: was.DefaultWeaponClass || "" });
  });
  M.set(d, "WeaponHardpoints", ownHps.concat(hps), "ship");
  M.set(d, "Mesh", path.basename(o.glb).replace(/\.[^.]+$/, "") + ".mesh", "ship");
  M.set(d, "MeshBoundsOrigin", o.data.MeshBoundsOrigin, "ship");
  M.set(d, "MeshBoundsExtent", o.data.MeshBoundsExtent, "ship");
  if (created) {
    M.set(d, "MovementCollisionCenter", o.data.MeshBoundsOrigin, "ship");
    M.set(d, "MovementCollisionExtent", o.data.MeshBoundsExtent, "ship");
  }
  if (o.data.EngineSocketName) M.set(d, "Pawn.EngineSocketName", o.data.EngineSocketName, "ship");
  it.editor.model = { path: o.glb, scale: 100, rot: [0, 0, 0], offset: [0, 0, 0] };
  it.editor.blockout = { hullId: o.hullId, hull: o.hullName, glb: o.glb, unit, sockets: o.data.Sockets.map((s) => s.Name), exported: new Date().toISOString() };
  if (!it.editor.notes) it.editor.notes = `Blocked out in the Hull Blockout tool (hull ${o.hullName}).`;
  // Backup beside it (not .deships.bak: that's the Ship Designer's own autosave).
  if (existed) fs.copyFileSync(o.deships, o.deships + ".prev");
  fs.mkdirSync(path.dirname(o.deships), { recursive: true });
  fs.writeFileSync(o.deships, M.save(P), "utf8");
  return { created, createdProject: !existed, ship: it.name, file: it.file, sockets: o.data.Sockets.length, keptSockets: ownSockets.length, keptHardpoints: ownHps.length, keptWeapons, scaled, ships: P.ships.length };
}

function launch(exe, file) {
  // In this tool's own working folder: the Tool Manager starts tools in the Derelict Empires folder, and the Ship Designer
  // finds the game from there.
  const p = spawn(exe, [file], { detached: true, stdio: "ignore" });
  p.unref();
}

module.exports = { findDesigner, loadModel, exportToDeships, launch };
