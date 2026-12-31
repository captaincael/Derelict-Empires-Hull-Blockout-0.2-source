// Drives the real app with Playwright: the default hull, every tab, the heatmap, a part drag, pinning, undo, and an
// export into a temp folder. npm i --no-save playwright (or use another tool's), then: node test/ui.js [out dir]
const path = require("path"), fs = require("fs"), os = require("os");
let pw; try { pw = require("playwright"); } catch (e) { pw = require(path.join(__dirname, "../../Derelict-Empires-Research-Designer-source/node_modules/playwright")); }
const G = require("../app/js/geom.js");
const out = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), "hb-ui-"));
fs.mkdirSync(out, { recursive: true });
const ok = (c, m) => { if (!c) throw new Error(m); console.log("ok", m); };
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "hb-profile-"));
  const app = await pw._electron.launch({ executablePath: require("electron"), args: [path.join(__dirname, "..")], env: Object.assign({}, process.env, { HB_USER_DATA: profile }) });
  const page = await app.firstWindow();
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.type() + ": " + m.text()); });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  await page.setViewportSize({ width: 1600, height: 940 });
  await page.waitForFunction(() => window.HB && window.HB.viewerReady());
  const shot = async (n) => { await page.waitForTimeout(700); await page.screenshot({ path: path.join(out, n + ".png") }); console.log("shot", n); };
  await shot("01-hull");
  const hp0 = await page.evaluate(() => window.HB.builds.get(window.HB.P.hulls[0].id).hardpoints.length);
  ok(hp0 >= 4, `default hull places hardpoints (${hp0})`);

  // A station from the table, then its profile made custom.
  await page.click('[data-row]:nth-of-type(3) td:nth-child(7)');
  await page.click("#mkCustom");
  await shot("02-station-custom");
  // Width edit through the table.
  const w = page.locator('tr.on input[data-k="w"]');
  await w.fill("38"); await w.press("Enter");
  ok(await page.evaluate(() => window.HB.P.hulls[0].stations.some((s) => s.w === 3800)), "table edit in metres changes the station (kept in cm)");

  // Parts: a superstructure, moved by a simulated gizmo drag (one undo step).
  await page.click('.tabs button:has-text("Parts")');
  await page.click('[data-add="block"]');
  await shot("03-part");
  const moved = await page.evaluate(() => {
    const v = window.HB.viewer, t = v.dragTarget;
    v.cb.onDragStart(t); v.gizmo.object.position.x -= 1500; v.cb.onDrag(t, [v.gizmo.object.position.x, v.gizmo.object.position.z, v.gizmo.object.position.y]); v.cb.onDragEnd(t);
    return window.HB.P.hulls[0].parts[0].pos.X;
  });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+z");
  const undone = await page.evaluate(() => window.HB.P.hulls[0].parts[0].pos.X);
  ok(moved === undone - 1500, `drag moves the part (${undone} -> ${moved}) and undo puts it back`);

  // Arcs: select the dorsal turret, heatmap on.
  await page.click('.tabs button:has-text("Arcs")');
  await page.click('[data-arc]:nth-of-type(3)');
  await page.check("#heatToggle");
  await page.waitForTimeout(400);
  ok(await page.evaluate(() => (window.HB.heatPts || []).some((p) => p.v > 0.5)), "heatmap has good spots");
  await shot("04-arc-heat");
  await page.uncheck("#heatToggle");
  // Pin: click the middle of the view while pinning.
  await page.click("#pinBtn");
  const box = await page.locator("#vhost canvas").boundingBox();
  await page.evaluate(() => window.HB.viewer.view("top"));
  await page.waitForTimeout(300);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(300);
  const pins = await page.evaluate(() => window.HB.P.hulls[0].pins.length);
  ok(pins === 1, "clicking the hull pins a hardpoint");
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.HB.viewer.view("persp"));
  await shot("05-pinned");

  for (const t of ["Shape", "Bodies", "Library", "Reference", "Engines", "Hardpoints", "Settings"]) { await page.click(`.tabs button:has-text("${t}")`); await shot("06-" + t.toLowerCase()); }

  // 0.2: a body, a curved fin with an array, a knob, variations, a library piece.
  await page.click('.tabs button:has-text("Bodies")');
  await page.click('[data-addb="pod"]');
  ok(await page.evaluate(() => window.HB.P.hulls[0].bodies.length === 1), "a pod body is added");
  await page.click('.tabs button:has-text("Parts")');
  await page.click('[data-add="curvedFin"]');
  await page.selectOption("#arKind", "line");
  ok(await page.evaluate(() => (window.HB.P.hulls[0].parts.at(-1).array || {}).count >= 3), "the curved fin is arrayed");
  await page.click('.tabs button:has-text("Shape")');
  await page.evaluate(() => { const r = document.querySelector('[data-knob="hook"] input[type=range]'); r.value = 0.4; r.dispatchEvent(new Event("input")); r.dispatchEvent(new Event("change")); });
  ok(await page.evaluate(() => window.HB.P.hulls[0].style.hook === 0.4), "the hook knob is set");
  await page.keyboard.press("v");
  await page.waitForSelector(".vcell img");
  await shot("05b-variations");
  await page.click('#modal button:has-text("Close")');
  await shot("05c-shaped");

  // Models (GLB from Blender): a two-object file as parts, reloaded after it changes; then a new hull on a model.
  {
    const { makeGLB, boxObj } = require("./gltf-fixture.js");
    const mdir = fs.mkdtempSync(path.join(os.tmpdir(), "hb-models-"));
    const partsPath = path.join(mdir, "Greebles.glb");
    fs.writeFileSync(partsPath, makeGLB([boxObj("Antenna", 0.2, 1, 0.2, { translation: [-2, 3, 0] }), boxObj("Vent", 0.6, 0.2, 0.4, { translation: [1, 2, 0] })]).bytes);
    const n0 = await page.evaluate(() => window.HB.P.hulls[0].parts.length);
    await page.evaluate(async (p) => { const f = await window.native.readModel(p); window.HB.api.importDialog("parts", f); }, partsPath);
    await page.waitForSelector("#imInfo .r");
    ok(/2 objects/.test(await page.textContent("#modal")), "the import dialog lists the file's objects");
    await shot("09-import-parts");
    await page.click("#imGo");
    const imp = await page.evaluate(() => { const h = window.HB.P.hulls[0]; return { parts: h.parts.filter((p) => p.kind === "mesh"), meshes: h.meshes.length }; });
    ok(await page.evaluate((n) => window.HB.P.hulls[0].parts.length === n + 2, n0) && imp.meshes === 2, "two mesh parts and their models are added");
    ok(imp.parts.every((p) => p.group === "Greebles") && imp.parts.some((p) => p.name === "Antenna" && Math.abs(p.pos.Z - 300) < 1e-6 && Math.abs(p.pos.X + 200) < 1e-6), "each keeps its place from the file (glTF Y up is Z), grouped by the file");
    ok(await page.evaluate(() => window.HB.builds.get(window.HB.P.hulls[0].id).faces.some((f) => f.src === "part" && window.HB.P.hulls[0].parts.find((p) => p.id === f.part).kind === "mesh")), "mesh parts build");
    await shot("10-mesh-parts");
    // the file changes in Blender: the antenna is twice as tall; reload keeps the part's place and stretch
    fs.writeFileSync(partsPath, makeGLB([boxObj("Antenna", 0.2, 2, 0.2, { translation: [-2, 3, 0] }), boxObj("Vent", 0.6, 0.2, 0.4, { translation: [1, 2, 0] })]).bytes);
    await page.evaluate(() => { const h = window.HB.P.hulls[0], p = h.parts.find((x) => x.name === "Antenna"); window.HB.sel = { kind: "part", id: p.id }; window.HB.api.renderEditor(); });
    await page.click("#pmReload");
    await page.waitForFunction(() => window.HB.P.hulls[0].parts.find((x) => x.name === "Antenna").size.Z === 400);
    ok(true, "reload from file picks up the change (the antenna's height 200 -> 400 cm)");
    await page.keyboard.press("Control+z");
    ok(await page.evaluate(() => window.HB.P.hulls[0].parts.find((x) => x.name === "Antenna").size.Z === 200), "and undo takes it back");

    // A whole hull from a model: this tool's own export of a stretched hull, as Blender would hand it back.
    const H = G.fullScaleProject(), hh = H.hulls[0]; hh.style.length = 1.4; hh.style.hook = 0.3;
    const hullPath = path.join(mdir, "Cruiser.glb");
    fs.writeFileSync(hullPath, G.toGLB(hh, G.build(hh, H.settings), H.settings));
    const nh = await page.evaluate(() => window.HB.P.hulls.length);
    await page.evaluate(async (p) => { const f = await window.native.readModel(p); window.HB.api.importDialog("newHull", f); }, hullPath);
    await page.waitForSelector("#imInfo .r");
    await shot("11-import-hull");
    await page.click("#imGo");
    const mh = await page.evaluate(() => { const h = window.HB.P.hulls.at(-1), b = window.HB.builds.get(h.id); return { n: window.HB.P.hulls.length, base: !!h.base, name: h.name, hull: b.faces.filter((f) => f.src === "hull").length, err: b.error || null }; });
    ok(mh.n === nh + 1 && mh.base && mh.name === "Cruiser" && mh.hull > 0 && !mh.err, `a new hull built on the model (${mh.hull} faces)`);
    await page.evaluate(() => { const h = window.HB.P.hulls.at(-1); window.HB.api.edit(() => { h.arcs.push(window.Geom.newArc("DorsalTurret", "Dorsal", { count: 2 })); }); });
    const mhp = await page.evaluate(() => { const h = window.HB.P.hulls.at(-1); return window.HB.builds.get(h.id).hardpoints.length; });
    ok(mhp >= 2, `hardpoints are placed on the model hull (${mhp})`);
    await shot("12-model-hull");
    await page.click("#toStations");
    ok(await page.evaluate(() => !window.HB.P.hulls.at(-1).base), "back to stations");
    await page.click("#backModel");
    ok(await page.evaluate(() => !!window.HB.P.hulls.at(-1).base), "and back to the model");
    await page.evaluate(() => { window.HB.hullId = window.HB.P.hulls[0].id; window.HB.api.rebuild(); });
  }

  // Generate: a page of hulls; keep one, open another (a cruiser), then a page of capital ships.
  {
    const n0 = await page.evaluate(() => window.HB.P.hulls.length);
    await page.keyboard.press("g");
    await page.waitForSelector(".vcell img");
    await shot("13-generate");
    await page.selectOption("#gClass", "Cruiser");
    await page.waitForSelector(".vcell img");
    await page.click('[data-gkeep="0"]');
    await page.click('[data-gopen="1"]');
    const gh = await page.evaluate(() => { const h = window.HB.P.hulls.find((x) => x.id === window.HB.hullId), b = window.HB.builds.get(h.id); return { n: window.HB.P.hulls.length, cls: h.class, gen: !!h.generated, hp: b.hardpoints.length, arcs: h.arcs.length, err: b.error || null }; });
    ok(gh.n === n0 + 2 && gh.cls === "Cruiser" && gh.gen && gh.hp > 0 && !gh.err, `kept one and opened another generated cruiser (${gh.hp} hardpoints on ${gh.arcs} arcs)`);
    await shot("14-generated-cruiser");
    // its plating is a spine array fitted to the surface; turn the fit off and on from the Parts tab
    await page.click('.tabs button:has-text("Parts")');
    const plated = await page.evaluate(() => { const h = window.HB.P.hulls.find((x) => x.id === window.HB.hullId), p = h.parts.find((x) => x.array && x.array.fit); return p ? p.id : null; });
    ok(!!plated, "a generated hull has fitted arrays");
    await page.click(`[data-part="${plated}"]`);
    ok(await page.isChecked("#arFit") && await page.locator("#arAngle").count() === 1, "the array shows Fit to the surface, with its angle");
    const zOf = () => page.evaluate((id) => { const h = window.HB.P.hulls.find((x) => x.id === window.HB.hullId), b = window.HB.builds.get(h.id); return b.faces.filter((f) => f.part === id).reduce((m, f) => Math.max(m, ...f.pts.map((q) => q[2])), -Infinity); }, plated);
    const z1 = await zOf();
    await page.uncheck("#arFit");
    ok(await page.locator("#arAngle").count() === 0, "fit off: the angle goes");
    await page.check("#arFit");
    ok(Math.abs((await zOf()) - z1) < 1, "and back on gives the same plating");
    ok(await page.locator('label:has-text("Conform to hull")').count() === 1, "boxy parts offer Conform to hull");
    await page.keyboard.press("g");
    await page.waitForSelector(".vcell img");
    await page.selectOption("#gClass", "Dreadnought");
    await page.waitForSelector(".vcell img");
    await shot("15-generate-dreadnoughts");
    ok(await page.evaluate(() => { const m = document.querySelector("#modal"); return m.scrollWidth <= m.clientWidth + 1; }), "the generate dialog fits without scrolling sideways");
    await page.selectOption("#gArch", "split");
    await page.waitForSelector(".vcell img");
    await shot("16-generate-split");
    await page.click('#modal button:has-text("Close")');
    await page.evaluate(() => { window.HB.hullId = window.HB.P.hulls[0].id; window.HB.api.rebuild(); });
  }

  // Tidy: two boxes cutting into each other merge into one model; one floating above the hull drops onto it.
  {
    await page.evaluate(() => {
      const G = window.Geom, h = window.HB.P.hulls[0];
      window.HB.api.edit(() => {
        h.parts.push(Object.assign(G.newPart("box"), { name: "TidyA", pos: { X: -1000, Y: 0, Z: 1500 }, size: { X: 1600, Y: 800, Z: 600 } }));
        h.parts.push(Object.assign(G.newPart("box"), { name: "TidyB", pos: { X: -400, Y: 0, Z: 1900 }, size: { X: 800, Y: 500, Z: 500 } }));
        h.parts.push(Object.assign(G.newPart("box"), { name: "TidyFloat", pos: { X: -4500, Y: 0, Z: 3800 }, size: { X: 400, Y: 400, Z: 200 } }));
      });
    });
    await page.click('.tabs button:has-text("Parts")');
    await page.click("#tidyParts");
    await page.click("#tRun");
    await page.waitForTimeout(500);
    const t = await page.evaluate(() => { const h = window.HB.P.hulls[0]; return { names: h.parts.map((p) => p.name), meshes: h.parts.filter((p) => p.kind === "mesh").length, fz: (h.parts.find((p) => p.name === "TidyFloat") || {}).pos, toast: document.querySelector("#toast").textContent }; });
    ok(!t.names.includes("TidyA") && t.meshes >= 1 && t.fz && t.fz.Z < 3000, `Tidy merges the clipping pair and drops the floating box onto the hull (${t.toast})`);
    await shot("17-tidy");
    await page.keyboard.press("Control+z");
    ok(await page.evaluate(() => window.HB.P.hulls[0].parts.some((p) => p.name === "TidyA")), "undo brings the parts back");
  }

  // Size: the dimensions beside the ship, a reference ship, and Scale… to a set length (then undone).
  {
    const dims = () => page.evaluate(() => [...document.querySelectorAll(".vlabel.dim")].map((x) => x.textContent));
    const size = () => page.evaluate(() => { const b = window.HB.builds.get(window.HB.P.hulls[0].id).bounds; return [0, 1, 2].map((a) => b.max[a] - b.min[a]); });
    const s0 = await size();
    ok((await dims()).length === 3 && (await dims())[0] === `Length ${(s0[0] / 100).toFixed(1)} m`, `length, beam and height are shown beside the ship (${(await dims()).join(", ")})`);
    await page.selectOption("#cmpSel", "Aegis Hammerhead");
    ok((await dims()).some((t) => t === "Aegis Hammerhead 116.3 × 67.9 × 16.7 m"), "a Star Citizen ship's box beside it");
    await shot("18-compare");
    await page.selectOption("#cmpSel", "");
    await page.click("#scaleBtn");
    await page.fill("#sc0", String(s0[0] / 100 * 2));
    ok(Math.abs(+(await page.inputValue("#sc1")) - s0[1] / 50) < 0.01 && Math.abs(+(await page.inputValue("#scF")) - 2) < 1e-4, "typing a length sets the beam and the factor");
    await page.selectOption("#scAll", "1");
    await shot("19-scale");
    await page.click("#scGo");
    const s1 = await size();
    ok(s1.every((v, i) => Math.abs(v - 2 * s0[i]) < 2), `scaled x2 the same in every direction (${s1.map((v) => (v / 100).toFixed(1)).join(" x ")} m)`);
    await shot("20-scaled");
    await page.keyboard.press("Control+z");
    ok((await size()).every((v, i) => Math.abs(v - s0[i]) < 0.01), "undo puts the size back");
  }

  // Export: the dialog's File section, into a temp folder, with the sockets JSON.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hb-export-"));
  const glbPath = path.join(dir, "Frigate.glb"), dsPath = path.join(dir, "Fleet.deships");
  await page.keyboard.press("Control+e");
  await page.waitForSelector("#exGlb");
  await shot("07-export-dialog");
  await page.fill("#exGlb", glbPath);
  await page.check("#exSide");
  await page.click("#exFile");
  await page.waitForSelector('#modal h3:has-text("Exported")');
  const g = G.readGLB(fs.readFileSync(glbPath));
  const sock = JSON.parse(fs.readFileSync(glbPath.replace(/\.glb$/, ".sockets.json"), "utf8"));
  ok(g.json.nodes.length === sock.Sockets.length + 1, `GLB has a node per socket (${sock.Sockets.length})`);
  ok(sock.Sockets.some((s) => s.Name === "EngineSocket"), "EngineSocket exported");
  ok(g.json.extras.de_hull_blockout.hull.pins.length === 1, "the GLB carries the hull (with its pin)");
  await page.click('#modal button:has-text("OK")');
  // Ship Designer section: a new .deships, not opened.
  await page.keyboard.press("Control+e");
  await page.waitForSelector("#exDs");
  await page.fill("#exDs", dsPath);
  await page.uncheck("#exOpen");
  await page.click("#exSd");
  await page.waitForSelector('#modal h3:has-text("in the Ship Designer")');
  await shot("08-ship-designer");
  const D = JSON.parse(fs.readFileSync(dsPath, "utf8"));
  ok(D.format === "deships" && D.ships.length === 1 && D.ships[0].data.Sockets.length === sock.Sockets.length, "the .deships has the ship with every socket");
  console.log("exported to", dir);
  await Promise.race([app.evaluate(({ app: x }) => x.exit(0)).catch(() => {}), new Promise((r) => setTimeout(r, 3000))]); // (close would wait on the unsaved-changes question)
  if (errors.length) { console.log(errors.join("\n")); process.exit(1); }
  console.log("screenshots in", out);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
