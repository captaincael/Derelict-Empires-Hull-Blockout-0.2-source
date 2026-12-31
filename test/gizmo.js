// The gizmo's move, rotate and scale, dragged with the real mouse in the real app.
// node test/gizmo.js [out dir for screenshots]
const path = require("path"), fs = require("fs"), os = require("os");
let pw; try { pw = require("playwright"); } catch (e) { pw = require(path.join(__dirname, "../../Derelict-Empires-Research-Designer-source/node_modules/playwright")); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "hb-gizmo-")), out = process.argv[2] || profile; fs.mkdirSync(out, { recursive: true });
let fails = 0; const ok = (c, m) => { if (!c) fails++; console.log(c ? "ok  " : "FAIL", m); };
(async () => {
  const app = await pw._electron.launch({ executablePath: require("electron"), args: [path.join(__dirname, "..")], env: Object.assign({}, process.env, { HB_USER_DATA: profile }) });
  try {
    const page = await app.firstWindow(), errors = []; page.on("console", (m) => m.type() === "error" && errors.push(m.text())); page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width: 1600, height: 940 }); await page.waitForFunction(() => window.HB && window.HB.viewerReady(), null, { timeout: 15000 });
    const ev = (f, x) => page.evaluate(f, x), key = (k) => page.keyboard.press(k), item = () => ev(() => { const h = window.HB.P.hulls[0]; return window.Geom.clone([h.parts[0], h.bodies[0], h.parts[1]]); });
    await ev(() => { const G = window.Geom; window.HB.api.edit(() => { const h = window.HB.P.hulls[0]; h.arcs = []; h.parts = [Object.assign(G.newPart("box", { X: 0, Y: 0, Z: 3500 }), { name: "Box", size: { X: 2000, Y: 1000, Z: 600 }, rot: { Pitch: 0, Yaw: 30, Roll: 0 } }), Object.assign(G.newPart("box", { X: 2500, Y: 0, Z: 3500 }), { name: "Mate" })]; h.bodies = [G.scaleBody(G.newBody("pod", { X: 0, Y: 300, Z: 0 }), G.templateScale(h))]; }); window.HB.viewer.view("persp"); });
    await page.click('.tabs button:has-text("Parts")'); await page.locator("[data-part]").nth(0).click(); await page.waitForTimeout(300);
    // drag the handle of an axis: find a pixel where the gizmo says that axis is under the mouse
    const drag = async (axis, dx, dy, shift) => {
      const at = await ev((axis) => { const v = window.HB.viewer, z = v.gizmo, r = v.renderer.domElement.getBoundingClientRect(), c = z.object.getWorldPosition(z.object.position.clone()).project(v.camera), cx = (c.x + 1) / 2, cy = (1 - c.y) / 2; v.scene.updateMatrixWorld(true);
        for (let d = 0; d < 150; d += 3) for (let a = 0; a < 360; a += 5) { const x = cx * r.width + d * Math.cos(a / 57.3), y = cy * r.height + d * Math.sin(a / 57.3); z.pointerHover({ x: (x / r.width) * 2 - 1, y: -(y / r.height) * 2 + 1, button: 0 }); if (z.axis === axis) { z.axis = null; return [r.left + x, r.top + y]; } } return null; }, axis);
      if (!at) throw new Error("no " + axis + " handle to be seen");
      await page.mouse.move(...at); await page.mouse.down(); if (shift) await page.keyboard.down("Shift"); for (let i = 1; i <= 5; i++) await page.mouse.move(at[0] + (dx * i) / 5, at[1] + (dy * i) / 5); await page.waitForTimeout(100); await page.screenshot({ path: path.join(out, `gizmo-${await ev(() => window.HB.viewer.gizmo.mode)}-${axis}.png`) }); await page.mouse.up(); if (shift) await page.keyboard.up("Shift"); await page.waitForTimeout(200);
    };
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), on = () => ev(() => [...document.querySelectorAll("[data-gizmo].on")].map((b) => b.textContent).join());
    ok(await on() === "Move", "it starts on Move"); let a = await item(); await drag("X", 60, 0); let b = await item(); ok(b[0].pos.X !== a[0].pos.X && b[0].pos.Z === a[0].pos.Z && same(a[0].rot, b[0].rot) && same(a[0].size, b[0].size), "Move only moves it"); await key("Control+z"); ok(same(await item(), a), "one undo");
    await key("e"); ok(await on() === "Rotate", "E is Rotate"); await drag("Y", 60, 0); b = await item(); ok(Math.abs(b[0].rot.Yaw - 30) > 2 && Math.abs(b[0].rot.Pitch) < 0.1 && Math.abs(b[0].rot.Roll) < 0.1 && same(a[0].pos, b[0].pos) && same(a[0].size, b[0].size), `Rotate's upright axis yaws it in place (30 -> ${b[0].rot.Yaw})`); await key("Control+z"); ok(same(await item(), a), "one undo");
    const turned = async (dx, shift) => { await drag("Y", dx, 0, shift); const y = (await item())[0].rot.Yaw - 30; await key("Control+z"); return y; }, off = (y, s) => Math.abs(y / s - Math.round(y / s)) * s;
    let y = await turned(47); ok(Math.abs(y) > 10 && off(y, 15) < 0.02, `it snaps to 15° steps (${y.toFixed(2)})`); y = await turned(47, true); ok(Math.abs(y) > 2 && off(y, 15) > 0.02, `not with Shift held (${y.toFixed(2)})`);
    await page.fill("#snapDeg", "7"); await page.press("#snapDeg", "Tab"); y = await turned(47); ok(Math.abs(y) > 5 && off(y, 7) < 0.02, `or to steps of its own (${y.toFixed(2)})`); await page.click("#snapToggle"); y = await turned(47); ok(Math.abs(y) > 2 && off(y, 7) > 0.02, `Snap off turns freely (${y.toFixed(2)})`); ok(same(await item(), a), "each undone");
    await key("r"); ok(await on() === "Scale", "R is Scale"); await drag("X", 40, 0); b = await item(); ok(b[0].size.X > 1500 && b[0].size.X < 2700 && b[0].size.X !== 2000 && b[0].size.Y === 1000 && b[0].size.Z === 600 && same(a[0].pos, b[0].pos) && same(a[0].rot, b[0].rot), `Scale's X handle changes its length (2000 -> ${b[0].size.X})`); await key("Control+z");
    await drag("XYZ", 40, -40); b = await item(); const f = b[0].size.X / 2000; ok(f > 1.4 && f < 2 && Math.abs(b[0].size.Y / 1000 - f) < 0.001 && Math.abs(b[0].size.Z / 600 - f) < 0.001, `the middle handle scales it evenly (×${f.toFixed(2)})`); await key("Control+z"); ok(same(await item(), a), "one undo");
    // two parts: any handle scales them evenly, and apart
    await page.locator("[data-part]").nth(1).click({ modifiers: ["Control"] }); await page.waitForTimeout(200); await drag("X", 40, 0); b = await item(); const g = b[0].size.X / a[0].size.X; ok(Math.abs(g - 1) > 0.02 && Math.abs(b[0].size.Z / a[0].size.Z - g) < 0.001 && Math.abs((b[2].pos.X - b[0].pos.X) / 2500 - g) < 0.001, `two scale together (×${g.toFixed(2)})`); await key("Control+z");
    await page.click('[data-gizmo="rotate"]'); await drag("Y", 60, 0); b = await item(); ok(b[0].pos.Y !== 0 && Math.abs(b[0].pos.Y + b[2].pos.Y) < 1 && Math.abs((b[0].rot.Yaw - 30) - b[2].rot.Yaw) < 0.05, "two turn about their middle"); await key("Control+z");
    // a body
    await page.click('.tabs button:has-text("Bodies")'); await page.locator("[data-body]").nth(0).click(); await key("r"); await page.waitForTimeout(200); await drag("Y", 0, -40); b = await item(); ok(b[1].stations.some((s, i) => s.h !== a[1].stations[i].h) && b[1].stations.every((s, i) => s.w === a[1].stations[i].w && s.x === a[1].stations[i].x), "a body's height scales alone"); await key("Control+z"); ok(same(await item(), a), "one undo");
    // a station still moves, whatever the mode
    await page.click('.tabs button:has-text("Hull")'); await page.locator("[data-row]").nth(2).click(); await page.waitForTimeout(200); ok(await ev(() => window.HB.viewer.gizmo.mode) === "translate", "a station still moves with Scale on");
    await page.keyboard.press("Escape"); ok(!errors.length, "no errors in the page " + errors.join(" | "));
  } catch (e) { fails++; console.log("FAIL", e.message); } finally { await Promise.race([app.evaluate(({ app: x }) => x.exit(0)).catch(() => {}), new Promise((r) => setTimeout(r, 3000))]); }
  console.log(fails ? fails + " failed" : "all passed", "->", out); process.exit(fails ? 1 : 0);
})();
