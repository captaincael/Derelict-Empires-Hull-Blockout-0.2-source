// Electron main process: Derelict Empires Hull Blockout
const { app, BrowserWindow, ipcMain, dialog, Menu, shell } = require("electron");
const path = require("path");
const fs = require("fs");
const sd = require("./shipdesigner");

let win, dirty = false;
// Tests run with their own profile (session, settings) so they never touch the user's.
if (process.env.HB_USER_DATA) app.setPath("userData", process.env.HB_USER_DATA);
// A .dehull passed on the command line (the Hyperborea editor launches "${install}/... .exe" "${file}").
const argFile = process.argv.slice(app.isPackaged ? 1 : 2).find((a) => /\.dehull$/i.test(a) && fs.existsSync(a)) || null;

function create() {
  win = new BrowserWindow({
    width: 1600, height: 960, minWidth: 1100, minHeight: 680,
    backgroundColor: "#141414", title: "Derelict Empires Hull Blockout",
    icon: path.join(__dirname, "icon.png"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false },
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "Window", submenu: [{ role: "reload", accelerator: "F5" }, { role: "toggleDevTools" }, { type: "separator" }, { role: "togglefullscreen" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "quit" }] },
  ]));
  win.loadFile(path.join(__dirname, "app", "index.html"));
  win.on("close", (e) => {
    if (!dirty) return;
    const r = dialog.showMessageBoxSync(win, { type: "question", buttons: ["Quit without saving", "Cancel"], defaultId: 1, cancelId: 1, title: "Unsaved changes", message: "You have unsaved changes. Quit anyway?" });
    if (r === 1) e.preventDefault();
  });
  win.webContents.on("will-prevent-unload", (e) => e.preventDefault());
}
function refocus() { if (win && !win.isDestroyed()) { win.focus(); win.webContents.focus(); } }
const guard = (fn) => async (_e, ...a) => { try { return await fn(...a); } catch (err) { return { error: err.message }; } };
const FILTER = [{ name: "Hull Blockout project", extensions: ["dehull"] }];

// A likely Hyperborea project next to the tool: <Derelict Empires>/Derelict_Empires_Hyperborea/<project>/ (the tool
// lives in <Derelict Empires>/Tools/<tool folder>[/resources/app]). Installed by the Tool Manager it lives elsewhere, but
// is started in <Derelict Empires>, so that's looked in too.
function guessProject() { return projectNear(__dirname) || projectNear(process.cwd()); }
const findDesigner = (dir) => sd.findDesigner(__dirname, dir) || sd.findDesigner(process.cwd());
function projectNear(d) {
  for (let i = 0; i < 7; i++) {
    const hb = path.join(d, "Derelict_Empires_Hyperborea");
    if (fs.existsSync(hb)) {
      for (const sub of fs.readdirSync(hb)) {
        const p = path.join(hb, sub);
        try { if (fs.readdirSync(p).some((f) => f.toLowerCase().endsWith(".hbproject")) && fs.existsSync(path.join(p, "Content"))) return p; } catch (e) { /* not a folder */ }
      }
    }
    const up = path.dirname(d); if (up === d) break; d = up;
  }
  return null;
}
// Where a hull's GLB goes by default: the project's ship meshes, beside the Ship Designer's copies.
function defaultExportPath(name) {
  const p = guessProject();
  const dir = p ? path.join(p, "Content", "assets", "Meshes", "Ship_Meshes", name) : app.getPath("documents");
  return path.join(dir, name + ".glb");
}

