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
  await w.fill("380"); await w.press("Enter");
  ok(await page.evaluate(() => window.HB.P.hulls[0].stations.some((s) => s.w === 380)), "table edit changes the station");

  // Parts: a superstructure, moved by a simulated gizmo drag (one undo step).
  await page.click('.tabs button:has-text("Parts")');
  await page.click('[data-add="block"]');
  await shot("03-part");
  const moved = await page.evaluate(() => {
    const v = window.HB.viewer, t = v.dragTarget;
    v.cb.onDragStart(t); v.gizmo.object.position.x -= 150; v.cb.onDrag(t, [v.gizmo.object.position.x, v.gizmo.object.position.z, v.gizmo.object.position.y]); v.cb.onDragEnd(t);
    return window.HB.P.hulls[0].parts[0].pos.X;
  });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+z");
  const undone = await page.evaluate(() => window.HB.P.hulls[0].parts[0].pos.X);
  ok(moved === undone - 150, `drag moves the part (${undone} -> ${moved}) and undo puts it back`);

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
  await app.close();
  if (errors.length) { console.log(errors.join("\n")); process.exit(1); }
  console.log("screenshots in", out);
})().catch((e) => { console.error(e); process.exit(1); });
