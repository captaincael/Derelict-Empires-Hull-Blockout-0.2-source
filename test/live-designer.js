// Live refresh across the two tools: a Ship Designer window has a project open; exports from here change it on disk
// and the window updates by itself (clean: takes the file; with unsaved edits: merges them; a re-exported GLB
// reloads in its viewer). node test/live-designer.js [ship designer dir] [out dir]
// The designer runs from its source (or an install: pass its folder) with a throwaway profile.
const path = require("path"), fs = require("fs"), os = require("os");
let pw; try { pw = require("playwright"); } catch (e) { pw = require(path.join(__dirname, "../../Derelict-Empires-Research-Designer-source/node_modules/playwright")); }
const G = require("../app/js/geom.js");
const sd = require("../shipdesigner.js");
const designerDir = process.argv[2] || path.join(__dirname, "../../Derelict-Empires-Ship-Designer-source");
const out = process.argv[3] || fs.mkdtempSync(path.join(os.tmpdir(), "hb-live-"));
fs.mkdirSync(out, { recursive: true });
const ok = (c, m) => { if (!c) throw new Error("FAIL " + m); console.log("ok", m); };
(async () => {
  const f = sd.findDesigner(designerDir, designerDir);
  const M = sd.loadModel(f.js);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hb-live-proj-"));
  const ds = path.join(dir, "Fleet.deships");
  const P = G.newProject(), h = P.hulls[0], S = P.settings;
  const h2 = G.duplicateHull(P, h); h2.name = "Destroyer"; P.hulls.push(h2);
  const exp = (hull, ship) => {
    const b = G.build(hull, S), glb = path.join(dir, G.safeName(hull.name) + ".glb");
    fs.writeFileSync(glb, G.toGLB(hull, b, S));
    return sd.exportToDeships({ deships: ds, create: true, ship, hullId: hull.id, hullName: hull.name, glb, data: G.shipData(hull, b) }, M);
  };
  exp(h, "Frigate"); exp(h2, "Destroyer");

  const isExe = f.exe && !fs.existsSync(path.join(designerDir, "package.json"));
  const launch = isExe ? { executablePath: f.exe, args: [ds] } : { executablePath: require(path.join(designerDir, "node_modules", "electron")), args: [designerDir, ds] };
  const app = await pw._electron.launch(Object.assign(launch, { env: Object.assign({}, process.env, { SD_USER_DATA: fs.mkdtempSync(path.join(os.tmpdir(), "sd-live-prof-")) }) }));
  const page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1600, height: 940 });
  await page.waitForFunction(() => window.SD && window.SD.viewer() && window.SD.P && window.SD.P.ships.length === 2);
  await page.click('.item:has-text("Frigate")');
  await page.click('.tabs button:has-text("Hardpoints")');
  await page.waitForTimeout(1500);
  const count = () => page.evaluate(() => window.SD.P.ships.find((s) => s.name === "Frigate").data.Sockets.length);
  const before = await count();

  // 1. Clean window: the hull gains hardpoints, is re-exported; the window takes the file.
  h.arcs.find((a) => a.name === "DorsalTurret").count = 4;
  exp(h, "Frigate");
  const want = G.build(h, S).sockets.length;
  await page.waitForFunction((n) => window.SD.P.ships.find((s) => s.name === "Frigate").data.Sockets.length === n, want, { timeout: 8000 });
  ok(true, `clean window refreshed by itself: Frigate sockets ${before} -> ${want}`);
  ok(await page.evaluate(() => !window.SD.dirty), "still clean after the refresh");
  ok(await page.evaluate(() => document.querySelector(".tabs button.on").textContent.startsWith("Hardpoints") && document.querySelector(".item.on").textContent.includes("Frigate")), "selection and tab kept");
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(out, "1-refreshed.png") });

  // 2. Unsaved edit to the Destroyer here, then the Frigate is exported again: merged, the edit stays.
  await page.evaluate(() => { const s = window.SD.P.ships.find((x) => x.name === "Destroyer"); s.editor.notes = "edited here"; });
  await page.click('.item:has-text("Destroyer")'); await page.click('.item:has-text("Frigate")'); // re-render
  await page.evaluate(() => window.SD.render());
  // make the edit an unsaved change the window knows about (as a field edit would)
  await page.click('.item:has-text("Destroyer")');
  await page.click('.tabs button:has-text("Stats")');
  const field = page.locator('#editor input[type="number"]').first();
  const old = await field.inputValue();
  await field.fill(String(Number(old) + 1)); await field.press("Enter");
  ok(await page.evaluate(() => window.SD.dirty), "an unsaved edit in the designer");
  h.arcs.find((a) => a.name === "DorsalTurret").count = 2;
  exp(h, "Frigate");
  const want2 = G.build(h, S).sockets.length;
  await page.waitForFunction((n) => window.SD.P.ships.find((s) => s.name === "Frigate").data.Sockets.length === n, want2, { timeout: 8000 });
  ok(await page.evaluate(() => window.SD.dirty && window.SD.P.ships.find((s) => s.name === "Destroyer").editor.notes === "edited here"), "merged: the Frigate came in, the unsaved Destroyer edit stays (still unsaved)");
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(out, "2-merged.png") });

  // 3. Undo takes the refresh back.
  await page.keyboard.press("Escape");
  await page.locator("#list").click({ position: { x: 5, y: 5 } }).catch(() => {});
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.press("Control+z");
  ok(await count() === want, "Ctrl+Z undoes the refresh");
  await page.keyboard.press("Control+y");

  // 4. Saving here doesn't bounce back as a change; Reload says it's up to date.
  await page.keyboard.press("Control+s");
  await page.waitForTimeout(2000);
  ok(await page.evaluate(() => !window.SD.dirty), "saved");
  await page.click('[data-act="reload"]');
  ok((await page.textContent("#toast")).includes("Up to date"), "Reload: up to date after its own save");

  // 5. Re-exporting only the GLB reloads the model in the viewer.
  await page.click('.item:has-text("Frigate")');
  await page.waitForTimeout(1500);
  h.stations[2].h += 120;
  fs.writeFileSync(path.join(dir, "Frigate.glb"), G.toGLB(h, G.build(h, S), S));
  await page.waitForFunction(() => /Reloaded the model/.test(document.querySelector("#toast").textContent), null, { timeout: 8000 });
  ok(true, "a re-exported GLB reloads in the viewer");
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(out, "3-model-reloaded.png") });

  await app.close();
  ok(!errors.length, "no page errors " + errors.join(" | "));
  console.log("screenshots in", out);
})().catch((e) => { console.error(e); process.exit(1); });