ipcMain.handle("argFile", () => (argFile ? { path: argFile, name: path.basename(argFile), text: fs.readFileSync(argFile, "utf8") } : null));
ipcMain.handle("saveFile", guard(async (o) => {
  let p = o.path;
  if (!p) {
    const r = await dialog.showSaveDialog(win, { defaultPath: o.defaultName, filters: FILTER });
    refocus();
    if (r.canceled || !r.filePath) return null;
    p = r.filePath;
  }
  fs.writeFileSync(p, o.data, "utf8");
  return p;
}));
// Open a .dehull, or a GLB this tool exported (it carries its hull): GLBs come back as bytes.
ipcMain.handle("openFile", guard(async () => {
  const r = await dialog.showOpenDialog(win, { properties: ["openFile"], filters: [{ name: "Hull Blockout project or exported GLB", extensions: ["dehull", "glb"] }].concat(FILTER) });
  refocus();
  if (r.canceled || !r.filePaths.length) return null;
  const p = r.filePaths[0];
  if (/\.glb$/i.test(p)) return { path: p, name: path.basename(p), bytes: new Uint8Array(fs.readFileSync(p)) };
  return { path: p, name: path.basename(p), text: fs.readFileSync(p, "utf8") };
}));
// A path from a dialog. o: { save, title, defaultPath, filters }
ipcMain.handle("pickPath", guard(async (o) => {
  const opts = { title: o.title, defaultPath: o.defaultPath || undefined, filters: o.filters || [] };
  const r = o.save ? await dialog.showSaveDialog(win, opts) : await dialog.showOpenDialog(win, Object.assign(opts, { properties: ["openFile"] }));
  refocus();
  if (r.canceled) return null;
  return o.save ? r.filePath || null : (r.filePaths && r.filePaths[0]) || null;
}));
ipcMain.handle("defaultExportPath", (_e, name) => defaultExportPath(name));
ipcMain.handle("exists", (_e, p) => !!p && fs.existsSync(p));
// The Ship Designer: where it is, export a ship into a .deships, launch it.
ipcMain.handle("sdInfo", guard((dir) => { const f = findDesigner(dir); return f ? { dir: f.dir, exe: f.exe, js: f.js } : null; }));
ipcMain.handle("sdExport", guard((o) => {
  const f = findDesigner(o.designerDir);
  if (!f) throw new Error("The Ship Designer wasn't found next to this tool. Pick its folder in the export dialog.");
  const r = sd.exportToDeships(o, sd.loadModel(f.js));
  if (o.open) {
    if (!f.exe) r.openError = "The Ship Designer found is a source copy (no .exe): open the project in it yourself.";
    else sd.launch(f.exe, o.deships);
  }
  return r;
}));
ipcMain.handle("readFile", guard((p) => ({ path: p, name: path.basename(p), text: fs.readFileSync(p, "utf8") })));
// A model to import (from Blender, say): a GLB as bytes, or a .gltf as text with the external buffers it names (read
// from beside it) as bytes, keyed by their uri.
ipcMain.handle("readModel", guard((p) => {
  const name = path.basename(p);
  if (!fs.existsSync(p)) throw new Error(`${p} isn't there any more.`);
  if (/\.gltf$/i.test(p)) {
    const text = fs.readFileSync(p, "utf8"), json = JSON.parse(text), buffers = {};
    for (const b of json.buffers || []) {
      if (!b.uri || /^data:/i.test(b.uri)) continue;
      const f = path.resolve(path.dirname(p), decodeURIComponent(b.uri));
      if (!fs.existsSync(f)) throw new Error(`The .gltf needs ${b.uri} beside it.`);
      buffers[b.uri] = new Uint8Array(fs.readFileSync(f));
    }
    return { path: p, name, text, buffers };
  }
  return { path: p, name, bytes: new Uint8Array(fs.readFileSync(p)) };
}));
// Export: the GLB and its <name>.sockets.json beside it. o: { path (or null: ask), name, glb (Uint8Array), sockets (text) }
ipcMain.handle("exportHull", guard(async (o) => {
  let p = o.path;
  if (!p || o.ask) {
    const r = await dialog.showSaveDialog(win, { title: "Export hull (GLB)", defaultPath: p || defaultExportPath(o.name), filters: [{ name: "glTF binary", extensions: ["glb"] }] });
    refocus();
    if (r.canceled || !r.filePath) return null;
    p = r.filePath;
  }
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, Buffer.from(o.glb));
  let side = null;
  if (o.sockets) { side = p.replace(/\.glb$/i, "") + ".sockets.json"; fs.writeFileSync(side, o.sockets, "utf8"); }
  return { glb: p, sockets: side };
}));
// The kitbash library: the user's pieces, kept for every project in the app's user data.
const libPath = () => path.join(app.getPath("userData"), "hull-blockout-library.json");
ipcMain.handle("libLoad", guard(() => (fs.existsSync(libPath()) ? JSON.parse(fs.readFileSync(libPath(), "utf8")) : { pieces: [] })));
ipcMain.handle("libSave", guard((d) => { fs.mkdirSync(path.dirname(libPath()), { recursive: true }); fs.writeFileSync(libPath(), JSON.stringify(d, null, 2), "utf8"); return true; }));
// Where to start looking for a reference OBJ: the EVE model folder in Pictures if it's there.
ipcMain.handle("refDir", () => {
  for (const d of [path.join(app.getPath("home"), "OneDrive", "Pictures", "Eveonline_model_ref"), path.join(app.getPath("pictures"), "Eveonline_model_ref"), app.getPath("pictures")]) if (fs.existsSync(d)) return d;
  return null;
});
// A screenshot of the view (a PNG data URL) saved where the user picks.
ipcMain.handle("savePng", guard(async (o) => {
  const r = await dialog.showSaveDialog(win, { title: "Save the view", defaultPath: path.join(app.getPath("pictures"), o.name || "hull.png"), filters: [{ name: "PNG image", extensions: ["png"] }] });
  refocus();
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, Buffer.from(String(o.data).replace(/^data:image\/png;base64,/, ""), "base64"));
  return r.filePath;
}));
ipcMain.on("showItem", (_e, p) => { if (p && fs.existsSync(p)) shell.showItemInFolder(p); });
ipcMain.on("setDirty", (_e, d) => { dirty = !!d; });
ipcMain.on("setTitle", (_e, t) => { if (win) win.setTitle(t); });
app.whenReady().then(create);
app.on("window-all-closed", () => app.quit());
